# Attribution

## Data

- **LILA BC, AMMonitor Camera Traps.** The `massachusetts-wildlife` subset supplies image URLs, reference labels, and sequence metadata. [LILA collection](https://source.coop/agentmorris/lila-wildlife)
- **Wilson et al. (2024), Massachusetts Wildlife Monitoring Project (2022–2024).** The USGS release supplies original media, visit, station, and equipment records used to verify the image-to-station links. [USGS data release](https://doi.org/10.5066/P13UNTFB)
- **Gieder et al. (2024), USDA Green Mountain National Forest Volume 1 (2016–2022).** LILA AMMonitor images and sequence annotations from this Vermont project provide the external deer evaluation. [USGS data release](https://www.usgs.gov/data/usda-green-mountain-national-forest-volume-1-2016-2022)
- **Jones et al. (2024), New Hampshire Fish and Game Department Volume 1.** The LILA AMMonitor subset supplies the New Hampshire training sequences for the controlled regional comparison. [USGS data release](https://www.usgs.gov/data/new-hampshire-fish-and-game-department-volume-1)

## Software and model weights

- The model uses TorchVision MobileNetV3-Small with `IMAGENET1K_V1` weights. Exact Python package pins are in `requirements.txt`. [Python](https://www.python.org/) · [Pillow](https://python-pillow.org/) · [PyTorch](https://pytorch.org/) · [TorchVision](https://pytorch.org/vision/)
- Jupyter, IPython, and Matplotlib support the analysis notebook and plots. [Jupyter](https://jupyter.org/) · [IPython](https://ipython.org/) · [Matplotlib](https://matplotlib.org/)
- The local website uses React, React DOM, React Three Fiber, Three.js, and Vite. The exact frontend versions are recorded in `web/package-lock.json`. [React](https://react.dev/) · [React Three Fiber](https://r3f.docs.pmnd.rs/) · [Three.js](https://threejs.org/) · [Vite](https://vite.dev/)

## Website data and assets

- Terrain elevation comes from **USGS 3D Elevation Program (3DEP)**. Land-cover layers come from **MassGIS Land Cover/Land Use 2016**; hydrography comes from **MassDEP**, with USGS and MassGIS source data. The terrain manifest and provenance file record the current crop, credits, and source metadata.
- The scene's `trail_cam.glb` is **Trail Cam** by ionizedgames, licensed CC BY 4.0. The viewer adapts its scale and orientation. [Original model](https://sketchfab.com/3d-models/trail-cam-a2e59d4bfbe0421682bebc4215b28b06) · [License](https://creativecommons.org/licenses/by/4.0/)
- The optional local animated deer came from the CGTrader Animals pack. The local-only intro trunk and bark maps derive from `Pine.obj` and `Texture.rar`. Both asset groups are Git-ignored while provenance and redistribution terms are unresolved. The clean checkout uses a procedural intro trunk. [CGTrader listing](https://www.cgtrader.com/items/4637829/download-page)
- The static and REC overlay clips were supplied by the student for the viewer. The site tints the transition clip and keys the green from the REC overlay.
- The procedural vegetation, terrain materials, and viewer UI were developed for this project. EZ-Tree's seeded branching and Florasynth's Douglas fir editor informed design; their code and assets are not included.

## AI assistance

I used OpenAI Codex for syntax help and to refactor scripts into reusable functions. It helped write parts of the data pipeline that parse and join trail-camera metadata, build image manifests, and automate download and validation checks. I also used it to adapt the PyTorch training and evaluation code, develop the checkpoint system for saving and comparing model runs, and track changes to the Jupyter notebook as the workflow evolved. Codex helped troubleshoot dependency and runtime errors and connect the Three.js contracts to the ML data. Comments in the source files identify specific AI-assisted contributions.
