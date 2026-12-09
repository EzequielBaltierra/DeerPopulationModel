# Setup and reproducibility

Run the Python commands from the repository root. The recorded release uses Python 3.14.2 and the pinned CPU dependencies.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --index-url https://download.pytorch.org/whl/cpu -r requirements.txt
```

## Reproduce the model

Use the submitted seed-2028 manifests to download the selected frames. Then train both arms of the matched final-block experiment or evaluate the saved submission checkpoint. Allow the downloader to finish writing its report before starting training. If upstream availability changes, compare the new download summary with the recorded coverage in the data verification record.

```powershell
.\.venv\Scripts\python.exe -B -u -m src.prepare download --purpose model --workers 24
.\.venv\Scripts\python.exe -B -u -m src.fine_tune --output models/matched_repeat
.\.venv\Scripts\python.exe -B -u -m src.evaluate --checkpoint models/submission/checkpoint.pt --output models/submission_ma_repeat
```

Choose fresh output directories on subsequent runs. The matched trainer uses the same original initialization from `models/submission/initial_head.pt` for both arms. It saves the frozen control, the selected fine-tuned checkpoint, and both validation histories. To evaluate a rerun, substitute `models/matched_repeat/checkpoint.pt`. The saved checkpoint contains its validation cutoff. Raw images and activation caches are under `data/cache/`. The [three-rate tuning exercise](notebooks/walkthrough.ipynb) and [standardized two-state review](#review-saved-checkpoints-on-common-test-cohorts) have separate entry points.

### Optional preprocessing comparison and benchmark

```powershell
.\.venv\Scripts\python.exe -B -u -m src.compare_crops --output data/cache/crop_repeat
.\.venv\Scripts\python.exe -B -u -m src.benchmark_cpu --comparison data/cache/crop_repeat --output models/cpu_benchmark_repeat
```

The crop comparison uses the release station split and training sample. It recomputes alternative image features, trains a fresh head, and selects the transform using Massachusetts validation F1. The benchmark measures local CPU inference for that selection.

## Rebuild the manifests from public sources

Extract the USGS release linked in [ATTRIBUTION.md](ATTRIBUTION.md) and run the commands below before the model steps. The acquisition command downloads the LILA archive when `--annotations` is omitted.

```powershell
.\.venv\Scripts\python.exe -B -m src.prepare acquire --usgs-dir "path\to\MAWildlifemonitoring"
.\.venv\Scripts\python.exe -B -m src.prepare verify
.\.venv\Scripts\python.exe -B -m src.prepare join
.\.venv\Scripts\python.exe -B -m src.prepare inventory
.\.venv\Scripts\python.exe -B -m src.prepare split --seed 2028
.\.venv\Scripts\python.exe -B -m src.prepare sample --seed 2028
```

See the [data verification record](docs/DATA_VERIFICATION.md) for join checks, sample coverage, and pilot evidence. The pilot is optional for reproduction.

### Stage the larger Massachusetts sample

```powershell
.\.venv\Scripts\python.exe -B -u -m src.expand_massachusetts
```

This stages 4,000 training, 1,250 validation, and 1,500 in-state test sequences under `data/cache/ma_expansion_2028/`. It preserves the existing station assignments and complete release sequences, adds new samples with seed 2028, and reuses previously verified local frames. Use `--plan-only` to generate the candidate manifests before downloading. The existing release still uses the smaller sample. Keep the Green Mountain National Forest holdout separate for out-of-state testing.

## Open the walkthrough

From a fresh clone, extract the exact Massachusetts and Vermont manifests and download the selected frames. If you already staged and verified the same sample, use that cache.

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-notebook.txt
.\.venv\Scripts\python.exe -m zipfile -e data/expanded_manifests_2028.zip data/cache/ma_expansion_2028
.\.venv\Scripts\python.exe -u -m src.prepare download --data data/cache/ma_expansion_2028 --purpose model --workers 24
.\.venv\Scripts\python.exe -u -m src.prepare download --data data/cache/ma_expansion_2028/vermont --purpose external --dataset usda-green-mountain-nf-vol1 --workers 24
```

Open [walkthrough.ipynb](notebooks/walkthrough.ipynb) in Jupyter or VS Code and select the project `.venv` kernel. Run **Setup** and **Inventory** first to verify the cache. Run All trains the three learning rates from a fresh output path, compares regularization settings and optimizers on validation, then scores Massachusetts and Vermont and writes the figures. With saved matching results, the notebook verifies and reuses them. Set `RUN` to `ROOT / "models/final_repeat_2028"` to repeat training and evaluation.

### Optional Massachusetts and New Hampshire comparison

With the expanded checkpoint saved, the notebook dependencies installed, and the AMMonitor annotation archive staged at `data/raw/ammonitor-camera-traps.zip`, run these two commands from the repository root.

```powershell
.\.venv\Scripts\python.exe -u -m src.compare_regions --stage
.\.venv\Scripts\python.exe -u -m src.compare_regions
```

The first command selects and verifies 1,000 New Hampshire bursts. The second replaces 1,000 Massachusetts training bursts while preserving the total size and class mix, fits the head, and applies Massachusetts validation cutoffs to the same Vermont test bursts for both checkpoints. Outputs are saved to `models/ma_nh_2028/`.

### Review saved checkpoints on common test cohorts

With the expanded feature caches and the optional interstate comparison prepared, run the evaluation and render its comparison chart.

```powershell
.\.venv\Scripts\python.exe -u -m src.rank_checkpoints --include-crop
.\.venv\Scripts\python.exe -m src.checkpoint_review
```

This uses the saved checkpoints available in the local workspace, including archived development weights. The inventory reports missing files and duplicate weights. Use the published result tables to review the historical checkpoint comparisons without restoring archived weights. Omit `--include-crop` for the quick pass using cached center-crop features. The wider crop evaluates with its own transform.

## Run the website

```powershell
npm ci --prefix web
npm run build --prefix web
.\.venv\Scripts\python.exe web/tools/serve.py
```

Open the local address printed by the server. Upload one to three frames or choose a recorded example after downloading the model images. The viewer uses `models/submission/checkpoint.pt` and its matching test results. After changing the published model, regenerate those web fixtures with `python -m src.export_web_demo`. See [web/README.md](web/README.md) for controls and terrain assets.

The [station and evaluation handoff](docs/web-contract/README.md) contains the draft web API contract and real fixtures for the three-station demo.
