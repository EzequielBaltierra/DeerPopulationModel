"""Precompute deterministic, GIS-constrained vegetation nodes for terrain tiles."""
import argparse
import hashlib
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image


SPECIES = {
    "pine": {
        "land_class": 1,
        "spacing_m": 34.0,
        "minimum_spacing_m": 11.0,
        "occupancy": 0.72,
        "duplicate_probability": 0.10,
        "patch_scale_m": 170.0,
    },
    "birch": {
        "land_class": 2,
        "spacing_m": 28.0,
        "minimum_spacing_m": 9.0,
        "occupancy": 0.72,
        "duplicate_probability": 0.12,
        "patch_scale_m": 135.0,
    },
    "fern": {
        "land_class": 3,
        "spacing_m": 17.0,
        "minimum_spacing_m": 5.5,
        "diffuse_radius_m": 5.0,
        "diffuse_minimum_spacing_m": 0.55,
        "occupancy": 0.70,
        "duplicate_probability": 0.16,
        "patch_scale_m": 75.0,
    },
    "flowers": {
        "land_class": 4,
        "spacing_m": 18.0,
        "minimum_spacing_m": 5.8,
        "diffuse_radius_m": 6.0,
        "diffuse_minimum_spacing_m": 0.60,
        "occupancy": 0.68,
        "duplicate_probability": 0.18,
        "patch_scale_m": 90.0,
    },
}


def _unit(seed, *parts):
    payload = "|".join((str(seed), *(str(part) for part in parts))).encode("utf-8")
    digest = hashlib.blake2b(payload, digest_size=8).digest()
    return int.from_bytes(digest, "little") / 2**64


def _smooth(value):
    return value * value * (3.0 - 2.0 * value)


def _patch_value(x, z, seed, species, scale):
    gx = x / scale
    gz = z / scale
    ix = math.floor(gx)
    iz = math.floor(gz)
    fx = _smooth(gx - ix)
    fz = _smooth(gz - iz)
    a = _unit(seed, species, "patch", ix, iz)
    b = _unit(seed, species, "patch", ix + 1, iz)
    c = _unit(seed, species, "patch", ix, iz + 1)
    d = _unit(seed, species, "patch", ix + 1, iz + 1)
    return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz


def _pixel_index(x, z, bounds, pixel_size, shape):
    west, south, east, north = bounds
    dx, dz = pixel_size
    rows, columns = shape
    column = min(columns - 1, max(0, math.floor((x - west) / dx)))
    row = min(rows - 1, max(0, math.floor((north - z) / dz)))
    return row, column


def _rasterize_waterways(lines, bounds, pixel_size, shape):
    rows, columns = shape
    west, south, east, north = bounds
    dx, dz = pixel_size
    mask = np.zeros((rows, columns), dtype=bool)
    for line in lines or ():
        for start, end in zip(line, line[1:]):
            c0 = (start[0] - west) / dx
            r0 = (north - start[1]) / dz
            c1 = (end[0] - west) / dx
            r1 = (north - end[1]) / dz
            steps = max(1, math.ceil(max(abs(c1 - c0), abs(r1 - r0))))
            for step in range(steps + 1):
                t = step / steps
                column = round(c0 + (c1 - c0) * t)
                row = round(r0 + (r1 - r0) * t)
                if 0 <= row < rows and 0 <= column < columns:
                    mask[row, column] = True
    return mask


def _dilate(mask, radius_m, pixel_size):
    dx, dz = pixel_size
    radius_x = math.ceil(radius_m / dx)
    radius_z = math.ceil(radius_m / dz)
    result = mask.copy()
    for row_offset in range(-radius_z, radius_z + 1):
        for column_offset in range(-radius_x, radius_x + 1):
            distance = math.hypot(row_offset * dz, column_offset * dx)
            if distance > radius_m:
                continue
            source_row = slice(max(0, -row_offset), min(mask.shape[0], mask.shape[0] - row_offset))
            source_column = slice(max(0, -column_offset), min(mask.shape[1], mask.shape[1] - column_offset))
            target_row = slice(max(0, row_offset), min(mask.shape[0], mask.shape[0] + row_offset))
            target_column = slice(max(0, column_offset), min(mask.shape[1], mask.shape[1] + column_offset))
            result[target_row, target_column] |= mask[source_row, source_column]
    return result


