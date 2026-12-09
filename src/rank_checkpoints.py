"""Rank saved deer checkpoints on shared Massachusetts and Vermont bursts.

AI assistance: OpenAI Codex reused the verified pre-final-block features
and implemented the shared-cohort evaluation and provenance export.
"""

import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path

import torch
from torch import nn

from .activations import activation_key, model_activation_cache
from .compare_regions import operating_points, sha256, with_f2
from .data import read_csv, write_csv
from .metrics import average_precision, binary_metrics
from .model import DeerClassifier
from .split import SEED
from .tune_sequence import BATCH_SIZE, THREADS

ARCHIVE = Path(".local-archive/models")
CANDIDATES = [
    ("Early frozen CNN", ARCHIVE / "first_frame_2028/frozen.pt"),
    ("Early fine-tuned CNN", ARCHIVE / "first_frame_2028/fine_tuned.pt"),
    ("Early burst-trained head", ARCHIVE / "sequence_2028/frozen_sequence.pt"),
    ("Burst-trained LR 0.001", ARCHIVE / "sequence_lr_tuning_2028_final/checkpoints/frozen_sequence_lr_0p001.pt"),
    ("Burst-trained LR 0.003", ARCHIVE / "sequence_lr_tuning_2028_final/checkpoints/frozen_sequence_lr_0p003.pt"),
    ("Web release (LR 0.010)", Path("models/release/checkpoint.pt")),
    ("Burst-trained LR 0.010 archive", ARCHIVE / "sequence_lr_tuning_2028_final/checkpoints/frozen_sequence_lr_0p010.pt"),
    ("Frozen head control", ARCHIVE / "final_block_comparison_2028/frozen_head_control.pt"),
    ("Matched final-block fine-tune", ARCHIVE / "final_block_comparison_2028/final_block_fine_tuned.pt"),
    ("Consolidation rerun", ARCHIVE / "consolidation_first_pass/checkpoint.pt"),
    ("Expanded 4,000 MA", Path("models/final_2028/checkpoint.pt")),
    ("Mixed 3,000 MA + 1,000 NH", Path("models/ma_nh_2028/checkpoint.pt")),
]


def feature_cohort(manifest, split, sources):
    bursts = defaultdict(list)
    for row in read_csv(manifest):
        if row["split"] == split:
            bursts[row["sequence_id"]].append(row)
    groups = [sorted(group, key=lambda row: int(row["frame_index"]))
              for _, group in sorted(bursts.items())]
    flat = [row["image_id"] for group in groups for row in group]
    positions = {key: i for i, key in enumerate(flat)}
    if len(positions) != len(flat):
        raise ValueError(f"Duplicate image IDs in {manifest}")
    seen = set()
    activation = None
    for source in sources:
        paths = sorted(source.glob("*.pt"))
        if not paths:
            raise FileNotFoundError(f"Missing feature cache at {source}")
        for path in paths:
            unit = torch.load(path, weights_only=True, map_location="cpu")
            if activation is None:
                activation = unit["features"].new_empty(len(flat), *unit["features"].shape[1:])
            keep = [(i, key) for i, key in enumerate(unit["ids"]) if key in positions]
            indices = [positions[key] for _, key in keep]
            keys = {key for _, key in keep}
            if seen & keys:
                raise ValueError(f"Duplicate cached frames at {path}")
            seen.update(keys)
            activation[indices] = unit["features"][[i for i, _ in keep]]
    if seen != set(positions):
        raise ValueError(f"Cache coverage differs in {split}: {len(seen)}/{len(positions)}")
    return indexed_cohort(activation, groups)


def indexed_cohort(activation, groups):
    sequence = torch.tensor([index for index, group in enumerate(groups) for _ in group])
    start = torch.tensor([0, *torch.tensor([len(g) for g in groups]).cumsum(0).tolist()[:-1]])
    target = torch.tensor([int(group[0]["reference_sequence_label"] == "deer") for group in groups])
    original = torch.tensor([group[0].get("selection_origin") != "expansion" for group in groups])
    return activation, sequence, start, target, original


def score(network, cohort):
    activation, sequence, start, target, _ = cohort
    with torch.inference_mode():
        logits = torch.cat([network.head(network.features[-1](batch).mean(dim=(-2, -1))).flatten()
                            for batch in activation.split(BATCH_SIZE)])
        frame = logits.sigmoid()
        maximum = frame.new_full(target.shape, -torch.inf).scatter_reduce_(
            0, sequence, frame, reduce="amax", include_self=True)
    return {"max": maximum, "first": frame[start]}


def load_weights(network, checkpoint):
    weights = torch.load(checkpoint, weights_only=True, map_location="cpu")
    if "head" in weights:
        network.head.load_state_dict(weights["head"])
    else:
        nn.Sequential(network.features[-1], nn.AdaptiveAvgPool2d(1),
                      nn.Flatten(1), network.head).load_state_dict(weights["final_block_and_head"])
    state = list(network.features[-1].state_dict().values()) + list(network.head.state_dict().values())
    signature = hashlib.sha256(b"".join(tensor.detach().numpy().tobytes() for tensor in state)).hexdigest()
    return signature


