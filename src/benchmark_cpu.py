"""Measure CPU latency for the crop experiment's validation-selected pipeline.

AI assistance: OpenAI Codex implemented the single-request benchmark.
"""

import argparse
import hashlib
import json
from math import ceil
from pathlib import Path
import platform
import random
from statistics import median
from time import perf_counter_ns

from PIL import Image
import torch

from .data import write_csv
from .dataset import model_input_hashes, verified_sequences
from .model import frame_scores, image_transform, load_classifier
from .split import SEED

THREADS = 4
SAMPLE_SIZE = 40
WARMUP = 8


def decode(paths, transform):
    frames = []
    for path in paths:
        with Image.open(path) as image:
            frames.append(transform(image.convert("RGB")))
    return torch.stack(frames)


def decide(model, threshold, pixels):
    score = float(frame_scores(model, pixels).max())
    return score >= threshold


def run(data, comparison, release, output):
    if output.exists():
        raise FileExistsError(f"Choose a fresh output directory: {output}")
    settings = json.loads((comparison / "run_config.json").read_text(encoding="utf-8"))
    name = settings["selected_transform"]
    checkpoint = (release / "checkpoint.pt" if name == "center_crop"
                  else comparison / "alternative.pt")
    state = torch.load(checkpoint, map_location="cpu", weights_only=True)
    if state.get("transform", "center_crop") != name:
        raise ValueError("Selected checkpoint and transform disagree")
    if state["inputs_sha256"] != model_input_hashes(data):
        raise ValueError("Benchmark input manifests differ from the checkpoint")
    model, threshold = load_classifier(checkpoint)
    torch.set_num_threads(THREADS)
    transform = image_transform(name)
    candidates = [seq for seq in verified_sequences(data)["validation"] if len(seq) == 3]
    sample = random.Random(SEED).sample(candidates, SAMPLE_SIZE + WARMUP)
    records = []
    for count in (1, 3):
        for i, sequence in enumerate(sample):
            paths = [row["path"] for row in sequence[:count]]
            start = perf_counter_ns()
            pixels = decode(paths, transform)
            decision = decide(model, threshold, pixels)
            total = perf_counter_ns() - start
            start = perf_counter_ns()
            repeat = decide(model, threshold, pixels)
            model_time = perf_counter_ns() - start
            if decision != repeat:
                raise ValueError("CPU inference produced inconsistent predictions")
            if i >= WARMUP:
                records.append({
                    "sequence_id": sequence[0]["sequence_id"], "frames": count,
                    "decode_to_decision_ms": total / 1e6, "model_only_ms": model_time / 1e6,
                })
    summary = []
    for count in (1, 3):
        rows = [row for row in records if row["frames"] == count]
        for scope in ("decode_to_decision_ms", "model_only_ms"):
            times = sorted(row[scope] for row in rows)
            summary.append({
                "frames": count, "scope": scope, "requests": len(times),
                "median_ms": median(times), "p95_ms": times[ceil(0.95 * len(times)) - 1],
            })
    output.mkdir(parents=True)
    write_csv(output / "latency_samples.csv", records[0].keys(), records)
    write_csv(output / "latency_summary.csv", summary[0].keys(), summary)
    (output / "run_config.json").write_text(json.dumps({
        "device": "cpu", "cpu": platform.processor(), "platform": platform.system(),
        "threads": THREADS, "torch": str(torch.__version__), "transform": name,
        "checkpoint": checkpoint.as_posix(),
        "checkpoint_sha256": hashlib.sha256(checkpoint.read_bytes()).hexdigest(),
        "threshold": threshold, "seed": SEED,
        "warmup_requests_per_frame_count": WARMUP, "requests_per_frame_count": SAMPLE_SIZE,
        "decode_to_decision": "local image open and RGB decode, transform, model, max, threshold",
        "model_only": "prepared pixel tensors, model, max, threshold",
    }, indent=2) + "\n", encoding="utf-8")
    for row in summary:
        print(row, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=Path("data"))
    parser.add_argument("--comparison", type=Path, default=Path("data/cache/crop_comparison_2028"))
    parser.add_argument("--release", type=Path, default=Path("models/release"))
    parser.add_argument("--output", type=Path, default=Path("docs/evidence/cpu_latency_2028"))
    args = parser.parse_args()
    run(args.data, args.comparison, args.release, args.output)
