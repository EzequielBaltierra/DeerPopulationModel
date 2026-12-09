# Local web deployment check

The React and Three.js viewer built with `npm run build --prefix web`. The CPU inference service loaded `models/release/checkpoint.pt` and used its 0.80 cutoff.

| Recorded example | Frames | Reference | Live score | Deer detected |
| --- | ---: | --- | ---: | --- |
| Deer | 2 | Deer | 0.950 | Yes |
| Empty | 2 | Empty | 0.279 | No |
| Other animal | 3 | Other animal | 0.461 | No |

`GET /api/examples` returned all three examples. `POST /api/evaluate` ran the saved PyTorch model on each. Station endpoints for MA0399, MA0404, and MA0414 returned HTTP 200. [Setup](../../SETUP.md#run-the-website)

The same endpoint was tested with direct JPEG uploads from four rehearsal bursts. The three examples above reproduced their saved scores. A fourth reference-labeled deer burst, MA0399 sequence 01073, scored 0.7003 and was missed at the 0.80 cutoff.

The GitHub Pages demo includes the same three replay examples, three 30-capture station timelines, and the model analysis. The browser presents saved predictions. The local verification above demonstrates fresh inference. [Public demo](https://ezequielbaltierra.dev/DeerPopulationModel/)

## Submission model update

The public replay and loopback service now use the matched final-block checkpoint at epoch 2 and cutoff 0.80. Local inference and published replay both identify the new deer example, MA0399 sequence 01141. The current evaluation panel reports 59 of 91 deer bursts found in Massachusetts and 62 of 138 in Vermont at the saved cutoff. [Public metrics](https://ezequielbaltierra.dev/DeerPopulationModel/demo/evaluation.json) · [Published replay](https://ezequielbaltierra.dev/DeerPopulationModel/demo/examples.json)
