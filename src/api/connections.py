"""Database clients used by the API.

They connect on first use, so the API can start while a database is down.
Timeouts are short, so a database that is down gives a quick error.
"""

import os
from dataclasses import dataclass

from dotenv import load_dotenv
from neo4j import Driver, GraphDatabase
from pymongo import MongoClient
from pymongo.database import Database
from redis import Redis


def setting(name):
    value = os.getenv(name)
    if not value:
        raise RuntimeError(f"Set {name} in .env (see .env.example).")
    return value


@dataclass
class Connections:
    mongo: Database
    neo4j: Driver
    redis: Redis

    @classmethod
    def from_env(cls):
        load_dotenv()
        # Read every setting first, so nothing is left open if one is missing.
        mongo_uri, mongo_db = setting("MONGO_URI"), setting("MONGO_DB")
        neo4j_uri = setting("NEO4J_URI")
        neo4j_auth = (setting("NEO4J_USER"), setting("NEO4J_PASSWORD"))
        redis_url = setting("REDIS_URL")

        return cls(
            mongo=MongoClient(mongo_uri, serverSelectionTimeoutMS=2000, tz_aware=True)[mongo_db],
            neo4j=GraphDatabase.driver(
                neo4j_uri,
                auth=neo4j_auth,
                connection_timeout=2,
                connection_acquisition_timeout=5,
                max_transaction_retry_time=5,
            ),
            redis=Redis.from_url(
                redis_url, decode_responses=True, socket_connect_timeout=0.5, socket_timeout=0.5
            ),
        )

    def close(self):
        self.mongo.client.close()
        self.neo4j.close()
        self.redis.close()
