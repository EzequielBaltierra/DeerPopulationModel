"""Export station and evaluation fixtures for the web contract.

AI assistance: OpenAI Codex implemented the release artifact joins and export.
"""

import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path

from .data import read_csv
from .dataset import VERIFIED

STATIONS = ("MA0399", "MA0404", "MA0414")
LABELS = ("deer", "other_animal", "empty")
EXAMPLE_IDS = {
    label: f"massachusetts-wildlife_location_MA0399_sequence_index_{number}"
    for label, number in (("deer", "01141"), ("empty", "00036"), ("other", "00379"))
}


def read_test_metrics(path):
    return {
        row["method"]: {
            **{key: int(row[key]) for key in ("tp", "fp", "fn", "tn")},
            **{key: float(row[key]) for key in ("threshold", "precision", "recall", "f1", "accuracy")},
        }
        for row in read_csv(path)
    }


def comparison_data(evidence, release):
    """Assemble the compact historical and validation results the site displays."""
    def validation_rows(path):
        return [
            {"run": row["run"], "f1": float(row["f1"]), "epoch": int(row["epoch"]),
             "threshold": float(row["f1_threshold"]), "learningRate": float(row["learning_rate"])}
            for row in read_csv(path)
        ]

    massachusetts = read_test_metrics(evidence / "held_out_2028/test_metrics.csv")
    vermont = read_test_metrics(evidence / "green_mountain_2028/test_metrics.csv")
    return {
        "historicalMassachusettsTest": {
            "sequences": sum(massachusetts["frozen_first"][key] for key in ("tp", "fp", "fn", "tn")),
            "metricsByMethod": massachusetts,
        },
        "historicalVermontTest": {
            "region": "Green Mountain National Forest, Vermont",
            "sequences": sum(vermont["sequence_trained_max_frames"][key] for key in ("tp", "fp", "fn", "tn")),
            "metricsByMethod": vermont, "appliesToRelease": False,
        },
        "massachusettsValidation": {
            "learningRates": validation_rows(release / "validation_summary.csv"),
            "classBalance": validation_rows(evidence / "class_balance_2028/validation_summary.csv"),
            "crop": validation_rows(evidence / "crop_comparison_2028/validation_summary.csv"),
            "finalBlock": validation_rows(evidence / "final_block_comparison_2028/validation_summary.csv"),
        },
    }


def load_evaluation(project):
    release = project / "models/submission"
    checkpoint = release / "checkpoint.pt"
    evaluation = json.loads((release / "test/run_config.json").read_text(encoding="utf-8"))
    digest = hashlib.sha256(checkpoint.read_bytes()).hexdigest()
    if digest != evaluation["checkpoint_sha256"]:
        raise ValueError("Saved evaluation belongs to a different release checkpoint")
    settings = json.loads((release / "run_config.json").read_text(encoding="utf-8"))
    development = project / "models/release"
    frame_counts = json.loads((development / "run_config.json").read_text(encoding="utf-8"))["input_counts"]
    if settings["train_sequences"] != frame_counts["train_sequences"]:
        raise ValueError("Submission training sequence coverage differs from the matched sample")
    selected = next(row for row in read_csv(release / "validation_summary.csv")
                    if row["run"] == "final_block_fine_tuned")
    test_metrics = read_test_metrics(release / "test/test_metrics.csv")
    if test_metrics["release"]["threshold"] != float(selected["f1_threshold"]):
        raise ValueError("Release validation and test cutoffs disagree")
    vermont = next(row for row in read_csv(release / "test_comparison.csv")
                   if row["cohort"] == "VT external 897" and row["cutoff_selection"] == "f1")
    if float(vermont["threshold"]) != test_metrics["release"]["threshold"]:
        raise ValueError("Massachusetts and Vermont submission cutoffs disagree")
    return {
        "schemaVersion": 1,
        "model": {
            "id": f"ma-deer-{digest[:12]}", "checkpointSha256": digest,
            "encoder": "MobileNetV3-Small", "pretrainedWeights": settings["weights"],
            "trainingMethod": "Matched final-block fine-tune",
            "target": "White-tailed deer present anywhere in the sequence",
            "aggregation": "max", "maxFrames": frame_counts["max_frames_per_sequence"],
            "threshold": test_metrics["release"]["threshold"], "seed": settings["seed"],
            "learningRate": float(selected["learning_rate"]), "selectedEpoch": int(selected["epoch"]),
        },
        "training": {"sequences": settings["train_sequences"], "frames": frame_counts["train_frames"]},
        "validation": {
            "sequences": settings["validation_sequences"],
            **{key: float(selected[column]) for key, column in (
                ("f1", "f1"), ("precision", "f1_precision"), ("recall", "f1_recall"),
            )},
        },
        "test": {
            "region": "Massachusetts", "sequences": evaluation["test_sequences"],
            "stations": evaluation["test_stations"], "usedDuringDevelopment": True,
            "metricsByMethod": test_metrics,
        },
        "vermont": {
            **{key: int(vermont[key]) for key in ("sequences", "tp", "fp", "fn", "tn")},
            **{key: float(vermont[key]) for key in ("threshold", "f1", "average_precision")},
        },
        "comparisons": comparison_data(project / "docs/evidence", development),
    }


