"""Select trail-camera sequences and export their image requests.

AI assistance: OpenAI Codex implemented seeded pilot selection and manifest export.
"""

import json
import random
from collections import Counter, defaultdict, deque
from urllib.parse import quote

from .data import (annotations_by_image, check_source_provenance, grouped_sequences,
                   read_csv, sequence_label, valid_frame_order, write_csv)
from .sources import ANNOTATIONS, DATASET, load_lila

IMAGE_BASE = "https://storage.googleapis.com/public-datasets-lila/ammonitor-camera-traps/"
PILOT_LABELS = ("deer", "other_animal", "empty")
PILOT_MAX_FRAMES = 6
BASELINE_TRAIN = {"deer": 300, "other_animal": 150, "empty": 150}
BASELINE_EVAL = {"validation": 150, "test": 300}
EXPANDED_TRAIN = {"deer": 1200, "other_animal": 600, "empty": 600}
EXPANDED_EVAL = {"validation": 750, "test": 900}


def select_pilot(data_dir, seed):
    provenance = check_source_provenance(data_dir)
    assignments = read_csv(data_dir / "station_split.csv")
    training = {row["lila_location_id"]: row["usgs_station_id"] for row in assignments
                if row["split"] == "train"}
    if not training or any(int(row["seed"]) != seed for row in assignments):
        raise ValueError("The saved station split must use the pilot seed")
    document = load_lila(data_dir / "raw" / ANNOTATIONS)
    by_station = defaultdict(list)
    for image in document["images"]:
        if image["dataset"] == DATASET and image["location"] in training:
            by_station[training[image["location"]]].append(image)
    image_ids = {image["id"] for images in by_station.values() for image in images}
    original = annotations_by_image(document, image_ids, normalize=False)
    labels = {image_id: {name.strip().lower() for name in names}
              for image_id, names in original.items()}
    pools = defaultdict(lambda: defaultdict(list))
    for station, images in sorted(by_station.items()):
        for sequence_id, frames in sorted(grouped_sequences(images).items()):
            if len(frames) > PILOT_MAX_FRAMES or not valid_frame_order(frames):
                continue
            label = sequence_label(frames, labels)
            frames = sorted(frames, key=lambda frame: frame["frame_num"])
            pools[station][label, len(frames) > 1].append((sequence_id, label, frames))

    categories = [(label, multi) for label in PILOT_LABELS for multi in (False, True)]
    eligible = [station for station, groups in pools.items()
                if all(len(groups[key]) >= 2 for key in categories)
                and sum(len(groups["unresolved", multi]) for multi in (False, True)) >= 2]
    if len(eligible) < 3:
        raise ValueError("Fewer than three training stations meet the pilot coverage rules")

    rng = random.Random(seed)
    stations = sorted(rng.sample(sorted(eligible), 3))
    selected = []
    ambiguous = []
    for station in stations:
        for key in categories:
            selected.extend((station, *item) for item in rng.sample(pools[station][key], 2))
        for multi in (False, True):
            ambiguous.extend((station, *item) for item in pools[station]["unresolved", multi])
    selected.extend(rng.sample(ambiguous, 4))

    selections = [("train", "pilot", station, seq, label, frames)
                  for station, seq, label, frames in selected]
    sequences = selection_rows(data_dir, "pilot", selections, original, provenance, seed)
    store_selection(data_dir, sequences)
    return {"eligible_stations": len(eligible), "stations": stations,
            "sequences": len(sequences), "images": sum(r["source_sequence_frames"]
                                                       for r in sequences), "seed": seed}


