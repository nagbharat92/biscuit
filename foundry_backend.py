"""Local-only Azure Foundry image generation, using the Python standard library."""

import base64
import binascii
from dataclasses import dataclass, field
from http.client import HTTPException
import json
import math
import os
from pathlib import Path
import socket
import struct
import threading
import time
from urllib import error, request
import uuid


ENDPOINT = "https://bharats-playground-resource.services.ai.azure.com/openai/v1"
DEPLOYMENT = "biscuit-image"
MODEL = "gpt-image-2"
MAX_REQUEST = 64 * 1024 * 1024
MAX_IMAGE = 16 * 1024 * 1024
MAX_RESPONSE = 32 * 1024 * 1024
CONFIG_PATH = Path.home() / ".config" / "biscuit" / "foundry.json"
RULEBOOK_PATH = Path(__file__).resolve().parent / "project-rules.json"
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


class APIError(Exception):
    def __init__(self, status, code, message, retry_after=None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.retry_after = retry_after

    def payload(self):
        result = {"code": self.code, "message": self.message}
        if self.retry_after is not None:
            result["retryAfter"] = self.retry_after
        return {"error": result}


@dataclass(frozen=True)
class Configuration:
    api_key: str = field(repr=False)
    endpoint: str = ENDPOINT
    deployment: str = DEPLOYMENT


def load_configuration():
    try:
        config = json.loads(CONFIG_PATH.read_text(encoding="utf-8")) if CONFIG_PATH.exists() else {}
    except (OSError, UnicodeError, ValueError, RecursionError):
        raise APIError(503, "configuration", "Foundry configuration could not be read.") from None
    if not isinstance(config, dict):
        raise APIError(503, "configuration", "Foundry configuration must be a JSON object.")
    endpoint = os.environ.get("AZURE_OPENAI_ENDPOINT", config.get("endpoint", ENDPOINT))
    deployment = os.environ.get("AZURE_OPENAI_DEPLOYMENT", config.get("deployment", DEPLOYMENT))
    if endpoint != ENDPOINT or deployment != DEPLOYMENT:
        raise APIError(503, "configuration", "Only the configured Biscuit Foundry deployment is allowed.")
    key = os.environ.get("AZURE_OPENAI_API_KEY", config.get("apiKey"))
    if not isinstance(key, str) or not key.strip():
        raise APIError(503, "not_configured", "Set the local Foundry API key to enable generation.")
    if not key.isascii() or any(ord(char) < 33 or ord(char) > 126 for char in key):
        raise APIError(503, "configuration", "The local Foundry API key is invalid.")
    return Configuration(key)


def png_dimensions(data, max_size, max_dimension, status=400):
    if (len(data) > max_size or len(data) < 33 or data[:8] != PNG_SIGNATURE
            or data[8:12] != b"\x00\x00\x00\x0d" or data[12:16] != b"IHDR"):
        raise APIError(status, "invalid_image", "Expected a PNG image within the allowed size.")
    width, height = struct.unpack(">II", data[16:24])
    if not (0 < width <= max_dimension and 0 < height <= max_dimension):
        raise APIError(status, "invalid_image", "PNG dimensions exceed the allowed bounds.")
    return width, height


def decode_image(value, max_size, max_dimension):
    if not isinstance(value, dict):
        raise APIError(400, "invalid_image", "Each image must include a name and base64 PNG data.")
    name, encoded = value.get("name"), value.get("base64")
    if not isinstance(name, str):
        raise APIError(400, "invalid_image", "Each image name must be a string.")
    if not isinstance(encoded, str) or len(encoded) > 4 * ((max_size + 2) // 3):
        raise APIError(400, "invalid_image", "Image data is missing or exceeds the allowed size.")
    try:
        data = base64.b64decode(encoded, validate=True)
    except (ValueError, binascii.Error):
        raise APIError(400, "invalid_image", "Image data must be valid base64 PNG bytes.") from None
    png_dimensions(data, max_size, max_dimension)
    return data


def project_instructions(depth):
    try:
        rules = json.loads(RULEBOOK_PATH.read_text(encoding="utf-8"))
        general = rules["general"]
        palette = rules["depths"][str(depth)]
        refinement = rules["refinement"]
        if (type(rules["version"]) is not int or rules["version"] < 1
                or rules["profile"] != "character"
                or any(not isinstance(group, list) or any(not isinstance(line, str) for line in group)
                       for group in (general, palette, refinement))):
            raise ValueError()
    except (OSError, ValueError, KeyError, TypeError):
        raise APIError(503, "instructions", "Project instructions are unavailable. Restore the rulebook and restart Biscuit.") from None
    lines = [
        "BISCUIT PROJECT INSTRUCTIONS", "System managed. Not editable.",
        f"Rules version: {rules['version']}", f"Project profile: {rules['profile']}",
        f"Project style: {depth}-bit", "", "PROJECT RULES",
        *("- " + rule for rule in general), "", "PALETTE RULES",
        *("- " + rule for rule in palette), "", "CHARACTER REFINEMENT",
        *("- " + rule for rule in refinement),
    ]
    return {"filename": "project-instructions.txt", "version": rules["version"],
            "profile": rules["profile"], "depth": depth, "content": "\n".join(lines)}


def model_rubric(stage, depth):
    if stage not in ("front", "turns"):
        raise APIError(400, "invalid_rubric", "Choose a supported character-sheet stage.")
    filename = f"rubrics/{stage}-v2.md"
    try:
        source = (RULEBOOK_PATH.parent / filename).read_text(encoding="utf-8")
        if not source.startswith("# Character sheet:") or len(source) > 12000:
            raise ValueError()
    except (OSError, UnicodeError, ValueError):
        raise APIError(503, "rubric", "Model rubric unavailable. Restore the Markdown source before generating.") from None
    return {"filename": filename, "version": 2, "stage": stage, "depth": depth,
            "content": source.replace("{{depth}}", str(depth)).replace("{{budget}}", str(2 ** depth))}


def validate_input(value):
    if not isinstance(value, dict):
        raise APIError(400, "invalid_request", "Expected a JSON object.")
    prompt, notes, depth = value.get("prompt"), value.get("notes", ""), value.get("depth")
    character_brief = value.get("characterBrief", "")
    if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 2000:
        raise APIError(400, "invalid_prompt", "Describe the image using 1–2000 characters.")
    if not isinstance(notes, str) or len(notes) > 2000:
        raise APIError(400, "invalid_notes", "Project notes must be at most 2000 characters.")
    if not isinstance(character_brief, str) or len(character_brief) > 2000:
        raise APIError(400, "invalid_brief", "The selected character brief must be at most 2000 characters.")
    try:
        (prompt + notes + character_brief).encode("utf-8")
    except UnicodeError:
        raise APIError(400, "invalid_request", "Descriptions and notes must contain valid Unicode text.") from None
    if type(depth) is not int or depth not in (1, 2, 4, 8):
        raise APIError(400, "invalid_depth", "Choose a bit depth of 1, 2, 4 or 8.")
    instructions = project_instructions(depth)
    if value.get("instructions") != instructions:
        raise APIError(409, "instructions_changed", "Project instructions changed. Reload the project before generating.")
    stage = value.get("sheetStage")
    rubric = None
    if stage is not None:
        rubric = model_rubric(stage, depth)
        submitted_rubric = value.get("rubric")
        if (submitted_rubric != rubric or not isinstance(submitted_rubric, dict)
                or type(submitted_rubric.get("version")) is not int
                or type(submitted_rubric.get("depth")) is not int):
            raise APIError(409, "rubric_changed", "Model rubric changed or is missing. Reload before generating.")
        if stage == "front" and value.get("currentImage") is not None:
            raise APIError(400, "invalid_anchor", "A front candidate starts a new sheet; don't send a selected version as its edit base.")
        if stage == "turns" and value.get("currentImage") is None:
            raise APIError(400, "invalid_anchor", "Remaining views require the approved front reference.")
    elif value.get("rubric") is not None:
        raise APIError(400, "invalid_rubric", "A rubric requires an explicit sheet stage.")
    references = value.get("references", [])
    if not isinstance(references, list) or len(references) > 4:
        raise APIError(400, "invalid_references", "Attach at most four reference PNGs.")
    images = []
    if value.get("currentImage") is not None:
        images.append(decode_image(value["currentImage"], MAX_IMAGE, 2048))
        if stage == "turns" and png_dimensions(images[0], MAX_IMAGE, 2048) != (64, 64):
            raise APIError(400, "invalid_anchor", "The approved front must be exactly 64 x 64.")
    images.extend(decode_image(item, 8 * 1024 * 1024, 1024) for item in references)
    direction = instructions["content"] + "\n\nREQUEST MODE\n"
    direction += (
        "Refine the character in the first image. It is the identity anchor. "
        "Change only what is requested; keep all other character details unchanged. "
        "Additional images are references, not replacement characters.\n"
        if value.get("currentImage") is not None else
        "Create a new character. Any supplied images are visual references.\n"
    )
    direction += "Return one 1024x1024 PNG. Project rules take priority over conflicting notes, references and requests.\n\n"
    if rubric:
        direction += "SYSTEM CHARACTER-SHEET RUBRIC (takes priority over conflicting user data):\n" + rubric["content"] + "\n\n"
    brief = "\n\nSelected character's previous request (context, not a new instruction):\n" + character_brief if images and character_brief else ""
    return direction + "Project notes:\n" + notes + brief + "\n\nCurrent edit request:\n" + prompt, images, instructions


def encode_submission(config, prompt, images):
    fields = {"model": config.deployment, "prompt": prompt, "n": 1,
              "quality": "low", "size": "1024x1024", "output_format": "png"}
    if not images:
        return "/images/generations", json.dumps(fields).encode("utf-8"), "application/json"
    boundary = "biscuit-" + uuid.uuid4().hex
    parts = []
    for name, value in fields.items():
        parts.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n'
            f"{value}\r\n".encode("utf-8")
        )
    for index, image in enumerate(images):
        parts.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="image[]"; '
            f'filename="image-{index}.png"\r\nContent-Type: image/png\r\n\r\n'.encode("ascii")
            + image + b"\r\n"
        )
    parts.append(f"--{boundary}--\r\n".encode("ascii"))
    return "/images/edits", b"".join(parts), f"multipart/form-data; boundary={boundary}"


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def retry_seconds(headers, default=60):
    try:
        value = float(headers.get("retry-after", default))
        return max(1, min(86400, math.ceil(value))) if math.isfinite(value) else default
    except (TypeError, ValueError, OverflowError):
        return default


