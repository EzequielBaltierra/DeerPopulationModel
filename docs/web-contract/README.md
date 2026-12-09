# Station timeline and model data contract

The v1 [JSON fixtures](v1/) are generated from the release checkpoint's saved evaluation and real LILA/USGS captures. The local server loads the three station fixtures and scores uploads from the saved checkpoint. The frontend imports the evaluation fixture at build time.

## Demonstration stations

| Source station | Why include it | Fixture |
| --- | --- | --- |
| MA0399 | Existing station integration with both detections and misses | [MA0399.json](v1/MA0399.json) |
| MA0404 | Multiple correct deer detections and a mix of empty and other-animal bursts | [MA0404.json](v1/MA0404.json) |
| MA0414 | More false alarms on other animals for a useful comparison in the demo | [MA0414.json](v1/MA0414.json) |

Use the USGS IDs above as station data keys. Scene pin names and positions are presentation choices for the illustrative terrain. The contract carries no exact coordinates. Sort the timeline by the source capture time. Its gaps represent gaps in the sampled evaluation records. Counts describe this sample of bursts.

## HTTP contract

Paths are relative to the viewer root. JSON scores and metrics are numbers on [0, 1]. Format percentages in the UI.

| Request | Response or fixture | Status |
| --- | --- | --- |
| `GET ./api/stations` | [stations.json](v1/stations.json) | Proposed catalog |
| `GET ./api/stations/{stationId}` | A station fixture with `schemaVersion`, `station`, `modelId`, `split`, `history`, and `reserved` | The local server supports all three fixture IDs and samples the history for display. |
| `GET ./api/examples/{id}/preview/{index}` | Local JPEG thumbnail. Index is zero-based within the previews array. | Available when the matching image exists in the model cache. |
| Build import | [evaluation.json](v1/evaluation.json) | The only web report source for release metrics and historical comparisons. |
| `POST ./api/evaluate` | `scores`, `score`, `threshold`, `detected`, `seconds` | Existing multipart endpoint. Proposed additive fields are `modelId`, `mode` (`upload` or `reserved_replay`), and `exampleId` when applicable. |

The inference form accepts one `example` containing a server-issued ID, or one to three `frames` file parts in capture order. The aggregate is the maximum frame score and `detected` means `score >= threshold`. Unsuccessful calls return `{"error": "…"}`. A missing station or preview returns 404. A known station with an empty cache can show saved scores and dates while displaying a preview-unavailable state.

### Timeline entries

- **Common fields:** `id` is the preview and scoring API key for this release snapshot. `sequenceId` is the source identifier for data joins. `capturedAt` is the source-local first selected frame timestamp, or null when unavailable. Do not append a UTC offset. `frames` counts scored frames, `frameIndices` holds original frame positions, and `equipmentIds` contains source equipment IDs. `previews` is in frame order and may be empty.
- **History:** `referenceLabel` is the sequence annotation group (`deer`, `other_animal`, or `empty`). `sourceLabels` holds the original annotations found on the selected frames. `scores`, `score`, `threshold`, and `detected` come from saved release predictions. An annotation can name an animal species. This classifier's prediction is binary deer presence.
- **Reserved:** Use these preselected captured bursts for a live forward pass through the local model. The timeline payload withholds annotation and prediction fields for these entries. They were already scored in the offline holdout. Label the action “Score recorded capture” or explain that “new” refers to the live scoring action. Leave saved history and evaluation metrics unchanged after scoring.

### Evaluation and provenance

`v1/evaluation.json` is the website's canonical report. The exporter reads the release metrics and the compact CSV evidence for historical Massachusetts and Vermont tests and the validation comparisons. The evidence CSVs supply the reproducible inputs for this report. Web components consume the generated JSON directly. Refresh just the evaluation report with `python -m src.export_web_demo --evaluation-only`, then rebuild the website.

The evaluation fixture binds its `model.id` to the SHA-256 of `models/release/checkpoint.pt`. It includes encoder, aggregation, threshold, seed, selected learning rate and epoch, training and validation sizes, and the two saved test-method rows. Treat the saved Massachusetts evaluation as development evidence on 899 complete sequences across 11 held-out stations. Use its full confusion counts for the evaluation panel. The three timelines are curated views of a subset of that split, so calculate timeline counts from the station fixture and project-level metrics from the evaluation fixture.

If the viewer starts with a custom `--checkpoint`, identify live scores using that checkpoint's fingerprint. Preserve the existing release identity for offline history. Show the two identities distinctly if both are presented. Keep machine-local cache paths and checkpoint files behind the server. See the [training record](../MODEL_TRAINING.md) for model selection, comparisons, and the CPU benchmark.

## Ownership and regeneration

- **ML/data:** Maintain the checked-in JSON fixtures and exporter. The exporter joins `data/sequences.csv` and `data/model_download_report.csv` to the release test predictions, checks frame order and checkpoint identity, and includes preview URLs for locally verified frames.
- **Web:** The local viewer connects scene pins to the source IDs and keeps recorded history, replay, and upload states separate.

From the repository root:

```powershell
.\.venv\Scripts\python.exe -B -m src.export_web_demo
```

Use the submitted release artifacts and downloaded model cache to regenerate the fixture with working preview candidates. The export copies metadata only.
