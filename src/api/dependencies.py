"""Objects shared by the endpoints."""

from typing import Annotated

from fastapi import Depends, HTTPException, Query, Request
from pydantic import AwareDatetime

from api.advisor import Advisor
from api.cache import Cache
from api.repository import Repository


def get_repository(request: Request) -> Repository:
    return Repository(request.app.state.connections.mongo)


def get_cache(request: Request) -> Cache:
    return request.app.state.cache


def get_at(
    at: Annotated[
        AwareDatetime | None,
        Query(description="Look back to this time, e.g. 2024-05-13T06:00:00Z. Skips the cache."),
    ] = None,
):
    # The API looks back up to a year from this date, which must stay a valid date.
    if at and not 1970 <= at.year <= 9998:
        raise HTTPException(422, "at is out of range")
    return at


RepositoryDep = Annotated[Repository, Depends(get_repository)]
CacheDep = Annotated[Cache, Depends(get_cache)]


def get_advisor(request: Request, repository: RepositoryDep, cache: CacheDep) -> Advisor:
    return Advisor(repository, request.app.state.connections.neo4j, cache)


AdvisorDep = Annotated[Advisor, Depends(get_advisor)]
At = Annotated[AwareDatetime | None, Depends(get_at)]
