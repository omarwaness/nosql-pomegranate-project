"""Database connections shared by the ingestion scripts."""

import os
import sys
from contextlib import contextmanager

from dotenv import load_dotenv
from neo4j import GraphDatabase
from neo4j.exceptions import DriverError, Neo4jError
from pymongo import MongoClient
from pymongo.errors import PyMongoError
from redis import Redis, RedisError


@contextmanager
def open_database():
    load_dotenv()
    uri, db_name = os.getenv("MONGO_URI"), os.getenv("MONGO_DB")
    if not uri or not db_name:
        sys.exit("Set MONGO_URI and MONGO_DB in .env (see .env.example).")

    try:
        with MongoClient(uri, serverSelectionTimeoutMS=5000) as client:
            yield client[db_name]
    except PyMongoError as error:
        sys.exit(f"MongoDB error: {error}")


@contextmanager
def open_graph():
    load_dotenv()
    settings = [os.getenv(name) for name in ("NEO4J_URI", "NEO4J_USER", "NEO4J_PASSWORD")]
    if not all(settings):
        sys.exit("Set NEO4J_URI, NEO4J_USER and NEO4J_PASSWORD in .env (see .env.example).")

    uri, user, password = settings
    try:
        with GraphDatabase.driver(uri, auth=(user, password)) as driver, driver.session() as session:
            yield session
    except (DriverError, Neo4jError) as error:
        sys.exit(f"Neo4j error: {error}")


def clear_cache():
    """Delete the API's cached entries, so it does not serve old data after an import."""
    load_dotenv()
    url = os.getenv("REDIS_URL")
    if not url:
        return
    try:
        with Redis.from_url(url, socket_connect_timeout=1, socket_timeout=5) as redis:
            for pattern in ("plot:*", "alert:*", "recommendation:*", "knowledge:*"):
                for key in redis.scan_iter(pattern, count=500):
                    redis.delete(key)
    except RedisError:
        print("Redis is not reachable: cached data may stay out of date until it expires.")
