"""Serve the built trail-camera viewer and its CPU inference endpoint on loopback."""
import argparse
import csv
from email import policy
from email.parser import BytesParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
from pathlib import Path
import sys
from threading import Lock
from time import perf_counter
from urllib.parse import urlsplit

from PIL import Image, UnidentifiedImageError
from station_captures import station_captures
import torch

WEB = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(WEB.parent))
from src.model import frame_scores, image_transform, load_classifier, sequence_score
from src.export_web_demo import EXAMPLE_IDS

MAX_BYTES = 30 * 1024 * 1024


def captured_examples(project, predictions):
    """Return complete, verified bursts from the local test-image cache."""
    report = project / "data/model_download_report.csv"
    manifest = project / "data/sequences.csv"
    if not report.is_file() or not predictions.is_file():
        return {}
    sequences = set(EXAMPLE_IDS.values())
    with predictions.open(newline="", encoding="utf-8-sig") as source:
        evidence = {row["sequence_id"]: row for row in csv.DictReader(source)
                    if row["sequence_id"] in sequences}
    with report.open(newline="", encoding="utf-8-sig") as source:
        rows = [row for row in csv.DictReader(source)
                if row["sequence_id"] in sequences and row["split"] == "test"
                and row["status"] in {"downloaded", "cached", "reused_pilot"}]
    metadata = {}
    if manifest.is_file():
        with manifest.open(newline="", encoding="utf-8-sig") as source:
            metadata = {row["sequence_id"]: json.loads(row["selected_frames_json"])
                        for row in csv.DictReader(source)
                        if row["sequence_id"] in sequences and row["split"] == "test"
                        and row["purpose"] == "model"}
    cache = (project / "data/cache/model/test").resolve()
    examples = {}
    for key, sequence in EXAMPLE_IDS.items():
        sample = evidence.get(sequence)
        if not sample:
            continue
        frames = sorted((row for row in rows if row["sequence_id"] == sequence),
                        key=lambda row: int(row["frame_index"]))
        paths = [(project / row["local_path"]).resolve() for row in frames]
        if len(paths) != int(sample["frames_used"]) or not paths:
            continue
        if all(path.is_relative_to(cache) and path.is_file() and path.stat().st_size == int(row["bytes"])
               for path, row in zip(paths, frames)):
            source_frames = sorted(metadata.get(sequence, []), key=lambda row: row["frame_index"])
            examples[key] = {"station": sample["usgs_station_id"],
                             "sequenceId": sequence,
                             "referenceLabel": sample["reference_sequence_label"],
                             "capturedAt": source_frames[0].get("captured_at") if source_frames else None,
                             "equipmentIds": sorted({row["usgs_equipment_id"] for row in source_frames
                                                     if row.get("usgs_equipment_id")}),
                             "sourceLabels": sorted({label for row in source_frames
                                                     for label in row.get("source_frame_labels", [])}),
                             "paths": paths}
    return examples


