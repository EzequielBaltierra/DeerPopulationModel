"""Train three fresh sequence-classification heads at different learning rates.

Every arm starts from the same seed-2028 head initialization, uses the same
station split and minibatch order, and selects its checkpoint by validation F1.

AI assistance: OpenAI Codex implemented this controlled learning-rate sweep.
"""

import argparse
import copy
import json
from pathlib import Path
from time import perf_counter

import torch
import torchvision
from torch import nn
from torch.utils.data import DataLoader, TensorDataset

from .data import write_csv
from .dataset import model_input_hashes, verified_sequences
from .metrics import binary_metrics, select_threshold
from .model import DeerClassifier, WEIGHTS, image_transform
from .split import SEED
from .activations import cached_release_frames, model_activation_cache
from .train_sequence import MaxLogitHead, sequence_embeddings

LEARNING_RATES = (0.001, 0.003, 0.01)
FALSE_ALARM_LIMIT = 20
BATCH_SIZE = 32
THREADS = 6
EPOCHS = 25
WEIGHT_DECAY = 0.01


@torch.inference_mode()
def validation_scores(model, validation, batch_size):
    *inputs, targets = validation
    model.eval()
    logits = torch.cat([
        model(*batches).flatten()
        for batches in zip(*(tensor.split(batch_size) for tensor in inputs), strict=True)
    ])
    return logits.sigmoid(), targets


def validation_metrics(model, validation, batch_size):
    """Evaluate validation sequences and return all configured cutoff objectives."""
    scores, targets = validation_scores(model, validation, batch_size)
    f1 = select_threshold(scores, targets)
    rows = [binary_metrics(scores, targets, cutoff)
            for cutoff in sorted(set(scores.tolist()) | {0.0, 1.0}, reverse=True)]
    eligible = [row for row in rows if row["fp"] <= FALSE_ALARM_LIMIT]

    def accuracy_rank(row):
        return row["accuracy"], row["recall"], -row["fp"], -abs(row["threshold"] - 0.75)

    accuracy = max(rows, key=accuracy_rank)
    bounded = max(eligible, key=accuracy_rank)
    recall = max(eligible, key=lambda row: (row["tp"], -row["fp"], row["threshold"]))
    return {
        "f1_threshold": f1["threshold"], "f1": f1["f1"],
        "f1_precision": f1["precision"], "f1_recall": f1["recall"],
        "f1_tp": f1["tp"], "f1_fp": f1["fp"],
        "f1_fn": f1["fn"], "f1_tn": f1["tn"],
        "accuracy_threshold": accuracy["threshold"],
        "accuracy": accuracy["accuracy"], "accuracy_tp": accuracy["tp"],
        "accuracy_fp": accuracy["fp"], "accuracy_fn": accuracy["fn"],
        "accuracy_tn": accuracy["tn"],
        "bounded_accuracy_threshold": bounded["threshold"],
        "bounded_accuracy": bounded["accuracy"],
        "bounded_accuracy_tp": bounded["tp"], "bounded_accuracy_fp": bounded["fp"],
        "bounded_accuracy_fn": bounded["fn"], "bounded_accuracy_tn": bounded["tn"],
        "bounded_recall_threshold": recall["threshold"],
        "bounded_recall": recall["recall"],
        "bounded_recall_tp": recall["tp"], "bounded_recall_fp": recall["fp"],
        "bounded_recall_fn": recall["fn"], "bounded_recall_tn": recall["tn"],
    }


