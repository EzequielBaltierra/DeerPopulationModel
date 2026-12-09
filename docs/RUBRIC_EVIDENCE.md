# Rubric evidence

The tables below link to the project’s implementation, experiments, and results. The self-assessment was submitted separately through Gradescope.

## Verified GitHub evidence

The public `gh-pages` branch at `db6da26` contains the compiled viewer, recorded predictions from the selected final-block checkpoint, station timelines, evaluation statistics, and credits. The course source, trained checkpoint, executed notebook, ML evidence, and revised scripts are published on [GitHub main](https://github.com/EzequielBaltierra/DeerPopulationModel/tree/main). The citations below are paths in the course repository.

| Public functionality | Verified GitHub citation |
| --- | --- |
| Working public interface | [Live viewer](https://ezequielbaltierra.dev/DeerPopulationModel/) · [Published build tree](https://github.com/EzequielBaltierra/DeerPopulationModel/tree/db6da26322a8fc484650d8a56911a43b8a099539) |
| Recorded evaluation and station timelines | [Replay labels, previews and saved scores](https://github.com/EzequielBaltierra/DeerPopulationModel/blob/db6da26322a8fc484650d8a56911a43b8a099539/demo/examples.json) · [Published station files](https://github.com/EzequielBaltierra/DeerPopulationModel/tree/db6da26322a8fc484650d8a56911a43b8a099539/demo/stations) |
| Model results and credits | [Published evaluation data](https://github.com/EzequielBaltierra/DeerPopulationModel/blob/db6da26322a8fc484650d8a56911a43b8a099539/demo/evaluation.json) · [Published credits](https://github.com/EzequielBaltierra/DeerPopulationModel/blob/db6da26322a8fc484650d8a56911a43b8a099539/credits.txt) |

The public site demonstrates recorded results. Fresh PyTorch inference is demonstrated through the local viewer, so the public site alone supplies partial evidence for the functional deployment criterion.

## Project framing

Help reviewers find white-tailed deer encounters in archived trail-camera bursts and measure how reliable the classifier is at unfamiliar stations. The viewer connects real captures and predictions to three illustrative pins on georeferenced Wendell terrain. Each positive sequence is a detected encounter. Population estimation requires additional data and methods.

Prior work demonstrates that CNNs can help review large camera-trap datasets and that performance can drop at unfamiliar sites. Those findings motivate the station-level split and separate Vermont evaluation. [Norouzzadeh et al., PNAS 2018](https://pmc.ncbi.nlm.nih.gov/articles/PMC6016780/) · [Beery et al., ECCV 2018](https://www.ecva.net/papers/eccv_2018/papers_ECCV/html/Beery_Recognition_in_Terra_ECCV_2018_paper.php)


## Machine Learning

These 15 rubric items reference the submitted evidence. The Machine Learning category is capped at 73 points.

| Handout item | Points | Evidence |
| --- | ---: | --- |
| Modular code design with reusable functions and classes rather than monolithic scripts | 3 | [Notebook](../notebooks/walkthrough.ipynb) calls `verified_sequences`, `tune_sequence.run`, and `evaluate`. [Dataset class](../src/dataset.py) and [PyTorch model](../src/model.py) expose shared interfaces. |
| Implemented proper train/validation/test split with documented split ratios | 3 | [Station split code](../src/split.py), [seed-2028 station assignments](../data/station_split.csv), and [verification](DATA_VERIFICATION.md#massachusetts-expansion-for-the-final-run) document 50/11/11 stations. The [submission training record](MODEL_TRAINING.md#submission-model) identifies the original 2,392/746/899 complete MA bursts used for training, validation and shared test. |
| Created baseline model for comparison | 3 | [`evaluate`](../src/evaluate.py) computes a training-majority constant baseline. [MA test table](../models/final_2028/test/test_metrics.csv) compares it with the trained model on the same sequences. |
| Applied regularization techniques to prevent overfitting | 5 | [`MaxLogitHead`](../src/train_sequence.py) implements 20% dropout. [`fit`](../src/tune_sequence.py) adds explicit L2 at 0.001. [Four validation arms](../models/final_2028/regularization/validation_summary.csv) compare both techniques independently and together, with weight decay fixed at zero. |
| Conducted systematic hyperparameter tuning using validation data or cross-validation | 5 | [`run`](../src/tune_sequence.py) compares three learning rates. [Validation table](../models/final_2028/validation_summary.csv) records selected epochs, F1 cutoffs, and accuracy operating points. |
| Implemented preprocessing pipeline addressing at least two substantive data quality challenges with documented evidence of impact on model performance | 7 | [Class-mix comparison](MODEL_TRAINING.md#class-balance-comparison) holds station counts and sample size fixed. [Crop comparison](MODEL_TRAINING.md#image-crop-comparison) tests trim-and-pad for edge truncation and burned-in camera telemetry. Both sections link controlled validation tables. |
| Collected or constructed original dataset through substantial engineering effort with documented methodology | 10 | [Join method](DATA_VERIFICATION.md#2-filename-to-station-join) links LILA filenames to USGS visits, stations and equipment. [Station inventory](../data/cameras.csv) and [exact final manifest archive](../data/expanded_manifests_2028.zip) record the resulting dataset. The photos and labels are sourced from the original datasets. |
| Compared multiple optimizers with documented evaluation | 5 | [`compare_optimizers`](../src/compare_regularization.py) compares AdamW, SGD, and RMSprop at one shared learning rate. [Validation results](../models/final_2028/optimizers/validation_summary.csv) record the outcome. |
| Used a pretrained model as a frozen feature extractor with a custom classifier head | 5 | The independently evaluated [frozen web release](../models/release/test/test_metrics.csv) uses [`DeerClassifier`](../src/model.py) as a frozen extractor and [`MaxLogitHead`](../src/train_sequence.py) as the custom head. |
| Deployed model as functional web application with user interface | 10 | **Conditional.** The [public replay](https://ezequielbaltierra.dev/DeerPopulationModel/) shows saved predictions. The [live UI](../web/src/model-panels.jsx), [inference server](../web/tools/serve.py), and [local deployment check](evidence/web_demo_2028.md) verify fresh image inference for grading via the local setup. |
| Measured and reported inference time, throughput, or computational efficiency | 3 | [CPU benchmark](MODEL_TRAINING.md#cpu-inference-benchmark) and [latency CSV](evidence/cpu_latency_2028/latency_summary.csv) record median and p95 for 40 timed requests per input size. |
| Used at least three distinct and appropriate evaluation metrics for your task | 3 | [Metrics code](../src/metrics.py), [submission test results](../models/submission/test_comparison.csv), and [executed notebook](../notebooks/walkthrough.ipynb) show precision, recall, F1, average precision and confusion counts. |
| Analyzed model behavior on edge cases or out-of-distribution examples | 5 | The [standardized checkpoint review](../models/checkpoint_comparison_2028/two_state_review.md) compares each saved state on the same Massachusetts and Vermont bursts. The [interstate follow-up](MODEL_TRAINING.md#fixed-size-interstate-training-comparison) controls training sample size and class mix when changing geographic coverage. |
| Conducted ablation study systematically varying at least two independent design choices with controlled comparisons | 7 | [Training unit comparison](evidence/sequence_2028/validation_metrics.csv) changes first-frame to burst supervision with max scoring. [Trainable layers comparison](evidence/final_block_comparison_2028/validation_summary.csv) tests freezing versus unfreezing the final CNN block at matched settings. [Comparison figure](../models/final_2028/development_comparisons.png) shows both results. |
| Completed project individually without a partner | 10 | [Individual Contributions](../README.md#individual-contributions) and [AI attribution](../ATTRIBUTION.md#ai-assistance) describe the student role and tools. |

## Following Directions

| Handout item | Points | Evidence |
| --- | ---: | --- |
| Self-assessment with up to 15 ML claims and evidence | 3 | Submitted separately on Gradescope. |
| Setup, attribution, dependency file | 1 each | [SETUP](../SETUP.md) · [ATTRIBUTION](../ATTRIBUTION.md) · [requirements](../requirements.txt) · [notebook requirements](../requirements-notebook.txt) |
| What it Does, Quick Start, Evaluation | 1 each | [What it Does](../README.md#what-it-does) · [Quick Start](../README.md#quick-start) · [Evaluation](../README.md#evaluation) |
| Individual Contributions for group projects | 1 | The [solo statement](../README.md#individual-contributions) is included for context. |
| Self-reflection in the self-assessment | 3 | Included in the submitted self-assessment. |

## Project Cohesion and Motivation

| Handout item | Points | Evidence |
| --- | ---: | --- |
| README has a single goal or research question | 3 | [Project overview](../README.md) and [What it Does](../README.md#what-it-does) connect deer review, source station records, and the viewer. |
| Meaningful research question or real-world application grounded in research | 3 | The two camera-trap papers above motivate automated review and evaluation at unfamiliar sites. |
| Technical walkthrough shows components working together | 2 | The [notebook](../notebooks/walkthrough.ipynb), [station data contract](web-contract/README.md), and [viewer verification](evidence/web_demo_2028.md) trace the path from source records to displayed predictions. |
| Progression from problem through evaluation | 2 | The [notebook](../notebooks/walkthrough.ipynb) follows the workflow from the source join and station split through validation and held-out evaluation. |
| Design choices explicitly justified | 2 | The [training record](MODEL_TRAINING.md) and comparison figures justify class sampling, crop, burst loss, and frozen features. |
| Evaluation metrics measure the objective | 2 | [Prioritizing missed deer](MODEL_TRAINING.md#prioritizing-missed-deer) compares the deer recovered and extra bursts reviewers would inspect as the cutoff moves. |
| Claimed work contributes to the project goal | 2 | The [class-balance and crop comparisons](MODEL_TRAINING.md#class-balance-comparison) evaluate classification performance. The [CPU benchmark](MODEL_TRAINING.md#cpu-inference-benchmark) measures review latency. |
