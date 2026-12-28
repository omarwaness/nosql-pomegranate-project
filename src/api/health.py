"""GET /health: is each database reachable?"""

import logging
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from typing import Literal

from fastapi import APIRouter, Request, Response, status
from pydantic import BaseModel
from pymongo import timeout
from pymongo.errors import PyMongoError

router = APIRouter(tags=["health"])
logger = logging.getLogger("uvicorn.error")

State = Literal["up", "down"]


class Databases(BaseModel):
    mongodb: State
    neo4j: State
    redis: State


class Member(BaseModel):
    name: str
    role: Literal["primary", "secondary", "starting", "down"]


class ReplicaSet(BaseModel):
    name: str
    # Did the primary answer a read just now? After a crash, the roles below can stay out of
    # date for about 10 seconds, but this is false at once.
    answers: bool = True
    members: list[Member]


class Cluster(BaseModel):
    """The MongoDB cluster, as its router sees it."""

    config: ReplicaSet | None
    shards: list[ReplicaSet]


class Health(BaseModel):
    status: Literal["ok", "degraded", "unavailable"]
    databases: Databases
    # Empty with a single MongoDB, or when the cluster's router does not answer.
    cluster: Cluster | None = None


def shard_reads(db) -> dict[str, list]:
    """For each shard, reads that only that shard can answer."""
    reads = {}
    database = db.client.config.databases.find_one({"_id": db.name})
    if database:  # the collections that are not sharded live here
        reads[database["primary"]] = [lambda: db.plots.find_one({}, {"_id": 1})]
    readings = db.client.config.collections.find_one({"_id": f"{db.name}.iot_measurements"})
    if readings:
        # Looking up the exact start of a range goes straight to the shard that holds it.
        ranges = db.client.config.chunks.aggregate(
            [
                {"$match": {"uuid": readings["uuid"]}},
                {"$group": {"_id": "$shard", "start": {"$first": "$min"}}},
            ]
        )
        for part in ranges:
            read = partial(db.iot_measurements.find_one, part["start"], {"_id": 1})
            reads.setdefault(part["_id"], []).append(read)
    return reads


def check_shards(db, cluster: Cluster):
    """Set `answers` on every shard."""

    def answers(reads):
        try:
            with timeout(1.5):
                for read in reads:
                    read()
        except PyMongoError as error:
            logger.warning("A shard does not answer: %s", error)
            return False
        return True

    try:
        with timeout(1):
            reads = shard_reads(db)
    except PyMongoError as error:
        # The router can still find the data for a few seconds, so check that in one go.
        logger.warning("The config server does not answer: %s", error)
        with timeout(1.5):
            db.iot_measurements.find_one({}, {"_id": 1})
        return
    with ThreadPoolExecutor(max(len(reads), 1)) as pool:
        results = dict(zip(reads, pool.map(answers, reads.values())))
    for shard in cluster.shards:
        shard.answers = results.get(shard.name, True)


def describe_cluster(replica_sets) -> Cluster:
    """Turn the router's `connPoolStats` into a list of shards and their members."""

    def role(host):
        if not host["ok"]:
            return "down"
        return "primary" if host["ismaster"] else "secondary" if host["secondary"] else "starting"

    sets = {
        name: ReplicaSet(
            name=name,
            members=sorted(
                (Member(name=h["addr"].split(":")[0], role=role(h)) for h in details["hosts"]),
                key=lambda member: member.name,
            ),
        )
        for name, details in sorted(replica_sets.items())
    }
    return Cluster(config=sets.pop("config", None), shards=list(sets.values()))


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

    cluster = None

    def read_mongodb():
        nonlocal cluster
        admin = connections.mongo.client.admin
        with timeout(1.5):
            if admin.command("hello").get("msg") != "isdbgrid":
                return
            # The router of a cluster answers even when the shards behind it are down.
            cluster = describe_cluster(admin.command("connPoolStats")["replicaSets"])
        check_shards(connections.mongo, cluster)
        silent = [shard.name for shard in cluster.shards if not shard.answers]
        if silent:
            raise ConnectionError(f"no answer from {', '.join(silent)}")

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
        return Health(status="unavailable", databases=databases, cluster=cluster)
    return Health(
        status="ok" if databases.redis == "up" else "degraded",
        databases=databases,
        cluster=cluster,
    )
