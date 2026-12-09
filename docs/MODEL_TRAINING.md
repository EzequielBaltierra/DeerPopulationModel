# Model training and evaluation

## Submission model

We selected the **matched final-block fine-tune** for its equal-weight Massachusetts/Vermont AP of **0.667**. The checkpoint is the epoch-2 state with a decision cutoff of 0.80. The best AP result on Vermont alone came from the separately evaluated interstate training sample. We use the existing test cohorts to compare the observed tradeoffs.

1. **Start from ImageNet MobileNetV3-Small.** Replace its original classifier with a seeded linear layer that maps 576 pooled features to one deer logit. Both arms begin from the same ImageNet weights and saved initial head.
2. **Train only the selected layers.** Keep 870,560 earlier CNN parameters frozen and cache the activations immediately before the last block. In the control, update only the 577 head parameters. In the fine-tuned arm, also update 56,448 parameters in the final 1×1 convolution and BatchNorm affine transform, for 57,025 trainable parameters. The BatchNorm running mean and variance stay fixed. The last block runs on each valid frame during every training batch, so gradients reach its trainable weights.
3. **Supervise the burst.** Select the first, middle and last available frames and apply the TorchVision center-crop preprocessing. Global average pooling produces one vector per frame. Apply the deer head, mask padding, and use the highest valid frame logit with binary cross-entropy against the sequence label.
4. **Match the training setup.** Both arms use the same 2,392 training and 746 validation bursts, seed 2028, batch size 32, AdamW with learning rate 0.01 and weight decay 0.01, and 25 epochs. Both select the checkpoint and cutoff by validation deer F1. At cutoff 0.80 the fine-tuned arm reached 0.680 validation F1 at epoch 2, and the frozen control reached 0.683 at epoch 6.

At the saved cutoff, the submission checkpoint found 59 of 91 deer bursts with 19 false alarms on shared Massachusetts, and 62 of 138 with 43 false alarms in Vermont. The scores were 0.698 and 0.510 deer F1 respectively. The current site uses this checkpoint. The earlier CPU benchmark measured the frozen-head release.

[Training code](../src/fine_tune.py) · [Submission checkpoint](../models/submission/checkpoint.pt) · [Validation history](../models/submission/validation_history.csv) · [Test comparison](../models/submission/test_comparison.csv) · [Per-model rankings](../models/checkpoint_comparison_2028/two_state_review.md)

## Expanded notebook run

Seed 2028 fixed the train, validation, and test station assignments. The expanded training sample contains 4,000 sequences and 8,215 frames. The unchanged architecture uses a frozen MobileNetV3-Small encoder, a linear deer head, and the maximum valid frame logit for the sequence BCE loss. Train batches of 32 were shuffled, with a 25-epoch budget, AdamW, and weight decay 0.01. Only the head learned parameters.

| Learning rate | Best F1 epoch | Validation deer F1 | F1 cutoff | Best accuracy cutoff at that epoch | Accuracy | Cutoff at ≤20 false alarms | Accuracy at ≤20 false alarms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0.001 | 23 | 0.6918 | 0.70 | 0.7019 | 92.80% | 0.7509 | 92.64% |
| 0.003 | 11 | 0.7025 | 0.70 | 0.7024 | 93.44% | 0.7024 | 93.44% |
| 0.010 | 7 | 0.7031 | 0.70 | 0.7059 | 93.20% | 0.7350 | 93.04% |

The highest observed validation accuracy across all 75 epochs was 93.44% from learning rate 0.003 at epoch 11. Its accuracy cutoff yielded 16 false alarms and therefore also won the constrained comparison. The checkpoint carried into both tests was chosen by deer F1, which selected learning rate 0.010 and epoch 7. Feature preparation took about 291 seconds and the three head fits, including their per-epoch validation loops, took about 55 seconds on this machine with reusable cached features.

