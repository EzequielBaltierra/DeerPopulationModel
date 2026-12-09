# Data verification

## Massachusetts expansion for the final run

Seed 2028 preserved the existing station assignments and all 4,037 complete Massachusetts release sequences. The expansion added complete sequences from the same stations. The training sampler used 50% deer, 25% other animals, and 25% empty. Validation and test additions were randomly selected within their existing station groups from eligible multi-frame bursts. Four candidate frames failed download or decoding; the remaining candidates filled every requested quota.

| Staged split | Complete sequences | Verified frames | Stations or locations | Deer sequences |
| --- | ---: | ---: | ---: | ---: |
| Massachusetts training | 4,000 | 8,215 | 50 | 2,000 |
| Massachusetts validation | 1,250 | 2,843 | 11 | 164 |
| Massachusetts test | 1,500 | 3,213 | 11 | 158 |
| Vermont external test | 897 | 2,623 | 63 | 138 |

The Massachusetts train, validation, and test proportions are 59.3%, 18.5%, and 22.2% by sequence. By station they are 69.4%, 15.3%, and 15.3%.

The [exact frame and station manifests](../data/expanded_manifests_2028.zip) reproduce these samples without shipping source photos. The `vermont/` subdirectory preserves the previously evaluated Green Mountain National Forest sequence IDs for external testing. Vermont supplies no training or validation frames. The [setup commands](../SETUP.md#open-the-walkthrough) stage the manifests and score the expanded checkpoint.

## Camera text and model crop spot check

A seed-2028 spot check compared 12 original first frames with the release model's resize and center crop. It used one frame per station and four sequences from each of the deer, other-animal, and empty categories. The visible camera text included timestamps, temperatures, and camera identifiers. The center crop removed the visible text in all 12 examples. Species labels in the contact-sheet headers came from LILA annotations, outside the model inputs.

At station MA0400 the crop removed a visible deer near the left edge of the original frame. The [crop comparison](MODEL_TRAINING.md#image-crop-comparison) tested an aspect-preserving resize after trimming camera metadata bands.

## 1. Source import

On Dec 8, 2026, the terminal acquisition command staged the existing official LILA annotation ZIP and the four original USGS CSVs from local copies. It parsed the archive, checked required fields on every Massachusetts LILA image record, checked the USGS CSV headers, and recorded SHA-256 values in [source_provenance.json](../data/source_provenance.json).

| Input | Records confirmed |
| --- | ---: |
| LILA AMMonitor image catalog | 1,858,251 |
| LILA Massachusetts image subset | 143,321 |
| USGS media | 143,321 |
| USGS visits | 469 |
| USGS locations | 80 |
| USGS equipment | 94 |

The matching Massachusetts and USGS media totals are a coverage check. The next step is to match individual filenames and follow the USGS visit references to station and equipment records. The location count above is the number of rows in the source table.

The [walkthrough notebook](../notebooks/walkthrough.ipynb) uses the submitted manifests and links to the source rebuild commands in SETUP.md.

## 2. Filename-to-station join

All 143,321 Massachusetts records linked uniquely through the USGS media, visit, location, and equipment tables. The 74 LILA locations map to 74 distinct USGS location records. Twenty-three equipment IDs appear at more than one location.

The `MA0437` location has a blank `location_type` in the USGS source. Its 561 images still have matching media and visit records, a valid location key, and equipment records. The join preserves those links and reports the missing attribute separately. MA0437 was assigned to training in the working seed-2028 split.

The notebook traces `MA0391_0391_20230108_164119_73.JPG` to station MA0391 and equipment 0452. Use the matched station for split and map grouping. Use equipment as a separate field.

[Join summary](../data/join_summary.json) · [Station crosswalk](../data/station_crosswalk.csv)

## 3. Station and sequence inventory

The [camera inventory](../data/cameras.csv) contains 74 stations, 143,321 images, and 60,563 sequences. The per-station counts and capture dates agree with the working prototype for all 74 locations. No sequence had inconsistent frame indexes or reported lengths.

| Sequence label | Single frame | Multi-frame |
| --- | ---: | ---: |
| Deer | 1,086 | 3,906 |
| Other animal | 2,455 | 2,984 |
| Empty | 21,384 | 24,706 |
| Unresolved | 1,382 | 2,660 |

MA0437 stays in the inventory with 561 matched images and 276 sequences. Its missing location type remains blank. The notebook code cells reproduced the counts from the exported camera inventory. The next stage uses the inventory to reproduce the seed-2028 station split.

## 4. Reproduce the seed-2028 split

Candidate 910 had the lowest coverage error, 0.00587853, among 1,500 candidates. The regenerated assignment matched the working project's 52 training, 11 validation, and 11 test stations. The historical pilot stations stayed in training. So did VTDOME01 and VTDOME02, which lack labeled multi-frame sequences for the paired evaluation.

The image-level crosswalk now preserves each frame's original LILA animal labels, including multiple labels on a frame. The derived training target is still binary and excludes unresolved sequences. A separate multiclass experiment remains undecided.

[Station split](../data/station_split.csv) · [Coverage summary](../data/split_summary.json)

## 5. Seed-2028 verification pilot

The seeded selection chose MA0397, MA0405, and MA0434 from 30 eligible training stations. It requested 40 complete source sequences and 67 frames. The sample contained 12 deer, 12 other-animal, 12 empty, and 4 unresolved sequences. Each request retained the original frame labels, file URL, station ID, and equipment ID.

The downloader verified 62 images, covering 36 complete sequences. The five unavailable images returned HTTP 404 on both the primary Google Cloud bucket and the Azure mirror. The visual check covered nine frames across the three locations. Deer were visible in all three deer-labeled examples, and no animal was obvious in the three empty-labeled examples. Two small or distant non-deer subjects were difficult to verify at preview size.

The pilot checks source joins, selection, and decoding. No pilot statistics are included in model evaluation. An image can enter the model dataset only through that separate model selection.

[Sequence manifest](../data/sequences.csv) · [Image manifest](../data/images.csv) · [Pilot download report](evidence/pilot_download_report.csv)

## 6. Expanded model selection

Seed 2028 reproduced all 1,050 original model sequence IDs and 2,227 frame IDs before adding 3,000 sequences without replacement. The original station assignments and pilot rows remain intact. The expanded model sample has 4,050 sequences and 8,560 selected frames. No model sequence or image crosses station splits.

| Split | Sequences | Deer | Other animal | Empty | Selected images |
| --- | ---: | ---: | ---: | ---: | ---: |
| Train | 2,400 | 1,200 | 600 | 600 | 4,937 |
| Validation | 750 | 89 | 72 | 589 | 1,691 |
| Test | 900 | 91 | 81 | 728 | 1,932 |

[Model sample summary](../data/model_sample_summary.csv)

## 7. Expanded download verification

The expanded download verified 8,541 of 8,560 images in 404.16 seconds, including 22 compatible files reused from the pilot. Three files returned HTTP 404 on both Google Cloud and Azure. Sixteen failed image decoding. The selected IDs and split assignments were preserved.

| Split | Verified images | Complete selected sequences |
| --- | ---: | ---: |
| Train | 4,926 / 4,937 | 2,392 / 2,400 |
| Validation | 1,684 / 1,691 | 746 / 750 |
| Test | 1,931 / 1,932 | 899 / 900 |

A complete sequence has a verified file for every selected frame. Use the same complete validation and test sequences for both scoring approaches. The 899 complete test sequences contain 91 deer-positive, 81 other-animal, and 727 empty sequences.

[Download summary](../data/model_download_summary.csv) · [Per-image report](../data/model_download_report.csv) · [Download run](../data/model_download_run.json)

## 8. PyTorch data-loader check

The loader reconciled all 4,037 complete sequences with the download report and station split. Eight training first frames produced an image tensor of shape `(8, 3, 224, 224)` and a MobileNetV3 feature tensor of shape `(8, 576)`. Image and sequence IDs remained aligned with the batch. Both prototype checkpoint formats loaded on CPU and produced finite scores. The first-frame and sequence-trained model runs and their held-out evaluations are recorded in [MODEL_TRAINING.md](MODEL_TRAINING.md). The training record also covers the three learning rate runs and the completed comparison of frozen and trainable final CNN blocks.
