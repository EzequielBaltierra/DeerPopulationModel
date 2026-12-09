"""Compare geographic training diversity at a fixed sample size.

AI assistance: OpenAI Codex implemented the sampling and comparison.
"""

import argparse
from collections import Counter, defaultdict
from copy import deepcopy
from hashlib import file_digest
import json
from pathlib import Path, PurePosixPath
import random
from urllib.parse import quote

from .data import annotations_by_image, grouped_sequences, read_csv, sequence_label, valid_frame_order, write_csv
from .download import download_selection
from .sampling import IMAGE_BASE, frame_subset, sample_training
from .sources import ANNOTATIONS, DATASET, load_lila
from .split import SEED

NH = "nh-fish-game-vol1"
VT = "usda-green-mountain-nf-vol1"
NH_QUOTAS = {"deer": 500, "other_animal": 250, "empty": 250}
OK = {"downloaded", "cached", "reused_pilot"}


def stage_nh(archive, output, workers):
    """Select across NH locations, then verify and retain complete bursts."""
    manifest = output / "images.csv"
    if not manifest.exists():
        source = load_lila(archive)
        held = {PurePosixPath(img["file_name"]).name.casefold()
                for img in source["images"] if img["dataset"] in {DATASET, VT}}
        images = [img for img in source["images"] if img["dataset"] == NH]
        labels = annotations_by_image(source, {img["id"] for img in images})
        pools = defaultdict(list)
        for seq, frames in sorted(grouped_sequences(images).items()):
            if not valid_frame_order(frames) or len({img["location"] for img in frames}) != 1:
                continue
            label = sequence_label(frames, labels)
            if label not in NH_QUOTAS:
                continue
            chosen = frame_subset(sorted(frames, key=lambda img: img["frame_num"]), "model")
            if any(PurePosixPath(img["file_name"]).name.casefold() in held for img in chosen):
                continue
            location = frames[0]["location"]
            pools[location].append((location, seq, label, len(frames), chosen))
        counts = Counter(item[2] for candidates in pools.values() for item in candidates)
        print(f"Eligible NH sequences across {len(pools)} locations: {dict(counts)}", flush=True)
        selected = sample_training(pools, sorted(pools),
                                   {k: v + 30 for k, v in NH_QUOTAS.items()}, random.Random(SEED))
        rows = []
        for location, seq, label, length, frames in selected:
            for img in frames:
                name = img["file_name"]
                rows.append({
                    "purpose": "external", "split": "train", "seed": SEED,
                    "lila_location_id": location, "sequence_id": seq,
                    "reference_sequence_label": label, "source_sequence_frames": length,
                    "image_id": img["id"], "frame_index": img["frame_num"], "file_name": name,
                    "source_url": IMAGE_BASE + quote(name, safe="/"),
                })
        write_csv(manifest, rows[0].keys(), rows)

    report_path = output / "external_download_report.csv"
    if not report_path.exists() or not (output / "selected_images.csv").exists():
        download_selection(output, "external", workers=workers, dataset=NH)
    report = {row["image_id"]: row for row in read_csv(report_path)}
    by_sequence = defaultdict(list)
    for row in read_csv(manifest):
        by_sequence[row["sequence_id"]].append(row)
    counts = Counter()
    accepted = []
    for burst in by_sequence.values():
        label = burst[0]["reference_sequence_label"]
        if counts[label] < NH_QUOTAS[label] and all(report[r["image_id"]]["status"] in OK for r in burst):
            accepted.extend(burst)
            counts[label] += 1
    if counts != NH_QUOTAS:
        raise ValueError(f"Verified NH sequences did not fill quotas: {dict(counts)}")
    write_csv(output / "selected_images.csv", accepted[0].keys(), accepted)
    print(f"Verified NH sequences: {dict(counts)}, {len(accepted):,} frames", flush=True)


