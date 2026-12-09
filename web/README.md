# Three.js Forest Viewer

This local React Three Fiber site is the project interface. It renders a 2 × 2 km Wendell, Massachusetts terrain crop, with terrain layers and controls, a trail-camera entrance, procedural vegetation, model-comparison panels, and a local live-inference form. **The three station placements are simulated.** Their timeline panels reference the station and equipment identifiers in the local USGS camera manifest. Each station timeline shows 30 archived captures sampled across its recording dates, with exact release-model classifications and frame previews. Left and Right step through the timeline. MA0399, MA0404, and MA0414 each also have a separate set of captures reserved for live inference. The reserved bursts are from the held-out test station and had been scored offline.

Run these commands from the `web/` directory in this repository.

## Run the scene

From the repository root:

```powershell
npm ci --prefix web
npm run dev --prefix web
```

Vite prints the local address. The root opens the 3D trail-camera menu, and ?map opens the aerial map directly. The static scene, terrain, and saved comparison metrics work in the browser. The local inference service is needed for image evaluation.

## Run live inference

Build the site and start its Python service from the `web/` directory:

```powershell
Set-Location web
npm run build
& ..\.venv\Scripts\python.exe tools\serve.py
```

The service binds to loopback and serves the built site with the PyTorch endpoint. It loads the matched final-block model from `models/submission/checkpoint.pt` and applies its saved 0.80 cutoff to the maximum deer score across one to three frames. Users can upload JPEG/PNG frames or choose captured examples from the local held-out cache. Uploaded images are processed in memory.

`POST /api/evaluate` accepts one to three multipart `frames` fields (30 MiB combined maximum), or one `example` identifier returned by `GET /api/examples`. The response includes per-frame scores, aggregate score, threshold, detection decision, and elapsed inference time. Multi-picture JPEGs use their first embedded picture, matching the project loader.

Live evaluation plays recorded bursts at 1.5 frames per second beneath the keyed REC overlay. Arrow keys select a burst and trigger a fresh model pass. The view shows per-frame scores, the sequence decision, reference labels, and recorded station and equipment metadata. Escape returns to the camera menu. Image upload is available from the top-right control.

In **Live evaluation**, choose **Bulk import and report** to select JPEG/PNG files or a folder. Bulk import groups images by camera and capture time using JPEG EXIF or filenames such as camera_20241208_175447.jpg. The default gap between encounters is 90 seconds and can be changed before import. Each encounter scores up to three representative frames and appears in the downloadable CSV with its deer decision and score. The report counts detected encounters and cannot identify individual deer or other animal species.

## GitHub Pages demo

