"""The tests use the real containers, with their own MongoDB database and Redis
database. Neo4j is only read, so load the graph before running them."""

import os
from datetime import UTC, datetime, timedelta

import pytest
from dotenv import load_dotenv

load_dotenv()
os.environ["MONGO_DB"] = "pomegranate_test"
os.environ["REDIS_URL"] = os.environ["REDIS_URL"].rsplit("/", 1)[0] + "/15"

from fastapi.testclient import TestClient  # noqa: E402

from api.main import app  # noqa: E402
from import_data import import_samples  # noqa: E402
from setup_mongo import setup  # noqa: E402

NOON = datetime(2024, 5, 10, 12, tzinfo=UTC)


def reading(**changes):
    return {
        "plot_id": "P001",
        "sensor_id": "S-P001-01",
        "timestamp": NOON.isoformat(),
        "air_temperature_c": 22,
        "air_humidity_pct": 50,
        "soil_moisture_pct": 16,
        "rainfall_mm": 0,
        "soil_salinity_ds_m": 4,
    } | changes


def hour(offset):
    return (NOON + timedelta(hours=offset)).isoformat()


@pytest.fixture(scope="session")
def running_api():
    with TestClient(app) as client:
        connections = app.state.connections
        connections.mongo.client.drop_database("pomegranate_test")
        setup(connections.mongo)
        import_samples(connections.mongo)
        yield client
        connections.mongo.client.drop_database("pomegranate_test")
        connections.redis.flushdb()


@pytest.fixture
def api(running_api):
    """The API with sample plots, no readings and an empty cache."""
    app.state.connections.mongo.iot_measurements.delete_many({})
    app.state.connections.redis.flushdb()
    app.state.cache.paused_until = 0
    return running_api
