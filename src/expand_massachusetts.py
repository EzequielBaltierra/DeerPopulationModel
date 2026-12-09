"""Stage a larger Massachusetts sample without changing the release manifests.

AI assistance: OpenAI Codex implemented the staged sampling and verification.
"""

import argparse
from collections import Counter, defaultdict
import json
import os
from pathlib import Path
import random
import shutil

from .data import read_csv, write_csv
from .dataset import VERIFIED, verified_sequences
from .download import download_coverage, download_selection, image_path
from .sampling import (
    model_candidate_pools, sample_evaluation, sample_training, selection_rows, store_selection,
)
from .split import SEED

TRAIN = {"deer": 2000, "other_animal": 1000, "empty": 1000}
EVALUATION = {"validation": 1250, "test": 1500}
RESERVE = 18
REPORT = "model_download_report.csv"


def complete_ids(rows, report):
    statuses = {row["image_id"]: row["status"] for row in report}
    complete = defaultdict(lambda: True)
    for row in rows:
        complete[row["sequence_id"]] &= statuses.get(row["image_id"]) in VERIFIED
    return {sequence for sequence, valid in complete.items() if valid}


def plan(source, output):
    original = [row for row in read_csv(source / "sequences.csv") if row["purpose"] == "model"]
    images = [row for row in read_csv(source / "images.csv") if row["purpose"] == "model"]
    verified = complete_ids(images, read_csv(source / REPORT))
    keep = [row for row in original if row["sequence_id"] in verified]
    excluded = {row["sequence_id"] for row in original}
    provenance, sites, annotations, pools = model_candidate_pools(source, SEED)
    remaining = {site: [item for item in pools.get(site, ()) if item[1] not in excluded]
                 for stations in sites.values() for site in stations}
    train_counts = Counter(row["reference_sequence_label"] for row in keep if row["split"] == "train")
    split_counts = Counter(row["split"] for row in keep)
    rng = random.Random(SEED)
    additions = {"train": sample_training(
        remaining, sites["train"],
        {label: quota - train_counts[label] + RESERVE for label, quota in TRAIN.items()}, rng,
    )}
    for split, target in EVALUATION.items():
        additions[split] = sample_evaluation(
            remaining, sites[split], target - split_counts[split] + RESERVE, rng,
            include_each_station=False,
        )
    selected = [(split, "expansion", *item)
                for split, candidates in additions.items() for item in candidates]
    candidate_rows = selection_rows(source, "model", selected, annotations, provenance, SEED)
    rank = {item[3]: index for index, item in enumerate(selected)}
    candidate_rows.sort(key=lambda row: rank[row["sequence_id"]])
    output.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source / "station_split.csv", output / "station_split.csv")
    store_selection(output, keep + candidate_rows)
    print("Planned requested sequences (including reserves):", flush=True)
    print(dict(Counter(row["split"] for row in keep + candidate_rows)), flush=True)


def reuse_release_images(source, output):
    report = {row["image_id"]: row for row in read_csv(source / REPORT)}
    verified_sizes = {}
    for row in read_csv(output / "images.csv"):
        previous = report.get(row["image_id"])
        if not previous or previous["status"] not in VERIFIED:
            continue
        relative = Path(row["split"]) / image_path(row)
        original = source / "cache/model" / relative
        target = output / "cache/model" / relative
        size = int(previous["bytes"])
        if not original.is_file() or original.stat().st_size != size:
            continue
        if target.exists():
            if os.path.samefile(original, target):
                verified_sizes[row["image_id"]] = size
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.link(original, target)
        except OSError:
            staging = target.with_suffix(".partial")
            shutil.copyfile(original, staging)
            staging.replace(target)
        verified_sizes[row["image_id"]] = size
    print(f"Reused {len(verified_sizes):,} verified release frames.", flush=True)
    return verified_sizes


def finalize(output):
    audit = output / "import_audit"
    source = audit if (audit / "model_download_run.json").is_file() else output
    sequences = read_csv(source / "sequences.csv")
    images = read_csv(source / "images.csv")
    report = read_csv(source / REPORT)
    verified = complete_ids(images, report)
    groups = Counter()
    keep = []
    for row in sequences:
        if row["sequence_id"] not in verified:
            continue
        split = row["split"]
        label = row["reference_sequence_label"]
        key, target = (("train", label), TRAIN[label]) if split == "train" else ((split,), EVALUATION[split])
        if groups[key] < target:
            keep.append(row)
            groups[key] += 1
    if (any(groups[("train", label)] != target for label, target in TRAIN.items())
            or any(groups[(split,)] != target for split, target in EVALUATION.items())):
        raise ValueError(f"Verified candidates did not fill all quotas: {dict(groups)}")
    if source == output:
        audit.mkdir(exist_ok=True)
        for name in ("sequences.csv", "images.csv", REPORT, "model_download_summary.csv",
                     "model_download_run.json"):
            shutil.copyfile(output / name, audit / name)
    store_selection(output, keep)
    kept_ids = {row["sequence_id"] for row in keep}
    kept_report = [row for row in report if row["sequence_id"] in kept_ids]
    write_csv(output / REPORT, report[0].keys(), kept_report)
    coverage = download_coverage(
        read_csv(output / "images.csv"), {row["image_id"]: row for row in kept_report},
    )
    write_csv(output / "model_download_summary.csv", coverage[0].keys(), coverage)
    run_config = json.loads((audit / "model_download_run.json").read_text(encoding="utf-8"))
    run_config.update(
        images=len(kept_report), statuses=dict(Counter(row["status"] for row in kept_report)),
        total_bytes=sum(int(row["bytes"]) for row in kept_report),
        sequences=len(keep), complete_sequences=len(keep), coverage=coverage,
    )
    (output / "model_download_run.json").write_text(json.dumps(run_config, indent=2) + "\n",
                                                   encoding="utf-8")
    prepared = verified_sequences(output)
    summary = {
        split: {
            "sequences": len(items),
            "frames": sum(map(len, items)),
            "stations": len({item[0]["usgs_station_id"] for item in items}),
            "labels": dict(Counter(item[0]["reference_sequence_label"] for item in items)),
            "retained_release_sequences": sum(item[0]["selection_origin"] != "expansion" for item in items),
        }
        for split, items in prepared.items()
    }
    (output / "import_summary.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=Path("data"))
    parser.add_argument("--output", type=Path, default=Path("data/cache/ma_expansion_2028"))
    parser.add_argument("--workers", type=int, default=24)
    parser.add_argument("--plan-only", action="store_true")
    args = parser.parse_args()
    if args.output.resolve() == args.source.resolve():
        parser.error("Choose a separate output data directory")
    if not (args.output / "images.csv").exists():
        plan(args.source, args.output)
    if not args.plan_only and not (args.output / "import_summary.json").is_file():
        if not (args.output / "import_audit/model_download_run.json").is_file():
            verified_sizes = reuse_release_images(args.source, args.output)
            download_selection(args.output, "model", args.workers, verified_sizes=verified_sizes)
        finalize(args.output)