The public build includes the Three.js scene, three station timelines, recorded bursts, their saved PyTorch predictions, and the model analysis. Uploads and fresh inference are available through the local setup above. The public build uses a simple intro trunk and omits the animated deer asset while redistribution terms for those original assets are being verified. [Open the public demo](https://ezequielbaltierra.dev/DeerPopulationModel/)

To rebuild the static demo, run the local inference server on port 4173. From the repository root, choose a fresh stage folder and export it:

```powershell
.\.venv\Scripts\python.exe web/tools/export_pages.py .local-archive/pages-build
npm ci --prefix .local-archive/pages-build/web
npm run build --prefix .local-archive/pages-build/web
```

The compiled site is under `.local-archive/pages-build/web/dist/`. The Pages publishing source is the root of the dedicated `gh-pages` branch.

## Scene controls and status

- The default entrance shows the phosphor menu on a camera mounted to a pine trunk. Left/Right cycles through View, GitHub, Live evaluation, and Model description. On the View page, Up/Down selects Bird’s-eye view or Stations 1–3. Enter opens the selection. `?map` opens the aerial map directly.
- Selecting an internal view enlarges the camera display, then covers the view change with the green-tinted `public/staticoverlay.mp4` clip. The map is revealed after its aerial pose has rendered. Reduced motion uses a short, solid cover fade.
- Map view starts from an aerial view of the lake. Move the mouse toward a screen edge or use arrows or IJKL to look from the fixed position. Hover near a station pin for cursor assistance. Escape returns to the trail camera. Press P in a map or station view to toggle developer spectator flight. Open ?map&scout for developer flight with WASD, Q/E, and Shift. Press `` ` `` (or use the left-edge tab) to slide the developer controls panel open or closed in both the map view. Contours, waterways, terrain ambient occlusion, clouds, haze, and light shafts can be toggled where available. Distance haze starts at 500 m and reaches full opacity at 1,500 m. The top-right readout shows local X and Z in meters, with positive X east and positive Z south. Report the Aim coordinates to identify the visible ground location for a simulated station.
- Close vegetation uses the existing procedural pine, birch, fern, and meadowsweet generators, including their foliage materials and wind shaders. Generated meshes are shared through instancing. Farther plants keep the same seeded branch or frond layout with fewer segments and broader foliage clusters. Grass uses its own simplified geometry.
- Terrain export precomputes deterministic plot centers by GIS land-cover type. The browser reads those pages lazily and applies the directional diffusion sampler to the plots. The map combines pine and birch groves with fern understory, wetland flowers, and a separate grass lattice. A habitat matrix favors native cover classes with smaller overlaps in adjacent suitable classes. Source DEM slope, water, and authored clearings constrain placement. Supplementary forest plots infill gaps with trees and ferns. Meadowsweet patches sample dry ground roughly 4–22 m from mapped waterbodies and streams. The birch template choice is seeded per tree and persists across detail levels.
- Landscape pages share instanced procedural geometry. The closest ground views use the detailed meshes and full local density; the middle band thins the understory and simplifies geometry; the far band keeps a sparse tree silhouette. Geometry is submitted within the camera frustum, and pages beyond the loading radius release their instances. Root coordinates are converted from projected easting/northing once, and each instance follows the elevation mesh drawn at its current LOD.
- The phosphor trail-camera screen opens first. Map view starts from an aerial view of the lake and enables station selection via world markers or the station buttons. Each station close-up has a designed sightline, a tree-mounted camera, and an authored planting plan around the rig. Back to map returns to the previous map view; Escape returns to the trail-camera screen.
- Rebuild per-tile vegetation nodes from an existing terrain manifest with `python tools\vegetation_distribution.py public\terrain\wendell\manifest.json`. Terrain export generates the same assets automatically; `--vegetation-seed` controls repeatability. Run the sampler checks with `python tools\test_vegetation_distribution.py` from `web/`.
- The scene uses georeferenced Wendell terrain and illustrative camera placements. The three pins link to real Massachusetts station and equipment IDs and sampled capture timelines. Model Analysis distinguishes the release metrics from the historical Vermont comparison.

Wendell terrain provides a Massachusetts setting. The study records supply the timeline and equipment metadata for each illustrative pin.

## Terrain inputs

The browser assets live in `public/terrain/wendell/`. The source GeoTIFF and its JSON provenance are in `terrain/`; the GeoTIFF is excluded by `.gitignore`, while its record lists the USGS 3DEP source tiles, extent, native resolution, and checksum. The local source snapshots used to build the terrain masks are in `terrain/source_layers/`: [MassGIS Land Cover/Land Use 2016](https://arcgisserver.digital.mass.gov/arcgisserver/rest/services/AGOL/LandCoverLandUse2016/FeatureServer/0), [MassDEP hydrography polygons](https://services1.arcgis.com/hGdibHYSPO59RG1h/arcgis/rest/services/1_25_000_USGS_MassDEP_Hydrography/FeatureServer/1), and hydrography lines (FeatureServer/0). The exporter reads these repository-local GeoJSON files and writes browser-ready textures and masks.

To regenerate the terrain, activate a Python environment with NumPy, Rasterio, Pillow, and Shapely. These GIS packages are optional and are not in the model's `requirements.txt`. From `web/`, run:

```powershell
python tools\export_terrain.py terrain\wendell-forest-dem-0.5m.tif public\terrain\wendell --title 'Wendell Forest Simulated Terrain' --location Massachusetts --credit 'USGS 3DEP' --credit MassGIS --credit MassDEP --layers terrain\source_layers --detail-tile 4 3 --detail-tile 5 5 --detail-tile 3 6
```

Those optional packages are not needed to run the site or inference service.

## Asset credits and licensing status

- The camera model `trail_cam.glb` is **Trail Cam** by [ionizedgames](https://sketchfab.com/ionizedgames), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The interface adapts its scale and orientation.
- The animated deer model `public/models/deer.glb` is from the free CGTrader Animals pack ([CGTrader item 4637829](https://www.cgtrader.com/items/4637829/download-page)). Verify its exact author credit and redistribution terms before public release.
- The bundled intro trunk and bark textures were derived from `Pine.obj` and `Texture.rar`. The editable originals and extraction utility are preserved together in the local archive. The creator and redistribution license still need verification before public release.
- Terrain source credits: USGS 3DEP, MassGIS, and MassDEP. See `terrain/wendell-forest-dem-0.5m.json` and `public/terrain/wendell/manifest.json` for spatial coverage and layer metadata.
- Procedural vegetation, terrain materials, and UI code were developed for this project with OpenAI Codex assistance. EZ-Tree and Florasynth informed tree-growth design; their code and assets are not bundled.






The local station route `GET /api/stations/{stationId}` returns chronological saved predictions and separate reserved bursts for MA0399, MA0404, and MA0414. Submit a reserved burst ID as the multipart `example` field to `POST /api/evaluate` to run the release classifier. The viewer serves frames from the verified local test cache.



Press H in the local Wendell viewer to inspect the new procedural paper birch pilot. Drag or use the arrow keys to orbit, then scroll to zoom. Press H again to return to your previous view. The pilot has its own geometry and does not replace the forest birches.