def wider_crop_cohorts(ma, vt, ma_cache, vt_cache):
    from .activations import cache_activations, cached_release_frames
    from .compare_regions import VT, external_groups
    from .dataset import FrameDataset, verified_sequences
    from .model import image_transform

    crop_name = "trim_and_pad_v1"
    transform = image_transform(crop_name)
    groups = verified_sequences(ma)
    external = sorted(external_groups(vt, vt / "images.csv", VT, "test"),
                      key=lambda group: group[0]["sequence_id"])
    release_data = Path("data")
    release_cache = model_activation_cache(release_data, batch_size=BATCH_SIZE, threads=THREADS, seed=SEED)
    reuse = cached_release_frames(release_cache / crop_name, release_data, groups["validation"], "validation")
    backbone = DeerClassifier().features[:-1]
    results = []
    for label, group, cache, reused in (
        ("Wider crop MA validation", groups["validation"], ma_cache / crop_name / "validation_common", reuse),
        ("Wider crop MA test", groups["test"], ma_cache / crop_name / "test_common", None),
        ("Wider crop Vermont", external, vt_cache / crop_name / "test_common", None),
    ):
        maps, _ = cache_activations(backbone, FrameDataset(group, transform), BATCH_SIZE, label, cache,
                                    image_workers=3, reuse=reused)
        results.append(indexed_cohort(maps, group))
    return results


def evaluate_candidate(label, network, val, test, external):
    validation_scores = score(network, val)
    classification = score(network, test)
    vermont = score(network, external)
    for method in ("max", "first"):
        chosen = operating_points(validation_scores[method], val[3])
        for subset_name, values, targets in (
            ("MA validation", validation_scores[method], val[3]),
            ("MA shared 899", classification[method][test[4]], test[3][test[4]]),
            ("MA expanded 1500", classification[method], test[3]),
            ("VT external 897", vermont[method], external[3]),
        ):
            ap = average_precision(values, targets)
            for policy, point in chosen.items():
                yield {"model": label, "aggregation": method, "cohort": subset_name,
                       "sequences": len(targets), "cutoff_selection": policy, "average_precision": ap,
                       **with_f2(binary_metrics(values, targets, point["threshold"]))}


def score_submission(checkpoint, ma):
    """Apply the saved submission cutoff on the shared MA and Vermont bursts."""
    from .activations import cache_activations
    from .compare_regions import VT, external_groups
    from .dataset import FrameDataset, verified_sequences
    from .model import image_transform

    vt = ma / "vermont"
    vt_key = activation_key({"manifest": sha256(vt / "images.csv")},
                            batch_size=BATCH_SIZE, threads=THREADS, seed=SEED)
    vt_cache = vt / "cache/features" / vt_key
    ma_cache = model_activation_cache(ma, batch_size=BATCH_SIZE, threads=THREADS, seed=SEED)
    network = DeerClassifier()
    load_weights(network, checkpoint)
    state = torch.load(checkpoint, weights_only=True, map_location="cpu")
    cutoff = state["threshold"]
    ma_source = ma_cache / "test_all"
    if not any(ma_source.glob("*.pt")):
        groups = verified_sequences(ma)["test"]
        cache_activations(
            network.features[:-1], FrameDataset(groups, image_transform()),
            BATCH_SIZE, "submission Massachusetts", ma_source, image_workers=4,
        )
    ma_test = feature_cohort(ma / "images.csv", "test", [ma_source])
    vt_sources = [vt_cache / "test", vt_cache / "test_additional"]
    if not all(any(path.glob("*.pt")) for path in vt_sources):
        groups = external_groups(vt, vt / "images.csv", VT, "test")
        cache = vt_cache / "test_all"
        cache_activations(
            network.features[:-1], FrameDataset(groups, image_transform()),
            BATCH_SIZE, "submission Vermont", cache, image_workers=4,
        )
        vt_sources = [cache]
    vt_test = feature_cohort(vt / "images.csv", "test", vt_sources)
    rows = []
    for label, cohort, mask in (
        ("MA shared 899", ma_test, ma_test[4]),
        ("VT external 897", vt_test, slice(None)),
    ):
        scores, labels = score(network, cohort)["max"][mask], cohort[3][mask]
        rows.append({"cohort": label, "sequences": len(labels),
                     "average_precision": average_precision(scores, labels),
                     **binary_metrics(scores, labels, cutoff)})
    return rows