def frame_subset(frames, purpose):
    if purpose == "pilot":
        return frames
    return [frames[i] for i in sorted({0, (len(frames) - 1) // 2, len(frames) - 1})]


def selection_rows(data_dir, purpose, selected, original, provenance, seed):
    selected_ids = {frame["id"] for *_, frames in selected for frame in frame_subset(frames, purpose)}
    metadata = {}
    for row in read_csv(data_dir / "cache" / "image_station_crosswalk.csv"):
        if row["image_id"] in selected_ids:
            metadata[row["image_id"]] = row
    if metadata.keys() != selected_ids or any(row["match_status"] != "matched"
                                              for row in metadata.values()):
        raise ValueError("A selected frame lacks a verified station link")

    hashes = {row["path"]: row["sha256"] for row in provenance["files"]}
    sequences = []
    for split, origin, station, sequence_id, label, frames in sorted(selected):
        frame_records = []
        for frame in frame_subset(frames, purpose):
            row = metadata[frame["id"]]
            if row["usgs_station_id"] != station:
                raise ValueError(f"Station mismatch for selected frame {frame['id']}")
            frame_records.append({
                "image_id": frame["id"], "file_name": frame["file_name"],
                "frame_index": frame["frame_num"], "captured_at": frame.get("datetime") or "",
                "usgs_equipment_id": row["usgs_equipment_id"],
                "source_frame_labels": sorted(original.get(frame["id"], ())),
                "source_url": IMAGE_BASE + quote(frame["file_name"], safe="/"),
            })
        sequences.append({
            "purpose": purpose, "split": split, "usgs_station_id": station,
            "lila_location_id": frames[0]["location"], "sequence_id": sequence_id,
            "reference_sequence_label": label, "source_sequence_frames": len(frames),
            "selected_frames_json": json.dumps(frame_records, separators=(",", ":")),
            "seed": seed, "annotations_sha256": hashes[f"raw/{ANNOTATIONS}"],
            "selection_origin": origin,
        })
    return sequences


def store_selection(data_dir, selection):
    """Write the sequence selection and derive one request per selected image."""
    source = data_dir / "sequences.csv"
    purpose = selection[0]["purpose"]
    previous = read_csv(source) if source.exists() else []
    sequences = [{**row, "selection_origin": row.get("selection_origin", row["purpose"])}
                 for row in previous if row["purpose"] != purpose] + selection
    images = []
    for row in sequences:
        fields = {key: value for key, value in row.items() if key != "selected_frames_json"}
        frames = json.loads(row["selected_frames_json"])
        for frame in frames:
            frame = dict(frame)
            frame["source_frame_labels_json"] = json.dumps(frame.pop("source_frame_labels"))
            images.append({**fields, "selected_frames": len(frames), **frame})
    write_csv(source, sequences[0].keys(), sequences)
    write_csv(data_dir / "images.csv", images[0].keys(), images)


def sample_training(pools, sites, quotas, rng):
    selected = []
    for label, quota in quotas.items():
        active = deque()
        for station in rng.sample(sites, len(sites)):
            candidates = [item for item in pools[station] if item[2] == label]
            if candidates:
                active.append(deque(rng.sample(candidates, len(candidates))))
        for _ in range(quota):
            if not active:
                raise ValueError(f"Insufficient training sequences for {label}")
            station = active.popleft()
            selected.append(station.popleft())
            if station:
                active.append(station)
    return selected


def sample_evaluation(pools, sites, quota, rng, *, include_each_station):
    selected, remainder = [], []
    for station in sites:
        eligible = [row for row in pools[station] if len(row[3]) > 1]
        if include_each_station:
            if not eligible:
                raise ValueError(f"No labeled multi-frame sequence at {station}")
            selected.append(eligible.pop(rng.randrange(len(eligible))))
        remainder.extend(eligible)
    return selected + rng.sample(remainder, quota - len(selected))


def model_candidate_pools(data_dir, seed):
    """Return resolved Massachusetts sequences grouped by eligible station."""
    provenance = check_source_provenance(data_dir)
    assignments = read_csv(data_dir / "station_split.csv")
    if not assignments or any(int(row["seed"]) != seed for row in assignments):
        raise ValueError("The station split must use the model sampling seed")
    by_location = {row["lila_location_id"]: row["usgs_station_id"] for row in assignments}
    sites = {split: sorted(row["usgs_station_id"] for row in assignments if row["split"] == split)
             for split in ("train", "validation", "test")}
    document = load_lila(data_dir / "raw" / ANNOTATIONS)
    by_station = defaultdict(list)
    for image in document["images"]:
        if image["dataset"] == DATASET:
            by_station[by_location[image["location"]]].append(image)
    ids = {image["id"] for images in by_station.values() for image in images}
    original = annotations_by_image(document, ids, normalize=False)
    labels = {image_id: {name.strip().lower() for name in names}
              for image_id, names in original.items()}
    pools = defaultdict(list)
    for station, images in sorted(by_station.items()):
        for seq_id, frames in sorted(grouped_sequences(images).items()):
            if not valid_frame_order(frames):
                raise ValueError(f"Inconsistent frame metadata in {seq_id}")
            label = sequence_label(frames, labels)
            if label in PILOT_LABELS:
                frames.sort(key=lambda frame: frame["frame_num"])
                pools[station].append((station, seq_id, label, frames))
    return provenance, sites, original, pools


def select_model(data_dir, seed, reference=None):
    provenance, sites, original, pools = model_candidate_pools(data_dir, seed)
    # Reproduce the original RNG order before taking any additional samples.
    rng = random.Random(seed)
    baseline = {"train": sample_training(pools, sites["train"], BASELINE_TRAIN, rng)}
    for split, quota in BASELINE_EVAL.items():
        baseline[split] = sample_evaluation(pools, sites[split], quota, rng,
                                            include_each_station=True)
    if reference is not None:
        prior = read_csv(reference)
        observed = {(split, seq, frame["id"]) for split, selections in baseline.items()
                    for _, seq, _, frames in selections for frame in frame_subset(frames, "model")}
        expected = {(row["split"], row["sequence_id"], row["image_id"]) for row in prior}
        if len(prior) != len(observed) or expected != observed:
            raise ValueError("The original selection did not reproduce exactly")

    selected_ids = {item[1] for seqs in baseline.values() for item in seqs}
    remaining = {station: [item for item in seqs if item[1] not in selected_ids]
                 for station, seqs in pools.items()}
    extra_quotas = {label: count - BASELINE_TRAIN[label] for label, count in EXPANDED_TRAIN.items()}
    rng = random.Random(seed)
    additions = {"train": sample_training(remaining, sites["train"], extra_quotas, rng)}
    for split, quota in EXPANDED_EVAL.items():
        additions[split] = sample_evaluation(remaining, sites[split], quota - BASELINE_EVAL[split],
                                              rng, include_each_station=False)
    chosen = [(split, origin, *item)
              for origin, groups in (("original", baseline), ("added", additions))
              for split, entries in groups.items() for item in entries]
    if len({item[3] for item in chosen}) != len(chosen):
        raise ValueError("Model selection contains duplicate sequence IDs")
    sequences = selection_rows(data_dir, "model", chosen, original, provenance, seed)
    store_selection(data_dir, sequences)
    summary = []
    for split in sites:
        rows = [row for row in sequences if row["split"] == split]
        counts = Counter(row["reference_sequence_label"] for row in rows)
        summary.append({
            "split": split, "stations": len({row["usgs_station_id"] for row in rows}),
            "sequences": len(rows), "original_sequences": len(baseline[split]),
            "added_sequences": len(additions[split]),
            **{name: counts[name] for name in PILOT_LABELS},
            "multi_frame_sequences": sum(row["source_sequence_frames"] > 1 for row in rows),
            "images": sum(len(json.loads(row["selected_frames_json"])) for row in rows),
        })
    write_csv(data_dir / "model_sample_summary.csv", summary[0].keys(), summary)
    return summary