[Sweeps](../models/final_2028/validation_summary.csv) · [Per-epoch results](../models/final_2028/validation_history.csv) · [Training curves](../models/final_2028/training_curves.png) · [Validation tradeoff](../models/final_2028/threshold_tradeoff.png)

### Prioritizing missed deer

For a review tool, a missed encounter can disappear from the review queue, while a false alarm takes a manual check. On the same 1,250 validation bursts and the same expanded checkpoint, a lower cutoff increased recall. The F2 score weights recall more heavily than precision.

| Validation cutoff | Deer found | Deer missed | False alarms | Recall |
| ---: | ---: | ---: | ---: | ---: |
| 0.7000, reported F1 cutoff | 103 | 61 | 26 | 62.8% |
| 0.6443, up to 20 additional false alarms | 109 | 55 | 44 | 66.5% |
| 0.5783, best F2 | 118 | 46 | 69 | 72.0% |

The F2 cutoff adds 58 sequences to the review queue, including 15 labeled deer bursts. This is a validation-only operating-point comparison. The recorded test results and viewer retain their original cutoffs. [Full cutoff sweep](../models/final_2028/validation_thresholds.csv)

### Regularization and optimizer comparisons

The regularization runs shared initialization, batches, learning rate 0.01, 25 epochs, and AdamW with zero weight decay. Explicit L2 adds 0.001 times the sum of squared head weights to the loss. Dropout randomly zeros 20% of frame embedding entries during training and is disabled in evaluation. All runs had the full epoch budget and retained a validation-selected snapshot. The control reports binary cross-entropy, as do the curves for the penalty runs; the optimization objective includes L2 only where specified.

| Validation configuration | Selected epoch | Deer F1 | Average precision |
| --- | ---: | ---: | ---: |
| Control | 7 | 0.6983 | 0.7291 |
| L2 penalty | 7 | 0.7063 | 0.7381 |
| Dropout | 7 | 0.6978 | 0.7218 |
| Dropout and L2 | 18 | 0.7029 | 0.7331 |

At the same learning rate with zero weight decay, AdamW and RMSprop tied at 0.6983 validation F1 and plain SGD reached 0.6566. These are fixed-rate comparisons with the PyTorch defaults for the other optimizer settings. The regularization and optimizer studies report sensitivity on validation. Their models were evaluated separately from release selection and do not contribute a second round of test-driven selection.

[Regularization results](../models/final_2028/regularization/validation_summary.csv) · [Regularization curves](../models/final_2028/regularization.png) · [Optimizer results](../models/final_2028/optimizers/validation_summary.csv) · [Optimizer chart](../models/final_2028/optimizer_comparison.png)

### Expanded evaluation

At the same 0.70 cutoff, the expanded model found 98 of 158 labeled deer bursts in Massachusetts and 68 of 138 in Vermont. Recall fell from 62.0% to 49.3%. The Vermont camera sites and class prevalence differ from Massachusetts, so the comparison measures transfer to this specific external sample.

| Test sample | Sequences | Deer precision | Deer recall | Deer F1 | Average precision |
| --- | ---: | ---: | ---: | ---: | ---: |
| Massachusetts expanded | 1,500 | 0.570 | 0.620 | 0.594 | 0.655 |
| Massachusetts original subset | 899 | 0.545 | 0.670 | 0.601 | 0.691 |
| Massachusetts added subset | 601 | 0.617 | 0.552 | 0.583 | 0.607 |
| Vermont external | 897 | 0.531 | 0.493 | 0.511 | 0.569 |

The earlier web checkpoint found 64 deer bursts with 41 false alarms on the matched 899-sequence subset. The expanded checkpoint found 61 and produced 51 false alarms. That subset informed earlier development, so the comparison is descriptive. The site serves the earlier checkpoint, and the notebook records the expanded experiment.

[Evaluation summary](../models/final_2028/evaluation_summary.csv) · [Confusion matrices](../models/final_2028/confusion_matrices.png) · [Precision–recall curves](../models/final_2028/precision_recall.png)

### Fixed-size interstate training comparison