def fit(model, train, validation, *, name, learning_rate, seed, batch_size,
        epochs, weight_decay, l2_penalty=0.0, optimizer_type=torch.optim.AdamW):
    """Fit one fresh classifier and return its validation-selected model state."""
    targets = train[-1]
    model.train()
    batches = DataLoader(
        TensorDataset(*train), batch_size=batch_size, shuffle=True,
        generator=torch.Generator().manual_seed(seed),
    )
    optimizer = optimizer_type(
        (parameter for parameter in model.parameters() if parameter.requires_grad),
        lr=learning_rate, weight_decay=weight_decay,
    )
    loss_fn = nn.BCEWithLogitsLoss()
    history = []
    best_row = None
    best_state = None
    started = perf_counter()

    for epoch in range(1, epochs + 1):
        epoch_start = perf_counter()
        loss_sum = 0.0
        model.train()
        for *batch_inputs, batch_targets in batches:
            optimizer.zero_grad(set_to_none=True)
            logits = model(*batch_inputs).flatten()
            loss = loss_fn(logits, batch_targets)
            objective = loss
            if l2_penalty:
                objective = loss + l2_penalty * model.head.weight.square().sum()
            objective.backward()
            optimizer.step()
            loss_sum += float(loss.detach()) * len(batch_targets)
        training_seconds = perf_counter() - epoch_start

        validation_start = perf_counter()
        metrics = validation_metrics(model, validation, batch_size)
        row = {
            "run": name, "epoch": epoch, "learning_rate": learning_rate,
            "train_loss": loss_sum / len(targets),
            "training_seconds": training_seconds,
            "validation_seconds": perf_counter() - validation_start,
            **metrics,
        }
        history.append(row)
        if best_row is None or (row["f1"], row["f1_precision"]) > (
                best_row["f1"], best_row["f1_precision"]):
            best_row = row
            best_state = copy.deepcopy(model.state_dict())
        print(
            f"{name} epoch {epoch:02d}/{epochs}: loss={row['train_loss']:.4f} "
            f"val F1={row['f1']:.4f} @ {row['f1_threshold']:.2f}; "
            f"accuracy={row['accuracy']:.4f}; "
            f"accuracy(FP<={FALSE_ALARM_LIMIT})={row['bounded_accuracy']:.4f}",
            flush=True,
        )

    if best_state is None or best_row is None:
        raise RuntimeError(f"No validation checkpoint was selected for {name}")
    model.load_state_dict(best_state)
    elapsed = perf_counter() - started
    return best_row, history, elapsed


def load_inputs(data, *, groups=None, transform_name="center_crop", reuse_data=None):
    """Verify manifests, initialize one shared fresh head, and prepare both splits."""
    hashes = model_input_hashes(data)

    torch.manual_seed(SEED)
    torch.set_num_threads(THREADS)
    torch.use_deterministic_algorithms(True)
    if groups is None:
        groups = verified_sequences(data)
    network = DeerClassifier()
    initial_head = copy.deepcopy(network.head.state_dict())
    cache = model_activation_cache(
        data, batch_size=BATCH_SIZE, threads=THREADS, seed=SEED,
    )
    if transform_name != "center_crop":
        cache /= transform_name
    transform = image_transform(transform_name)

    prepare_start = perf_counter()
    prepared = []
    for split in ("train", "validation"):
        reuse = None
        if reuse_data is not None and transform_name == "center_crop":
            release_cache = model_activation_cache(
                reuse_data, batch_size=BATCH_SIZE, threads=THREADS, seed=SEED,
            )
            reuse = cached_release_frames(release_cache, reuse_data, groups[split], split)
        prepared.append(sequence_embeddings(
            network, groups[split], transform, BATCH_SIZE, cache, split,
            image_workers=4, reuse=reuse,
        ))
    train, validation = prepared
    preparation_seconds = perf_counter() - prepare_start
    return hashes, initial_head, train, validation, preparation_seconds


