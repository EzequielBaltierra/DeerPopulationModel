"""Compare binary class mixes in matched subsets of the downloaded training data.

AI assistance: OpenAI Codex implemented the cached class balance experiment.
"""

import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
import random

from torch import nn

from .data import read_csv, write_csv
from .dataset import verified_sequences
from .metrics import average_precision
from .split import SEED
from .train_sequence import MaxLogitHead
from .tune_sequence import BATCH_SIZE, EPOCHS, WEIGHT_DECAY, fit, load_inputs, validation_scores


def matched_subsets(groups, inventory):
    """Use equal station counts and vary the fraction of deer within each station."""
    pools = defaultdict(lambda: {0: [], 1: []})
    for index, sequence in enumerate(groups):
        row = sequence[0]
        pools[row["usgs_station_id"]][row["target"]].append(index)
    rng = random.Random(SEED)
    subsets = {"balanced": [], "inventory_mix": []}
    audit = []
    for station, classes in sorted(pools.items()):
        negatives, positives = classes[0], classes[1]
        # Leave enough negatives for an inventory-mix subset with no deer.
        size = 2 * min(12, len(positives), len(negatives) // 2)
        if not size:
            continue
        rng.shuffle(negatives)
        rng.shuffle(positives)
        source = inventory[station]
        counts = {
            label: sum(int(source[f"{kind}_frame_{label}_sequences"])
                       for kind in ("single", "multi"))
            for label in ("deer", "other_animal", "empty")
        }
        prevalence = counts["deer"] / sum(counts.values())
        inventory_deer = min(len(positives), round(size * prevalence))
        for name, deer in (("balanced", size // 2), ("inventory_mix", inventory_deer)):
            subsets[name].extend(positives[:deer] + negatives[:size - deer])
        audit.append({
            "station": station, "sequences_per_arm": size, "source_deer_rate": prevalence,
            "balanced_deer": size // 2, "inventory_mix_deer": inventory_deer,
        })
    if not audit or not any(row["inventory_mix_deer"] for row in audit):
        raise ValueError("Cached data cannot form two usable class mixes")
    return subsets, audit


def run(data, release, output):
    if output.exists():
        raise FileExistsError(f"Choose a fresh output directory: {output}")
    config = json.loads((release / "run_config.json").read_text(encoding="utf-8"))
    selected = next(row for row in read_csv(release / "validation_summary.csv")
                    if row["run"] == config["selected_run_by_validation_f1"])
    rate = float(selected["learning_rate"])
    groups = verified_sequences(data)
    inventory = {row["usgs_station_id"]: row for row in read_csv(data / "cameras.csv")}
    subsets, audit = matched_subsets(groups["train"], inventory)
    hashes, initial_head, train, validation, _ = load_inputs(data, groups=groups)
    if hashes != config["inputs_sha256"]:
        raise ValueError("Experiment data differs from the release manifests")
    output.mkdir(parents=True)
    write_csv(output / "station_counts.csv", audit[0].keys(), audit)
    summaries, history, selections = [], [], []
    for name, indices in subsets.items():
        # Common order before applying the seeded shuffle in the training loop.
        indices.sort()
        selection = tuple(tensor[indices] for tensor in train)
        for index in indices:
            row = groups["train"][index][0]
            selections.append({"run": name, **{key: row[key] for key in (
                "sequence_id", "usgs_station_id", "reference_sequence_label",
            )}})
        head = nn.Linear(initial_head["weight"].shape[1], 1)
        head.load_state_dict(initial_head)
        model = MaxLogitHead(head)
        best, epochs, elapsed = fit(
            model, selection, validation, name=name, learning_rate=rate, seed=SEED,
            batch_size=BATCH_SIZE, epochs=EPOCHS, weight_decay=WEIGHT_DECAY,
        )
        counts = Counter(groups["train"][i][0]["reference_sequence_label"] for i in indices)
        summaries.append({
            **best, "average_precision": average_precision(
                *validation_scores(model, validation, BATCH_SIZE)
            ),
            "train_sequences": len(indices), "stations": len(audit),
            **{f"train_{label}": counts[label] for label in ("deer", "other_animal", "empty")},
            "elapsed_seconds": elapsed,
        })
        history.extend(epochs)
    write_csv(output / "training_selection.csv", selections[0].keys(), selections)
    write_csv(output / "validation_history.csv", history[0].keys(), history)
    write_csv(output / "validation_summary.csv", summaries[0].keys(), summaries)
    (output / "run_config.json").write_text(json.dumps({
        "seed": SEED, "inputs_sha256": hashes, "learning_rate": rate,
        "validation_sequences": len(validation[-1]), "epochs": EPOCHS,
        "batch_size": BATCH_SIZE, "weight_decay": WEIGHT_DECAY,
        "subset_overlap": len(set(subsets["balanced"]) & set(subsets["inventory_mix"])),
    }, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path("data"))
    parser.add_argument("--release", type=Path, default=Path("models/release"))
    parser.add_argument("--output", type=Path, default=Path("docs/evidence/class_balance_2028"))
    args = parser.parse_args()
    run(args.data, args.release, args.output)
