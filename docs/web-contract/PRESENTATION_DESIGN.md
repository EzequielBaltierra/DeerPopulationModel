# Final demo presentation proposal

Keep the Three.js forest and camera transitions as the entry point. Give the data three stable destinations: **Explore stations**, **Live evaluation**, and **Model analysis**. Use the same capture viewer and score display across them. This proposal uses the existing [web contract and fixtures](README.md).

## Explore stations

**Recommended desktop layout:** Keep the selected station's forest view visible beside an opaque review panel. Give the panel independent scrolling. On narrow screens put the panel below the scene and keep the station list accessible. Keep a keyboard-accessible station list alongside the map so the data is reachable without positioning the 3D camera. Mark the scene pins as illustrative. The USGS ID refers to a real source station.

1. **Station header.** Show the scene alias, USGS station ID, recorded sample date range, and equipment IDs. Distinguish a station from the cameras used there. Place the release model name and source link under “Station details.” Use the actual sampled date range, with local source timestamps.
2. **Sample summary.** Lead with reviewed bursts, labeled deer bursts, and model deer detections. Give the denominator alongside each count. A compact outcome summary can add detected deer, missed deer, false alarms, and correct non-deer. Scope these to the displayed archive and say when a filter changes the counts.
3. **Timeline and list.** Use a date-spaced sequence timeline, with compact monthly bins at the overview level. Each mark represents one sampled burst or a labeled count of sampled bursts. A click on a month narrows the chronological list. Start with **All captures**, **Deer**, **Misses**, and **False alarms**. Leave equipment filtering in station details until needed. Keep the selected burst visible and offer previous/next. Provide the same results in a keyboard-operable list. Avoid interpolating between capture dates.
4. **Selected capture.** Show a large frame, a strip of up to three frames, the exact capture time and equipment, and separate **Source annotation** and **Saved model decision** rows. Show per-frame scores and a common cutoff marker. The highest scoring frame gets a label such as “Deciding frame,” with manual frame navigation and optional play/pause. “Other animal” or a named species is a source annotation. The model's output is deer versus non-deer.
5. **Replay.** Use **Score recorded capture** for the reserved set. Reveal the live result after the user runs it. Describe the inputs as previously recorded holdout bursts set aside for this demo. Do not add the replay to historical station counts.

For the initial history view, the checked fixtures give these counts. They exclude six reserved replay bursts per station.

| Station | History | Labeled deer | Model deer detections | Missed deer | False alarms |
| --- | ---: | ---: | ---: | ---: | ---: |
| MA0399 | 101 | 24 | 17 | 10 | 3 |
| MA0404 | 108 | 16 | 14 | 4 | 2 |
| MA0414 | 76 | 6 | 13 | 3 | 10 |

Use MA0404 for a clear detection example and MA0414 for a false-alarm example. These curated records illustrate what the model sees. They do not establish local abundance, camera effort, or time trends.

