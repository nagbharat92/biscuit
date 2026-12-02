from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import sys
from urllib.parse import unquote, urlsplit

from foundry_backend import APIError, FoundryBackend, MAX_REQUEST


ROOT = Path(__file__).resolve().parent
HOSTS = {"127.0.0.1:4317", "localhost:4317"}
BACKEND = FoundryBackend()


class DevelopmentHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        # Request lines can contain private data; do not log them.
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def send_error(self, code, message=None, explain=None):
        if code == 501:
            try:
                self._check_origin()
            except APIError as exc:
                self.close_connection = True
                self._json(exc.status, exc.payload())
                return
            code = 405
        self.close_connection = True
        self._json(code, {"error": {"code": "http_error", "message": {
            400: "Invalid HTTP request.", 403: "This path is not available.",
            404: "Path not found.", 405: "This method is not supported.",
        }.get(code, "The local server could not serve this request.")}})

    def _json(self, status, value):
        body = json.dumps(value, ensure_ascii=True).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        if isinstance(value, dict) and value.get("error", {}).get("retryAfter"):
            self.send_header("Retry-After", str(value["error"]["retryAfter"]))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _check_origin(self, post=False):
        hosts = self.headers.get_all("Host", [])
        if len(hosts) != 1 or hosts[0] not in HOSTS:
            raise APIError(403, "origin", "Only the local Biscuit origin is allowed.")
        origins = self.headers.get_all("Origin", [])
        if (post and not origins) or (origins and origins != ["http://" + hosts[0]]):
            raise APIError(403, "origin", "This request must come from the same local Biscuit origin.")
        fetch_sites = self.headers.get_all("Sec-Fetch-Site", [])
        if fetch_sites and (len(fetch_sites) != 1 or fetch_sites[0] not in ("same-origin", "none")):
            raise APIError(403, "origin", "Cross-site requests are not allowed.")

    def _dispatch(self):
        try:
            self._check_origin(post=self.command == "POST")
            parsed = urlsplit(self.path)
            if parsed.scheme or parsed.netloc or not parsed.path.startswith("/"):
                raise APIError(400, "invalid_path", "Use a local request path.")
            path = unquote(parsed.path)
            is_api = path == "/api" or path.startswith("/api/")
            if is_api:
                if path not in ("/api/status", "/api/generate"):
                    raise APIError(404, "not_found", "API route not found.")
                if path == "/api/status" and self.command == "GET":
                    self._json(200, BACKEND.status())
                elif path == "/api/generate" and self.command == "POST":
                    self._generate()
                else:
                    raise APIError(405, "method_not_allowed", "This method is not supported for this API route.")
            elif self.command == "GET":
                super().do_GET()
            elif self.command == "HEAD":
                super().do_HEAD()
            else:
                raise APIError(405, "method_not_allowed", "Only GET and HEAD are supported for static files.")
        except APIError as exc:
            self.close_connection = True
            self._json(exc.status, exc.payload())
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True
        except Exception as exc:
            # Log only the class, never exception messages, bodies or credentials.
            print("Biscuit handler error: " + type(exc).__name__, file=sys.stderr)
            self.close_connection = True
            self._json(500, {"error": {"code": "internal", "message": "An unexpected local server error occurred."}})

    def _generate(self):
        if (len(self.headers.get_all("Content-Type", [])) != 1
                or self.headers.get_content_type() != "application/json"):
            raise APIError(400, "content_type", "Use application/json for generation requests.")
        lengths = self.headers.get_all("Content-Length", [])
        if self.headers.get("Transfer-Encoding") or len(lengths) != 1:
            raise APIError(400, "invalid_request", "Provide one Content-Length and an unchunked JSON body.")
        try:
            if not lengths[0].isascii() or not lengths[0].isdigit():
                raise ValueError()
            length = int(lengths[0])
        except ValueError:
            raise APIError(400, "invalid_request", "Invalid request length.") from None
        if not 0 < length <= MAX_REQUEST:
            raise APIError(400, "request_size", "Generation requests must be at most 64 MiB.")
        self.connection.settimeout(30)
        try:
            raw = self.rfile.read(length)
        except TimeoutError:
            raise APIError(400, "invalid_request", "The request body timed out.") from None
        if len(raw) != length:
            raise APIError(400, "invalid_request", "The request body is incomplete.")
        try:
            value = json.loads(raw)
        except (ValueError, UnicodeError, RecursionError):
            raise APIError(400, "invalid_json", "The request body must be valid JSON.") from None
        self._json(200, BACKEND.generate(value))

    def send_head(self):
        path = unquote(urlsplit(self.path).path)
        parts = path.split("/")
        if ("\\" in path or "\x00" in path
                or any(part.startswith(".") or part == "__pycache__" for part in parts if part)):
            raise APIError(403, "forbidden", "This static path is not available.")
        target = (ROOT / path.lstrip("/")).resolve()
        if not target.is_relative_to(ROOT):
            raise APIError(403, "forbidden", "This static path is not available.")
        resolved_parts = target.relative_to(ROOT).parts
        if (any(part.startswith(".") or part == "__pycache__" for part in resolved_parts)
                or target.suffix.lower() in (".py", ".pyc", ".pyo")
                or target.name.lower() == "foundry.json"):
            raise APIError(403, "forbidden", "This static path is not available.")
        if target.is_dir():
            for index in ("index.html", "index.htm"):
                candidate = target / index
                if candidate.exists():
                    resolved = candidate.resolve()
                    if (not resolved.is_relative_to(ROOT)
                            or any(part.startswith(".") or part == "__pycache__"
                                   for part in resolved.relative_to(ROOT).parts)
                            or resolved.suffix.lower() in (".py", ".pyc", ".pyo")
                            or resolved.name.lower() == "foundry.json"):
                        raise APIError(403, "forbidden", "This static path is not available.")
        # Revalidate imported modules too, not just the top-level document.
        if "If-Modified-Since" in self.headers:
            del self.headers["If-Modified-Since"]
        return super().send_head()

    def list_directory(self, path):
        raise APIError(403, "forbidden", "Directory listings are disabled.")

    do_GET = _dispatch
    do_HEAD = _dispatch
    do_POST = _dispatch
    do_PUT = _dispatch
    do_PATCH = _dispatch
    do_DELETE = _dispatch
    do_OPTIONS = _dispatch
    do_TRACE = _dispatch
    do_CONNECT = _dispatch


class DevelopmentServer(ThreadingHTTPServer):
    def handle_error(self, request, client_address):
        print("Biscuit connection error: " + sys.exc_info()[0].__name__, file=sys.stderr)


if __name__ == "__main__":
    handler = partial(DevelopmentHandler, directory=str(ROOT))
    with DevelopmentServer(("127.0.0.1", 4317), handler) as server:
        print("Biscuit: http://127.0.0.1:4317/ (caching disabled)", flush=True)
        server.serve_forever()