def _water_masks(land_cover, surface_water, waterways, bounds, pixel_size, water_buffer_m):
    water = (land_cover == 6) | (surface_water > 0)
    line_mask = _rasterize_waterways(waterways, bounds, pixel_size, land_cover.shape)
    water |= line_mask
    return water, _dilate(water, water_buffer_m, pixel_size)


def _is_suitable(
    species, x, z, land_cover, water, near_water, bounds, pixel_size,
):
    row, column = _pixel_index(x, z, bounds, pixel_size, land_cover.shape)
    cover_class = int(land_cover[row, column])
    if cover_class in (5, 6) or water[row, column]:
        return False
    if cover_class != SPECIES[species]["land_class"]:
        return False
    return species != "flowers" or near_water[row, column]


def _has_spacing(x, z, buckets, bucket_size, minimum_spacing):
    column = math.floor(x / bucket_size)
    row = math.floor(z / bucket_size)
    for row_offset in (-1, 0, 1):
        for column_offset in (-1, 0, 1):
            for other_x, other_z in buckets.get((column + column_offset, row + row_offset), ()):
                if math.hypot(x - other_x, z - other_z) < minimum_spacing:
                    return False
    return True


def build_vegetation_nodes(
    land_cover,
    surface_water,
    waterways,
    bounds,
    pixel_size,
    tile_cells=100,
    seed=2028,
    water_buffer_m=10.0,
    species_config=None,
):
    land_cover = np.asarray(land_cover, dtype=np.uint8)
    surface_water = np.zeros_like(land_cover) if surface_water is None else np.asarray(surface_water)
    if land_cover.ndim != 2 or surface_water.shape != land_cover.shape:
        raise ValueError("Land-cover and surface-water rasters must be matching 2D arrays.")
    if not all(math.isfinite(value) for value in (*bounds, *pixel_size)) or min(pixel_size) <= 0:
        raise ValueError("Terrain bounds and pixel sizes must be finite and positive.")
    if tile_cells < 1 or water_buffer_m < 0:
        raise ValueError("Tile size must be positive and water buffer cannot be negative.")
    west, south, east, north = bounds
    if east <= west or north <= south:
        raise ValueError("Terrain bounds must have positive width and depth.")
    dx, dz = pixel_size
    x_margin = min(dx * 0.5 + 0.001, (east - west) * 0.5)
    z_margin = min(dz * 0.5 + 0.001, (north - south) * 0.5)
    min_x, max_x = west + x_margin, east - x_margin
    min_z, max_z = south + z_margin, north - z_margin
    expected_width = land_cover.shape[1] * dx
    expected_depth = land_cover.shape[0] * dz
    if not math.isclose(expected_width, east - west, rel_tol=0.01) \
            or not math.isclose(expected_depth, north - south, rel_tol=0.01):
        raise ValueError("Raster dimensions and pixel sizes do not match terrain bounds.")

    water, near_water = _water_masks(
        land_cover, surface_water, waterways, bounds, pixel_size, water_buffer_m,
    )
    settings = {
        name: {**values, **(species_config or {}).get(name, {})}
        for name, values in SPECIES.items()
    }
    tile_width = tile_cells * dx
    tile_depth = tile_cells * dz
    tile_columns = math.ceil((east - west) / tile_width)
    tile_rows = math.ceil((north - south) / tile_depth)
    tiles = {
        f"{column},{row}": {species: [] for species in SPECIES}
        for row in range(tile_rows)
        for column in range(tile_columns)
    }
    diagnostics = {}

    for species, config in settings.items():
        spacing = float(config["spacing_m"])
        minimum_spacing = float(config["minimum_spacing_m"])
        occupancy = float(config["occupancy"])
        duplicate_probability = float(config["duplicate_probability"])
        patch_scale = float(config["patch_scale_m"])
        if spacing <= 0 or minimum_spacing <= 0 or patch_scale <= 0 \
                or not 0 <= occupancy <= 1 or not 0 <= duplicate_probability <= 1:
            raise ValueError(f"Invalid lattice settings for {species}.")

        lattice_columns = math.ceil((east - west) / spacing)
        lattice_rows = math.ceil((north - south) / spacing)
        buckets = {}
        eligible_cells = 0
        skipped_cells = 0
        doubled_cells = 0
        node_count = 0
        for lattice_row in range(lattice_rows):
            for lattice_column in range(lattice_columns):
                x_center = west + (lattice_column + 0.5) * spacing
                z_center = north - (lattice_row + 0.5) * spacing
                if x_center >= east or z_center <= south:
                    continue
                x_jitter = (_unit(seed, species, lattice_column, lattice_row, "x") - 0.5) * spacing * 0.72
                z_jitter = (_unit(seed, species, lattice_column, lattice_row, "z") - 0.5) * spacing * 0.72
                primary = (
                    min(max_x, max(min_x, x_center + x_jitter)),
                    min(max_z, max(min_z, z_center + z_jitter)),
                )
                if not _is_suitable(
                    species, *primary, land_cover, water, near_water, bounds, pixel_size,
                ):
                    continue
                eligible_cells += 1
                patch = _patch_value(primary[0], primary[1], seed, species, patch_scale)
                keep_probability = occupancy * (0.18 + 0.82 * patch)
                if _unit(seed, species, lattice_column, lattice_row, "skip") >= keep_probability:
                    skipped_cells += 1
                    continue

                accepted = []
                for slot in (0, 1):
                    if slot == 0:
                        x, z = primary
                    else:
                        if _unit(seed, species, lattice_column, lattice_row, "double") \
                                >= duplicate_probability * (0.20 + 0.80 * patch):
                            continue
                        x = x_center + (
                            _unit(seed, species, lattice_column, lattice_row, "double-x") - 0.5
                        ) * spacing * 0.72
                        z = z_center + (
                            _unit(seed, species, lattice_column, lattice_row, "double-z") - 0.5
                        ) * spacing * 0.72
                        x = min(max_x, max(min_x, x))
                        z = min(max_z, max(min_z, z))
                    if not _is_suitable(
                        species, x, z, land_cover, water, near_water, bounds, pixel_size,
                    ) or not _has_spacing(x, z, buckets, minimum_spacing, minimum_spacing):
                        continue

                    node = {
                        "id": f"{species}:{lattice_column}:{lattice_row}:{slot}",
                        "x": round(x, 3),
                        "z": round(z, 3),
                        "lattice": [lattice_column, lattice_row],
                        "slot": slot,
                        "patch": round(patch, 4),
                    }
                    tile_column = min(tile_columns - 1, math.floor((x - west) / tile_width))
                    tile_row = min(tile_rows - 1, math.floor((north - z) / tile_depth))
                    tiles[f"{tile_column},{tile_row}"][species].append(node)
                    bucket = (math.floor(x / minimum_spacing), math.floor(z / minimum_spacing))
                    buckets.setdefault(bucket, []).append((x, z))
                    accepted.append(node)
                    node_count += 1
                if len(accepted) > 1:
                    doubled_cells += 1

        diagnostics[species] = {
            "lattice_cells": lattice_columns * lattice_rows,
            "habitat_eligible_cells": eligible_cells,
            "skipped_eligible_cells": skipped_cells,
            "doubled_cells": doubled_cells,
            "nodes": node_count,
            "minimum_spacing_m": minimum_spacing,
        }

    return tiles, diagnostics, water, near_water


