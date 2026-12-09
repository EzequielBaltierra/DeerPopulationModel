"""Prepare one local, projected DEM and optional GeoJSON layers for the viewer."""
# Implementation developed with OpenAI Codex assistance.
import argparse
import json
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from shapely.geometry import box, shape
from rasterio.features import rasterize
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject, transform_geom
from rasterio.windows import from_bounds as crop_window

from land_cover_blend import bake_cover_color
from vegetation_distribution import write_vegetation_nodes

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("dem", type=Path)
parser.add_argument("output", type=Path)
parser.add_argument("--title", required=True)
parser.add_argument("--location")
parser.add_argument("--credit", action="append", default=[])
parser.add_argument("--layers", type=Path, help="Directory of local WGS84 GeoJSON layers")
parser.add_argument("--bounds", nargs=4, type=float, metavar=("WEST", "SOUTH", "EAST", "NORTH"))
parser.add_argument("--detail-tile", nargs=2, type=int, action="append", default=[], metavar=("COLUMN", "ROW"))
parser.add_argument("--spacing", type=float, default=2)
parser.add_argument("--vegetation-seed", type=int, default=2028)
args = parser.parse_args()

with rasterio.open(args.dem) as dem:
    crs = dem.crs
    if not crs or not crs.is_projected or crs.linear_units.lower() not in ("metre", "meter", "metres", "meters"):
        parser.error("Supply a projected DEM in meters.")
    west, south, east, north = bounds = tuple(args.bounds or dem.bounds)
    if not (dem.bounds.left <= west < east <= dem.bounds.right
            and dem.bounds.bottom <= south < north <= dem.bounds.top):
        parser.error("Bounds must be inside the DEM.")
    width, depth = east - west, north - south
    columns, rows = round(width / args.spacing) + 1, round(depth / args.spacing) + 1
    if min(columns, rows) < 2:
        parser.error("Spacing is too large for the crop.")
    mask_grid = from_bounds(*bounds, columns - 1, rows - 1)
    dx, dz = mask_grid.a, -mask_grid.e
    vertex_grid = from_bounds(west - dx/2, south - dz/2, east + dx/2, north + dz/2, columns, rows)
    heights = np.full((rows, columns), np.nan, dtype="<f4")
    # Read a padded local window. Extend the outermost cells to the DEM boundary
    # so boundary vertices can be sampled even at the source raster's edge.
    window = crop_window(max(west-4*dx, dem.bounds.left), max(south-4*dz, dem.bounds.bottom),
                         min(east+4*dx, dem.bounds.right), min(north+4*dz, dem.bounds.top),
                         dem.transform).round_offsets().round_lengths()
    cropped = dem.read(1, window=window, masked=True).astype("float32").filled(np.nan)
    source = np.pad(cropped, 1, mode="edge")
    transform = dem.window_transform(window)
    reproject(source, heights, src_transform=transform * rasterio.Affine.translation(-1, -1),
              dst_transform=vertex_grid, src_crs=crs, dst_crs=crs, src_nodata=np.nan,
              dst_nodata=np.nan, resampling=Resampling.bilinear)
    if not np.all(np.isfinite(heights)):
        parser.error("Elevation coverage is incomplete.")

def features(name):
    if not args.layers:
        return
    path = args.layers / f"{name}.geojson"
    if path.exists():
        for record in json.loads(path.read_text(encoding="utf-8"))["features"]:
            if record["geometry"]:
                yield record["properties"], transform_geom("EPSG:4326", crs, record["geometry"])

def land_class(name):
    if name == "Water":
        return 6
    if "Wetland" in name or "Aquatic" in name:
        return 4
    if "Evergreen" in name:
        return 1
    if "Forest" in name:
        return 2
    if "Impervious" in name or "Bare" in name:
        return 5
    return 3

def mask(filename, shapes):
    if not shapes:
        return None
    values = rasterize(shapes, out_shape=(rows-1, columns-1), transform=mask_grid, dtype="uint8")
    Image.fromarray(values).save(args.output / filename)
    return filename

args.output.mkdir(parents=True, exist_ok=True)
heights.tofile(args.output / "heights.f32")
cover = mask("landcover.png", [(g, land_class(p["COVERNAME"])) for p,g in features("landcover")])
cover_color = bake_cover_color(args.output, cover, (dx + dz) / 2)
water = mask("surface-water.png", [(g, 255) for p,g in features("waterbodies") if p["POLY_CODE"] == 6])
crop = box(*bounds)
lines = []
for _, geometry in features("waterlines"):
    clipped = shape(geometry).intersection(crop)
    parts = clipped.geoms if hasattr(clipped, "geoms") else [clipped]
    lines.extend(list(part.coords) for part in parts if part.geom_type == "LineString" and not part.is_empty)
