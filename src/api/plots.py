"""Plots and their sensor readings."""

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Response, status
from pymongo.errors import DuplicateKeyError

from api.cache import READING_TTL, latest_key
from api.dependencies import At, CacheDep, RepositoryDep
from api.models import NewReading, Plot, Reading

router = APIRouter(tags=["plots and readings"])


@router.get("/plots")
def list_plots(repository: RepositoryDep) -> list[Plot]:
    return repository.plots()


@router.get("/plots/{plot_id}")
def get_plot(plot_id: str, repository: RepositoryDep) -> Plot:
    return repository.plot(plot_id)


@router.get("/plots/{plot_id}/latest")
def latest_reading(
    plot_id: str, repository: RepositoryDep, cache: CacheDep, response: Response
) -> Reading:
    """The latest reading. The `X-Cache` header says HIT, MISS or BYPASS."""

    def load():
        reading = repository.latest(repository.plot(plot_id))
        if reading is None:
            raise HTTPException(404, f"No readings for plot {plot_id}")
        return reading

    reading, response.headers["X-Cache"] = cache.get_or_load(
        latest_key(plot_id), READING_TTL, Reading, load
    )
    return reading


@router.get("/plots/{plot_id}/measurements")
def reading_history(
    plot_id: str,
    repository: RepositoryDep,
    at: At,
    hours: Annotated[int, Query(ge=1, le=24 * 366)] = 72,
) -> list[Reading]:
    """Readings from the hours before the latest one (or before `at`), oldest first."""
    plot = repository.plot(plot_id)
    latest = repository.latest(plot, at)
    return repository.readings(plot, latest.timestamp, hours, from_copy=True) if latest else []


@router.post("/measurements", status_code=status.HTTP_201_CREATED)
def add_reading(new: NewReading, repository: RepositoryDep, cache: CacheDep) -> Reading:
    """Validate and store one reading, then clear the plot's cached data."""
    plot = repository.plot(new.plot_id)
    if new.region not in (None, plot.region):
        raise HTTPException(422, f"Plot {plot.id} is in region {plot.region}")

    reading = Reading(**{**new.model_dump(), "region": plot.region})
    try:
        repository.add(reading)
    except DuplicateKeyError:
        raise HTTPException(409, "This reading is already stored") from None
    cache.forget_plot(plot.id)
    return reading