Seed 2028 selected 1,000 training bursts from New Hampshire Fish and Game Volume 1. The mixed arm retained 3,000 Massachusetts bursts across the existing 50 training stations and added 1,000 bursts across 86 New Hampshire locations. Both arms use 2,000 deer, 1,000 other-animal, and 1,000 empty bursts. The Massachusetts-only arm uses 8,215 frames. The mixed arm uses 8,430 frames because burst lengths differ.

Both arms train the same frozen MobileNetV3-Small and linear head, at learning rate 0.01, batch size 32, AdamW weight decay 0.01, and a 25-epoch budget. Massachusetts validation F1 selects each checkpoint. Each checkpoint then gets two cutoffs on the same 1,250 validation bursts, one for F1 and one for recall-weighted F2. The final comparison scores the same 897 Vermont bursts. Neither Vermont scores nor labels inform training, epoch selection, or cutoff selection.

| Training sample | MA cutoff objective | Deer found / 138 | Missed deer | False alarms | Deer recall | Deer F1 | Deer F2 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 4,000 MA | F1 at 0.700 | 68 | 70 | 60 | 49.3% | 0.511 | 0.500 |
| 3,000 MA + 1,000 NH | F1 at 0.650 | 76 | 62 | 67 | 55.1% | 0.541 | 0.547 |
| 4,000 MA | F2 at 0.578 | 85 | 53 | 107 | 61.6% | 0.515 | 0.571 |
| 3,000 MA + 1,000 NH | F2 at 0.526 | 96 | 42 | 143 | 69.6% | 0.509 | 0.607 |

Vermont average precision increased from 0.569 to 0.603 with the mixed sample. At the validation F1 cutoffs it recovered eight additional deer for seven additional false alarms. At the validation F2 cutoffs it recovered eleven additional deer for 36 additional false alarms. Within the mixed model, using F2 rather than F1 to select the cutoff recovers another 20 deer and adds 76 false alarms.

This single seeded replacement tests a geographically broader training sample. Camera models, image conditions, and burst lengths can differ by source. The Vermont set has already appeared in earlier development comparisons.

[Vermont chart](../models/ma_nh_2028/vermont_comparison.png) · [Results CSV](../models/ma_nh_2028/comparison.csv) · [Run configuration](../models/ma_nh_2028/run_config.json) · [NH frame manifest](../models/ma_nh_2028/nh_training_frames.csv)

## Web release

The submitted checkpoint is the frozen MobileNetV3-Small sequence head trained at learning rate 0.01. Validation selected epoch 6 and cutoff 0.80. On the previously evaluated Massachusetts holdout it detected 64 of 91 deer sequences, with 41 false alarms, 0.6531 deer F1, and 92.44% accuracy. The learning rate was chosen by validation F1. The historical 0.001 run ranked highest on the reused test split.

[Release configuration](../models/release/run_config.json) · [Validation history](../models/release/validation_history.csv) · [Test metrics](../models/release/test/test_metrics.csv)

### Standardized checkpoint comparison

The common-cohort review scores the saved checkpoints on 899 shared Massachusetts test bursts and 897 Vermont test bursts. It uses each checkpoint's recorded image transform, the maximum valid frame score, and a cutoff selected on the same 1,250 Massachusetts validation bursts. It reports both state scores and an equal-weight mean of the two state average-precision scores. The detailed table includes first-frame scores, F2 cutoffs, and the separate 1,500-burst Massachusetts cohort.

The comparison inventory identifies duplicated checkpoint weights. The class-balance, regularization, and optimizer logs also contain diagnostic arms for which no weights were saved, so those entries have validation evidence only. The Massachusetts and Vermont test sets were already used during development.

[Two-state chart](../models/checkpoint_comparison_2028/two_state_review.png) · [Per-model results](../models/checkpoint_comparison_2028/two_state_review.md) · [All scoring policies](../models/checkpoint_comparison_2028/all_scores.csv) · [Saved checkpoint inventory](../models/checkpoint_comparison_2028/checkpoint_inventory.csv)

