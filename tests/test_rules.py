from datetime import timedelta

import pytest
from conftest import NOON, reading

from api.models import Condition, Reading
from api.rules import check, check_all


def readings(field, values, sensor="S1"):
    """Hourly readings, the last one at noon."""
    return [
        Reading(
            **reading(
                region="Gabes",
                sensor_id=sensor,
                timestamp=NOON - timedelta(hours=len(values) - 1 - i),
                **{field: value},
            )
        )
        for i, value in enumerate(values)
    ]


def condition(**fields):
    return Condition(**{"name": "test", "basis": "test", **fields})


HUMID = condition(metric="air_humidity_pct", check="all_hours", min=85, window_hours=3)
RAIN = condition(metric="rainfall_mm", check="sum", min=5, window_hours=3)
DRY = condition(metric="soil_moisture_pct", check="any_hour", max=14, window_hours=3)
MAY = condition(metric="month", check="month", months=[5])


@pytest.mark.parametrize(
    "rule, field, values, observed",
    [
        (HUMID, "air_humidity_pct", [85, 90, 88], "85 to 90%"),
        (HUMID, "air_humidity_pct", [10, 85, 90, 88], "85 to 90%"),  # first is too old
        (HUMID, "air_humidity_pct", [90, 84, 90], None),
        (HUMID, "air_humidity_pct", [90, 90], None),  # one hour is missing
        (RAIN, "rainfall_mm", [2, 0, 3], "5 mm"),
        (RAIN, "rainfall_mm", [9, 2, 0, 1], None),
        (DRY, "soil_moisture_pct", [13, 12.5, 18], "12.5%"),
        (DRY, "soil_moisture_pct", [12, 18, 18, 18], None),
    ],
)
def test_conditions(rule, field, values, observed):
    evidence = check(rule, readings(field, values), NOON)
    assert (evidence.observed if evidence else None) == observed


def test_month():
    assert check(MAY, [], NOON).observed == "May"
    assert check(MAY, [], NOON.replace(month=6)) is None


def test_two_sensors_do_not_double_the_rain():
    same_rain = readings("rainfall_mm", [1, 1, 1]) + readings("rainfall_mm", [1, 1, 1], "S2")
    assert check(RAIN, same_rain, NOON) is None


def test_every_condition_must_be_met():
    humid = readings("air_humidity_pct", [90, 90, 90])
    assert len(check_all([HUMID, MAY], humid, NOON)) == 2
    assert check_all([HUMID, MAY, RAIN], humid, NOON) is None
    assert check_all([], humid, NOON) is None
