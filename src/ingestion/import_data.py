"""Import the sample data and, optionally, sensor readings into MongoDB.

Run setup_mongo.py first. Safe to run again: sample records are replaced and
readings that are already stored are skipped.

Run: uv run python src/ingestion/import_data.py [readings.jsonl | readings.csv ...]
"""

import argparse
import csv
import json
import sys
from collections import Counter
from datetime import UTC, datetime
from itertools import batched
from pathlib import Path

from connection import clear_cache, open_database
from pymongo import ReplaceOne
from pymongo.errors import BulkWriteError
from setup_mongo import SCHEMAS

SAMPLES = Path(__file__).resolve().parents[2] / "data/samples"
BATCH_SIZE = 1000
MAX_ERRORS_SHOWN = 10
NUMBER_FIELDS = (
    "air_temperature_c",
    "air_humidity_pct",
    "soil_moisture_pct",
    "rainfall_mm",
    "soil_salinity_ds_m",
)
DUPLICATE = 11000


def invalid_fields(write_error):
    """Name the fields that broke the collection's validation rules."""
    details = write_error.get("errInfo", {}).get("details", {})
    names = []
    for rule in details.get("schemaRulesNotSatisfied", []):
        names += rule.get("missingProperties", [])
        names += [item["propertyName"] for item in rule.get("propertiesNotSatisfied", [])]
    return ", ".join(names) or write_error["errmsg"]


def import_samples(db):
    data = {
        name: json.loads((SAMPLES / f"{name}.json").read_text(encoding="utf-8"))
        for name in ("farmers", "varieties", "plots")
    }

    # MongoDB does not check links between collections, so do it here.
    farmer_ids = {farmer["_id"] for farmer in data["farmers"]}
    variety_ids = {variety["_id"] for variety in data["varieties"]}
    for plot in data["plots"]:
        if plot["farmer_id"] not in farmer_ids:
            sys.exit(f"Plot {plot['_id']}: unknown farmer {plot['farmer_id']}")
        if plot["variety_id"] not in variety_ids:
            sys.exit(f"Plot {plot['_id']}: unknown variety {plot['variety_id']}")

    for name, records in data.items():
        try:
            db[name].bulk_write([ReplaceOne({"_id": r["_id"]}, r, upsert=True) for r in records])
        except BulkWriteError as error:
            failed = error.details["writeErrors"][0]
            record_id = records[failed["index"]]["_id"]
            sys.exit(f"{name} {record_id}: invalid {invalid_fields(failed)}")
        print(f"{name}: {len(records)} saved")


def read_rows(path):
    """Yield (line number, row) from a CSV or JSON Lines file."""
    # utf-8-sig also accepts files saved by Excel.
    with path.open(encoding="utf-8-sig", newline="") as file:
        if path.suffix.lower() == ".csv":
            reader = csv.DictReader(file)
            for row in reader:
                yield reader.line_num, row
        else:
            for number, line in enumerate(file, start=1):
                if line.strip():
                    yield number, line


def clean(row, plot_regions):
    """Turn one raw row into a measurement document, or raise ValueError."""
    if isinstance(row, str):
        row = json.loads(row)
    if not isinstance(row, dict):
        raise ValueError("not a JSON object")

    # Trim text and drop empty values (None is the key for extra CSV columns).
    row = {k: v.strip() if isinstance(v, str) else v for k, v in row.items() if k is not None}
    row = {k: v for k, v in row.items() if v not in ("", None)}

    for field in NUMBER_FIELDS:
        if isinstance(row.get(field), str):
            try:
                row[field] = float(row[field])
            except ValueError:
                raise ValueError(f"{field} is not a number") from None

    try:
        timestamp = datetime.fromisoformat(row["timestamp"])
    except (KeyError, TypeError, ValueError):
        raise ValueError("missing or invalid timestamp") from None
    if timestamp.tzinfo is None:
        raise ValueError("timestamp has no time zone")
    row["timestamp"] = timestamp.astimezone(UTC)

    plot_id = row.get("plot_id")
    if not isinstance(plot_id, str) or plot_id not in plot_regions:
        raise ValueError(f"unknown plot {plot_id}")
    if row.get("region") != plot_regions[plot_id]:
        raise ValueError(f"region does not match plot {plot_id}")

    row.pop("_id", None)  # MongoDB creates its own
    return row


def import_readings(db, path):
    """Import one file. Returns True if every row was stored or already there."""
    plot_regions = {plot["_id"]: plot["region"] for plot in db.plots.find({}, {"region": 1})}
    counts = Counter()

    def reject(line, reason):
        counts["rejected"] += 1
        if counts["rejected"] <= MAX_ERRORS_SHOWN:
            print(f"  line {line}: {reason}")

    print(f"{path.name}:")
    for batch in batched(read_rows(path), BATCH_SIZE):
        lines, documents = [], []
        for line, row in batch:
            try:
                documents.append(clean(row, plot_regions))
                lines.append(line)
            except ValueError as error:
                reject(line, error)
        if not documents:
            continue

        # Unordered: one bad reading does not stop the others.
        try:
            counts["added"] += len(
                db.iot_measurements.insert_many(documents, ordered=False).inserted_ids
            )
        except BulkWriteError as error:
            counts["added"] += error.details["nInserted"]
            for failed in error.details["writeErrors"]:
                if failed["code"] == DUPLICATE:
                    counts["skipped"] += 1
                else:
                    reject(lines[failed["index"]], f"invalid {invalid_fields(failed)}")

    if counts["rejected"] > MAX_ERRORS_SHOWN:
        print(f"  ... and {counts['rejected'] - MAX_ERRORS_SHOWN} more")
    print(
        f"  {counts['added']} added, {counts['skipped']} already stored, "
        f"{counts['rejected']} rejected"
    )
    return counts["rejected"] == 0


def main():
    parser = argparse.ArgumentParser(description="Import sample data and sensor readings.")
    parser.add_argument("readings", nargs="*", type=Path, help=".jsonl or .csv files")
    args = parser.parse_args()
    for path in args.readings:
        if not path.is_file():
            parser.error(f"file not found: {path}")
        if path.suffix.lower() not in (".jsonl", ".csv"):
            parser.error(f"unsupported file type: {path}")

    with open_database() as db:
        # Without the setup, MongoDB would accept data without any validation.
        if not set(SCHEMAS) <= set(db.list_collection_names()):
            sys.exit("Collections are missing. Run setup_mongo.py first.")
        import_samples(db)
        results = [import_readings(db, path) for path in args.readings]
    clear_cache()
    if not all(results):
        sys.exit(1)


if __name__ == "__main__":
    main()