def run(data, output, *, reuse_data=None):
    if output.exists():
        raise FileExistsError(f"Choose a fresh output directory: {output}")
    hashes, initial_head, train, validation, preparation_seconds = load_inputs(data, reuse_data=reuse_data)
    if (train[0].ndim != 3 or train[0].shape[-1] != 577
            or len(train[0]) != len(train[1])
            or validation[0].ndim != 3 or validation[0].shape[-1] != 577
            or len(validation[0]) != len(validation[1])):
        raise ValueError("Expected masked up-to-three-frame MobileNet sequence features")

    output.mkdir(parents=True)
    all_history = []
    summaries = []
    input_counts = {
        "train_sequences": len(train[1]), "validation_sequences": len(validation[1]),
        "train_frames": int(train[0][..., -1].sum()),
        "validation_frames": int(validation[0][..., -1].sum()),
        "max_frames_per_sequence": int(train[0].shape[1]),
    }
    run_config = {
        "status": "running", "seed": SEED, "inputs_sha256": hashes,
        "weights": WEIGHTS.name, "torch": str(torch.__version__),
        "torchvision": str(torchvision.__version__), "threads": THREADS,
        "input_counts": input_counts, "initialization": "one fresh Linear(576, 1) head shared by all runs",
        "optimizer": "AdamW", "loss": "BCEWithLogitsLoss on maximum frame logit",
        "batch_size": BATCH_SIZE, "weight_decay": WEIGHT_DECAY,
        "epoch_limit": EPOCHS, "learning_rates": list(LEARNING_RATES),
        "checkpoint_selection": "highest validation deer F1; precision breaks ties",
        "accuracy_cutoffs": "best validation accuracy across observed scores and best with FP <= 20",
        "preparation_seconds": preparation_seconds,
        "completed_runs": [],
    }
    (output / "run_config.json").write_text(json.dumps(run_config, indent=2) + "\n",
                                             encoding="utf-8")

    selected_checkpoint = None
    selected_rank = (-1, -1)
    for rate in LEARNING_RATES:
        run_name = f"frozen_sequence_lr_{rate:.3f}".replace(".", "p")
        head = nn.Linear(initial_head["weight"].shape[1], 1)
        head.load_state_dict(initial_head)
        model = MaxLogitHead(head)
        best, history, elapsed = fit(
            model, train, validation, name=run_name, learning_rate=rate,
            seed=SEED, batch_size=BATCH_SIZE, epochs=EPOCHS,
            weight_decay=WEIGHT_DECAY,
        )
        checkpoint = {
            "head": model.head.state_dict(), "threshold": best["f1_threshold"],
            "run": run_name, "seed": SEED, "learning_rate": rate,
            "selected_epoch": best["epoch"], "checkpoint_selection": "validation_f1",
            "validation_metrics": best, "inputs_sha256": hashes,
            "weights": WEIGHTS.name, "batch_size": BATCH_SIZE, "threads": THREADS,
        }
        rank = best["f1"], best["f1_precision"]
        if rank > selected_rank:
            selected_rank = rank
            selected_checkpoint = checkpoint
        all_history.extend(history)
        summaries.append({**best, "elapsed_seconds": elapsed})
        run_config["completed_runs"].append(run_name)
        write_csv(output / "validation_history.csv", all_history[0].keys(), all_history)
        write_csv(output / "validation_summary.csv", summaries[0].keys(), summaries)
        (output / "run_config.json").write_text(json.dumps(run_config, indent=2) + "\n",
                                                 encoding="utf-8")

    best_f1_run = max(summaries, key=lambda row: (row["f1"], row["f1_precision"]))
    run_config["selected_run_by_validation_f1"] = best_f1_run["run"]
    torch.save(selected_checkpoint, output / "checkpoint.pt")
    run_config["status"] = "complete"
    run_config["elapsed_seconds"] = sum(row["elapsed_seconds"] for row in summaries)
    (output / "run_config.json").write_text(json.dumps(run_config, indent=2) + "\n",
                                             encoding="utf-8")
    print(f"Completed {len(summaries)} clean learning-rate runs. "
          f"Validation-F1 leader: {best_f1_run['run']} "
          f"(F1={best_f1_run['f1']:.4f}, epoch={best_f1_run['epoch']}).", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path("data"))
    parser.add_argument("--output", type=Path, default=Path("models/reproduced"))
    parser.add_argument("--reuse-data", type=Path, help="reuse matching center-crop features")
    args = parser.parse_args()
    run(args.data, args.output, reuse_data=args.reuse_data)


if __name__ == "__main__":
    main()