The sections below record earlier experiments and preserve the evidence for model design and operating-point decisions. See [SETUP.md](../SETUP.md) for the release workflow.

## Class balance comparison

Two subsets each used 1,138 unique cached sequences across 50 training stations, with the same count from each station in both arms. The balanced subset used 50% deer within each station. The inventory subset used the station's deer fraction among resolved deer, other-animal, and empty sequences, rounded and limited by cached availability. The subsets shared 715 sequences. This measures the effect of class mix within the existing download. A fresh random source sample would evaluate the policy on a wider pool.

Both runs used the same seed-2028 head initialization, learning rate 0.01, 25-epoch limit, and 746 validation sequences. Validation F1 selected the checkpoint. Average precision summarizes ranking across cutoffs.

| Training mix | Deer sequences | Selected epoch | Validation F1 | Average precision | Deer detected / false alarms at F1 cutoff |
| --- | ---: | ---: | ---: | ---: | --- |
| Balanced | 569 (50.0%) | 6 | 0.6753 | 0.6778 | 52 / 14 |
| Inventory mix | 152 (13.4%) | 10 | 0.6316 | 0.6447 | 48 / 16 |

Balancing improved validation F1 by 0.0437 and average precision by 0.0331 in this seed-2028 comparison. The crop comparison below addresses the separate problem of animals cut off at the image edges.

Reproduce with `python -m src.compare_class_balance --output models/class_balance_repeat` after downloading the Massachusetts training data.

[Validation summary](evidence/class_balance_2028/validation_summary.csv) · [Per-station counts](evidence/class_balance_2028/station_counts.csv) · [Exact training selections](evidence/class_balance_2028/training_selection.csv) · [Epoch history](evidence/class_balance_2028/validation_history.csv)

## Image crop comparison

The center crop removed a visible deer at the left edge of a reviewed frame. The alternative trims the top 3% and bottom 6% to remove common camera metadata bands, preserves the frame width and aspect ratio, and pads to 224 × 224. The preview recovered that deer in the input, but displayed it at a smaller scale. Small camera logo fragments survived on some inspected frames. This experiment compares the complete transforms, including the changes in animal scale and padding.

Both arms used the same 2,392 balanced training sequences, 746 validation sequences, seed 2028, head initialization, and 25-epoch schedule at learning rate 0.01. The alternative recomputed all frozen CNN features. The existing release run serves as the center-crop control. Both states use their validation F1 cutoff.

| Transform | Epoch / cutoff | Deer F1 | Average precision | Detected / missed / false alarms |
| --- | --- | ---: | ---: | --- |
| Center crop | 6 / 0.80 | 0.6832 | 0.7028 | 55 / 33 / 18 |
| Trim and pad | 9 / 0.85 | 0.5816 | 0.6162 | 41 / 47 / 12 |

The center crop leads by 0.1017 F1 and detects 14 more deer sequences at the selected cutoffs. Keep the center crop and the existing station split. These data show the effect of the wider transform under the tested configuration.

[Validation summary](evidence/crop_comparison_2028/validation_summary.csv) · [Alternative epoch history](evidence/crop_comparison_2028/alternative_history.csv) · [Run configuration](evidence/crop_comparison_2028/run_config.json)

## CPU inference benchmark

The benchmark used the validation-selected center crop and release checkpoint on an Intel Core Ultra 7 155U laptop with four PyTorch CPU threads. For each input size, there were eight warmup requests and 40 timed requests. The same bursts were used for both sizes. Local decode-to-decision time includes opening and decoding JPEGs, preprocessing, CNN inference, aggregation, and thresholding. Model-only time starts from prepared tensors. These timings exclude HTTP and browser overhead.

| Frames | Decode to decision, median / p95 | Model only, median / p95 |
| ---: | ---: | ---: |
| 1 | 114 / 234 ms | 16 / 22 ms |
| 3 | 291 / 563 ms | 28 / 35 ms |

