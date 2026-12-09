"""Bake a filtered surface-color texture while preserving categorical GIS inputs."""
import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

# Linear RGB reflectance, in the same class order as land_class.
PALETTE = np.array([
    [0.24, 0.32, 0.16],  # Unclassified
    [0.09, 0.18, 0.095],  # Evergreen
    [0.17, 0.26, 0.105],  # Deciduous
    [0.36, 0.38, 0.18],  # Herbaceous and open
    [0.14, 0.23, 0.15],  # Wetland
    [0.31, 0.27, 0.19],  # Bare or impervious
    [0.24, 0.32, 0.16],  # Water color comes from the separate shoreline mask
])
BLEND_RADIUS_METERS = 4.0
COLOR_FILENAME = "landcover-color.png"


def bake_cover_color(directory, class_filename, meters_per_pixel):
    if not class_filename:
        return None
    with Image.open(directory / class_filename) as mask:
        classes = np.asarray(mask.convert("L"))
    colors = np.rint(PALETTE[np.where(classes < len(PALETTE), classes, 0)] * 255).astype(np.uint8)
    surface = Image.fromarray(colors).filter(
        ImageFilter.GaussianBlur(radius=BLEND_RADIUS_METERS / meters_per_pixel)
    )
    surface.save(directory / COLOR_FILENAME)
    return COLOR_FILENAME


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    args = parser.parse_args()
    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    west, south, east, north = manifest["bounds"]
    size_x = (east - west) / (manifest["columns"] - 1)
    size_z = (north - south) / (manifest["rows"] - 1)
    manifest["landCoverColor"] = bake_cover_color(
        args.manifest.parent, manifest.get("landCover"), (size_x + size_z) / 2
    )
    args.manifest.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

