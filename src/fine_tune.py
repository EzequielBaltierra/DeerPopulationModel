"""Reproduce the matched MobileNetV3 final-block training experiment.

AI assistance: OpenAI Codex adapted the historical runner to the shared
training loop and verified input manifests.
"""

import argparse
from copy import deepcopy
import json
from pathlib import Path

import torch
from torch import nn

from .activations import cache_activations, model_activation_cache
from .data import write_csv
from .dataset import FrameDataset, model_input_hashes, verified_sequences
from .model import DeerClassifier, WEIGHTS, image_transform
from .split import SEED
from .tune_sequence import BATCH_SIZE, EPOCHS, THREADS, WEIGHT_DECAY, fit


@torch.no_grad()
def sequence_preblock_embeddings(network, groups, transform, batch_size, cache, split):
    """Cache every selected frame before the final CNN block, grouped by sequence."""
    prefix = network.features[:-1]
    first, targets = cache_activations(
        prefix, FrameDataset(groups, transform, first_only=True), batch_size,
        f"{split} pre-final-block first frames", cache / split,
    )
    additional_dataset = FrameDataset([group[1:] for group in groups], transform)
    if len(additional_dataset):
        additional, _ = cache_activations(
            prefix, additional_dataset, batch_size,
            f"{split} pre-final-block additional frames", cache / f"{split}_additional",
        )
    else:
        additional = first.new_empty((0, *first.shape[1:]))
    lengths = [len(group) for group in groups]
    frames = first.new_zeros(len(groups), max(lengths), *first.shape[1:])
    valid = torch.zeros(len(groups), max(lengths), dtype=torch.bool)
    offset = 0
    for index, length in enumerate(lengths):
        frames[index, 0] = first[index]
        if length > 1:
            frames[index, 1:length] = additional[offset:offset + length - 1]
        valid[index, :length] = True
        offset += length - 1
    if (offset != len(additional_dataset) or not valid.any(dim=1).all()
            or len(targets) != len(groups)):
        raise ValueError(f"{split} frame grouping did not preserve every selected frame")
    return frames, valid, targets


class PreFinalSequenceHead(nn.Module):
    """Apply a MobileNet final block per frame, then predict once per sequence."""

    def __init__(self, final_block, head):
        super().__init__()
        self.final_block = final_block.requires_grad_(True)
        self.head = head
        self.train()
        self.final_block.eval()

    def train(self, mode=True):
        super().train(mode)
        self.final_block.eval()
        return self

    def forward(self, frame_features, valid_frames):
        batch, frames = frame_features.shape[:2]
        flattened = frame_features[valid_frames]
        embeddings = self.final_block(flattened).mean(dim=(-2, -1))
        logits = self.head(embeddings).squeeze(-1)
        padded = logits.new_full((batch, frames), -torch.inf)
        padded[valid_frames] = logits
        return padded.amax(dim=1)


def verify_pre_final_training_path(model, features, valid_frames, targets):
    """Check shapes, masking, finite loss, and gradient flow before fitting."""
    if (features.ndim != 5 or valid_frames.ndim != 2
            or features.shape[:2] != valid_frames.shape
            or len(targets) != len(features) or not valid_frames.any(dim=1).all()):
        raise ValueError("Pre-final-block inputs have inconsistent sequence/frame dimensions")
    model.zero_grad(set_to_none=True)
    logits = model(features, valid_frames)
    if logits.shape != targets.shape or not torch.isfinite(logits).all():
        raise ValueError("Sequence forward pass returned invalid logits")
    padding_invariant = True
    if (~valid_frames).any():
        perturbed = features.clone()
        perturbed[~valid_frames] = 123.0
        with torch.no_grad():
            perturbed_logits = model(perturbed, valid_frames)
        padding_invariant = torch.equal(logits.detach(), perturbed_logits)
        if not padding_invariant:
            raise ValueError("Padded frames changed a sequence score despite the validity mask")
    loss = nn.BCEWithLogitsLoss()(logits, targets)
    if not torch.isfinite(loss):
        raise ValueError("Sequence loss is not finite")
    loss.backward()
    trainable_final_parameters = [parameter for parameter in model.final_block.parameters()
                                  if parameter.requires_grad]
    if (not trainable_final_parameters
            or any(parameter.grad is None or not torch.isfinite(parameter.grad).all()
                   for parameter in trainable_final_parameters)
            or model.head.weight.grad is None
            or not torch.isfinite(model.head.weight.grad).all()):
        raise ValueError("Expected finite gradients for the final block and classifier head")
    model.zero_grad(set_to_none=True)
    return {"sequences": len(targets), "frames": int(valid_frames.sum()),
            "logit_shape": list(logits.shape), "loss": float(loss.detach()),
            "padding_invariant": padding_invariant}



