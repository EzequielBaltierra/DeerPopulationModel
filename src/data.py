"""Link Massachusetts LILA images to USGS records.

AI assistance: OpenAI Codex implemented and verified the filename crosswalk.
"""

import csv
import json
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import PurePosixPath

from .sources import ANNOTATIONS, DATASET, REQUIRED_COLUMNS, USGS, file_record, load_lila

LINK_FIELDS = (
    "image_id", "file_name", "lila_location_id", "sequence_id",
    "usgs_media_id", "usgs_visit_id", "usgs_station_id", "usgs_equipment_id",
    "usgs_location_type", "source_frame_labels_json", "match_status",
)
TABLE_KEYS = {
    "media.csv": "filename",
    "visits.csv": "pk_visitid",
    "locations.csv": "pk_locationid",
    "equipment.csv": "pk_equipmentid",
}
LABELS = ("deer", "other_animal", "empty", "unresolved")
NON_SPECIFIC_LABELS = {
    "empty", "unknown", "unidentified", "unlabeled", "human", "person",
    "animal sp.", "mammal sp.", "vehicle", "misfire", "no cv result",
    "blank", "unknown animal",
}


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def write_csv(path, columns, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    pending = path.with_suffix(".partial")
    try:
        with pending.open("w", encoding="utf-8", newline="") as handle:
            writer = csv.DictWriter(handle, fieldnames=columns)
            writer.writeheader()
            writer.writerows(rows)
        pending.replace(path)
    finally:
        pending.unlink(missing_ok=True)


def index_rows(rows, key):
    index = defaultdict(list)
    for row in rows:
        if row[key]:
            index[row[key]].append(row)
    return index


def unique_record(index, key, entity):
    matches = index.get(key, ())
    if len(matches) == 1:
        return matches[0], "matched"
    return {}, f"{'ambiguous' if matches else 'missing'}_{entity}"


def link_image(image, media, visits, stations, equipment):
    """Resolve a filename to one source record at each step."""
    row = dict.fromkeys(LINK_FIELDS, "")
    row.update(
        image_id=image["id"], file_name=image["file_name"],
        lila_location_id=image["location"], sequence_id=image.get("seq_id") or "",
    )
    record, status = unique_record(media, PurePosixPath(row["file_name"]).name, "filename")
    if record:
        row["usgs_media_id"] = record["pk_mediaid"]
        row["usgs_visit_id"] = record["fk_visitid"]
        visit, status = unique_record(visits, row["usgs_visit_id"], "visit")
        if visit:
            row["usgs_station_id"] = visit["fk_locationid"]
            row["usgs_equipment_id"] = visit["fk_equipmentid"]
            station, status = unique_record(stations, row["usgs_station_id"], "station")
            if station:
                row["usgs_location_type"] = station["location_type"]
                _, status = unique_record(equipment, row["usgs_equipment_id"], "equipment")
    row["match_status"] = status
    return row


def check_source_provenance(data_dir):
    saved = json.loads((data_dir / "source_provenance.json").read_text(encoding="utf-8"))
    paths = {f"raw/{ANNOTATIONS}", *(f"raw/{USGS}/{name}" for name in REQUIRED_COLUMNS)}
    if {entry["path"] for entry in saved["files"]} != paths:
        raise ValueError("The source provenance does not describe the expected input files")
    for entry in saved["files"]:
        actual = file_record(data_dir / entry["path"], data_dir, entry["source_url"], entry["rows"])
        if actual != entry:
            raise ValueError(f"Source file changed since acquisition: {entry['path']}")
    return saved


def build_crosswalk(data_dir):
    provenance = check_source_provenance(data_dir)
    raw = data_dir / "raw"
    annotations = load_lila(raw / ANNOTATIONS)
    images = [image for image in annotations["images"] if image["dataset"] == DATASET]
    source_labels = annotations_by_image(annotations, {image["id"] for image in images},
                                         normalize=False)
    indices = [index_rows(read_csv(raw / USGS / name), key) for name, key in TABLE_KEYS.items()]
    image_ids = set()
    rows, counts, site_counts = [], Counter(), Counter()
    site_stations, site_equipment, station_sites, equipment_sites = (
        defaultdict(set) for _ in range(4)
    )
    location_types = {}
    for image in images:
        if not image["id"] or image["id"] in image_ids or not image["location"]:
            raise ValueError(f"Missing or duplicate LILA image identity: {image['id']}")
        image_ids.add(image["id"])
        row = link_image(image, *indices)
        row["source_frame_labels_json"] = json.dumps(sorted(source_labels.get(image["id"], ())))
        rows.append(row)
        site = row["lila_location_id"]
        counts[row["match_status"]] += 1
        site_counts[site] += 1
        if row["match_status"] == "matched":
            station, device = row["usgs_station_id"], row["usgs_equipment_id"]
            site_stations[site].add(station)
            site_equipment[site].add(device)
            station_sites[station].add(site)
            equipment_sites[device].add(site)
            location_types[station] = row["usgs_location_type"]

    if len(rows) != provenance["lila_massachusetts_images"]:
        raise ValueError("Crosswalk row count differs from source verification")
    matched_by_site = Counter(row["lila_location_id"] for row in rows
                              if row["match_status"] == "matched")
    stations = [{
        "lila_location_id": site,
        "image_records": site_counts[site],
        "matched_records": matched_by_site[site],
        "usgs_station_ids": " | ".join(sorted(site_stations[site])),
        "station_count": len(site_stations[site]),
        "station_shared": any(len(station_sites[key]) > 1 for key in site_stations[site]),
        "usgs_location_types": " | ".join(sorted({location_types[key]
                                                  for key in site_stations[site]})),
        "usgs_equipment_ids": " | ".join(sorted(site_equipment[site])),
        "equipment_count": len(site_equipment[site]),
    } for site in sorted(site_counts)]
    summary = {
        "image_records": len(rows), "match_status_counts": dict(counts),
        "lila_locations": len(site_counts), "matched_usgs_stations": len(station_sites),
        "locations_with_multiple_stations": sum(len(s) > 1 for s in site_stations.values()),
        "stations_with_multiple_lila_locations": sum(len(s) > 1 for s in station_sites.values()),
        "equipment_used_at_multiple_locations": sum(len(s) > 1 for s in equipment_sites.values()),
        "matched_stations_without_location_type": sorted(key for key, kind in location_types.items()
                                                         if not kind),
        "matched_images_without_location_type": sum(row["match_status"] == "matched"
                                                    and not row["usgs_location_type"]
                                                    for row in rows),
    }
    write_csv(data_dir / "cache" / "image_station_crosswalk.csv", LINK_FIELDS, rows)
    write_csv(data_dir / "station_crosswalk.csv", stations[0].keys(), stations)
    (data_dir / "join_summary.json").write_text(json.dumps(summary, indent=2) + "\n",
                                                encoding="utf-8")
    return summary


def find_image_link(data_dir, filename):
    """Return the verified fields for one example filename for the walkthrough."""
    path = data_dir / "cache" / "image_station_crosswalk.csv"
    with path.open(encoding="utf-8", newline="") as handle:
        matches = [row for row in csv.DictReader(handle)
                   if PurePosixPath(row["file_name"]).name == filename]
    if len(matches) != 1:
        raise ValueError(f"Expected one linked LILA record for {filename}, found {len(matches)}")
    return matches[0]


def annotations_by_image(document, image_ids, *, normalize=True):
    """Map LILA category IDs to text, retaining the labels of each frame."""
    categories = {row["id"]: row["name"] for row in document["categories"]}
    normalized = {key: value.strip().lower() for key, value in categories.items()}
    if not {"empty", "white-tailed deer"} <= set(normalized.values()):
        raise ValueError("The annotation source lacks the expected deer or empty category")
    if normalize:
        categories = normalized
    labels = defaultdict(set)
    for annotation in document["annotations"]:
        if annotation["image_id"] in image_ids:
            labels[annotation["image_id"]].add(categories[annotation["category_id"]])
    return labels


def sequence_label(frames, labels):
    per_frame = [labels.get(frame["id"], set()) for frame in frames]
    observed = set().union(*per_frame)
    if "white-tailed deer" in observed:
        return "deer"
    if observed - NON_SPECIFIC_LABELS:
        return "other_animal"
    if all(names == {"empty"} for names in per_frame):
        return "empty"
    return "unresolved"


def valid_frame_order(frames):
    numbers = [frame.get("frame_num") for frame in frames]
    return (all(type(number) is int for number in numbers)
            and sorted(numbers) == list(range(len(frames)))
            and all(frame.get("seq_num_frames") == len(frames) for frame in frames))


def grouped_sequences(images):
    """Group frames within a station; sequence IDs are supplied by LILA."""
    groups = defaultdict(list)
    for image in images:
        if image.get("seq_id"):
            groups[image["seq_id"]].append(image)
    return groups


def build_inventory(data_dir):
    check_source_provenance(data_dir)
    crosswalk = read_csv(data_dir / "station_crosswalk.csv")
    by_location = {row["lila_location_id"]: row for row in crosswalk}
    if (not crosswalk or len(by_location) != len(crosswalk)
            or len({row["usgs_station_ids"] for row in crosswalk}) != len(crosswalk)
            or any(row["station_count"] != "1" or row["station_shared"] != "False"
                   or row["image_records"] != row["matched_records"] for row in crosswalk)):
        raise ValueError("Inventory requires a complete one-to-one station crosswalk")

    document = load_lila(data_dir / "raw" / ANNOTATIONS)
    by_site = defaultdict(list)
    image_ids = set()
    for image in document["images"]:
        if image["dataset"] != DATASET:
            continue
        site = image["location"]
        if site not in by_location or image["id"] in image_ids:
            raise ValueError(f"Unexpected station or duplicate LILA image: {image['id']}")
        by_site[site].append(image)
        image_ids.add(image["id"])
    if set(by_site) != set(by_location):
        raise ValueError("Station crosswalk does not cover the same locations as LILA")

    labels = annotations_by_image(document, image_ids)
    rows = []
    sequence_sites = {}
    for site, images in sorted(by_site.items()):
        crosswalk_row = by_location[site]
        if len(images) != int(crosswalk_row["matched_records"]):
            raise ValueError(f"Image count differs from the station crosswalk for {site}")
        dates = []
        for image in images:
            try:
                dates.append(datetime.fromisoformat(image.get("datetime")).isoformat())
            except (ValueError, TypeError):
                pass
        groups = grouped_sequences(images)
        counts = Counter()
        for seq_id, frames in groups.items():
            if sequence_sites.setdefault(seq_id, site) != site:
                raise ValueError(f"Sequence spans multiple stations: {seq_id}")
            length = "single_frame" if len(frames) == 1 else "multi_frame"
            counts[length, sequence_label(frames, labels)] += 1
        row = {
            "usgs_station_id": crosswalk_row["usgs_station_ids"],
            "lila_location_id": site,
            "usgs_location_type": crosswalk_row["usgs_location_types"],
            "usgs_equipment_ids": crosswalk_row["usgs_equipment_ids"],
            "equipment_count": int(crosswalk_row["equipment_count"]),
            "images": len(images),
            "matched_records": int(crosswalk_row["matched_records"]),
            "deer_labeled_images": sum("white-tailed deer" in labels.get(i["id"], ()) for i in images),
            "images_without_annotations": sum(i["id"] not in labels for i in images),
            "images_without_sequence_id": sum(not i.get("seq_id") for i in images),
            "images_with_valid_timestamp": len(dates),
            "first_capture": min(dates, default=""),
            "last_capture": max(dates, default=""),
            "sequences": len(groups),
            "sequences_with_frame_metadata_issues": sum(not valid_frame_order(f)
                                                       for f in groups.values()),
        }
        for length in ("single_frame", "multi_frame"):
            row[f"{length}_sequences"] = sum(counts[length, label] for label in LABELS)
            for label in LABELS:
                row[f"{length}_{label}_sequences"] = counts[length, label]
        rows.append(row)

    write_csv(data_dir / "cameras.csv", rows[0].keys(), rows)
    return rows