def station_payloads(project, model):
    predictions = read_csv(project / "models/submission/test/test_predictions.csv")
    evidence = {row["sequence_id"]: row for row in predictions if row["usgs_station_id"] in STATIONS}
    manifests = {
        row["sequence_id"]: row for row in read_csv(project / "data/sequences.csv")
        if row["purpose"] == "model" and row["sequence_id"] in evidence
    }
    reports = defaultdict(list)
    for row in read_csv(project / "data/model_download_report.csv"):
        if row["sequence_id"] in evidence:
            reports[row["sequence_id"]].append(row)
    cache = (project / "data/cache/model/test").resolve()
    captures = defaultdict(list)
    for sequence_id, row in evidence.items():
        station = row["usgs_station_id"]
        manifest = manifests[sequence_id]
        if (manifest["split"], manifest["usgs_station_id"], manifest["reference_sequence_label"]) != (
                "test", station, row["reference_sequence_label"]):
            raise ValueError(f"Manifest and prediction disagree for {sequence_id}")
        source = sorted(json.loads(manifest["selected_frames_json"]), key=lambda frame: frame["frame_index"])
        downloaded = sorted(reports[sequence_id], key=lambda frame: int(frame["frame_index"]))
        scores = json.loads(row["frame_scores"])
        if (len(source) != int(row["frames_used"]) or len(scores) != len(source)
                or [(frame["image_id"], frame["frame_index"]) for frame in source] !=
                [(frame["image_id"], int(frame["frame_index"])) for frame in downloaded]
                or any(frame["status"] not in VERIFIED or frame["split"] != "test"
                       for frame in downloaded)):
            raise ValueError(f"Frame order or coverage differs for {sequence_id}")
        paths = [(project / frame["local_path"]).resolve() for frame in downloaded]
        available = all(path.is_relative_to(cache) and path.is_file()
                        and path.stat().st_size == int(frame["bytes"])
                        for path, frame in zip(paths, downloaded, strict=True))
        score = float(row["score"])
        detected = row["prediction"] == "1"
        if score != max(scores) or detected != (score >= model["threshold"]):
            raise ValueError(f"Model decision differs from its scores for {sequence_id}")
        capture_id = f"{station.lower()}-{len(captures[station]) + 1:03}"
        captures[station].append({
            "id": capture_id, "sequenceId": sequence_id, "capturedAt": source[0]["captured_at"] or None,
            "frames": len(scores), "frameIndices": [frame["frame_index"] for frame in source],
            "equipmentIds": sorted({frame["usgs_equipment_id"] for frame in source
                                    if frame["usgs_equipment_id"]}),
            "previews": [f"./api/examples/{capture_id}/preview/{index}"
                         for index in range(len(scores))] if available else [],
            "referenceLabel": row["reference_sequence_label"],
            "sourceLabels": sorted({label for frame in source for label in frame["source_frame_labels"]}),
            "score": score, "scores": scores, "threshold": model["threshold"], "detected": detected,
        })
    result = {}
    for station in STATIONS:
        entries = captures[station]
        if not entries:
            raise ValueError(f"No release predictions for {station}")
        reserve = set()
        for label in LABELS:
            available = [row for row in entries if row["referenceLabel"] == label
                         and row["sequenceId"] not in EXAMPLE_IDS.values() and row["previews"]]
            available.sort(key=lambda row: hashlib.sha256(row["sequenceId"].encode()).digest())
            reserve.update(row["id"] for row in available[:2])
        entries.sort(key=lambda row: (row["capturedAt"] is None, row["capturedAt"] or "", row["id"]))
        withheld = {"referenceLabel", "sourceLabels", "score", "scores", "threshold", "detected"}
        result[station] = {
            "schemaVersion": 1, "station": station, "modelId": model["id"], "split": "test",
            "history": [row for row in entries if row["id"] not in reserve],
            "reserved": [{key: value for key, value in row.items() if key not in withheld}
                         for row in entries if row["id"] in reserve],
        }
    return result


def export(project, output, *, evaluation_only=False):
    evaluation = load_evaluation(project)
    fixtures = {"evaluation": evaluation}
    if not evaluation_only:
        stations = station_payloads(project, evaluation["model"])
        fixtures["stations"] = {
            "schemaVersion": 1,
            "stations": [{
                "id": station, "timelineUrl": f"./api/stations/{station}",
                "equipmentIds": sorted({value for key in ("history", "reserved")
                                        for row in payload[key] for value in row["equipmentIds"]}),
                "historyCount": len(payload["history"]), "reservedCount": len(payload["reserved"]),
            } for station, payload in stations.items()],
        }
        fixtures.update(stations)
    output.mkdir(parents=True, exist_ok=True)
    for name, payload in fixtures.items():
        path = output / f"{name}.json"
        pending = path.with_suffix(".partial")
        pending.write_text(json.dumps(payload, indent=2, allow_nan=False) + "\n", encoding="utf-8")
        pending.replace(path)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", type=Path, default=Path.cwd())
    parser.add_argument("--output", type=Path, default=Path("docs/web-contract/v1"))
    parser.add_argument("--evaluation-only", action="store_true")
    args = parser.parse_args()
    export(args.project, args.output, evaluation_only=args.evaluation_only)
