"""Serve archived release predictions with verified previews from the local test cache."""
import csv
import json


ARCHIVE_LIMIT = 30


def sample_archive(history):
    """Keep both ends and sample through the archive in chronological order."""
    ordered = sorted(history, key=lambda row: (row["capturedAt"] or "", row["id"]))
    if len(ordered) <= ARCHIVE_LIMIT:
        return ordered
    return [ordered[round(index * (len(ordered) - 1) / (ARCHIVE_LIMIT - 1))]
            for index in range(ARCHIVE_LIMIT)]


def station_captures(project):
    directory = project / "docs/web-contract/v1"
    report = project / "data/model_download_report.csv"
    if not (directory / "stations.json").is_file():
        return {}, {}
    catalog = json.loads((directory / "stations.json").read_text(encoding="utf-8"))
    payloads = {station["id"]: json.loads((directory / f"{station['id']}.json").read_text(encoding="utf-8"))
                for station in catalog["stations"]}
    for payload in payloads.values():
        payload["history"] = sample_archive(payload["history"])
    sequences = {capture["sequenceId"] for payload in payloads.values()
                 for key in ("history", "reserved") for capture in payload[key]}
    cache = (project / "data/cache/model/test").resolve()
    frames = {}
    if report.is_file():
        with report.open(newline="", encoding="utf-8-sig") as source:
            for row in csv.DictReader(source):
                if (row["sequence_id"] not in sequences or row["split"] != "test"
                        or row["status"] not in {"downloaded", "cached", "reused_pilot"}):
                    continue
                path = (project / row["local_path"]).resolve()
                if path.is_relative_to(cache) and path.is_file() and path.stat().st_size == int(row["bytes"]):
                    key = (row["usgs_station_id"], row["sequence_id"], int(row["frame_index"]))
                    frames[key] = path

    previews = {}
    for station, payload in payloads.items():
        for group in ("history", "reserved"):
            for capture in payload[group]:
                paths = [frames.get((station, capture["sequenceId"], frame)) for frame in capture["frameIndices"]]
                if paths and all(paths) and len(paths) == capture["frames"]:
                    previews[capture["id"]] = {"paths": paths}
                else:
                    capture["previews"] = []
    return payloads, previews

