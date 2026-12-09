"""Compare the release crop with a width-preserving frame transform.

AI assistance: OpenAI Codex implemented the controlled input comparison.
"""

import argparse
import json
from pathlib import Path

import torch
from torch import nn

from .data import read_csv, write_csv
from .dataset import verified_sequences
from .metrics import average_precision
from .split import SEED
from .train_sequence import MaxLogitHead
from .tune_sequence import (
    BATCH_SIZE, EPOCHS, WEIGHT_DECAY, fit, load_inputs, validation_scores,
)

ALTERNATIVE = "trim_and_pad_v1"


def run(data, release, output):
    if output.exists():
        raise FileExistsError(f"Choose a fresh output directory: {output}")
    config = json.loads((release / "run_config.json").read_text(encoding="utf-8"))
    baseline = next(row for row in read_csv(release / "validation_summary.csv")
                    if row["run"] == config["selected_run_by_validation_f1"])
    rate = float(baseline["learning_rate"])
    groups = verified_sequences(data)
    hashes, initial, train, alternative_validation, preparation_seconds = load_inputs(
        data, groups=groups, transform_name=ALTERNATIVE,
    )
    if hashes != config["inputs_sha256"]:
        raise ValueError("The crop comparison requires the same data as the release")
    head = nn.Linear(initial["weight"].shape[1], 1)
    head.load_state_dict(initial)
    model = MaxLogitHead(head)
    best, history, elapsed = fit(
        model, train, alternative_validation, name=ALTERNATIVE, learning_rate=rate,
        seed=SEED, batch_size=BATCH_SIZE, epochs=EPOCHS, weight_decay=WEIGHT_DECAY,
    )
    alternative_ap = average_precision(
        *validation_scores(model, alternative_validation, BATCH_SIZE)
    )
    _, _, _, original_validation, _ = load_inputs(data, groups=groups)
    original = torch.load(release / "checkpoint.pt", map_location="cpu", weights_only=True)
    if original["inputs_sha256"] != hashes or original["threshold"] != float(baseline["f1_threshold"]):
        raise ValueError("Release checkpoint differs from the saved validation record")
    control_head = nn.Linear(initial["weight"].shape[1], 1)
    control_head.load_state_dict(original["head"])
    baseline_ap = average_precision(
        *validation_scores(MaxLogitHead(control_head), original_validation, BATCH_SIZE)
    )

    summary = [
        {**baseline, "transform": "center_crop", "average_precision": baseline_ap},
        {**best, "elapsed_seconds": elapsed,
         "transform": ALTERNATIVE, "average_precision": alternative_ap},
    ]
    selected = max(summary, key=lambda row: (float(row["f1"]), float(row["f1_precision"])))
    output.mkdir(parents=True)
    torch.save({
        **original, "head": model.head.state_dict(), "threshold": best["f1_threshold"],
        "run": ALTERNATIVE, "selected_epoch": best["epoch"],
        "validation_metrics": best, "transform": ALTERNATIVE,
    }, output / "alternative.pt")
    write_csv(output / "validation_summary.csv", summary[0].keys(), summary)
    write_csv(output / "alternative_history.csv", history[0].keys(), history)
    (output / "run_config.json").write_text(json.dumps({
        "selected_transform": selected["transform"],
        "selection": "validation F1, then precision", "seed": SEED,
        "learning_rate": rate, "epoch_limit": EPOCHS, "batch_size": BATCH_SIZE,
        "weight_decay": WEIGHT_DECAY, "inputs_sha256": hashes,
        "train_sequences": len(train[-1]), "validation_sequences": len(alternative_validation[-1]),
        "alternative_preparation_seconds": preparation_seconds,
        "alternative_transform": "trim top 3% and bottom 6%; resize to fit 224; pad to square",
    }, indent=2) + "\n", encoding="utf-8")
    for row in summary:
        print(f"{row['transform']}: F1={float(row['f1']):.4f}, "
              f"average precision={row['average_precision']:.4f}", flush=True)
    print(f"Selected for benchmark: {selected['transform']}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path("data"))
    parser.add_argument("--release", type=Path, default=Path("models/release"))
    parser.add_argument("--output", type=Path, default=Path("data/cache/crop_comparison_2028"))
    args = parser.parse_args()
    run(args.data, args.release, args.output)
