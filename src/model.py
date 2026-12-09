"""Shared MobileNetV3 image preprocessing and deer scoring.

AI assistance: OpenAI Codex adapted the prototype model and aggregation functions.
"""

import torch
from PIL import Image, ImageOps
from torch import nn
from torchvision.models import MobileNet_V3_Small_Weights, mobilenet_v3_small
from torchvision.transforms.functional import normalize, to_tensor

WEIGHTS = MobileNet_V3_Small_Weights.IMAGENET1K_V1


class DeerClassifier(nn.Module):
    """Pretrained image encoder with a binary classification head."""

    def __init__(self):
        super().__init__()
        pretrained = mobilenet_v3_small(weights=WEIGHTS)
        self.features = pretrained.features.requires_grad_(False)
        self.head = nn.Linear(pretrained.classifier[0].in_features, 1)
        self.eval()

    def embeddings(self, pixels):
        return self.features(pixels).mean(dim=(-2, -1))

    def forward(self, pixels):
        return self.head(self.embeddings(pixels)).squeeze(-1)


def frame_preserving_transform(image):
    """Trim common metadata margins, resize to fit, and pad to a square."""
    width, height = image.size
    top, bottom = round(height * 0.03), round(height * 0.94)
    content = image.crop((0, top, width, max(top + 1, bottom)))
    mean = (0.485, 0.456, 0.406)
    std = (0.229, 0.224, 0.225)
    square = ImageOps.pad(content, (224, 224), method=Image.Resampling.BILINEAR,
                          color=tuple(round(value * 255) for value in mean))
    return normalize(to_tensor(square), mean, std)


def image_transform(name="center_crop"):
    if name == "center_crop":
        return WEIGHTS.transforms()
    if name == "trim_and_pad_v1":
        return frame_preserving_transform
    raise ValueError(f"Unknown image transform: {name}")


def load_classifier(checkpoint):
    """Load either of the existing prototype checkpoint formats on CPU."""
    model = DeerClassifier()
    state = torch.load(checkpoint, map_location="cpu", weights_only=True)
    if "head" in state:
        model.head.load_state_dict(state["head"])
    else:
        final_layers = nn.Sequential(model.features[-1], nn.AdaptiveAvgPool2d(1),
                                     nn.Flatten(1), model.head)
        final_layers.load_state_dict(state["final_block_and_head"])
    return model.eval(), float(state["threshold"])


@torch.inference_mode()
def frame_scores(model, pixels):
    return model(pixels).sigmoid()


def sequence_score(scores, method):
    if scores.ndim != 1 or not scores.numel():
        raise ValueError("Expected one or more frame scores in frame order")
    if method == "first":
        return scores[0]
    if method == "mean":
        return scores.mean()
    if method == "max":
        return scores.max()
    raise ValueError(f"Unknown aggregation method: {method}")
