from conftest import hour, reading

from api.main import app


def humid_night(api, hours=8):
    """Weather that favors gray mold during flowering, ending at noon on 10 May."""
    for offset in range(1 - hours, 1):
        added = api.post(
            "/measurements",
            json=reading(timestamp=hour(offset), air_temperature_c=20, air_humidity_pct=90),
        )
        assert added.status_code == 201


def names(alerts):
    return [alert["problem_id"] for alert in alerts]


def test_no_readings(api):
    alerts = api.get("/plots/P001/alerts").json()
    assert (alerts["status"], alerts["as_of"]) == ("no-data", None)
    assert api.get("/plots/P001/recommendation").json()["actions"] == []
    assert api.get("/plots/P999/alerts").status_code == 404


def test_normal_weather_only_gives_reminders(api):
    api.post("/measurements", json=reading())
    alerts = api.get("/plots/P001/alerts").json()
    assert alerts["status"] == "ok"
    assert names(alerts["watches"]) == []
    assert names(alerts["reminders"]) == ["pomegranate-aphid"]


def test_gray_mold_watch(api):
    humid_night(api)
    alerts = api.get("/plots/P001/alerts").json()
    assert alerts["status"] == "watch"
    assert names(alerts["watches"]) == ["gray-mold"]
    assert {e["observed"] for e in alerts["watches"][0]["evidence"]} == {"May", "20 °C", "90%"}

    status = api.get("/plots/P001/status").json()
    assert (status["status"], status["watches"]) == ("watch", 1)

    recommendation = api.get("/plots/P001/recommendation").json()
    reasons = {a["treatment"]: a["reason"] for a in recommendation["actions"]}
    assert reasons["Orchard sanitation"] == "watch"
    assert reasons["Winter pruning"] == "reminder"
    assert "Indicative only" in recommendation["notice"]


def test_seven_humid_hours_are_not_enough(api):
    humid_night(api, hours=7)
    assert api.get("/plots/P001/alerts").json()["status"] == "ok"


def test_new_reading_updates_cached_advice(api):
    humid_night(api)
    paths = ("status", "alerts", "recommendation")
    for path in paths:
        api.get(f"/plots/P001/{path}")
        assert api.get(f"/plots/P001/{path}").headers["X-Cache"] == "HIT"

    api.post("/measurements", json=reading(timestamp=hour(1), air_humidity_pct=30))

    assert app.state.connections.redis.keys("*P001*") == []
    assert api.get("/plots/P001/status").json()["status"] == "ok"
    assert api.get("/plots/P001/alerts").json()["watches"] == []
    actions = api.get("/plots/P001/recommendation").json()["actions"]
    assert {action["reason"] for action in actions} == {"reminder"}


def test_looking_back_does_not_touch_the_cache(api):
    humid_night(api)
    api.post("/measurements", json=reading(timestamp=hour(1), air_humidity_pct=30))

    past = api.get("/plots/P001/alerts", params={"at": hour(0)})
    assert past.headers["X-Cache"] == "BYPASS"
    assert past.json()["status"] == "watch"
    assert not app.state.connections.redis.exists("alert:P001")
    assert api.get("/plots/P001/alerts").json()["status"] == "ok"


def test_knowledge_is_cached_for_a_day(api):
    first = api.get("/varieties/gabsi/knowledge")
    assert len(first.json()["problems"]) == 7
    assert api.get("/varieties/gabsi/knowledge").headers["X-Cache"] == "HIT"
    assert app.state.connections.redis.ttl("knowledge:gabsi") > 23 * 3600
    assert api.get("/varieties/unknown/knowledge").status_code == 404


def test_documented_for(api):
    problems = api.get("/varieties/gabsi/knowledge").json()["problems"]
    documented = {p["id"] for p in problems if p["documented_for"] == "Gabsi"}
    assert documented == {"carob-moth", "pomegranate-butterfly", "coniella-rot"}