def diffuse_density(distance_m, radius_m):
    if radius_m <= 0:
        raise ValueError("Diffuse radius must be positive.")
    normalized = distance_m / radius_m
    return math.exp(-3.2 * normalized * normalized)


def sample_diffuse_spawns(
    node,
    species,
    seed,
    count,
    radius_m,
    minimum_spacing_m,
    bounds,
    land_cover=None,
    water=None,
    near_water=None,
    pixel_size=None,
):
    if species not in SPECIES or count < 0 or radius_m <= 0 or minimum_spacing_m <= 0:
        raise ValueError("Species, count, radius, or minimum spacing is invalid.")
    if (land_cover is None) != (pixel_size is None):
        raise ValueError("Habitat sampling requires both a raster and pixel size.")
    if land_cover is not None:
        land_cover = np.asarray(land_cover, dtype=np.uint8)
        water = np.zeros_like(land_cover, dtype=bool) if water is None else np.asarray(water, dtype=bool)
        near_water = water if near_water is None else np.asarray(near_water, dtype=bool)
        if water.shape != land_cover.shape or near_water.shape != land_cover.shape:
            raise ValueError("Habitat rasters must have matching shapes.")

    points = []
    node_id = node.get("id", f"{species}:{node['x']:.3f}:{node['z']:.3f}")
    for attempt in range(max(1, count * 500)):
        if len(points) >= count:
            break
        angle = 2 * math.pi * _unit(seed, node_id, attempt, "angle")
        distance = radius_m * math.sqrt(_unit(seed, node_id, attempt, "radius"))
        x = node["x"] + math.cos(angle) * distance
        z = node["z"] + math.sin(angle) * distance
        if not (bounds[0] <= x <= bounds[2] and bounds[1] <= z <= bounds[3]):
            continue
        if land_cover is not None and not _is_suitable(
            species, x, z, land_cover, water, near_water, bounds, pixel_size,
        ):
            continue
        field = diffuse_density(distance, radius_m)
        patch = _patch_value(x, z, seed, species, radius_m * 0.45)
        probability = 0.08 + 0.92 * field * (0.55 + 0.45 * patch)
        if _unit(seed, node_id, attempt, "accept") >= probability:
            continue
        if any(math.hypot(x - point["x"], z - point["z"]) < minimum_spacing_m for point in points):
            continue
        points.append({
            "x": round(x, 3),
            "z": round(z, 3),
            "density": round(field, 4),
        })
    return points


