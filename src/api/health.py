"""GET /health: is each database reachable?"""

import logging
from concurrent.futures import ThreadPoolExecutor
from typing import Literal

from fastapi import APIRouter, Request, Response, status
from pydantic import BaseModel
from pymongo import timeout

router = APIRouter(tags=["health"])
logger = logging.getLogger("uvicorn.error")

State = Literal["up", "down"]


class Databases(BaseModel):
    mongodb: State
    neo4j: State
    redis: State


class Health(BaseModel):
    status: Literal["ok", "degraded", "unavailable"]
    databases: Databases


@router.get("/health", responses={503: {"model": Health}})
def health(request: Request, response: Response) -> Health:
    """`degraded` means the cache is down, so answers are slower.
    `unavailable` (503) means MongoDB or Neo4j is down."""
    connections = request.app.state.connections

    def check(name, ping):
        try:
            ping()
        except Exception as error:  # any failure means the database is not usable
            logger.warning("%s is down: %s", name, error)
            return "down"
        return "up"

    # In a cluster, a ping only reaches the router. This asks every shard for one reading.
    def read_mongodb():
        with timeout(1.5):
            connections.mongo.iot_measurements.find_one({}, {"_id": 1})

    checks = {
        "mongodb": read_mongodb,
        "neo4j": connections.neo4j.verify_connectivity,
        "redis": connections.redis.ping,
    }
    # Checked at the same time, so the slowest one sets the response time.
    with ThreadPoolExecutor(len(checks)) as pool:
        databases = Databases(**dict(zip(checks, pool.map(check, checks, checks.values()))))

    if "down" in (databases.mongodb, databases.neo4j):
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return Health(status="unavailable", databases=databases)
    return Health(status="ok" if databases.redis == "up" else "degraded", databases=databases)