[Latency summary](evidence/cpu_latency_2028/latency_summary.csv) · [Individual requests](evidence/cpu_latency_2028/latency_samples.csv) · [Benchmark configuration](evidence/cpu_latency_2028/run_config.json)

## Current tuning status and next comparison

The active model is the **frozen MobileNetV3-Small encoder with a sequence-trained binary classifier head**. It scores up to three frames and trains with a maximum-logit binary cross-entropy loss. It is the current lead because it scored best among the tested Massachusetts methods and had the highest Vermont F1. The first-frame models remain historical baselines; the current work is not a new architecture search.

The laptop copy loads the cached spatial features before MobileNetV3-Small's final feature block and passes their per-sequence validity mask through `PreFinalSequenceHead`. A small real-data check passed: finite loss, gradients to the final block and head, and no score change when padded frames were altered. A clean three-run learning-rate sweep for the frozen sequence head is now complete. The new runs start from a shared fresh classifier-head initialization; they do not continue training the historical checkpoint.

The next sweep is planned as five validation runs using seed 2028 and the same station split:

1. Compare the three fresh frozen-head learning-rate runs on Massachusetts validation.
2. The matched frozen-head control and final-block fine-tune are complete. The frozen head detected more deer on Massachusetts validation within the 20-false-alarm limit.

For each run, retain the validation history and selected checkpoint. Report best deer F1, best accuracy across cutoffs, best accuracy with no more than 20 false positives, and their thresholds. Use validation only for model and cutoff selection. The Massachusetts test set has already been used for earlier comparisons; Vermont remains an external-site evaluation and must not be used to tune these runs. The runner still needs checkpoint-saving and matched-comparison changes before the sweep is ready.

The earlier threshold diagnostic that detected 57 of 88 validation deer sequences at 22 false positives is a recall-versus-false-alarm reference point, not the selection rule for these training runs.

### Fresh frozen-head learning-rate comparison

`src.tune_sequence` trained three clean sequence classifiers at learning rates `0.001`, `0.003`, and `0.01`. Each run used the same freshly seeded `Linear(576, 1)` head initialization, identical seed-2028 minibatch ordering, frozen ImageNet MobileNetV3-Small features, AdamW, weight decay `0.01`, batch size 32, and a 25-epoch limit. Each epoch performs one training pass over 2,392 MA training sequences, followed by inference on all 746 validation sequences. The sequence loss is `BCEWithLogitsLoss` applied to the maximum frame logit among up to three frames. The best epoch is saved by validation deer F1, with precision breaking ties. The Massachusetts test and Vermont data were not used.

| Learning rate | Selected epoch | Validation F1 / cutoff | Precision | Recall | TP / FP / FN / TN | Best accuracy (FP ≤ 20) / cutoff |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0.001 | 24 | 0.6667 / 0.70 | 0.7846 | 0.5795 | 51 / 14 / 37 / 644 | 0.9343 (12 FP) / 0.7141 |
| 0.003 | 23 | 0.6829 / 0.75 | 0.7368 | 0.6364 | 56 / 20 / 32 / 638 | 0.9357 (6 FP) / 0.9011 |
| 0.01 | 6 | **0.6832 / 0.80** | 0.7534 | 0.6250 | 55 / 18 / 33 / 640 | **0.9370 (10 FP) / 0.8491** |

The `0.01` run is the validation-F1 leader, by a small margin over `0.003`; it also has the highest validation accuracy. The accuracy-selected cutoff is an independent operating point and is not the F1 cutoff. These results select a candidate for the next controlled unfreezing comparison; they do not establish test-set performance or a final deployment cutoff. Optimizer-loop time was 6.5–9.1 seconds per run on this CPU machine; cached feature preparation took 0.9 seconds for the sweep. The preparation reused cached activations.

[Run configuration](../models/release/run_config.json) · [Validation summary](../models/release/validation_summary.csv) · [Per-epoch history](../models/release/validation_history.csv)

