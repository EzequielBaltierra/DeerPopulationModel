"""Download and verify the images selected for a manifest purpose.

AI assistance: OpenAI Codex adapted the prototype's downloader and decode checks.
"""

import json
import shutil
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path, PurePosixPath
from tempfile import NamedTemporaryFile
from time import perf_counter
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import urlopen

from PIL import Image, UnidentifiedImageError

from .data import read_csv, write_csv
from .sampling import IMAGE_BASE
from .sources import DATASET


def validate_jpeg(path):
    with Image.open(path) as image:
        if image.format not in {"JPEG", "MPO"}:
            raise ValueError("Response is not a JPEG")
        for index in range(getattr(image, "n_frames", 1)):
            image.seek(index)
            image.load()


def image_path(row, *, dataset=DATASET):
    name = row["file_name"]
    path = PurePosixPath(name)
    if (not path.parts or path.parts[0] != dataset or ".." in path.parts
            or "\\" in name or ":" in name or path.suffix.lower() not in {".jpg", ".jpeg"}
            or row["source_url"] != IMAGE_BASE + quote(name, safe="/")):
        raise ValueError(f"Unexpected LILA image URL or path: {name}")
    if row["split"] not in {"train", "validation", "test"}:
        raise ValueError(f"Unexpected split: {row['split']}")
    return path


def fetch(row, path, max_bytes, reusable=None):
    error = ""
    for _ in range(3):
        pending = None
        try:
            if path.is_file():
                validate_jpeg(path)
                return "cached", path.stat().st_size, ""
            path.parent.mkdir(parents=True, exist_ok=True)
            if reusable and reusable.is_file():
                with NamedTemporaryFile(dir=path.parent, suffix=".partial", delete=False) as handle:
                    pending = Path(handle.name)
                    with reusable.open("rb") as source:
                        shutil.copyfileobj(source, handle)
                validate_jpeg(pending)
                pending.replace(path)
                return "reused_pilot", path.stat().st_size, ""
            with urlopen(row["source_url"], timeout=30) as response:
                if response.geturl() != row["source_url"]:
                    raise ValueError("Unexpected image redirect")
                with NamedTemporaryFile(dir=path.parent, suffix=".partial", delete=False) as handle:
                    pending = Path(handle.name)
                    count = 0
                    while chunk := response.read(64 * 1024):
                        count += len(chunk)
                        if max_bytes is not None and count > max_bytes:
                            raise ValueError("JPEG exceeded the per-image byte limit")
                        handle.write(chunk)
            validate_jpeg(pending)
            pending.replace(path)
            return "downloaded", path.stat().st_size, ""
        except (OSError, ValueError, SyntaxError) as exc:
            error = "Pillow could not identify the image file" if isinstance(
                exc, UnidentifiedImageError
            ) else str(exc)
            if isinstance(exc, HTTPError) and exc.code == 404:
                break
            reusable = None
        finally:
            if pending:
                pending.unlink(missing_ok=True)
    return "failed", 0, error


def download_selection(data_dir, purpose, workers=8, *, dataset=DATASET, verified_sizes=None):
    start = perf_counter()
    rows = [row for row in read_csv(data_dir / "images.csv") if row["purpose"] == purpose]
    if not rows or len({row["image_id"] for row in rows}) != len(rows):
        raise ValueError(f"Expected a nonempty {purpose} selection with unique image IDs")
    cache = data_dir / "cache" / purpose
    max_bytes = 4_000_000 if purpose == "pilot" else None
    if purpose == "pilot" and len(rows) * max_bytes > 1_000_000_000:
        raise ValueError("Pilot selection exceeds the maximum allowed download budget")
    requests = [(row, image_path(row, dataset=dataset)) for row in rows]
    if len({(row["split"], path.as_posix().casefold()) for row, path in requests}) != len(rows):
        raise ValueError("Selection contains duplicate output paths")
    print(f"Destination: {cache.resolve()}", flush=True)
    location_key = "usgs_station_id" if dataset == DATASET else "lila_location_id"
    results = {}
    statuses = Counter()
    total_bytes = 0
    verified_sizes = verified_sizes or {}

    def record(row, path, status, size, error):
        nonlocal total_bytes
        statuses[status] += 1
        total_bytes += size
        results[row["image_id"]] = {
            **{key: row[key] for key in ("split", location_key, "sequence_id",
                                         "image_id", "frame_index", "file_name")},
            "status": status, "bytes": size, "error": error,
            "local_path": path.as_posix() if status != "failed" else "",
        }

    with ThreadPoolExecutor(max_workers=workers) as pool:
        jobs = {}
        for row, relative in requests:
            path = cache / row["split"] / relative
            size = verified_sizes.get(row["image_id"])
            if size is not None and path.is_file() and path.stat().st_size == size:
                record(row, path, "cached", size, "")
                continue
            reusable = data_dir / "cache" / "pilot" / row["split"] / relative if purpose == "model" else None
            jobs[pool.submit(fetch, row, path, max_bytes, reusable)] = row, path
        for index, job in enumerate(as_completed(jobs), len(results) + 1):
            row, path = jobs[job]
            status, size, error = job.result()
            record(row, path, status, size, error)
            interval = 25 if purpose == "pilot" else 250
            if index % interval == 0 or index == len(rows):
                print(f"{index:,}/{len(rows):,} processed | {index - statuses['failed']:,} verified "
                      f"| {statuses['failed']} failed | {total_bytes / 1e9:.2f} GB",
                      flush=True)
    report = [results[row["image_id"]] for row in rows]
    write_csv(data_dir / f"{purpose}_download_report.csv", report[0].keys(), report)
    coverage = download_coverage(rows, results)
    write_csv(data_dir / f"{purpose}_download_summary.csv", coverage[0].keys(), coverage)
    summary = {"images": len(rows), "statuses": dict(statuses), "total_bytes": total_bytes,
               "sequences": sum(r["requested_sequences"] for r in coverage),
               "complete_sequences": sum(r["complete_sequences"] for r in coverage),
               "elapsed_seconds": round(perf_counter() - start, 2), "coverage": coverage}
    (data_dir / f"{purpose}_download_run.json").write_text(
        json.dumps(summary, indent=2) + "\n", encoding="utf-8"
    )
    return summary


def download_coverage(rows, results):
    splits = defaultdict(list)
    for row in rows:
        splits[row["split"]].append(row)
    coverage = []
    for split, images in splits.items():
        groups = defaultdict(list)
        for row in images:
            groups[row["sequence_id"]].append(row)
        complete = [group for group in groups.values()
                    if all(results[row["image_id"]]["status"] != "failed" for row in group)]
        coverage.append({
            "split": split,
            "requested_images": len(images),
            "verified_images": sum(results[row["image_id"]]["status"] != "failed" for row in images),
            "requested_sequences": len(groups),
            "complete_sequences": len(complete),
            "sequences_with_first_frame": sum(
                row["frame_index"] == "0" and results[row["image_id"]]["status"] != "failed"
                for row in images
            ),
            "complete_deer_sequences": sum(g[0]["reference_sequence_label"] == "deer" for g in complete),
            "complete_other_animal_sequences": sum(g[0]["reference_sequence_label"] == "other_animal"
                                                    for g in complete),
            "complete_empty_sequences": sum(g[0]["reference_sequence_label"] == "empty" for g in complete),
            "verified_bytes": sum(int(results[row["image_id"]]["bytes"]) for row in images),
        })
    return coverage


