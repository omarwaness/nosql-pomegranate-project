"""Checks a problem's conditions, which come from the graph, against sensor readings."""

from datetime import datetime, timedelta

from api.models import Condition, Evidence, Reading

UNITS = {
    "air_temperature_c": " °C",
    "air_humidity_pct": "%",
    "soil_moisture_pct": "%",
    "rainfall_mm": " mm",
    "soil_salinity_ds_m": " dS/m",
}


def check(condition: Condition, readings: list[Reading], now: datetime) -> Evidence | None:
    """Return what was observed if the condition is met, otherwise None."""

    def met(observed):
        return Evidence(condition=condition.name, observed=observed, basis=condition.basis)

    if condition.check == "month":
        return met(f"{now:%B}") if now.month in condition.months else None

    start = now - timedelta(hours=condition.window_hours)
    recent = [r for r in readings if start < r.timestamp <= now]
    if not recent:
        return None
    values = [getattr(r, condition.metric) for r in recent]
    unit = UNITS[condition.metric]

    def in_range(value):
        return (condition.min is None or value >= condition.min) and (
            condition.max is None or value <= condition.max
        )

    if condition.check == "all_hours":
        # Missing hours are unknown, so they do not count as met.
        hours = {r.timestamp.replace(minute=0, second=0, microsecond=0) for r in recent}
        if len(hours) < condition.window_hours or not all(map(in_range, values)):
            return None
        low, high = min(values), max(values)
        return met(f"{low:g}{unit}" if low == high else f"{low:g} to {high:g}{unit}")

    if condition.check == "any_hour":
        matching = [value for value in values if in_range(value)]
        if not matching:
            return None
        # Show the most extreme one: the lowest for a maximum, otherwise the highest.
        extreme = min(matching) if condition.min is None else max(matching)
        return met(f"{extreme:g}{unit}")

    # sum: several sensors on one plot measure the same rain, so do not add them together
    totals = {}
    for reading, value in zip(recent, values):
        totals[reading.sensor_id] = totals.get(reading.sensor_id, 0) + value
    total = round(max(totals.values()), 1)
    return met(f"{total:g}{unit}") if in_range(total) else None


def check_all(conditions, readings, now) -> list[Evidence] | None:
    """Every condition must be met. A problem without conditions never triggers."""
    evidence = [check(condition, readings, now) for condition in conditions]
    return evidence if evidence and all(evidence) else None