**Research basis.** Wildlife Insights places its deployment map and aggregate information in a summary, then lets people filter and review images by deployment. Its sequence review groups the frames as one review unit. Camera-trap-specific design research similarly recommends surfacing the episode and its related images during review. The hierarchy follows overview, filtering, and on-demand detail. [Wildlife Insights project layout](https://www.wildlifeinsights.org/get-started/basics/projects) · [Sequence review](https://www.wildlifeinsights.org/get-started/identify-images/sequence-projects) · [Camera-trap design patterns](https://doi.org/10.1002/ece3.5767) · [Shneiderman's information-seeking framework](https://hci.stanford.edu/courses/cs448b/papers/shneiderman96eyes.pdf)

## Live evaluation

**Recommended desktop layout:** Two columns for **Input** and **Result**. Stack them on small screens. Make **Score a recorded example** the fastest demo path and keep **Upload images** beside it. Each request accepts one to three ordered frames from one capture. Provide thumbnails and a clear primary **Run model** action.

The result should answer three questions in order:

1. **What was the decision?** Display “Deer detected” or “Deer not detected,” then the maximum model score and the **0.80** cutoff. Call it a model score. It has not been calibrated as a probability of deer presence.
2. **Why that result?** Align one score bar with each image. Use the same 0–1 scale, a visible cutoff line, and a text label on the frame with the maximum score. State that any selected frame at or above the cutoff makes the burst positive. If a recorded example has a reference annotation, reveal it separately after scoring. For uploads, display “Reference annotation unavailable.”
3. **What ran?** Put the active release ID, frame count, and server request duration in a subdued footer. Label the source as recorded replay or upload. Include loading, validation error, no local examples, and server unavailable states. The request duration measures that run, while the benchmark belongs in model analysis.

Keep the fixed cutoff visible and link to model analysis. This screen demonstrates the validated inference path. A threshold slider would be a separate diagnostic feature.

## Model analysis

**Recommended layout:** A model card with **Results**, **How it works**, and **Experiments and limits** in that order. Use one main comparison table or figure per section. Keep the model version and dataset scope next to the metrics.

- **Results.** Lead with deer F1 **0.6531**, precision **61.0%**, recall **70.3%**, and scope **899 Massachusetts test sequences from 11 held-out stations**. Follow with a compact confusion matrix with explicit axes “Reference” and “Model”: 64 detected deer, 27 missed deer, 41 false alarms, 767 correct non-deer. Include 92.4% accuracy as secondary context, alongside a note that only 91 of the 899 sequences contain deer. Show the training-majority baseline in a small comparison row. Describe the Massachusetts test as an existing holdout used during development.
- **How it works.** Present one strip: LILA burst → resize and center crop → frozen ImageNet MobileNetV3-Small → 576 pooled features per frame → trained linear head → maximum score → 0.80 decision. Mark the CNN as frozen and the head as trained. State that training uses a single binary loss per labeled sequence. Below it, show station-disjoint data sizes: 2,392 training sequences and 4,921 training frames, 746 validation sequences, and 899 test sequences. Put seed 2028, AdamW, batch size 32, weight decay 0.01, learning rate 0.01, and the selected epoch 6 in a technical details disclosure.
- **Experiments and limits.** Use a short validation-only comparison table for learning rate, frozen versus unfrozen final block, and center crop versus wider frame. Label matched-subset experiments, such as class balance, with their own sample size. Show a clear missed deer and false alarm with reference labels, and link back to the station reviewer. Include the one- and three-frame CPU median and p95 table with the timing scope. Vermont can appear as a historical external check only if the exact historical checkpoint and cutoff are visible beside the result.

**Research basis.** Model card guidance calls for intended use, evaluation conditions, performance, and limits. State that this model reviews sampled bursts for deer presence, and that comparing site activity or estimating populations would require sampling effort and coverage information. Use text and shape as well as color for outcomes, visible keyboard focus, and a readable table equivalent for charts. [Model Cards for Model Reporting](https://research.google/pubs/model-cards-for-model-reporting/) · [GBIF camera-trap data guidance](https://docs.gbif.org/camera-trap-guide/en/) · [WCAG 2.2](https://www.w3.org/TR/WCAG22/)

## Decisions before implementation

| Decision | Recommended choice | Alternative |
| --- | --- | --- |
| Station layout | Scene plus a dedicated review panel | Full-width timeline after entering a station if the panel feels too narrow during recording |
| Main timeline control | Date overview plus compact chronological burst list | A simpler month selector and list for the first implementation |
| First live interaction | Recorded replay with one clear run action | Lead with upload if the main demo will use user-provided images |
| Analysis lead | Deer F1, precision, recall, then counts | Confusion matrix first for a technical walkthrough focused on errors |

Implement the station review once for all three stations, then reuse its burst viewer and score bars in Live evaluation. Build Model analysis from the release evaluation fixture and the compact experiment records. The experimental comparisons and CPU results need a separate data mapping beyond the v1 release evaluation fixture. Use the approved choice above to prioritize the first version.
