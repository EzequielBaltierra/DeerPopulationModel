# Standardized model comparison

Every checkpoint uses maximum frame score, the same 1,250 Massachusetts validation bursts for cutoff selection, and the same test bursts within each state. The main ranking averages Massachusetts and Vermont average precision, giving each state equal weight. State F1, recall and error counts use the cutoff selected for F1 on Massachusetts validation.

| Rank | Checkpoint | Two-state AP | Two-state F1 | MA AP | VT AP | MA F1 | VT F1 | MA deer found / false alarms | VT deer found / false alarms |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 1 | Matched final-block fine-tune | 0.667 | 0.604 | 0.757 | 0.577 | 0.698 | 0.510 | 59 / 19 | 62 / 43 |
| 2 | Mixed 3,000 MA + 1,000 NH | 0.660 | 0.579 | 0.716 | 0.603 | 0.618 | 0.541 | 67 / 59 | 76 / 67 |
| 3 | Burst-trained LR 0.001 | 0.650 | 0.608 | 0.725 | 0.575 | 0.702 | 0.514 | 60 / 20 | 65 / 50 |
| 4 | Early burst-trained head | 0.646 | 0.584 | 0.715 | 0.578 | 0.653 | 0.515 | 64 / 41 | 79 / 90 |
| 5 | Web release (LR 0.010) | 0.645 | 0.592 | 0.725 | 0.566 | 0.653 | 0.531 | 64 / 41 | 78 / 78 |
| 5 | Frozen head control | 0.645 | 0.592 | 0.725 | 0.566 | 0.653 | 0.531 | 64 / 41 | 78 / 78 |
| 7 | Expanded 4,000 MA | 0.630 | 0.556 | 0.691 | 0.569 | 0.601 | 0.511 | 61 / 51 | 68 / 60 |
| 8 | Early fine-tuned CNN | 0.622 | 0.581 | 0.681 | 0.562 | 0.663 | 0.500 | 58 / 26 | 65 / 57 |
| 9 | Early frozen CNN | 0.616 | 0.575 | 0.665 | 0.568 | 0.648 | 0.502 | 59 / 32 | 70 / 71 |
| 10 | Wider crop checkpoint | 0.580 | 0.525 | 0.620 | 0.539 | 0.539 | 0.511 | 41 / 20 | 67 / 57 |

## Review with recall-weighted cutoffs

Each cutoff maximizes F2 on Massachusetts validation. F2 gives more weight to recovering deer bursts.

| Checkpoint | MA missed / false alarms | VT missed / false alarms | MA F2 | VT F2 |
| --- | --- | --- | ---: | ---: |
| Matched final-block fine-tune | 23 / 47 | 65 / 73 | 0.710 | 0.523 |
| Mixed 3,000 MA + 1,000 NH | 15 / 158 | 42 / 143 | 0.635 | 0.607 |
| Burst-trained LR 0.001 | 21 / 115 | 41 / 177 | 0.638 | 0.587 |
| Early burst-trained head | 26 / 53 | 52 / 106 | 0.674 | 0.578 |
| Web release (LR 0.010) | 22 / 124 | 49 / 173 | 0.619 | 0.547 |
| Frozen head control | 22 / 124 | 49 / 173 | 0.619 | 0.547 |
| Expanded 4,000 MA | 28 / 94 | 53 / 107 | 0.605 | 0.571 |
| Early fine-tuned CNN | 25 / 107 | 48 / 182 | 0.615 | 0.546 |
| Early frozen CNN | 26 / 68 | 55 / 142 | 0.654 | 0.534 |
| Wider crop checkpoint | 21 / 190 | 27 / 278 | 0.561 | 0.590 |

## What changed in each checkpoint

- **Matched final-block fine-tune.** Burst supervision with both the last CNN block and the head updated.
- **Mixed 3,000 MA + 1,000 NH.** Same 4,000-burst budget with 1,000 bursts from New Hampshire.
- **Burst-trained LR 0.001.** Lower-rate frozen encoder and burst-supervised head.
- **Early burst-trained head.** Frozen CNN and burst-supervised head at learning rate 0.003.
- **Web release (LR 0.010).** Frozen encoder and burst-supervised checkpoint served by the web app.
- **Frozen head control.** Frozen encoder arm of the matched final-block comparison.
- **Expanded 4,000 MA.** Frozen encoder and head trained on 4,000 Massachusetts bursts.
- **Early fine-tuned CNN.** First-frame training with the final CNN block updated.
- **Early frozen CNN.** Frozen image encoder and deer head trained on first frames.
- **Wider crop checkpoint.** Burst-trained head after trimming camera metadata bands and preserving frame width.

Massachusetts has 899 shared test bursts with 91 deer. Vermont has 897 bursts with 138 deer. The expanded Massachusetts cohort, first-frame results, and results at F2 cutoffs are in [all scores](all_scores.csv). These test cohorts were previously evaluated.

[Figure](two_state_review.png) · [Full comparison](two_state_review.csv) · [Checkpoint inventory](checkpoint_inventory.csv)