if lines:
    (args.output / "waterways.json").write_text(json.dumps(lines, separators=(",", ":")), encoding="utf-8")
# Estimate visible sky in eight directions using terrain horizon angles.
occlusion = np.zeros_like(heights)
for dz_sign, dx_sign in ((0,1),(1,0),(0,-1),(-1,0),(1,1),(-1,1),(-1,-1),(1,-1)):
    horizon = np.zeros_like(heights)
    for offset in (2, 4, 8, 16, 32, 64, 128):
        yi = np.clip(np.arange(rows) + offset * dz_sign, 0, rows - 1)
        xi = np.clip(np.arange(columns) + offset * dx_sign, 0, columns - 1)
        delta = heights[np.ix_(yi, xi)] - heights
        run = offset * np.hypot(dx * dx_sign, dz * dz_sign)
        np.maximum(horizon, delta / run, out=horizon)
    occlusion += horizon**2 / (1 + horizon**2)
Image.fromarray(np.uint8(np.clip(1 - occlusion / 8, 0, 1) * 255)).save(args.output / "ambient-occlusion.png")

tile_cells = 100
detail = {}
with rasterio.open(args.dem) as dem:
    for col, row in args.detail_tile:
        if min(col, row) < 0 or (col + 1) * tile_cells >= columns or (row + 1) * tile_cells >= rows:
            parser.error("Detail tiles must select a full overview tile.")
        x = west + col * tile_cells * dx
        y = north - row * tile_cells * dz
        resolution = max(dem.res)
        detail_cols = round(tile_cells * dx / resolution) + 1
        detail_rows = round(tile_cells * dz / resolution) + 1
        step_x = tile_cells * dx / (detail_cols - 1)
        step_z = tile_cells * dz / (detail_rows - 1)
        values = np.full((detail_rows, detail_cols), np.nan, dtype="<f4")
        target = from_bounds(x - step_x/2, y - tile_cells*dz - step_z/2,
                             x + tile_cells*dx + step_x/2, y + step_z/2, detail_cols, detail_rows)
        reproject(dem.read(1), values, src_transform=dem.transform, src_crs=crs,
                  dst_transform=target, dst_crs=crs, src_nodata=dem.nodata,
                  dst_nodata=np.nan, resampling=Resampling.bilinear)
        if not np.all(np.isfinite(values)):
            parser.error("Detail elevation coverage is incomplete.")
        # Match the coarse tile at its four boundaries.
        width_coords = np.linspace(0, tile_cells, detail_cols)
        depth_coords = np.linspace(0, tile_cells, detail_rows)
        coarse = heights[row*tile_cells:(row+1)*tile_cells+1, col*tile_cells:(col+1)*tile_cells+1]
        values[0, :] = np.interp(width_coords, np.arange(tile_cells+1), coarse[0, :])
        values[-1, :] = np.interp(width_coords, np.arange(tile_cells+1), coarse[-1, :])
        values[:, 0] = np.interp(depth_coords, np.arange(tile_cells+1), coarse[:, 0])
        values[:, -1] = np.interp(depth_coords, np.arange(tile_cells+1), coarse[:, -1])
        filename = f"detail-{col}-{row}.f32"
        values.tofile(args.output / filename)
        detail[f"{col},{row}"] = {"heights": filename, "columns": detail_cols, "rows": detail_rows}

cover_values = (
    np.asarray(Image.open(args.output / cover).convert("L"), dtype=np.uint8)
    if cover else np.zeros((rows - 1, columns - 1), dtype=np.uint8)
)
water_values = (
    np.asarray(Image.open(args.output / water).convert("L"), dtype=np.uint8)
    if water else np.zeros_like(cover_values)
)
vegetation_nodes, vegetation_diagnostics = write_vegetation_nodes(
    args.output, cover_values, water_values, lines, bounds, (dx, dz),
    tile_cells, args.vegetation_seed,
)

manifest = {
    "version": 1, "title": args.title, "crs": crs.to_wkt(), "bounds": bounds,
    "location": args.location, "credits": args.credit,
    "columns": columns, "rows": rows, "elevationRange": [float(heights.min()), float(heights.max())],
    "ambientOcclusion": "ambient-occlusion.png", "tileCells": tile_cells, "detail": detail,
    "heights": "heights.f32", "heightEncoding": "float32-le", "landCover": cover, "landCoverColor": cover_color,
    "surfaceWater": water, "waterways": "waterways.json" if lines else None,
    "vegetationNodes": vegetation_nodes,
}
(args.output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
print(f"{columns} × {rows} vertices, {dx:g} × {dz:g} m spacing, {args.output}")
print("Vegetation nodes: " + json.dumps(vegetation_diagnostics, sort_keys=True))





