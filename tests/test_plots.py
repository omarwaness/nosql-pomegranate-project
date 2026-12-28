from datetime import UTC, datetime, timedelta

import pytest
from conftest import hour, reading
from connection import clear_cache
from redis import Redis

from api.main import app
from api.models import NewReading
from setup_mongo import SCHEMAS


def test_plots(api):
    assert [p["id"] for p in api.get("/plots").json()] == ["P001", "P002", "P003"]
    assert api.get("/plots/P001").json()["variety"] == "Gabsi"
    assert api.get("/plots/P999").status_code == 404


def test_latest_reading_goes_through_the_cache(api):
    assert api.get("/plots/P001/latest").status_code == 404
    assert api.post("/measurements", json=reading()).status_code == 201

    first, second = api.get("/plots/P001/latest"), api.get("/plots/P001/latest")
    assert (first.headers["X-Cache"], second.headers["X-Cache"]) == ("MISS", "HIT")
    assert first.json() == second.json()
    assert 0 < app.state.connections.redis.ttl("plot:P001:latest") <= 300


def test_new_reading_clears_only_its_own_plot(api):
    api.post("/measurements", json=reading())
    api.post("/measurements", json=reading(plot_id="P002"))
    api.get("/plots/P001/latest")
    api.get("/plots/P002/latest")

    api.post("/measurements", json=reading(timestamp=hour(1), air_temperature_c=30))

    latest = api.get("/plots/P001/latest")
    assert latest.headers["X-Cache"] == "MISS"
    assert latest.json()["air_temperature_c"] == 30
    assert api.get("/plots/P002/latest").headers["X-Cache"] == "HIT"


def test_late_reading_does_not_become_the_latest(api):
    api.post("/measurements", json=reading())
    api.post("/measurements", json=reading(timestamp=hour(-5), air_temperature_c=1))
    assert api.get("/plots/P001/latest").json()["air_temperature_c"] == 22


def test_history(api):
    for offset in range(5):
        api.post("/measurements", json=reading(timestamp=hour(offset), air_temperature_c=offset))

    def temperatures(**params):
        rows = api.get("/plots/P001/measurements", params=params).json()
        return [row["air_temperature_c"] for row in rows]

    assert temperatures() == [0, 1, 2, 3, 4]
    assert temperatures(hours=2) == [3, 4]
    assert temperatures(hours=2, at=hour(2)) == [1, 2]
    assert api.get("/plots/P002/measurements").json() == []
    assert api.get("/plots/P001/measurements", params={"hours": 0}).status_code == 422
    assert api.get("/plots/P001/measurements", params={"at": "0001-01-01T00:00:00Z"}).status_code == 422


@pytest.mark.parametrize(
    "changes",
    [
        {"air_humidity_pct": 140},
        {"air_temperature_c": "hot"},
        {"soil_moisture_pct": None},
        {"timestamp": "2024-05-10T12:00:00"},  # no time zone
        {"timestamp": (datetime.now(UTC) + timedelta(days=2)).isoformat()},
        {"region": "Sfax"},
        {"_id": "mine"},
    ],
)
def test_bad_readings_are_rejected(api, changes):
    assert api.post("/measurements", json=reading(**changes)).status_code == 422


def test_unknown_plot_and_duplicate(api):
    assert api.post("/measurements", json=reading(plot_id="P999")).status_code == 404
    assert api.post("/measurements", json=reading()).status_code == 201
    assert api.post("/measurements", json=reading()).status_code == 409


def test_api_and_mongodb_limits_match():
    rules = SCHEMAS["iot_measurements"]["properties"]
    for name, field in NewReading.model_json_schema()["properties"].items():
        for limit in ("minimum", "maximum"):
            assert field.get(limit) == rules[name].get(limit), name


def test_works_without_redis(api, monkeypatch):
    api.post("/measurements", json=reading())
    down = Redis.from_url("redis://127.0.0.1:1/0", socket_connect_timeout=0.2)
    monkeypatch.setattr(app.state.cache, "redis", down)

    assert api.get("/plots/P001/latest").headers["X-Cache"] == "BYPASS"
    assert api.post("/measurements", json=reading(timestamp=hour(1))).status_code == 201


def test_damaged_cache_entry_is_reloaded(api):
    api.post("/measurements", json=reading())
    app.state.connections.redis.set("plot:P001:latest", "{}")
    assert api.get("/plots/P001/latest").headers["X-Cache"] == "MISS"


def test_imports_clear_the_cache(api):
    redis = app.state.connections.redis
    for key in ("plot:P001:latest", "alert:P001", "knowledge:gabsi", "unrelated"):
        redis.set(key, "old")
    clear_cache()
    assert redis.keys() == ["unrelated"]
