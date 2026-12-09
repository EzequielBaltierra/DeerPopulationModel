"""Load verified model frames with their source metadata.

AI assistance: OpenAI Codex implemented the manifest/report join and PyTorch dataset.
"""

from collections import defaultdict
import hashlib
import json
from pathlib import Path

from PIL import Image
from torch.utils.data import Dataset

from .data import read_csv
from .download import image_path

VERIFIED = {"downloaded", "cached", "reused_pilot"}
SPLITS = ("train", "validation", "test")


def model_input_hashes(data_dir):
    """Fingerprint the model sample independently of pilot rows and cache status."""
    selection = [row for row in read_csv(data_dir / "images.csv") if row["purpose"] == "model"]
    coverage = [(row["image_id"], int(row["bytes"]) if row["status"] in VERIFIED else None)
                for row in read_csv(data_dir / "model_download_report.csv")]
    hashes = {}
    for name, rows in (("model_images", selection), ("verified_frames", coverage)):
        payload = json.dumps(rows, sort_keys=True, separators=(",", ":")).encode()
        hashes[name] = hashlib.sha256(payload).hexdigest()
    hashes["station_split"] = hashlib.sha256(
        (data_dir / "station_split.csv").read_bytes()
    ).hexdigest()
    return hashes


def verified_sequences(data_dir):
    data_dir = Path(data_dir)
    images = [row for row in read_csv(data_dir / "images.csv") if row["purpose"] == "model"]
    report = read_csv(data_dir / "model_download_report.csv")
    reports = {row["image_id"]: row for row in report}
    assignments = read_csv(data_dir / "station_split.csv")
    stations = {row["usgs_station_id"]: (row["split"], row["seed"]) for row in assignments}
    if (not images or len(reports) != len(report) or len(stations) != len(assignments)
            or len({row["image_id"] for row in images}) != len(images)
            or set(reports) != {row["image_id"] for row in images}):
        raise ValueError("Duplicate or inconsistent image, download, or station records")

    groups = defaultdict(list)
    for row in images:
        result = reports[row["image_id"]]
        keys = ("split", "usgs_station_id", "sequence_id", "frame_index", "file_name")
        if (any(row[key] != result[key] for key in keys)
                or row["split"] not in SPLITS
                or stations.get(row["usgs_station_id"]) != (row["split"], row["seed"])):
            raise ValueError(f"Inconsistent split or download record for {row['image_id']}")
        groups[row["sequence_id"]].append((row, result))

    splits = {split: [] for split in SPLITS}
    for sequence_id, group in sorted(groups.items()):
        group.sort(key=lambda pair: int(pair[0]["frame_index"]))
        first = group[0][0]
        size = int(first["source_sequence_frames"])
        expected = sorted({0, (size - 1) // 2, size - 1})
        shared = ("split", "usgs_station_id", "source_sequence_frames", "reference_sequence_label")
        if (size < 1 or [int(row["frame_index"]) for row, _ in group] != expected
                or any(int(row["selected_frames"]) != len(group)
                       or any(row[key] != first[key] for key in shared) for row, _ in group)
                or first["reference_sequence_label"] not in {"deer", "other_animal", "empty"}):
            raise ValueError(f"Inconsistent selected frames or label for {sequence_id}")
        if not all(result["status"] in VERIFIED for _, result in group):
            continue
        frames = []
        for row, result in group:
            path = data_dir / "cache" / "model" / row["split"] / image_path(row)
            if not path.is_file() or path.stat().st_size != int(result["bytes"]):
                raise ValueError(f"Image missing or size differs from download report: {path}")
            frames.append({**row, "frame_index": int(row["frame_index"]), "path": path,
                           "target": int(row["reference_sequence_label"] == "deer")})
        splits[first["split"]].append(frames)
    return splits


class FrameDataset(Dataset):
    """Return image tensors and binary targets alongside metadata for traceability."""

    def __init__(self, sequences, transform, *, first_only=False):
        self.rows = [frame for sequence in sequences
                     for frame in (sequence[:1] if first_only else sequence)]
        self.transform = transform

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, index):
        row = self.rows[index]
        with Image.open(row["path"]) as image:
            pixels = self.transform(image.convert("RGB"))
        return {"pixels": pixels, **{key: row[key] for key in (
            "target", "image_id", "sequence_id", "frame_index", "usgs_station_id",
            "usgs_equipment_id", "split", "reference_sequence_label",
        )}}