def serve(checkpoint, port):
    torch.set_num_threads(4)
    model, threshold = load_classifier(checkpoint)
    transform = image_transform()
    inference_lock = Lock()
    examples = captured_examples(WEB.parent, checkpoint.parent / "test/test_predictions.csv")
    station_payloads, station_examples = station_captures(WEB.parent)
    reserved_examples = {row["id"]: station_examples[row["id"]] for payload in station_payloads.values()
                         for row in payload["reserved"] if row["id"] in station_examples}

    class Viewer(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(WEB / "dist"), **kwargs)

        def reply(self, status, payload):
            body = json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            path = urlsplit(self.path).path
            if path.startswith("/api/stations/"):
                payload = station_payloads.get(path.rsplit("/", 1)[-1])
                self.reply(200, payload) if payload else self.reply(404, {"error": "Unknown station."})
                return
            if path == "/api/examples":
                self.reply(200, {"examples": [
                    {"id": key, "station": example["station"], "referenceLabel": example["referenceLabel"],
                     "sequenceId": example["sequenceId"], "capturedAt": example["capturedAt"],
                     "equipmentIds": example["equipmentIds"], "sourceLabels": example["sourceLabels"],
                     "frames": len(example["paths"]),
                     "previews": [f"./api/examples/{key}/preview/{index}"
                                  for index in range(len(example["paths"]))]}
                    for key, example in examples.items()
                ]})
                return
            parts = path.strip("/").split("/")
            if len(parts) in (4, 5) and parts[:2] == ["api", "examples"] and parts[3] == "preview":
                example = examples.get(parts[2]) or station_examples.get(parts[2])
                frame = parts[4] if len(parts) == 5 else "0"
                index = int(frame) if frame in {"0", "1", "2"} else -1
                if example and 0 <= index < len(example["paths"]):
                    try:
                        with Image.open(example["paths"][index]) as image:
                            image.thumbnail((560, 315), Image.Resampling.LANCZOS)
                            preview = BytesIO()
                            image.convert("RGB").save(preview, "JPEG", quality=82)
                    except (OSError, Image.DecompressionBombError):
                        self.reply(404, {"error": "Preview unavailable."})
                        return
                    body = preview.getvalue()
                    self.send_response(200)
                    self.send_header("Content-Type", "image/jpeg")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return
                self.reply(404, {"error": "Captured example unavailable."})
                return
            super().do_GET()

        def do_POST(self):
            if urlsplit(self.path).path != "/api/evaluate":
                self.reply(404, {"error": "Unknown endpoint."})
                return
            origin = self.headers.get("Origin")
            authority = self.headers.get("Host")
            if origin and origin != f"http://{authority}":
                self.reply(403, {"error": "Use the local viewer to submit images."})
                return
            started = perf_counter()
            try:
                count = int(self.headers.get("Content-Length", "0"))
                if not 0 < count <= MAX_BYTES:
                    self.reply(413, {"error": "Uploads must be under 30 MB combined."})
                    return
                content_type = self.headers.get("Content-Type", "")
                if not content_type.startswith("multipart/form-data;"):
                    raise ValueError("Choose one to three image files.")
                body = self.rfile.read(count)
                message = BytesParser(policy=policy.default).parsebytes(
                    f"Content-Type: {content_type}\r\n\r\n".encode() + body
                )
                parts = list(message.iter_parts())
                uploads = [part for part in parts
                           if part.get_param("name", header="content-disposition") == "frames"]
                selections = [part for part in parts
                              if part.get_param("name", header="content-disposition") == "example"]
                if len(selections) == 1 and not uploads:
                    key = selections[0].get_payload(decode=True).decode("ascii")
                    example = examples.get(key) or reserved_examples.get(key)
                    if not example:
                        self.reply(404, {"error": "Captured example unavailable."})
                        return
                    inputs = [path.read_bytes() for path in example["paths"]]
                elif not selections and 1 <= len(uploads) <= 3:
                    inputs = [part.get_payload(decode=True) for part in uploads]
                else:
                    raise ValueError("Choose one example or one to three uploaded images.")
                tensors = []
                for image_data in inputs:
                    if not image_data:
                        raise ValueError("An image was empty.")
                    with Image.open(BytesIO(image_data)) as image:
                        if image.format not in {"JPEG", "MPO", "PNG"} or image.width * image.height > 25_000_000:
                            raise ValueError("Use JPEG or PNG images under 25 megapixels.")
                        tensors.append(transform(image.convert("RGB")))
            except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError):
                self.reply(400, {"error": "Choose one to three valid JPEG or PNG images under 25 megapixels each."})
                return
            with inference_lock:
                scores = frame_scores(model, torch.stack(tensors))
            score = float(sequence_score(scores, "max"))
            self.reply(200, {"scores": scores.tolist(), "score": score, "threshold": threshold,
                             "detected": score >= threshold, "seconds": round(perf_counter() - started, 3)})

    if not (WEB / "dist" / "index.html").is_file():
        raise SystemExit("Run npm run build from web/ first.")
    with ThreadingHTTPServer(("127.0.0.1", port), Viewer) as server:
        print(f"Trail camera viewer at http://127.0.0.1:{port}/", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkpoint", type=Path, default=WEB.parent / "models/submission/checkpoint.pt")
    parser.add_argument("--port", type=int, default=4173)
    args = parser.parse_args()
    serve(args.checkpoint, args.port)






