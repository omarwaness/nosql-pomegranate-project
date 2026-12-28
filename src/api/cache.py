"""Redis cache. See docs/redis.md for the key design."""

import logging
import time

from pydantic import BaseModel, ValidationError
from redis import Redis, RedisError

logger = logging.getLogger("uvicorn.error")

READING_TTL = 300  # latest reading and everything that depends on it
KNOWLEDGE_TTL = 24 * 3600
PAUSE_AFTER_FAILURE = 10  # seconds without cache lookups once Redis has failed


def latest_key(plot_id):
    return f"plot:{plot_id}:latest"


def status_key(plot_id):
    return f"plot:{plot_id}:status"


def alert_key(plot_id):
    return f"alert:{plot_id}"


def recommendation_key(plot_id):
    return f"recommendation:{plot_id}"


def knowledge_key(variety_id):
    return f"knowledge:{variety_id}"


class Cache:
    def __init__(self, redis: Redis):
        self.redis = redis
        self.paused_until = 0.0

    def _failed(self, error):
        self.paused_until = time.monotonic() + PAUSE_AFTER_FAILURE
        logger.warning("Cache skipped for %s s: %s", PAUSE_AFTER_FAILURE, error)

    def get_or_load[T: BaseModel](self, key: str, ttl: int, model: type[T], load) -> tuple[T, str]:
        """Return (value, HIT | MISS | BYPASS). BYPASS means Redis is unavailable."""
        if time.monotonic() < self.paused_until:
            return load(), "BYPASS"

        try:
            stored = self.redis.get(key)
        except RedisError as error:
            self._failed(error)
            return load(), "BYPASS"

        if stored is not None:
            try:
                return model.model_validate_json(stored), "HIT"
            except ValidationError:
                pass  # written by an older version of the API: load it again

        value = load()
        try:
            self.redis.set(key, value.model_dump_json(), ex=ttl)
        except RedisError as error:
            self._failed(error)
        return value, "MISS"

    def forget_plot(self, plot_id):
        """Drop everything that depends on the plot's latest reading."""
        # Tried even while paused: a missed deletion would leave old data behind.
        try:
            self.redis.delete(
                latest_key(plot_id),
                status_key(plot_id),
                alert_key(plot_id),
                recommendation_key(plot_id),
            )
        except RedisError as error:
            self._failed(error)