### Massachusetts test comparison after the learning rate sweep

The evaluator scored the three saved validation F1 checkpoints and the historical models on the same 899 complete sequences from 11 Massachusetts test stations. The sequence IDs and labels matched the original evaluation. Each checkpoint used its saved validation F1 cutoff.

| Sequence head | Test F1 | Test accuracy | Deer detected / 91 | False alarms |
| --- | ---: | ---: | ---: | ---: |
| 0.001 | 0.7018 | 94.33% | 60 | 20 |
| 0.003 | 0.6813 | 93.55% | 62 | 29 |
| 0.01 | 0.6531 | 92.44% | 64 | 41 |
| Historical sequence head | 0.6813 | 93.55% | 62 | 29 |

The 0.001 run led on test F1. It produced nine fewer false alarms than the historical sequence head and missed two additional deer sequences. The 0.01 run led on validation F1 and had the most test detections among the learned models, with 41 false alarms. Treat this comparison on the previously evaluated test split as development evidence. Keep the next fine-tuning comparison configured from validation.

[Test metrics](evidence/held_out_lr_comparison_2028/test_metrics.csv)

### Matched final CNN block comparison

`src.compare_final_block` trained both models for 25 epochs from the same seed-2028 classifier head and pretrained CNN weights. Both used the same cached spatial activations, sequence order, maximum-logit loss, AdamW at `0.01`, batch size 32, and weight decay `0.01`. The final block used fixed batch normalization running statistics. The fine-tuning gradient and padded-frame checks passed before training. Each run selected its checkpoint by validation deer F1 on the existing 0.05-step threshold grid, with precision breaking ties. The accuracy and recall cutoffs searched all observed scores on those selected checkpoints.

| Model | Saved epoch | F1 at 0.80 | Detected / missed / false alarms at 0.80 | Most detected with ≤20 false alarms | Best accuracy with ≤20 false alarms |
| --- | ---: | ---: | --- | --- | --- |
| Frozen CNN, train head | 6 | 0.6832 | 55 / 33 / 18 | 55 detected, 18 false alarms at 0.8084 | 93.70%, 10 false alarms at 0.8491 |
| Train final CNN block and head | 2 | 0.6797 | 52 / 36 / 13 | 53 detected, 19 false alarms at 0.7739 | 93.97%, 5 false alarms at 0.8824 |

The frozen control recovered two more deer within the false-alarm limit. Fine-tuning gave a small accuracy gain at its accuracy cutoff, where it detected 48 deer versus 51 for the control at the control's accuracy cutoff. Keep the frozen control for the objective of finding the most deer subject to the false-alarm limit. Both comparisons use the same 746 validation sequences with 88 deer positives. The CPU run took about two minutes.

[Validation summary](evidence/final_block_comparison_2028/validation_summary.csv) · [Epoch history](evidence/final_block_comparison_2028/validation_history.csv) · [Run configuration](evidence/final_block_comparison_2028/run_config.json)

The original model runs were recorded with Python 3.12.14. The laptop cache and gradient smoke check used Python 3.14.2 with the versions pinned in `requirements.txt`; no training was performed during that migration check.

## Historical model results

Both runs used seed 2028, 2,392 training first frames, 746 validation first frames, batch size 32, and AdamW weight decay 0.01. Validation deer F1 selected the checkpoint and decision threshold. The test images were reserved for the next evaluation stage.

| Configuration | Epochs run / selected | Learning rate | Optimizer time | Validation precision | Validation recall | Validation F1 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Frozen CNN, train linear head | 25 / 25 | 0.003 | 4.59 s | 0.5965 | 0.3864 | 0.4690 |
| Fine-tune final block and head | 5 / 4 | 0.0001 | 6.05 s | 0.5574 | 0.3864 | 0.4564 |

