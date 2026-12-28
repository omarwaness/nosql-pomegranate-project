"""Data accepted and returned by the API."""

from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal

from pydantic import AfterValidator, AwareDatetime, BaseModel, ConfigDict, Field


def not_in_future(value: datetime) -> datetime:
    # The latest reading counts as "now", so one future date would freeze the plot.
    if value > datetime.now(UTC) + timedelta(minutes=5):
        raise ValueError("timestamp is in the future")
    return value


def measured(low, high):
    return Field(ge=low, le=high, allow_inf_nan=False)


class Reading(BaseModel):
    plot_id: str
    region: str
    sensor_id: str
    timestamp: AwareDatetime
    air_temperature_c: float
    air_humidity_pct: float
    soil_moisture_pct: float
    rainfall_mm: float
    soil_salinity_ds_m: float


class NewReading(BaseModel):
    """The limits match the MongoDB validation rules in setup_mongo.py."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    plot_id: str = Field(pattern=r"^P[0-9]{3,}$", examples=["P001"])
    region: str | None = Field(None, description="Optional: taken from the plot")
    sensor_id: str = Field(min_length=1, examples=["S-P001-01"])
    timestamp: Annotated[AwareDatetime, AfterValidator(not_in_future)]
    air_temperature_c: float = measured(-20, 60)
    air_humidity_pct: float = measured(0, 100)
    soil_moisture_pct: float = measured(0, 100)
    rainfall_mm: float = measured(0, 300)
    soil_salinity_ds_m: float = measured(0, 100)


class Soil(BaseModel):
    type: str
    field_capacity_pct: float | None = None
    wilting_point_pct: float | None = None


class Plot(BaseModel):
    id: str
    region: str
    farmer: str
    variety_id: str
    variety: str
    area_ha: float
    soil: Soil


class Condition(BaseModel):
    name: str
    metric: Literal[
        "month",
        "air_temperature_c",
        "air_humidity_pct",
        "soil_moisture_pct",
        "rainfall_mm",
        "soil_salinity_ds_m",
    ]
    check: Literal["month", "all_hours", "any_hour", "sum"]
    basis: str
    min: float | None = None
    max: float | None = None
    window_hours: int = 0
    months: list[int] = []


class Treatment(BaseModel):
    id: str
    name: str
    description: str = ""


class Problem(BaseModel):
    id: str
    name: str
    type: str
    alert: Literal["sensor", "seasonal"]
    documented_for: str
    conditions: list[Condition]
    symptoms: list[str]
    treatments: list[Treatment]


class Knowledge(BaseModel):
    variety_id: str
    problems: list[Problem]


class Evidence(BaseModel):
    condition: str
    observed: str
    basis: str


class Alert(BaseModel):
    problem_id: str
    problem: str
    type: str
    documented_for: str
    evidence: list[Evidence]
    look_for: list[str]


class PlotAlerts(BaseModel):
    plot_id: str
    as_of: datetime | None = Field(description="Time of the reading used as 'now'")
    status: Literal["ok", "watch", "no-data"]
    watches: list[Alert] = Field([], description="Triggered by sensor readings")
    reminders: list[Alert] = Field([], description="Seasonal, not a sign of a problem")


class PlotStatus(BaseModel):
    plot_id: str
    as_of: datetime | None
    status: Literal["ok", "watch", "no-data"]
    watches: int


class Action(BaseModel):
    treatment: str
    description: str
    helps_with: list[str]
    reason: Literal["watch", "reminder"]


class Recommendation(BaseModel):
    plot_id: str
    as_of: datetime | None
    actions: list[Action]
    notice: str = (
        "Indicative only: check the plot and ask an agronomist before acting. "
        "This is not an agronomic prescription."
    )
