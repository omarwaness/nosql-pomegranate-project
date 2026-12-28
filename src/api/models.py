"""Data accepted and returned by the API."""

from datetime import UTC, datetime, timedelta
from typing import Annotated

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