Both selected thresholds were 0.75. Both configurations detected 34 of 88 validation deer sequences. The frozen model had 23 false positives and the fine-tuned model had 27. The successful CPU run took 695.04 seconds, of which 670.92 seconds were image loading and feature preparation. The earlier interrupted attempt ended before training.

[Run configuration](evidence/first_frame_2028/run_config.json) · [Epoch history](evidence/first_frame_2028/validation_history.csv)

## Held-out evaluation

The same frozen checkpoint scored the first-frame and multi-frame methods. On 746 validation sequences, first-frame F1 was 0.4690, mean aggregation F1 was 0.4396, and maximum aggregation F1 was 0.6463. Validation selected maximum frame score at 0.80. Both first-frame checkpoints retained threshold 0.75.

On 899 complete held-out sequences, frozen first-frame F1 was 0.3742, fine-tuned first-frame F1 was 0.3704, and frozen multi-frame F1 was 0.6484. Compared with frozen first-frame scoring, multi-frame scoring detected 30 more deer sequences and produced three fewer false positives. The run took 783.0 seconds on CPU, including image processing and feature extraction. No weights were updated during the evaluation.

[Evaluation configuration](evidence/held_out_2028/run_config.json) · [Validation metrics](evidence/held_out_2028/validation_metrics.csv) · [Test metrics](evidence/held_out_2028/test_metrics.csv)

The fine-tuned multi-frame follow-up reused the maximum-score rule and selected threshold 0.80 on validation (F1 0.6514). On the same 899 test sequences it reached F1 0.6559, with 61 true positives and 34 false positives. The frozen multi-frame model had 59 true positives and 32 false positives. Both recorded 92.9% test accuracy. The incremental F1 gain was 0.0076 on this already evaluated station split.

## Sequence-level training

Both classifiers used the same frozen CNN, 2,392 training sequences, 746 validation sequences, seed 2028, AdamW at 0.003, weight decay 0.01, and a 25-epoch limit. The sequence-trained head optimized binary cross-entropy on the maximum logit across the available selected frames. Both models used maximum-score inference on validation, with independently selected thresholds.

| Training input | Threshold | Deer precision | Deer recall | Deer F1 | Accuracy |
| --- | ---: | ---: | ---: | ---: | ---: |
| First frame | 0.80 | 69.7% | 60.2% | 0.6463 | 92.2% |
| Up to three frames per sequence | 0.75 | 73.7% | 63.6% | 0.6829 | 93.0% |

Sequence training selected epoch 23. It detected 56 of 88 validation deer sequences with 20 false positives, compared with 53 detections and 23 false positives for the first-frame-trained classifier. The CPU run took 392.03 seconds, including 385.61 seconds for feature preparation and 2.83 seconds in the optimizer loop. This run stopped at validation.

[Run configuration](evidence/sequence_2028/run_config.json) · [Validation metrics](evidence/sequence_2028/validation_metrics.csv) · [Epoch history](evidence/sequence_2028/validation_history.csv)

### Held-out follow-up

At the validation-selected 0.75 threshold, the sequence-trained head reached 0.6813 deer F1 and 93.5% accuracy on the same 899 complete test sequences. It detected 62 of 91 deer sequences with 29 false positives. Compared with the first-frame-trained frozen head using multi-frame scoring, that is three additional true positives, three fewer false positives, and +0.0330 F1. The fine-tuned multi-frame comparison reached F1 0.6559. The test set had already been used for the earlier comparisons, so this is a follow-up on the existing station split.

[Test metrics](evidence/held_out_2028/test_metrics.csv)

## External evaluation on Vermont cameras

The Green Mountain National Forest test samples 900 labeled multi-frame sequences uniformly without replacement using seed 2028. The eligibility checks require complete source frame indices, one LILA location per sequence, and filenames absent from the Massachusetts subset. The sample uses the first, middle, and last frames and preserves the class mix produced by random sampling. Three frames failed decoding, so all six methods were scored on the same 897 complete sequences. The final sample contains 138 deer, 372 other-animal, and 387 empty sequences.

