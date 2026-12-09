"""Evaluate a saved deer checkpoint on the Massachusetts test stations.

AI assistance: OpenAI Codex consolidated the release evaluator.
"""

import argparse
import hashlib
import json
from pathlib import Path

import torch

from .activations import cache_activations, cached_release_frames, model_activation_cache
from .data import write_csv
from .dataset import FrameDataset, model_input_hashes, verified_sequences
from .metrics import binary_metrics
from .model import WEIGHTS, image_transform, load_classifier


def evaluate(data, checkpoint, output, *, reuse_data=None):
    if output.exists():
        raise FileExistsError(f"Choose a fresh output directory: {output}")
    state = torch.load(checkpoint, map_location="cpu", weights_only=True)
    hashes = model_input_hashes(data)
    if state["inputs_sha256"] != hashes or state["weights"] != WEIGHTS.name:
        raise ValueError("Checkpoint data or pretrained weights differ from this evaluation")
    seed, batch_size, threads = (state[name] for name in ("seed", "batch_size", "threads"))
    torch.manual_seed(seed)
    torch.set_num_threads(threads)
    torch.use_deterministic_algorithms(True)
    groups = verified_sequences(data)
    model, threshold = load_classifier(checkpoint)
    test = groups["test"]
    cache = model_activation_cache(data, batch_size=batch_size, threads=threads, seed=seed)
    reuse = None
    if reuse_data is not None:
        release_cache = model_activation_cache(reuse_data, batch_size=batch_size, threads=threads, seed=seed)
        reuse = cached_release_frames(release_cache, reuse_data, test, "test")
    maps, _ = cache_activations(
        model.features[:-1], FrameDataset(test, image_transform()), batch_size,
        "test", cache / "test_all", image_workers=4, reuse=reuse,
    )
    with torch.inference_mode():
        frame_scores = torch.cat([
            model.head(model.features[-1](batch).mean(dim=(-2, -1))).flatten().sigmoid()
            for batch in maps.split(batch_size)
        ]).split([len(sequence) for sequence in test])
        scores = torch.stack([frames.max() for frames in frame_scores])
    targets = torch.tensor([sequence[0]["target"] for sequence in test])
    train_targets = [sequence[0]["target"] for sequence in groups["train"]]
    majority = int(sum(train_targets) * 2 > len(train_targets))
    metrics = [
        {"method": "train_majority", **binary_metrics(
            torch.full_like(scores, majority), targets, 0.5
        )},
        {"method": "release", **binary_metrics(scores, targets, threshold)},
    ]
    predictions = []
    for sequence, frames, score in zip(test, frame_scores, scores, strict=True):
        row = {key: sequence[0][key] for key in (
            "sequence_id", "usgs_station_id", "reference_sequence_label", "target",
        )}
        predictions.append({
            **row, "frames_used": len(frames), "frame_scores": json.dumps(frames.tolist()),
            "score": float(score), "prediction": int(score >= threshold),
        })
    output.mkdir(parents=True)
    write_csv(output / "test_metrics.csv", metrics[0].keys(), metrics)
    write_csv(output / "test_predictions.csv", predictions[0].keys(), predictions)
    provenance = {
        "checkpoint_sha256": hashlib.sha256(checkpoint.read_bytes()).hexdigest(),
        "inputs_sha256": hashes,
        "download_report_sha256": hashlib.sha256(
            (data / "model_download_report.csv").read_bytes()
        ).hexdigest(),
        "test_sequences": len(test),
        "test_stations": len({row["usgs_station_id"] for row in predictions}),
    }
    (output / "run_config.json").write_text(json.dumps(provenance, indent=2) + "\n",
                                                encoding="utf-8")
    for row in metrics:
        print(row, flush=True)
    return metrics


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path("data"))
    parser.add_argument("--checkpoint", type=Path, default=Path("models/release/checkpoint.pt"))
    parser.add_argument("--output", type=Path, default=Path("models/reproduced/test"))
    parser.add_argument("--reuse-data", type=Path, help="reuse matching center-crop features")
    args = parser.parse_args()
    evaluate(args.data, args.checkpoint, args.output, reuse_data=args.reuse_data)


if __name__ == "__main__":
    main()