def _metadata(tiles, seed, tile_cells, water_buffer_m):
    return {
        "version": 1,
        "seed": seed,
        "tileCells": tile_cells,
        "waterBufferMeters": water_buffer_m,
        "species": {
            name: {
                "landClass": settings["land_class"],
                "spacingMeters": settings["spacing_m"],
                "minimumSpacingMeters": settings["minimum_spacing_m"],
                "occupancy": settings["occupancy"],
                "duplicateProbability": settings["duplicate_probability"],
                "patchScaleMeters": settings["patch_scale_m"],
                "diffuseRadiusMeters": settings.get("diffuse_radius_m"),
                "diffuseMinimumSpacingMeters": settings.get("diffuse_minimum_spacing_m"),
            }
            for name, settings in SPECIES.items()
        },
        "tiles": tiles,
    }


def write_vegetation_nodes(
    output_dir,
    land_cover,
    surface_water,
    waterways,
    bounds,
    pixel_size,
    tile_cells=100,
    seed=2028,
    water_buffer_m=10.0,
    species_config=None,
):
    tiles, diagnostics, _, _ = build_vegetation_nodes(
        land_cover, surface_water, waterways, bounds, pixel_size,
        tile_cells, seed, water_buffer_m, species_config,
    )
    output_dir = Path(output_dir)
    node_dir = output_dir / "vegetation-nodes"
    node_dir.mkdir(parents=True, exist_ok=True)
    tile_files = {}
    for key, species_nodes in tiles.items():
        column, row = key.split(",")
        filename = f"vegetation-nodes/{column}-{row}.json"
        (output_dir / filename).write_text(
            json.dumps({"version": 1, "tile": [int(column), int(row)], "species": species_nodes},
                       separators=(",", ":")) + "\n",
            encoding="utf-8",
        )
        tile_files[key] = filename
    metadata = _metadata(tile_files, seed, tile_cells, water_buffer_m)
    return metadata, diagnostics


def export_from_manifest(manifest_path, seed=2028, water_buffer_m=10.0):
    manifest_path = Path(manifest_path)
    root = manifest_path.parent
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    west, south, east, north = manifest["bounds"]
    cover_file = manifest.get("landCover")
    if cover_file:
        land_cover = np.asarray(Image.open(root / cover_file).convert("L"), dtype=np.uint8)
    else:
        land_cover = np.zeros((manifest["rows"] - 1, manifest["columns"] - 1), dtype=np.uint8)
    water_file = manifest.get("surfaceWater")
    if water_file:
        surface_water = np.asarray(Image.open(root / water_file).convert("L"), dtype=np.uint8)
        if surface_water.shape != land_cover.shape:
            raise ValueError("Surface-water and land-cover raster sizes differ.")
    else:
        surface_water = np.zeros_like(land_cover)
    waterways_file = manifest.get("waterways")
    waterways = json.loads((root / waterways_file).read_text(encoding="utf-8")) if waterways_file else []
    pixel_size = (
        (east - west) / land_cover.shape[1],
        (north - south) / land_cover.shape[0],
    )
    metadata, diagnostics = write_vegetation_nodes(
        root, land_cover, surface_water, waterways, manifest["bounds"], pixel_size,
        manifest.get("tileCells", 250), seed, water_buffer_m,
    )
    manifest["vegetationNodes"] = metadata
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return diagnostics


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--seed", type=int, default=2028)
    parser.add_argument("--water-buffer-m", type=float, default=10.0)
    options = parser.parse_args()
    result = export_from_manifest(options.manifest, options.seed, options.water_buffer_m)
    print(json.dumps(result, indent=2))