The evaluation verifies the Massachusetts checkpoint hashes and uses the saved classification thresholds and aggregation rules. Vermont contributes no training or validation data. The Massachusetts hold-out contains 10.1% deer sequences and the Vermont sample contains 15.4%. Compare precision and F1 in the context of those different prevalences. [Vermont USGS data release](https://www.usgs.gov/data/usda-green-mountain-national-forest-volume-1-2016-2022)

The sequence-trained model led in Vermont with **0.5338 F1**, compared with **0.6813** in Massachusetts. Its Vermont precision was 52.4% and recall was 54.3%. Final-block fine-tuning with multi-frame scoring detected two more deer sequences than the frozen checkpoint (72 versus 70) and produced 16 more false positives (87 versus 71), reducing F1 from 0.5018 to 0.4848.

[Run configuration](evidence/green_mountain_2028/run_config.json) ·  · [Vermont metrics](evidence/green_mountain_2028/test_metrics.csv)

## Massachusetts validation threshold sweep

The saved sequence-trained checkpoint reproduced all metrics at 0.75 on the original 746 validation sequences, including 88 deer positives. The sweep evaluated 767 cutoffs covering every observed score, the original 19-point grid, and the endpoints. It minimizes missed deer subject to at most 20 false alarms, then minimizes false alarms among tied candidates.

| Operating point | Threshold | Deer detected | Missed deer | False alarms | Deer F1 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Saved checkpoint threshold | 0.7500 | 56 | 32 | 20 | 0.6829 |
| Best within 20 false alarms | 0.7592 | 56 | 32 | 19 | 0.6871 |
| Fewest false alarms that recover one more deer | 0.746318 | 57 | 31 | 22 | 0.6826 |

The next training run needs to detect at least 57 of the 88 validation deer sequences at 20 or fewer false alarms to improve recall within the original budget. The sweep is diagnostic. The checkpoint and deployment threshold remain at their saved settings.

### Visual review near 0.75

The review inspected all selected frames for the two sequences nearest 0.75 in each of the four confusion outcomes. The eight sequences were chosen for their scores and cannot establish how common each failure type is.

| Validation sequence | Outcome at 0.75 | Observation |
| --- | --- | --- |
| MA0394 sequence 00039 | Miss, 0.7463 | In the monochrome woodland frames, any deer blends into background cover at contact-sheet scale. |
| MA0444 sequence 00109 | Miss, 0.7260 | A visible deer crosses a dark snowy scene. Its back and head pass behind trees and a marker in later frames. Scores fall from 0.726 to 0.447 and 0.411. |
| MA0425 sequence 00538 | False alarm, 0.7536 | Two night frames show trunks and brush with no obvious animal in the reviewed frames. One frame drives the alarm. |
| MA0430 sequence 00515 | False alarm, 0.7683 | Night frames show dense branches and a bright marker with no obvious animal. Only one frame clears 0.75. |
| MA0410b sequences 00238 and 00154 | Deer detected, 0.7592 and 0.7655 | Each burst contains a clear middle view of a deer. Each has only one selected frame above 0.75. |
| MA0398b sequence 00574 | Correct non-deer, 0.7484 | A canid approaches the camera under infrared illumination. Its closest frame nearly crosses the cutoff. |
| MA0430 sequence 00112 | Correct non-deer, 0.7478 | Nighttime brush and a marker produce a score close to the cutoff even though no animal is obvious. |

For the next fine-tuning experiment, check results separately on nighttime deer, nighttime empty scenes, and other animals. The review suggests these as useful groups to measure. It does not identify which features caused the scores.

[Tradeoff plot](evidence/sequence_2028/threshold_sweep/threshold_tradeoff.png) · [Full threshold table](evidence/sequence_2028/threshold_sweep/threshold_metrics.csv) · [Operating points](evidence/sequence_2028/threshold_sweep/operating_points.csv) · [Reviewed cases](evidence/sequence_2028/threshold_sweep/near_cutoff_cases.csv)
