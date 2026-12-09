"""Command-line entry point for trail-camera data preparation."""

import argparse
import json
from pathlib import Path
from zipfile import BadZipFile

from .data import build_crosswalk, build_inventory
from .sampling import select_model, select_pilot
from .sources import acquire_sources, verify_sources
from .split import SEED, build_split


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    acquire = commands.add_parser("acquire", help="stage and verify LILA and USGS source files")
    acquire.add_argument("--data", type=Path, default=Path("data"))
    acquire.add_argument("--annotations", type=Path, help="reuse a local LILA annotation ZIP")
    acquire.add_argument("--usgs-dir", type=Path, help="directory of original USGS CSV tables")
    verify = commands.add_parser("verify", help="verify previously staged files without writing")
    verify.add_argument("--data", type=Path, default=Path("data"))
    join = commands.add_parser("join", help="link LILA filenames to USGS stations and equipment")
    join.add_argument("--data", type=Path, default=Path("data"))
    inventory = commands.add_parser("inventory", help="count labeled sequences at each verified station")
    inventory.add_argument("--data", type=Path, default=Path("data"))
    split = commands.add_parser("split", help="reproduce the station-disjoint assignment")
    split.add_argument("--data", type=Path, default=Path("data"))
    split.add_argument("--seed", type=int, default=SEED)
    split.add_argument("--reference", type=Path, help="check against a previous station split")
    pilot = commands.add_parser("pilot", help="select the sparse verification sample")
    pilot.add_argument("--data", type=Path, default=Path("data"))
    pilot.add_argument("--seed", type=int, default=SEED)
    sample = commands.add_parser("sample", help="reproduce and extend the model sample")
    sample.add_argument("--data", type=Path, default=Path("data"))
    sample.add_argument("--seed", type=int, default=SEED)
    sample.add_argument("--reference", type=Path, help="verify the original selected image IDs")
    download = commands.add_parser("download", help="fetch and verify selected images")
    download.add_argument("--data", type=Path, default=Path("data"))
    download.add_argument("--purpose", choices=("pilot", "model", "external"), required=True)
    download.add_argument("--dataset", help="LILA dataset slug for an external selection")
    download.add_argument("--workers", type=int, default=8)
    args = parser.parse_args()
    try:
        if args.command == "sample":
            print(json.dumps(select_model(args.data, args.seed, args.reference), indent=2))
            return
        if args.command == "pilot":
            print(json.dumps(select_pilot(args.data, args.seed), indent=2))
            return
        if args.command == "download":
            from .download import download_selection
            if args.workers < 1:
                raise ValueError("The downloader requires at least one worker")
            if (args.purpose == "external") != (args.dataset is not None):
                raise ValueError("Supply --dataset only for an external selection")
            options = {} if args.dataset is None else {"dataset": args.dataset}
            summary = download_selection(args.data, args.purpose, args.workers, **options)
            print(json.dumps(summary, indent=2))
            if summary["statuses"].get("failed"):
                raise SystemExit(1)
            return
        if args.command == "split":
            print(json.dumps(build_split(args.data, args.seed, args.reference), indent=2))
            return
        if args.command == "inventory":
            rows = build_inventory(args.data)
            print(f"Wrote {len(rows)} stations to {args.data / 'cameras.csv'}")
            for field in ("images", "deer_labeled_images", "sequences", "single_frame_sequences",
                          "multi_frame_sequences", "sequences_with_frame_metadata_issues"):
                print(f"{field}: {sum(row[field] for row in rows):,}")
            return
        if args.command == "join":
            summary = build_crosswalk(args.data)
            print(json.dumps(summary, indent=2))
            print("Reports: station_crosswalk.csv, join_summary.json")
            return
        if args.command == "acquire":
            report = acquire_sources(args.data, args.annotations, args.usgs_dir)
            print(f"Provenance: {args.data / 'source_provenance.json'}")
        else:
            report = verify_sources(args.data)
            saved = json.loads((args.data / "source_provenance.json").read_text(encoding="utf-8"))
            if report != saved:
                raise ValueError("The staged files differ from the saved source provenance")
            print("Verified against saved source provenance.")
    except (BadZipFile, OSError, ValueError) as exc:
        parser.exit(1, f"Source verification failed: {exc}\n")

    print(f"Massachusetts LILA image records: {report['lila_massachusetts_images']:,}")
    for row in report["files"]:
        print(f"{row['path']}: {row['rows']:,} rows, {row['bytes']:,} bytes")
        print(f"  SHA-256: {row['sha256']}")


if __name__ == "__main__":
    main()
