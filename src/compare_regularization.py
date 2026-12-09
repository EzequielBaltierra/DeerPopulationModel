"""Test dropout and an explicit L2 penalty on the expanded MA validation split.

AI assistance: OpenAI Codex added the experiment and result export.
"""

import json

import torch
from torch import nn

from .data import write_csv
from .metrics import average_precision
from .train_sequence import MaxLogitHead
from .tune_sequence import fit, load_inputs, validation_scores


def compare_regularization(data, output, release_config, learning_rate):
    """Run a controlled 2×2 comparison with the same initialization and batches."""
    hashes, initial, train, val, _ = load_inputs(data)
    seed = release_config["seed"]
    batch_size = release_config["batch_size"]
    epochs = release_config["epoch_limit"]
    history, summaries = [], []
    settings = [
        ("Control", 0.0, 0.0),
        ("L2 penalty", 0.0, 0.001),
        ("Dropout", 0.20, 0.0),
        ("Dropout and L2", 0.20, 0.001),
    ]
    for name, dropout, l2 in settings:
        model = MaxLogitHead(nn.Linear(initial["weight"].shape[1], 1), dropout=dropout)
        model.head.load_state_dict(initial)
        torch.manual_seed(seed)
        best, rows, elapsed = fit(
            model, train, val, name=name, learning_rate=learning_rate, seed=seed,
            batch_size=batch_size, epochs=epochs, weight_decay=0.0, l2_penalty=l2,
        )
        scores, targets = validation_scores(model, val, batch_size)
        summaries.append({**best, "dropout": dropout, "l2_penalty": l2,
                          "average_precision": average_precision(scores, targets),
                          "elapsed_seconds": elapsed})
        history.extend(rows)
    write_csv(output / "validation_history.csv", history[0].keys(), history)
    write_csv(output / "validation_summary.csv", summaries[0].keys(), summaries)
    (output / "run_config.json").write_text(json.dumps({
        "inputs_sha256": hashes, "seed": seed, "batch_size": batch_size,
        "epochs": epochs, "learning_rate": learning_rate, "weight_decay": 0.0,
        "comparison": "Massachusetts validation only; selected release evaluated separately",
    }, indent=2) + "\n", encoding="utf-8")


def compare_optimizers(data, output, release_config, learning_rate):
    """Compare optimizer defaults at the selected rate on the same examples."""
    _, initial, train, val, _ = load_inputs(data)
    summaries = []
    for optimizer in (torch.optim.AdamW, torch.optim.SGD, torch.optim.RMSprop):
        model = MaxLogitHead(nn.Linear(initial["weight"].shape[1], 1))
        model.head.load_state_dict(initial)
        best, _, elapsed = fit(
            model, train, val, name=optimizer.__name__, optimizer_type=optimizer,
            learning_rate=learning_rate, seed=release_config["seed"],
            batch_size=release_config["batch_size"], epochs=release_config["epoch_limit"],
            weight_decay=0.0,
        )
        scores, targets = validation_scores(model, val, release_config["batch_size"])
        summaries.append({**best, "average_precision": average_precision(scores, targets),
                          "elapsed_seconds": elapsed})
    write_csv(output / "validation_summary.csv", summaries[0].keys(), summaries)