def sha256(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def external_groups(root, manifest, dataset, split):
    from .download import image_path

    report = {r["image_id"]: r for r in read_csv(root / "external_download_report.csv")}
    bursts = defaultdict(list)
    for row in read_csv(manifest):
        recorded = report[row["image_id"]]
        path = root / "cache/external" / split / image_path(row, dataset=dataset)
        if (row["split"] != split or recorded["status"] not in OK
                or any(row[key] != recorded[key] for key in ("sequence_id", "file_name", "frame_index"))
                or path.stat().st_size != int(recorded["bytes"])):
            raise ValueError(f"External manifest and file differ: {path}")
        bursts[row["sequence_id"]].append({
            **row, "frame_index": int(row["frame_index"]), "path": path,
            "usgs_station_id": "", "usgs_equipment_id": "",
            "target": int(row["reference_sequence_label"] == "deer"),
        })
    return [sorted(rows, key=lambda r: r["frame_index"]) for rows in bursts.values()]


def ma_subset(groups):
    """Retain 75% of each class while rotating through Massachusetts stations."""
    pools = defaultdict(list)
    for index, burst in enumerate(groups):
        row = burst[0]
        station = row["usgs_station_id"]
        pools[station].append((station, row["sequence_id"], row["reference_sequence_label"], index))
    quotas = {name: 3 * count for name, count in NH_QUOTAS.items()}
    return sorted(row[3] for row in sample_training(pools, sorted(pools), quotas, random.Random(SEED)))


def operating_points(scores, targets):
    """Select thresholds by F1 and F2 using Massachusetts validation."""
    from .metrics import binary_metrics, select_threshold

    rows = [with_f2(binary_metrics(scores, targets, cutoff))
            for cutoff in sorted(set(scores.tolist()) | {0.0, 1.0})]
    return {
        "f1": with_f2(select_threshold(scores, targets)),
        "f2": max(rows, key=lambda r: (r["f2"], r["precision"], -r["fp"])),
    }


def with_f2(row):
    den = 5 * row["tp"] + 4 * row["fn"] + row["fp"]
    return {**row, "f2": 5 * row["tp"] / den if den else 0.0}


def compare(data, nh_data, output):
    import torch
    from torch import nn

    from .activations import activation_key
    from .dataset import verified_sequences
    from .metrics import average_precision, binary_metrics
    from .model import DeerClassifier, image_transform
    from .train_sequence import MaxLogitHead, sequence_embeddings
    from .tune_sequence import fit, load_inputs, validation_scores

    run = Path("models/final_2028")
    config = json.loads((run / "run_config.json").read_text())
    control = torch.load(run / "checkpoint.pt", map_location="cpu", weights_only=True)
    groups = verified_sequences(data)
    hashes, initial, ma_train, validation, _ = load_inputs(data, groups=groups)
    if len(groups["train"]) != 4000 or hashes != control["inputs_sha256"]:
        raise ValueError("Massachusetts control checkpoint and input sample differ")
    batch_size = config["batch_size"]
    epochs = config["epoch_limit"]
    rate = control["learning_rate"]
    weight_decay = config["weight_decay"]
    network = DeerClassifier()
    transform = image_transform()

    def features(root, manifest, dataset, split):
        items = external_groups(root, manifest, dataset, split)
        key = activation_key({"manifest": sha256(manifest)}, batch_size=batch_size,
                             threads=config["threads"], seed=SEED)
        tensors = sequence_embeddings(
            network, items, transform, batch_size, root / "cache/features" / key, split,
            image_workers=4,
        )
        return items, tensors

    nh_manifest = nh_data / "selected_images.csv"
    nh_groups, nh_train = features(nh_data, nh_manifest, NH, "train")
    nh_split_counts = Counter(burst[0]["reference_sequence_label"] for burst in nh_groups)
    if nh_split_counts != NH_QUOTAS:
        raise ValueError(f"NH quotas differ: {nh_split_counts}")
    keep = ma_subset(groups["train"])
    joined = tuple(torch.cat((ma[keep], nh)) for ma, nh in zip(ma_train, nh_train, strict=True))
    if len(joined[-1]) != 4000 or int(joined[-1].sum()) != 2000:
        raise ValueError("Mixed training has unexpected size or class balance")

    output.mkdir(parents=True, exist_ok=True)
    state_path = output / "checkpoint.pt"
    names = ("4000 MA", "3000 MA + 1000 NH")
    model = MaxLogitHead(nn.Linear(initial["weight"].shape[1], 1))
    manifest_hash = sha256(nh_manifest)
    if state_path.is_file():
        mixed = torch.load(state_path, map_location="cpu", weights_only=True)
        if mixed["inputs_sha256"] != hashes or mixed["nh_manifest_sha256"] != manifest_hash:
            raise ValueError("Cached mixed model uses different training data")
    else:
        model.head.load_state_dict(initial)
        best, history, elapsed = fit(
            model, joined, validation, name=names[1], learning_rate=rate, seed=SEED,
            batch_size=batch_size, epochs=epochs, weight_decay=weight_decay,
        )
        mixed = {**control, "run": names[1], "head": deepcopy(model.head.state_dict()),
                 "threshold": best["f1_threshold"], "selected_epoch": best["epoch"],
                 "validation_metrics": best, "nh_manifest_sha256": manifest_hash}
        write_csv(output / "validation_history.csv", history[0].keys(), history)
        torch.save(mixed, state_path)
        print(f"Mixed head fit and validation took {elapsed:.1f} seconds", flush=True)

    vt = data / "vermont"
    vt_manifest = vt / "images.csv"
    vt_groups, vt_features = features(vt, vt_manifest, VT, "test")
    if len(vt_groups) != 897 or int(vt_features[-1].sum()) != 138:
        raise ValueError("Vermont holdout differs from the earlier evaluation")

    metrics_rows, predictions = [], []
    if all(torch.equal(control["head"][key], mixed["head"][key]) for key in control["head"]):
        raise ValueError("The mixed checkpoint unexpectedly contains the control weights")
    for name, state in zip(names, (control, mixed), strict=True):
        model.head.load_state_dict(state["head"])
        val_scores, val_targets = validation_scores(model, validation, batch_size)
        vt_scores, vt_targets = validation_scores(model, vt_features, batch_size)
        validation_aps = average_precision(val_scores, val_targets)
        test_aps = average_precision(vt_scores, vt_targets)
        selected = operating_points(val_scores, val_targets)
        if abs(selected["f1"]["f1"] - state["validation_metrics"]["f1"]) > 1e-8:
            raise ValueError(f"{name} no longer reproduces its selected validation F1")
        for objective, decision in selected.items():
            threshold = decision["threshold"]
            for split, row, ap in (
                ("MA validation", decision, validation_aps),
                ("Vermont external test", with_f2(binary_metrics(vt_scores, vt_targets, threshold)), test_aps),
            ):
                metrics_rows.append({"model": name, "split": split, "selection": objective,
                                     "epoch": state["selected_epoch"], **row, "average_precision": ap})
        predictions.extend({"model": name, "sequence_id": burst[0]["sequence_id"],
                            "location_id": burst[0]["lila_location_id"], "score": float(score),
                            "target": burst[0]["target"]}
                           for burst, score in zip(vt_groups, vt_scores, strict=True))

    write_csv(output / "comparison.csv", metrics_rows[0].keys(), metrics_rows)
    write_csv(output / "vermont_predictions.csv", predictions[0].keys(), predictions)
    write_csv(output / "ma_training_subset.csv", ["sequence_id", "location_id", "label"], [
        {"sequence_id": groups["train"][i][0]["sequence_id"],
         "location_id": groups["train"][i][0]["lila_location_id"],
         "label": groups["train"][i][0]["reference_sequence_label"]} for i in keep
    ])
    nh_rows = read_csv(nh_manifest)
    write_csv(output / "nh_training_frames.csv", nh_rows[0].keys(), nh_rows)
    (output / "run_config.json").write_text(json.dumps({
        "seed": SEED, "learning_rate": rate, "batch_size": batch_size, "epoch_budget": epochs,
        "weight_decay": weight_decay, "controls": "class quotas, split, model, seed, optimizer, epoch budget",
        "ma_inputs_sha256": hashes, "nh_manifest_sha256": manifest_hash,
        "vermont_manifest_sha256": sha256(vt_manifest),
        "control_checkpoint_sha256": sha256(run / "checkpoint.pt"),
        "mixed_checkpoint_sha256": sha256(state_path),
        "control_ma_sequences": len(groups["train"]), "control_ma_frames": sum(map(len, groups["train"])),
        "mixed_ma_sequences": len(keep), "mixed_ma_frames": sum(len(groups["train"][i]) for i in keep),
        "nh_sequences": len(nh_groups), "nh_frames": sum(map(len, nh_groups)),
        "nh_locations": len({burst[0]["lila_location_id"] for burst in nh_groups}),
    }, indent=2) + "\n", encoding="utf-8")
    for row in metrics_rows:
        print(f"{row['model']} | {row['split']} | {row['selection']} | "
              f"TP={row['tp']} FP={row['fp']} FN={row['fn']} F1={row['f1']:.4f} "
              f"AP={row['average_precision']:.4f}", flush=True)


def plot_comparison(output):
    """Show ranking and the cost of the recall-weighted decision on Vermont."""
    from itertools import groupby

    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    rows = read_csv(output / "comparison.csv")
    predictions = read_csv(output / "vermont_predictions.csv")
    test = [row for row in rows if row["split"] == "Vermont external test" and row["selection"] == "f2"]
    figure, (curve, errors) = plt.subplots(1, 2, figsize=(10, 4), layout="constrained")
    for color, row in zip(("#365c4d", "#b45025"), test, strict=True):
        model_rows = sorted((r for r in predictions if r["model"] == row["model"]),
                            key=lambda r: float(r["score"]), reverse=True)
        positives = sum(int(r["target"]) for r in model_rows)
        count = hits = 0
        recall, precision = [0.0], [1.0]
        for _, tied in groupby(model_rows, key=lambda r: r["score"]):
            batch = list(tied)
            count += len(batch)
            hits += sum(int(r["target"]) for r in batch)
            recall.append(hits / positives)
            precision.append(hits / count)
        ap = float(row["average_precision"])
        curve.step(recall, precision, where="pre", color=color, label=f"{row['model']} (AP {ap:.3f})")
        curve.scatter(float(row["recall"]), float(row["precision"]), color=color)
    curve.set(title="Vermont precision–recall", xlabel="Deer recall", ylabel="Deer precision",
              xlim=(0, 1), ylim=(0, 1.03))
    curve.legend(loc="upper right")
    for i, key in enumerate(("fn", "fp")):
        values = [int(row[key]) for row in test]
        bars = errors.bar([i - 0.18, i + 0.18], values, width=0.32, color=["#365c4d", "#b45025"])
        errors.bar_label(bars, padding=3)
    errors.set(title="Errors at validation-selected F2 cutoff", ylabel="Vermont sequences",
               xticks=[0, 1], xticklabels=["Missed deer", "False alarms"],
               ylim=(0, 1.18 * max(int(row[key]) for row in test for key in ("fn", "fp"))))
    errors.legend(bars, [row["model"] for row in test])
    figure.savefig(output / "vermont_comparison.png", dpi=160)
    plt.close(figure)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stage", action="store_true", help="download and verify the NH sample")
    parser.add_argument("--workers", type=int, default=24)
    parser.add_argument("--data", type=Path, default=Path("data/cache/ma_expansion_2028"))
    parser.add_argument("--nh-data", type=Path, default=Path("data/cache/nh_training_2028"))
    parser.add_argument("--output", type=Path, default=Path("models/ma_nh_2028"))
    args = parser.parse_args()
    if args.stage:
        stage_nh(Path("data/raw") / ANNOTATIONS, args.nh_data, args.workers)
    else:
        compare(args.data, args.nh_data, args.output)
        plot_comparison(args.output)


if __name__ == "__main__":
    main()


