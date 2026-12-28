"""Create the MongoDB collections with their validation rules and indexes.

Safe to run again: existing data is kept and the rules are updated.

Run: uv run python src/ingestion/setup_mongo.py
"""

from connection import open_database
from pymongo import ASCENDING, DESCENDING

TEXT = {"bsonType": "string", "minLength": 1}
TEXT_LIST = {"bsonType": "array", "items": TEXT}
DATE = {"bsonType": "date"}
FARMER_ID = {"bsonType": "string", "pattern": "^F[0-9]{3,}$"}
PLOT_ID = {"bsonType": "string", "pattern": "^P[0-9]{3,}$"}
SLUG = {"bsonType": "string", "pattern": "^[a-z0-9]+(-[a-z0-9]+)*$"}


def number(low, high):
    return {"bsonType": "number", "minimum": low, "maximum": high}


def schema(required, optional=None):
    """All `required` fields must be present. Fields not listed are still allowed."""
    return {
        "bsonType": "object",
        "required": list(required),
        "properties": {**required, **(optional or {})},
    }


SCHEMAS = {
    "farmers": schema({"_id": FARMER_ID, "name": TEXT}, {"contact": {"bsonType": "object"}}),
    "plots": schema(
        {
            "_id": PLOT_ID,
            "farmer_id": FARMER_ID,
            "region": TEXT,
            "variety_id": SLUG,
            "area_ha": number(0.01, 10_000),
            "soil": schema(
                {"type": TEXT},
                {"field_capacity_pct": number(0, 100), "wilting_point_pct": number(0, 100)},
            ),
        }
    ),
    "varieties": schema({"_id": SLUG, "name": TEXT}, {"description": TEXT}),
    # Limits are what is physically plausible, not what is normal, so that
    # extreme but real readings are kept and broken sensors are rejected.
    "iot_measurements": schema(
        {
            "plot_id": PLOT_ID,
            "region": TEXT,
            "sensor_id": TEXT,
            "timestamp": DATE,
            "air_temperature_c": number(-20, 60),
            "air_humidity_pct": number(0, 100),
            "soil_moisture_pct": number(0, 100),
            "rainfall_mm": number(0, 300),
            "soil_salinity_ds_m": number(0, 100),
        }
    ),
    # Observations vary a lot, so only the basics are required.
    "observations": schema(
        {"plot_id": PLOT_ID, "observed_at": DATE},
        {"observer": TEXT, "notes": TEXT, "symptoms": TEXT_LIST},
    ),
    "diseases": schema(
        {"_id": SLUG, "name": TEXT, "type": {"enum": ["disease", "pest", "disorder"]}},
        {"description": TEXT, "sources": TEXT_LIST},
    ),
    "treatments": schema(
        {"_id": SLUG, "name": TEXT, "type": TEXT},
        {"description": TEXT, "sources": TEXT_LIST},
    ),
}

# (collection, keys, unique)
INDEXES = [
    ("plots", [("farmer_id", ASCENDING)], False),
    # Starts with the planned shard key (region, plot_id, timestamp), finds a
    # plot's latest reading, and blocks duplicate readings.
    (
        "iot_measurements",
        [
            ("region", ASCENDING),
            ("plot_id", ASCENDING),
            ("timestamp", ASCENDING),
            ("sensor_id", ASCENDING),
        ],
        True,
    ),
    ("observations", [("plot_id", ASCENDING), ("observed_at", DESCENDING)], False),
]


def setup(db):
    existing = set(db.list_collection_names())
    for name, rules in SCHEMAS.items():
        validator = {"$jsonSchema": rules}
        if name in existing:
            db.command("collMod", name, validator=validator)
            print(f"updated  {name}")
        else:
            db.create_collection(name, validator=validator)
            print(f"created  {name}")

    for name, keys, unique in INDEXES:
        index = db[name].create_index(keys, unique=unique)
        print(f"index    {name}.{index}")


def main():
    with open_database() as db:
        setup(db)


if __name__ == "__main__":
    main()
