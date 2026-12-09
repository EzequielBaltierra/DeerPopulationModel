"""Assign whole USGS stations using the seed-2028 coverage procedure.

AI assistance: OpenAI Codex adapted and verified the prototype split algorithm.
"""

import json
import random
from collections import Counter

from .data import LABELS, read_csv, write_csv

SEED = 2028
SIZES = {"train": 52, "validation": 11, "test": 11}
CANDIDATES = 1500
HISTORICAL_PILOT = {"0435b", "MA0391", "MA0393"}
COVERAGE_FIELDS = tuple(f"{length}_{label}_sequences"
                        for length in ("single_frame", "multi_frame")
                        for label in LABELS if label != "unresolved")


def choose_split(inventory, keep_in_train, seed):
    sites = sorted(inventory)
    if (len(sites) != sum(SIZES.values()) or not keep_in_train <= set(sites)
            or len(keep_in_train) > SIZES["train"]):
        raise ValueError("Unexpected station count or unknown required training station")
    movable = [site for site in sites if site not in keep_in_train]
    coverage = {site: tuple(int(inventory[site][field]) for field in COVERAGE_FIELDS)
                for site in sites}
    totals = tuple(sum(column) for column in zip(*coverage.values()))
    if any(total == 0 for total in totals):
        raise ValueError("The inventory is missing a required sequence category")
    rng = random.Random(seed)
    best = None
    eligible = 0
    for candidate in range(1, CANDIDATES + 1):
        order = rng.sample(movable, len(movable))
        val_count = SIZES["validation"]
        test_end = val_count + SIZES["test"]
        splits = {
            "train": sorted(keep_in_train | set(order[test_end:])),
            "validation": sorted(order[:val_count]),
            "test": sorted(order[val_count:test_end]),
        }
        score = 0
        for members in splits.values():
            counts = tuple(sum(column) for column in zip(*(coverage[site] for site in members)))
            if any(count == 0 for count in counts):
                score = float("inf")
                break
            target = len(members) / len(sites)
            score += sum((count / total - target) ** 2 for count, total in zip(counts, totals))
        if score != float("inf"):
            eligible += 1
            if best is None or score < best[0]:
                best = score, candidate, splits
    if best is None:
        raise ValueError("No candidate has coverage in every required category")
    score, candidate, splits = best
    return splits, {"candidate": candidate, "coverage_error": score, "eligible": eligible}


def build_split(data_dir, seed=SEED, reference=None):
    rows = read_csv(data_dir / "cameras.csv")
    inventory = {row["usgs_station_id"]: row for row in rows}
    if len(inventory) != len(rows):
        raise ValueError("The camera inventory contains duplicate station IDs")
    no_bursts = {site for site, row in inventory.items()
                 if not any(int(row[f"multi_frame_{label}_sequences"])
                            for label in LABELS if label != "unresolved")}
    splits, selected = choose_split(inventory, HISTORICAL_PILOT | no_bursts, seed)
    assignments = [{
        "split": name, "usgs_station_id": site,
        "lila_location_id": inventory[site]["lila_location_id"],
        "pilot_station": site in HISTORICAL_PILOT,
        "has_labeled_multi_frame_sequences": site not in no_bursts,
        **{field: inventory[site][field] for field in COVERAGE_FIELDS},
        "seed": seed,
    } for name, members in splits.items() for site in members]
    assert Counter(row["split"] for row in assignments) == SIZES
    if reference is not None:
        original = read_csv(reference)
        keys = ("usgs_station_id", "lila_location_id", "split", "seed")
        if (len(original) != len(assignments)
                or {tuple(r[k] for k in keys) for r in original}
                != {tuple(str(r[k]) for k in keys) for r in assignments}):
            raise ValueError("Regenerated station split differs from the working reference")
    summary = {
        "seed": seed, "candidates": CANDIDATES, **selected,
        "matched_working_reference": reference is not None,
        "historical_pilot_stations": sorted(HISTORICAL_PILOT),
        "stations_without_labeled_multi_frame": sorted(no_bursts),
        "coverage": {
            name: {"stations": len(members), **{
                field: sum(int(inventory[site][field]) for site in members)
                for field in COVERAGE_FIELDS
            }} for name, members in splits.items()
        },
    }
    write_csv(data_dir / "station_split.csv", assignments[0].keys(), assignments)
    (data_dir / "split_summary.json").write_text(json.dumps(summary, indent=2) + "\n",
                                                encoding="utf-8")
    return summary
