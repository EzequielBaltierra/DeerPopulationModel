# AMMonitor Trail-Camera Deer Review

This ECE 386 / CS 372 final project extends LILA's AMMonitor collection with a PyTorch workflow and a Three.js viewer for reviewing possible white-tailed deer encounters. It links opensource remote wildlife monitoring data to Massachusetts station records and tests how reliably the classifier works on stations not yet seen.

## What it Does

The Python pipeline joins LILA AMMonitor captures to USGS Massachusetts station and equipment records, splits the data by station, and trains a deer-presence classifier on up to three frames per burst. The Three.js viewer places three illustrative pins on Wendell terrain and links them to real recorded timelines. It also shows the release model's evaluation and runs local inference on recorded or uploaded bursts to demonstrate model capability for those with trail cameras or remote monitoring deer populations.

## Quick Start

Open the [public Wendell Cam demo](https://ezequielbaltierra.dev/DeerPopulationModel/) to browse station recordings and replay saved predictions. For fresh inference and uploads, run the local viewer from the repository root.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --index-url https://download.pytorch.org/whl/cpu -r requirements.txt
npm ci --prefix web
npm run build --prefix web
.\.venv\Scripts\python.exe web/tools/serve.py
```

Open the local address printed by the server. See [SETUP.md](SETUP.md) for the data, training, and evaluation commands.

## Video Links

- [Product demo](https://drive.google.com/file/d/1_Bvg9Z_59ucL2obAXTasM9E71GojlmN9/view)
- [Technical walkthrough (Drive folder)](https://drive.google.com/drive/folders/1kiR6XmfhWS22EWtGdLqUbUU0yo3ltNMv?usp=sharing)

## Evaluation

The submission model fine-tunes the final MobileNetV3-Small block and a linear deer head. Massachusetts validation selected epoch 2 and cutoff 0.80. The checkpoint led on equal-weight Massachusetts and Vermont average precision at **0.667**.

| Held-out cohort | Average precision | Deer F1 | Deer found | False alarms |
| --- | ---: | ---: | ---: | ---: |
| Massachusetts, 899 bursts | 0.757 | 0.698 | 59 of 91 | 19 |
| Vermont, 897 bursts | 0.577 | 0.510 | 62 of 138 | 43 |

The mixed Massachusetts and New Hampshire model led in Vermont F1 at 0.541. The test sets were reused during development. The public and local viewer now show predictions from the submission model.

[Submission checkpoint](models/submission/checkpoint.pt) · [Executed notebook](notebooks/walkthrough.ipynb) · [Per-model comparison](models/checkpoint_comparison_2028/two_state_review.md) · [Rubric evidence](docs/RUBRIC_EVIDENCE.md)

## Individual Contributions

I chose the project and data sources, designed the fine-tuning and evaluation comparisons, selected the submission model, and implemented front end Three.js. I used OpenAI Codex for syntax help, refactoring scripts into reusable functions, parsing metadata, automating downloads, and working through implementation bugs. [Attribution](ATTRIBUTION.md) documents the AI-assisted code and external sources.
