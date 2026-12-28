from datetime import date, time
from pathlib import Path

import pytest
import requests
from conftest import hour, reading
from streamlit.testing.v1 import AppTest

APP = str(Path(__file__).parents[1] / "src/dashboard/app.py")


@pytest.fixture
def dashboard(api, monkeypatch):
    """The dashboard, with its API calls sent to the test API."""

    def get(url, params=None, timeout=None):
        answer = api.get(url.split("8000", 1)[1], params=params)
        response = requests.Response()
        response.status_code = answer.status_code
        response._content = answer.content
        response.headers.update(answer.headers)
        return response

    monkeypatch.setenv("API_BASE_URL", "http://127.0.0.1:8000")
    monkeypatch.setattr(requests, "get", get)
    return AppTest.from_file(APP, default_timeout=20)


def text(app):
    return " ".join(e.value for kind in (app.markdown, app.info, app.error) for e in kind)


def test_no_data(dashboard):
    app = dashboard.run()
    assert not app.exception
    assert "No sensor readings" in text(app)


def test_watch_and_look_back(api, dashboard):
    for offset in range(-7, 1):
        api.post(
            "/measurements",
            json=reading(timestamp=hour(offset), air_temperature_c=20, air_humidity_pct=90),
        )
    app = dashboard.run()
    assert not app.exception
    assert [m.value for m in app.metric][:2] == ["20", "90"]
    assert "**Gray mold**" in text(app)
    assert "Orchard sanitation" in text(app)

    # Two hours earlier there were only six humid hours.
    app.toggle[0].set_value(True).run()
    app.date_input[0].set_value(date(2024, 5, 10))
    app.time_input[0].set_value(time(10, 0)).run()
    assert not app.exception
    assert "**Gray mold**" not in text(app)
    assert "No watch" in text(app)


def test_api_not_running(monkeypatch):
    monkeypatch.setenv("API_BASE_URL", "http://127.0.0.1:1")
    app = AppTest.from_file(APP, default_timeout=20).run()
    assert not app.exception
    assert "not reachable" in text(app)
