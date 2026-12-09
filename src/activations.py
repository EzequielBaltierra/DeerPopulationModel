"""Cache reusable MobileNet features by input manifest and environment.

AI assistance: OpenAI Codex extracted the shared activation cache.
"""

import hashlib
import json
import os
from concurrent.futures import ThreadPoolExecutor

import torch
import torchvision

from .model import WEIGHTS


def activation_key(hashes, *, batch_size, threads, seed):
    return hashlib.sha256(json.dumps({
        "inputs": hashes, "weights": WEIGHTS.name, "torch": torch.__version__,
        "torchvision": torchvision.__version__, "batch_size": batch_size,
        "threads": threads, "seed": seed,
    }, sort_keys=True).encode()).hexdigest()


def model_activation_cache(data, *, batch_size, threads, seed):
    hashes = {name: hashlib.sha256((data / name).read_bytes()).hexdigest()
              for name in ("images.csv", "station_split.csv", "model_download_report.csv")}
    key = activation_key(
        hashes,
        batch_size=batch_size, threads=threads, seed=seed,
    )
    return data / "cache" / "first_frame_activations" / key


@torch.no_grad()
def cache_activations(prefix, dataset, batch_size, split, cache, *, image_workers=1, reuse=None):
    if image_workers > 1:
        with ThreadPoolExecutor(max_workers=image_workers) as pool:
            return _cache_activations(prefix, dataset, batch_size, split, cache, pool.map, reuse)
    return _cache_activations(prefix, dataset, batch_size, split, cache, map, reuse)


def cached_release_frames(cache, release_data, groups, split):
    """Reuse features only for files physically identical to verified release frames."""
    shared = set()
    for burst in groups:
        for row in burst:
            original = release_data / "cache/model" / split / row["file_name"]
            if original.is_file() and os.path.samefile(original, row["path"]):
                shared.add(row["image_id"])
    sources = (cache / "test_all",) if split == "test" else (cache / split, cache / f"{split}_additional")
    records = {}
    for source in sources:
        for path in sorted(source.glob("*.pt")):
            batch = torch.load(path, map_location="cpu", weights_only=True)
            records.update((key, value) for key, value in zip(batch["ids"], batch["features"], strict=True)
                           if key in shared)
    print(f"{split}: {len(records):,} matching release features eligible for reuse", flush=True)
    return records


def _cache_activations(prefix, dataset, batch_size, split, cache, read_images, reuse):
    cache.mkdir(parents=True, exist_ok=True)
    features, targets, ids = [], [], []
    reused = 0
    reuse = reuse or {}
    for offset in range(0, len(dataset), batch_size):
        rows = dataset.rows[offset:offset + batch_size]
        batch_ids = [row["image_id"] for row in rows]
        path = cache / f"{offset:05d}.pt"
        if path.is_file():
            saved = torch.load(path, map_location="cpu", weights_only=True)
            if saved["ids"] != batch_ids:
                raise ValueError(f"Cached activation order differs from manifest: {path}")
            outputs = saved["features"]
            reused += len(rows)
        else:
            missing = [i for i, key in enumerate(batch_ids) if key not in reuse]
            batch = list(read_images(dataset.__getitem__, [offset + i for i in missing]))
            if [item["image_id"] for item in batch] != [batch_ids[i] for i in missing]:
                raise ValueError(f"{split} activation order differs from manifest")
            computed = iter(prefix(torch.stack([item["pixels"] for item in batch])) if batch else ())
            outputs = torch.stack([reuse[key] if key in reuse else next(computed) for key in batch_ids])
            reused += len(batch_ids) - len(missing)
            pending = path.with_suffix(".partial")
            torch.save({"ids": batch_ids, "features": outputs}, pending)
            pending.replace(path)
        features.append(outputs)
        targets.append(torch.tensor([row["target"] for row in rows]))
        ids.extend(batch_ids)
        if len(features) % 10 == 0 or len(ids) == len(dataset):
            print(f"{split}: {len(ids):,}/{len(dataset):,} frame activations "
                  f"ready ({reused:,} reused)", flush=True)
    if ids != [row["image_id"] for row in dataset.rows]:
        raise ValueError(f"{split} activation order differs from manifest")
    return torch.cat(features), torch.cat(targets).float()


