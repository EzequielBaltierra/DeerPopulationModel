"""Binary deer classification metrics and validation threshold selection."""

import torch

THRESHOLDS = tuple(step / 100 for step in range(5, 96, 5))


def binary_metrics(scores, targets, threshold):
    selected = scores >= threshold
    positive = targets.bool()
    tp = int((selected & positive).sum())
    fp = int((selected & ~positive).sum())
    fn = int((~selected & positive).sum())
    tn = int((~selected & ~positive).sum())
    return {
        "threshold": threshold,
        "precision": tp / (tp + fp) if tp + fp else 0.0,
        "recall": tp / (tp + fn) if tp + fn else 0.0,
        "f1": 2 * tp / (2 * tp + fp + fn) if 2 * tp + fp + fn else 0.0,
        "accuracy": (tp + tn) / len(targets),
        "tp": tp, "fp": fp, "fn": fn, "tn": tn,
    }


def select_threshold(scores, targets):
    return max((binary_metrics(scores, targets, t) for t in THRESHOLDS),
               key=lambda r: (r["f1"], r["precision"], -abs(r["threshold"] - 0.5)))


def average_precision(scores, targets):
    """Integrate precision over recall increments at each distinct score."""
    if not targets.any():
        return 0.0
    order = scores.argsort(descending=True)
    scores, targets = scores[order], targets[order]
    ends = torch.cat((scores[:-1] != scores[1:], scores.new_ones(1, dtype=torch.bool)))
    tp = targets.cumsum(0)[ends]
    precision = tp / torch.arange(1, len(targets) + 1, device=scores.device)[ends]
    return float((tp.diff(prepend=tp.new_zeros(1)) * precision).sum() / targets.sum())