def run(output, include_crop=False):
    torch.set_num_threads(THREADS)
    torch.use_deterministic_algorithms(True)
    ma = Path("data/cache/ma_expansion_2028")
    vt = ma / "vermont"
    ma_cache = model_activation_cache(ma, batch_size=BATCH_SIZE, threads=THREADS, seed=SEED)
    vt_key = activation_key({"manifest": sha256(vt / "images.csv")},
                            batch_size=BATCH_SIZE, threads=THREADS, seed=SEED)
    vt_cache = vt / "cache/features" / vt_key
    print("Loading verified feature caches once.", flush=True)
    val = feature_cohort(ma / "images.csv", "validation", [ma_cache / "validation", ma_cache / "validation_additional"])
    test = feature_cohort(ma / "images.csv", "test", [ma_cache / "test_all"])
    external = feature_cohort(vt / "images.csv", "test", [vt_cache / "test", vt_cache / "test_additional"])
    if (len(val[3]), len(test[3]), int(test[4].sum()), len(external[3])) != (1250, 1500, 899, 897):
        raise ValueError("Unexpected comparison cohort sizes")
    if (int(test[3][test[4]].sum()), int(external[3].sum())) != (91, 138):
        raise ValueError("Unexpected shared-test deer counts")

    rows, inventory = [], []
    grouped = {}
    for label, path in CANDIDATES:
        if not path.is_file():
            inventory.append({"checkpoint": label, "path": str(path), "status": "missing", "canonical": ""})
            continue
        network = DeerClassifier()
        signature = load_weights(network, path)
        if signature in grouped:
            inventory.append({"checkpoint": label, "path": str(path), "status": "identical weights",
                              "canonical": grouped[signature]})
            continue
        grouped[signature] = label
        inventory.append({"checkpoint": label, "path": str(path), "status": "evaluated", "canonical": label})
        rows.extend(evaluate_candidate(label, network, val, test, external))
        print(label, "scored", flush=True)
    if not rows:
        raise ValueError("No checkpoints were evaluated")
    if include_crop:
        del val, test, external
        torch.set_num_threads(2)
        label = "Wider crop checkpoint"
        path = Path("data/cache/crop_comparison_2028/alternative.pt")
        network = DeerClassifier()
        signature = load_weights(network, path)
        rows.extend(evaluate_candidate(label, network, *wider_crop_cohorts(ma, vt, ma_cache, vt_cache)))
        grouped[signature] = label
        inventory.append({"checkpoint": label, "path": str(path), "status": "evaluated", "canonical": label})

    write_csv(output / "all_scores.csv", rows[0].keys(), rows)
    write_csv(output / "checkpoint_inventory.csv", inventory[0].keys(), inventory)
    primary = {(r["model"],r["cohort"]):r for r in rows
               if r["aggregation"] == "max" and r["cutoff_selection"] == "f1"}
    ranking = sorted(grouped.values(), key=lambda model: (
        -primary[model,"VT external 897"]["average_precision"],
        -primary[model,"MA shared 899"]["average_precision"],
    ))
    summaries = []
    for index, model in enumerate(ranking, 1):
        row = {"vermont_ap_rank":index, "model":model}
        for cohort, title in (("VT external 897","vermont"), ("MA shared 899","ma_shared"),
                              ("MA expanded 1500","ma_expanded")):
            record = primary[model,cohort]
            for key in ("average_precision","f1","recall","tp","fp","fn","threshold"):
                row[title+"_"+key] = record[key]
        row["equal_state_average_precision"] = (
            row["vermont_average_precision"] + row["ma_shared_average_precision"]
        ) / 2
        row["equal_state_f1"] = (row["vermont_f1"] + row["ma_shared_f1"]) / 2
        summaries.append(row)
    for column, rank_column in (
        ("vermont_average_precision", "vermont_ap_rank"),
        ("ma_shared_average_precision", "ma_ap_rank"),
        ("equal_state_average_precision", "equal_state_ap_rank"),
        ("vermont_f1", "vermont_f1_rank"),
        ("ma_shared_f1", "ma_f1_rank"),
    ):
        scores = sorted((round(row[column], 10) for row in summaries), reverse=True)
        for row in summaries:
            row[rank_column] = scores.index(round(row[column], 10)) + 1
    write_csv(output / "ranking.csv", summaries[0].keys(), summaries)
    (output / "run_config.json").write_text(json.dumps({
        "seed": SEED, "ranking": "Descending Vermont average precision using max burst aggregation",
        "cutoffs": "F1 and F2 selected independently on the same 1250 Massachusetts validation bursts",
        "ma_manifest_sha256": sha256(ma / "images.csv"), "vt_manifest_sha256": sha256(vt / "images.csv"),
        "checks": {"ma_common": 899, "ma_expanded": 1500, "vermont": 897},
    }, indent=2) + "\n", encoding="utf-8")
    print(f"Ranked {len(summaries)} unique checkpoints from {len(inventory)} saved candidates.", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path("models/checkpoint_comparison_2028"))
    parser.add_argument("--include-crop", action="store_true", help="also score the wider-crop checkpoint")
    args = parser.parse_args()
    run(args.output, args.include_crop)
