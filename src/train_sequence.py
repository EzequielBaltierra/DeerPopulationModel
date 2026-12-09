"""Build masked sequence embeddings and score sequences.

AI assistance: OpenAI Codex consolidated the sequence model code.
"""

import torch
from torch import nn

from .activations import cache_activations
from .dataset import FrameDataset


class MaxLogitHead(nn.Module):
    def __init__(self, head, dropout=0.0):
        super().__init__()
        self.head = head
        self.dropout = nn.Dropout(dropout)

    def forward(self, features):
        # The last channel identifies selected frames. Mask padding before max.
        logits = self.head(self.dropout(features[..., :-1])).squeeze(-1)
        return logits.masked_fill(features[..., -1] == 0, -torch.inf).amax(dim=1)


@torch.no_grad()
def sequence_embeddings(network, groups, transform, batch_size, cache, split, *, image_workers=1, reuse=None):
    prefix, block = network.features[:-1], network.features[-1]
    first, targets = cache_activations(
        prefix, FrameDataset(groups, transform, first_only=True),
        batch_size, f"{split} first frames", cache / split, image_workers=image_workers, reuse=reuse,
    )
    extra, _ = cache_activations(
        prefix, FrameDataset([group[1:] for group in groups], transform),
        batch_size, f"{split} additional frames", cache / f"{split}_additional",
        image_workers=image_workers, reuse=reuse,
    )
    first = torch.cat([block(batch).mean(dim=(-2, -1)) for batch in first.split(batch_size)])
    extra = torch.cat([block(batch).mean(dim=(-2, -1)) for batch in extra.split(batch_size)])
    lengths = [len(group) for group in groups]
    features = first.new_zeros(len(groups), max(lengths), first.shape[1] + 1)
    features[:, 0, :-1] = first
    features[:, 0, -1] = 1
    for i, other in enumerate(extra.split([size - 1 for size in lengths])):
        count = len(other)
        features[i, 1:1 + count, :-1] = other
        features[i, 1:1 + count, -1] = 1
    return features, targets