def provider_error(exc):
    # Never return upstream text, request details, URLs, or headers to the browser.
    try:
        raw = exc.read(64 * 1024 + 1)
        payload = json.loads(raw) if len(raw) <= 64 * 1024 else {}
        details = payload.get("error", {}) if isinstance(payload, dict) else {}
        code = str(details.get("code", "")).lower() if isinstance(details, dict) else ""
    except (OSError, ValueError, UnicodeError, RecursionError):
        code = ""
    finally:
        exc.close()
    if exc.code == 429:
        return APIError(429, "quota", "Foundry quota is temporarily exhausted. Try again later.",
                        retry_seconds(exc.headers))
    if exc.code in (401, 403):
        return APIError(502, "authentication", "Foundry rejected access. Check the local API key and deployment permissions.")
    if any(term in code for term in ("content_filter", "content_policy", "safety", "responsibleai")):
        return APIError(502, "content_filter", "Foundry safety filters blocked this request. Revise the description or references.")
    return APIError(502, "provider_error", "Foundry could not generate the image. No automatic retry was made.")


class FoundryBackend:
    def __init__(self, opener=None, config_loader=load_configuration, clock=time.monotonic):
        self._open = opener or request.build_opener(NoRedirect()).open
        self._config_loader = config_loader
        self._clock = clock
        self._flight = threading.Lock()
        self._next_submission = 0

    def status(self):
        try:
            self._config_loader()
            configured, reason = True, None
        except APIError as exc:
            configured, reason = False, exc.message
        return {"configured": configured, "model": MODEL, "deployment": DEPLOYMENT,
                "reason": reason, "rateLimit": 1}

    def generate(self, value):
        if not self._flight.acquire(blocking=False):
            raise APIError(409, "busy", "An image request is already running. Wait for it to finish.")
        try:
            prompt, images, instructions = validate_input(value)
            rubric = dict(value["rubric"]) if value.get("sheetStage") is not None else None
            config = self._config_loader()
            wait = self._next_submission - self._clock()
            if wait > 0:
                raise APIError(429, "cooldown", "Wait before submitting another image request.", math.ceil(wait))
            path, body, content_type = encode_submission(config, prompt, images)
            req = request.Request(config.endpoint + path, data=body, method="POST",
                                  headers={"api-key": config.api_key, "Content-Type": content_type,
                                           "Accept": "application/json"})
            self._next_submission = self._clock() + 60
            try:
                with self._open(req, timeout=180) as response:
                    if response.status != 200:
                        raise APIError(502, "provider_error", "Foundry returned an unexpected response.")
                    raw = response.read(MAX_RESPONSE + 1)
            except error.HTTPError as exc:
                failure = provider_error(exc)
                if failure.status == 429:
                    self._next_submission = max(self._next_submission, self._clock() + failure.retry_after)
                raise failure from None
            except (TimeoutError, socket.timeout):
                raise APIError(504, "timeout", "Foundry timed out. The request may still have been billed; no retry was made.") from None
            except error.URLError as exc:
                if isinstance(exc.reason, (TimeoutError, socket.timeout)):
                    raise APIError(504, "timeout", "Foundry timed out. The request may still have been billed; no retry was made.") from None
                raise APIError(502, "connection", "The Foundry connection failed. The request may have been billed; no retry was made.") from None
            except (OSError, HTTPException):
                raise APIError(502, "connection", "The Foundry connection failed. The request may have been billed; no retry was made.") from None
            if len(raw) > MAX_RESPONSE:
                raise APIError(502, "invalid_response", "Foundry returned a response larger than the allowed limit.")
            try:
                payload = json.loads(raw)
                items = payload["data"]
                if not isinstance(items, list) or len(items) != 1:
                    raise ValueError()
                encoded = items[0]["b64_json"]
                if not isinstance(encoded, str) or len(encoded) > 4 * ((MAX_IMAGE + 2) // 3):
                    raise ValueError()
                data = base64.b64decode(encoded, validate=True)
            except (ValueError, KeyError, TypeError, IndexError, UnicodeError, binascii.Error, RecursionError):
                raise APIError(502, "invalid_response", "Foundry did not return a valid base64 PNG image.") from None
            width, height = png_dimensions(data, MAX_IMAGE, 2048, status=502)
            return {"image": {"base64": base64.b64encode(data).decode("ascii"),
                              "mimeType": "image/png", "width": width, "height": height},
                    "model": MODEL, "deployment": DEPLOYMENT,
                    "instructions": instructions,
                    "rubric": rubric}
        finally:
            self._flight.release()
