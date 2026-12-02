import base64
import json
from pathlib import Path
import struct
import unittest
from io import BytesIO
from unittest.mock import patch

import foundry_backend as backend


def png_header(width, height):
    return base64.b64encode(backend.PNG_SIGNATURE + b"\0\0\0\rIHDR" +
                            struct.pack(">II", width, height) + bytes(9)).decode()


def fixture(stage="front", depth=2):
    return {"prompt": "An original traveller", "depth": depth, "notes": "",
            "references": [], "instructions": backend.project_instructions(depth),
            "sheetStage": stage, "rubric": backend.model_rubric(stage, depth),
            "currentImage": {"name": "front.png", "base64": png_header(64, 64)} if stage == "turns" else None}


class SheetBackendTests(unittest.TestCase):
    def test_successful_request_returns_validated_rubric_snapshot_without_retry(self):
        value = fixture("turns")
        response = BytesIO(json.dumps({"data": [{"b64_json": png_header(1024, 1024)}]}).encode())
        response.status = 200
        opener = unittest.mock.Mock(return_value=response)
        result = backend.FoundryBackend(
            opener=opener, config_loader=lambda: backend.Configuration("fixture-only"),
        ).generate(value)
        self.assertEqual(result["rubric"], value["rubric"])
        opener.assert_called_once()
        submitted = opener.call_args.args[0].data
        for constraint in (b"1024x1024", b"low", b'name="n"\r\n\r\n1', value["rubric"]["content"].encode()):
            self.assertIn(constraint, submitted)
        self.assertNotIn(b'name="background"', submitted)

    def test_rubric_is_exact_source_in_actual_submission(self):
        for stage in ("front", "turns"):
            for depth in (1, 2, 4, 8):
                value = fixture(stage, depth)
                prompt, images, instructions = backend.validate_input(value)
                source = (Path(__file__).resolve().parent.parent / f"rubrics/{stage}-v2.md").read_text()
                expected = source.replace("{{depth}}", str(depth)).replace("{{budget}}", str(2 ** depth))
                self.assertEqual(value["rubric"]["content"], expected)
                self.assertIn(expected, prompt)
                path, body, content_type = backend.encode_submission(backend.Configuration("fixture-only"), prompt, images)
                if stage == "front":
                    self.assertIn(expected, json.loads(body)["prompt"])
                else:
                    self.assertIn(expected.encode(), body)
                    self.assertEqual(path, "/images/edits")

    def test_missing_changed_and_invalid_rubrics_rejected_before_config_or_network(self):
        for mutation in (lambda v: v.pop("rubric"),
                         lambda v: v["rubric"].update(content="override"),
                         lambda v: v["rubric"].update(version=True),
                         lambda v: v.update(sheetStage="../../elsewhere"),
                         lambda v: v.update(currentImage={"name": "wrong.png", "base64": png_header(256, 64)}, sheetStage="turns", rubric=backend.model_rubric("turns", 2))):
            value = fixture()
            mutation(value)
            loader = unittest.mock.Mock(side_effect=AssertionError("Must not read credentials"))
            opener = unittest.mock.Mock(side_effect=AssertionError("Must not call provider"))
            with self.assertRaises(backend.APIError):
                backend.FoundryBackend(opener=opener, config_loader=loader).generate(value)
            loader.assert_not_called()
            opener.assert_not_called()
        with patch.object(backend, "RULEBOOK_PATH", Path(__file__).parent / "missing.json"):
            with self.assertRaises(backend.APIError):
                backend.model_rubric("front", 1)

    def test_legacy_and_front_anchor_contract(self):
        legacy = fixture()
        legacy.pop("sheetStage")
        legacy.pop("rubric")
        prompt, images, _ = backend.validate_input(legacy)
        self.assertNotIn("SYSTEM CHARACTER-SHEET RUBRIC", prompt)
        turns = fixture("turns")
        turns["currentImage"] = None
        with self.assertRaises(backend.APIError):
            backend.validate_input(turns)


if __name__ == "__main__":
    unittest.main()
