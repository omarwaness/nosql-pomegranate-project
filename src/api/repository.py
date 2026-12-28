"""MongoDB queries."""

from datetime import datetime, timedelta

from fastapi import HTTPException
from pymongo import DESCENDING, ReadPreference
from pymongo.database import Database

from api.models import Plot, Reading


class Repository:
    def __init__(self, db: Database):
        self.db = db

    def _plots(self, query):
        documents = list(self.db.plots.find(query).sort("_id"))
        farmers = {f["_id"]: f["name"] for f in self.db.farmers.find({}, {"name": 1})}
        varieties = {v["_id"]: v["name"] for v in self.db.varieties.find({}, {"name": 1})}
        return [
            Plot(
                id=d["_id"],
                farmer=farmers.get(d["farmer_id"], d["farmer_id"]),
                variety=varieties.get(d["variety_id"], d["variety_id"]),
                **{k: d[k] for k in ("region", "variety_id", "area_ha", "soil")},
            )
            for d in documents
        ]

    def plots(self) -> list[Plot]:
        return self._plots({})

    def plot(self, plot_id: str) -> Plot:
        found = self._plots({"_id": plot_id})
        if not found:
            raise HTTPException(404, f"Unknown plot: {plot_id}")
        return found[0]

    def latest(self, plot: Plot, at: datetime | None = None) -> Reading | None:
        """The plot's newest reading, or its newest one up to `at`."""
        # Region comes first in the index and the shard key, so always include it.
        query = {"region": plot.region, "plot_id": plot.id}
        if at:
            query["timestamp"] = {"$lte": at}
        document = self.db.iot_measurements.find_one(query, sort=[("timestamp", DESCENDING)])
        return Reading(**document) if document else None

    def readings(
        self, plot: Plot, until: datetime, hours: int, *, from_copy: bool = False
    ) -> list[Reading]:
        """Readings from the `hours` before `until`, oldest first.

        With `from_copy`, a secondary may answer, which spares the primary. It can be
        slightly behind, so use it for charts and never for alerts.
        """
        query = {
            "region": plot.region,
            "plot_id": plot.id,
            "timestamp": {"$gt": until - timedelta(hours=hours), "$lte": until},
        }
        preference = ReadPreference.SECONDARY_PREFERRED if from_copy else ReadPreference.PRIMARY
        collection = self.db.iot_measurements.with_options(read_preference=preference)
        return [Reading(**d) for d in collection.find(query).sort("timestamp")]

    def add(self, reading: Reading):
        self.db.iot_measurements.insert_one(reading.model_dump())

    def require_variety(self, variety_id: str):
        if not self.db.varieties.find_one({"_id": variety_id}):
            raise HTTPException(404, f"Unknown variety: {variety_id}")

    def treatment_descriptions(self) -> dict[str, str]:
        return {t["_id"]: t.get("description", "") for t in self.db.treatments.find()}