def run(data, output, initial_head):
    if output.exists():
        raise FileExistsError(f"Choose a new output directory: {output}")
    torch.manual_seed(SEED)
    torch.set_num_threads(THREADS)
    torch.use_deterministic_algorithms(True)
    network = DeerClassifier()
    initial = torch.load(initial_head, weights_only=True, map_location="cpu")
    if initial["seed"] != SEED:
        raise ValueError("The initial head uses a different seed")
    network.head.load_state_dict(initial["head"])
    groups = verified_sequences(data)
    if (len(groups["train"]), len(groups["validation"])) != (2392, 746):
        raise ValueError("Use the original 2,392 training and 746 validation bursts")
    cache = model_activation_cache(data, batch_size=BATCH_SIZE, threads=THREADS, seed=SEED)
    train, validation = (
        sequence_preblock_embeddings(network, groups[split], image_transform(), BATCH_SIZE, cache, split)
        for split in ("train", "validation")
    )
    recorded = {
        "seed": SEED, "batch_size": BATCH_SIZE, "threads": THREADS, "weights": WEIGHTS.name,
        "learning_rate": 0.01, "epoch_budget": EPOCHS, "weight_decay": WEIGHT_DECAY,
        "inputs_sha256": model_input_hashes(data),
    }
    rows, history = [], []
    for unfreeze, name, filename in (
        (False, "frozen_head_control", "frozen_head_control.pt"),
        (True, "final_block_fine_tuned", "checkpoint.pt"),
    ):
        model = PreFinalSequenceHead(deepcopy(network.features[-1]), deepcopy(network.head))
        if unfreeze:
            recorded["gradient_and_padding_check"] = verify_pre_final_training_path(
                model, *(tensor[:BATCH_SIZE] for tensor in train),
            )
        model.final_block.requires_grad_(unfreeze)
        best, epochs, elapsed = fit(
            model, train, validation, name=name, learning_rate=0.01, seed=SEED,
            batch_size=BATCH_SIZE, epochs=EPOCHS, weight_decay=WEIGHT_DECAY,
        )
        architecture = nn.Sequential(model.final_block, nn.AdaptiveAvgPool2d(1), nn.Flatten(1), model.head)
        state = ({"final_block_and_head": architecture.state_dict()}
                 if unfreeze else {"head": model.head.state_dict()})
        output.mkdir(parents=True, exist_ok=True)
        torch.save({**recorded, **state, "threshold": best["f1_threshold"],
                    "selected_epoch": best["epoch"], "validation_metrics": best}, output / filename)
        rows.append({**best, "elapsed_seconds": elapsed})
        history.extend(epochs)
    write_csv(output / "validation_summary.csv", rows[0].keys(), rows)
    write_csv(output / "validation_history.csv", history[0].keys(), history)
    (output / "run_config.json").write_text(json.dumps(recorded, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path("data"))
    parser.add_argument("--initial-head", type=Path, default=Path("models/submission/initial_head.pt"))
    parser.add_argument("--output", type=Path, default=Path("models/matched_repeat"))
    args = parser.parse_args()
    run(args.data, args.output, args.initial_head)
