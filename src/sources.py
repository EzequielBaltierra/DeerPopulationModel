"""Acquire and verify the original LILA and USGS input files.

AI assistance: OpenAI Codex implemented source validation and provenance recording.
"""

import csv
import hashlib
import json
import shutil
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen
from zipfile import ZipFile

LILA_URL = (
    "https://lilawildlife.blob.core.windows.net/lila-wildlife/"
    "ammonitor-camera-traps/ammonitor-camera-traps.zip"
)
USGS_URL = "https://doi.org/10.5066/P13UNTFB"
DATASET = "massachusetts-wildlife"
ANNOTATIONS = "ammonitor-camera-traps.zip"
USGS = "MAWildlifemonitoring"
REQUIRED_COLUMNS = {
    "media.csv": {"pk_mediaid", "filename", "fk_visitid", "start_date", "start_time"},
    "visits.csv": {"pk_visitid", "fk_locationid", "fk_equipmentid", "visit_type", "visit_date"},
    "locations.csv": {"pk_locationid", "location_type", "lat_min", "lat_max", "long_min", "long_max"},
    "equipment.csv": {"pk_equipmentid", "equip_type", "fk_equipmodelid"},
}


def copy_stream(source, target):
    """Replace a file only after the incoming bytes have been written."""
    target.parent.mkdir(parents=True, exist_ok=True)
    pending = None
    try:
        with NamedTemporaryFile(dir=target.parent, suffix=".partial", delete=False) as handle:
            pending = Path(handle.name)
            shutil.copyfileobj(source, handle)
        pending.replace(target)
    finally:
        if pending:
            pending.unlink(missing_ok=True)


def stage_local_file(source, target):
    if source.resolve() != target.resolve():
        with source.open("rb") as handle:
            copy_stream(handle, target)


def load_lila(path):
    """Read the single COCO Camera Traps JSON entry without extracting the ZIP."""
    with ZipFile(path) as archive:
        files = [file for file in archive.namelist() if file.lower().endswith(".json")]
        if len(files) != 1:
            raise ValueError(f"{path.name}: expected exactly one annotation JSON")
        with archive.open(files[0]) as handle:
            document = json.load(handle)
    for name in ("images", "annotations", "categories"):
        if not isinstance(document.get(name), list) or not document[name]:
            raise ValueError(f"{path.name}: missing or empty {name} list")
    return document


def file_record(path, data_dir, source_url, row_count):
    with path.open("rb") as handle:
        digest = hashlib.file_digest(handle, "sha256").hexdigest()
    return {
        "path": path.relative_to(data_dir).as_posix(),
        "source_url": source_url,
        "bytes": path.stat().st_size,
        "sha256": digest,
        "rows": row_count,
    }


def verify_sources(data_dir):
    """Return source counts and hashes without joining or modifying records."""
    raw = data_dir / "raw"
    annotation_path = raw / ANNOTATIONS
    document = load_lila(annotation_path)
    mass_records = 0
    required = {"id", "location", "file_name", "seq_id", "frame_num", "seq_num_frames"}
    for image in document["images"]:
        if image.get("dataset") == DATASET:
            if not required <= image.keys():
                raise ValueError(f"Missing LILA fields for image {image.get('id')}")
            mass_records += 1
    if not mass_records:
        raise ValueError(f"No LILA images found for {DATASET}")
    files = [file_record(annotation_path, data_dir, LILA_URL, len(document["images"]))]
    for name, columns in REQUIRED_COLUMNS.items():
        path = raw / USGS / name
        with path.open(encoding="utf-8-sig", newline="") as handle:
            reader = csv.DictReader(handle)
            missing = columns - set(reader.fieldnames or ())
            if missing:
                raise ValueError(f"{name}: missing columns {', '.join(sorted(missing))}")
            count = sum(1 for _ in reader)
        if not count:
            raise ValueError(f"{name}: contains no records")
        files.append(file_record(path, data_dir, USGS_URL, count))

    return {"lila_dataset": DATASET, "lila_massachusetts_images": mass_records,
            "files": files}


def acquire_sources(data_dir, annotations=None, usgs_dir=None):
    """Stage supplied files, or reuse previously staged inputs, and verify them."""
    raw = data_dir / "raw"
    archive = raw / ANNOTATIONS
    if annotations is not None:
        stage_local_file(annotations, archive)
    elif not archive.is_file():
        with urlopen(LILA_URL, timeout=60) as handle:
            copy_stream(handle, archive)
    if usgs_dir is not None:
        for name in REQUIRED_COLUMNS:
            stage_local_file(usgs_dir / name, raw / USGS / name)
    missing = [name for name in REQUIRED_COLUMNS if not (raw / USGS / name).is_file()]
    if missing:
        raise ValueError(f"Supply --usgs-dir with original USGS tables: {', '.join(missing)}")
    result = verify_sources(data_dir)
    (data_dir / "source_provenance.json").write_text(
        json.dumps(result, indent=2) + "\n", encoding="utf-8"
    )
    return result
