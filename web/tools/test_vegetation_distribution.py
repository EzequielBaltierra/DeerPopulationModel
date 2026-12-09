import json
import math
from pathlib import Path
import unittest

import numpy as np
from PIL import Image

from vegetation_distribution import (
    SPECIES,
    build_vegetation_nodes,
    sample_diffuse_spawns,
)


def test_settings(spacing=10.0, **overrides):
    settings = {
        name: {
            **values,
            "spacing_m": spacing,
            "minimum_spacing_m": spacing * 0.25,
            "occupancy": 1.0,
            "duplicate_probability": 0.0,
            "patch_scale_m": 36.0,
        }
        for name, values in SPECIES.items()
    }
    settings["fern"].update(overrides)
    return settings


class VegetationDistributionTests(unittest.TestCase):
    def setUp(self):
        self.bounds = (0.0, 0.0, 120.0, 120.0)
        self.pixel_size = (1.0, 1.0)
        self.cover = np.full((120, 120), 5, dtype=np.uint8)
        self.cover[4:29, 4:116] = 1
        self.cover[29:54, 4:116] = 2
        self.cover[54:79, 4:116] = 3
        self.cover[79:116, 4:116] = 4
        self.cover[95:101, :] = 6
        self.water = np.zeros_like(self.cover)
        self.water[95:101, :] = 255

    def test_species_follow_assigned_classes_and_exclude_bare_or_water(self):
        tiles, _, water, near_water = build_vegetation_nodes(
            self.cover, self.water, [], self.bounds, self.pixel_size,
            tile_cells=40, seed=2028, species_config=test_settings(),
        )
        nodes = {
            species: [node for tile in tiles.values() for node in tile[species]]
            for species in SPECIES
        }
        for species, candidates in nodes.items():
            self.assertTrue(candidates, species)
            for node in candidates:
                row = int(self.bounds[3] - node["z"])
                column = int(node["x"])
                cover_class = int(self.cover[row, column])
                self.assertEqual(cover_class, SPECIES[species]["land_class"])
                self.assertNotIn(cover_class, (5, 6))
                self.assertFalse(water[row, column])
                if species == "flowers":
                    self.assertTrue(near_water[row, column])
            minimum = test_settings()[species]["minimum_spacing_m"]
            for index, node in enumerate(candidates):
                for other in candidates[index + 1:]:
                    self.assertGreaterEqual(
                        math.hypot(node["x"] - other["x"], node["z"] - other["z"]),
                        minimum - 0.002,
                    )

    def test_lattice_is_repeatable_patchy_and_can_skip_or_double_cells(self):
        cover = np.full((240, 240), 3, dtype=np.uint8)
        water = np.zeros_like(cover)
        bounds = (0.0, 0.0, 240.0, 240.0)
        config = test_settings(
            spacing=10.0, occupancy=0.82, duplicate_probability=0.42, patch_scale_m=45.0,
        )
        first, first_stats, _, _ = build_vegetation_nodes(
            cover, water, [], bounds, (1.0, 1.0), tile_cells=60, seed=914, species_config=config,
        )
        second, second_stats, _, _ = build_vegetation_nodes(
            cover, water, [], bounds, (1.0, 1.0), tile_cells=60, seed=914, species_config=config,
        )
        self.assertEqual(first, second)
        self.assertEqual(first_stats, second_stats)
        stats = first_stats["fern"]
        self.assertGreater(stats["skipped_eligible_cells"], 0)
        self.assertGreater(stats["doubled_cells"], 0)
        patches = [
            node["patch"]
            for tile in first.values()
            for node in tile["fern"]
        ]
        self.assertGreater(max(patches) - min(patches), 0.2)

    def test_diffuse_samples_are_spaced_habitat_valid_and_cross_tile_seams(self):
        cover = np.full((200, 200), 3, dtype=np.uint8)
        water = np.zeros_like(cover, dtype=bool)
        node = {"id": "fern:tile-seam", "x": 80.0, "z": 100.0}
        points = sample_diffuse_spawns(
            node, "fern", 2028, 24, 8.0, 0.9, (0.0, 0.0, 200.0, 200.0),
            cover, water, water, (1.0, 1.0),
        )
        self.assertGreaterEqual(len(points), 12)
        self.assertTrue(any(point["x"] < 80 for point in points))
        self.assertTrue(any(point["x"] > 80 for point in points))
        for point in points:
            self.assertLessEqual(np.hypot(point["x"] - node["x"], point["z"] - node["z"]), 8.01)
            self.assertGreaterEqual(point["x"], 0)
            self.assertLessEqual(point["x"], 200)
            self.assertGreaterEqual(point["z"], 0)
            self.assertLessEqual(point["z"], 200)
            for other in points:
                if point is not other:
                    self.assertGreaterEqual(
                        np.hypot(point["x"] - other["x"], point["z"] - other["z"]), 0.899,
                    )
        mean_radius = np.mean([
            np.hypot(point["x"] - node["x"], point["z"] - node["z"])
            for point in points
        ])
        self.assertLess(mean_radius, 8.0 * 0.72)

    def test_diffuse_samples_at_world_edge_are_not_clipped_outside_terrain(self):
        cover = np.full((80, 80), 3, dtype=np.uint8)
        water = np.zeros_like(cover, dtype=bool)
        node = {"id": "fern:world-edge", "x": 1.0, "z": 1.0}
        points = sample_diffuse_spawns(
            node, "fern", 804, 16, 5.0, 0.7, (0.0, 0.0, 80.0, 80.0),
            cover, water, water, (1.0, 1.0),
        )
        self.assertTrue(points)
        for point in points:
            self.assertGreaterEqual(point["x"], 0.0)
            self.assertLessEqual(point["x"], 80.0)
            self.assertGreaterEqual(point["z"], 0.0)
            self.assertLessEqual(point["z"], 80.0)

    def test_diffuse_sampling_respects_water_edges_and_species_habitat(self):
        cover = np.full((80, 80), 4, dtype=np.uint8)
        water = np.zeros_like(cover, dtype=bool)
        water[35:45, :] = True
        near_water = water.copy()
        near_water[25:55, :] = True
        node = {"id": "flowers:edge", "x": 40.0, "z": 50.0}
        points = sample_diffuse_spawns(
            node, "flowers", 308, 20, 7.0, 0.8, (0.0, 0.0, 80.0, 80.0),
            cover, water, near_water, (1.0, 1.0),
        )
        self.assertGreater(len(points), 0)
        for point in points:
            row = int(80 - point["z"])
            column = int(point["x"])
            self.assertEqual(cover[row, column], 4)
            self.assertFalse(water[row, column])
            self.assertTrue(near_water[row, column])

    def test_existing_terrain_nodes_match_all_species_masks_and_spacing(self):
        terrain = Path(__file__).parents[1] / "public" / "terrain" / "wendell"
        manifest_path = terrain / "manifest.json"
        if not manifest_path.exists():
            self.skipTest("The Wendell terrain export is not present.")
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        node_manifest = manifest.get("vegetationNodes")
        if not node_manifest:
            self.skipTest("Per-tile vegetation nodes have not been exported.")

        cover = np.asarray(Image.open(terrain / manifest["landCover"]).convert("L"), dtype=np.uint8)
        surface_water = np.asarray(
            Image.open(terrain / manifest["surfaceWater"]).convert("L"), dtype=np.uint8,
        )
        lines = json.loads((terrain / manifest["waterways"]).read_text(encoding="utf-8"))
        bounds = tuple(manifest["bounds"])
        pixel_size = (
            (bounds[2] - bounds[0]) / cover.shape[1],
            (bounds[3] - bounds[1]) / cover.shape[0],
        )
        expected, _, water, near_water = build_vegetation_nodes(
            cover, surface_water, lines, bounds, pixel_size,
            manifest["tileCells"], node_manifest["seed"], node_manifest["waterBufferMeters"],
        )
        saved = {}
        for tile_key, relative_path in node_manifest["tiles"].items():
            payload = json.loads((terrain / relative_path).read_text(encoding="utf-8"))
            column, row = (int(value) for value in tile_key.split(","))
            self.assertEqual(payload["tile"], [column, row])
            saved[tile_key] = payload["species"]
        self.assertEqual(saved, expected)

        for species in SPECIES:
            candidates = [
                node for tile in saved.values() for node in tile[species]
            ]
            self.assertTrue(candidates, species)
            settings = node_manifest["species"][species]
            minimum = settings["minimumSpacingMeters"]
            buckets = {}
            for node in candidates:
                self.assertGreaterEqual(node["x"], bounds[0])
                self.assertLessEqual(node["x"], bounds[2])
                self.assertGreaterEqual(node["z"], bounds[1])
                self.assertLessEqual(node["z"], bounds[3])
                row = int((bounds[3] - node["z"]) / pixel_size[1])
                column = int((node["x"] - bounds[0]) / pixel_size[0])
                self.assertEqual(int(cover[row, column]), settings["landClass"])
                self.assertFalse(water[row, column])
                if species == "flowers":
                    self.assertTrue(near_water[row, column])
                bucket = (math.floor(node["x"] / minimum), math.floor(node["z"] / minimum))
                for dx in (-1, 0, 1):
                    for dz in (-1, 0, 1):
                        for other in buckets.get((bucket[0] + dx, bucket[1] + dz), ()):
                            self.assertGreaterEqual(
                                math.hypot(node["x"] - other[0], node["z"] - other[1]),
                                minimum - 0.002,
                            )
                buckets.setdefault(bucket, []).append((node["x"], node["z"]))

            if species in ("fern", "flowers"):
                points = sample_diffuse_spawns(
                    candidates[len(candidates) // 2],
                    species,
                    node_manifest["seed"],
                    12,
                    settings["diffuseRadiusMeters"],
                    settings["diffuseMinimumSpacingMeters"],
                    bounds,
                    cover,
                    water,
                    near_water,
                    pixel_size,
                )
                self.assertGreater(len(points), 0, species)
                for point in points:
                    self.assertGreaterEqual(point["x"], bounds[0])
                    self.assertLessEqual(point["x"], bounds[2])
                    self.assertGreaterEqual(point["z"], bounds[1])
                    self.assertLessEqual(point["z"], bounds[3])
                    row = int((bounds[3] - point["z"]) / pixel_size[1])
                    column = int((point["x"] - bounds[0]) / pixel_size[0])
                    self.assertEqual(int(cover[row, column]), settings["landClass"])
                    self.assertFalse(water[row, column])
                    if species == "flowers":
                        self.assertTrue(near_water[row, column])


if __name__ == "__main__":
    unittest.main()
