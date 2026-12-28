"""Set up sharding on the MongoDB cluster, then show where the data is.

Start the cluster and set MONGO_URI to its router first (see docs/cluster.md).
Safe to run again. With --status, it only shows the cluster and changes nothing.

Run: uv run python src/ingestion/setup_cluster.py [--status]
"""

import argparse
import sys

from connection import open_database
from pymongo import ASCENDING
from setup_mongo import setup

SHARDS = {f"shard{n}": [f"shard{n}{member}:27017" for member in "abc"] for n in (1, 2)}
READINGS = "iot_measurements"
SHARD_KEY = {"region": ASCENDING, "plot_id": ASCENDING, "timestamp": ASCENDING}
# MongoDB moves data between shards in ranges of 128 MB, and only when one shard has 384 MB
# more than another. A year of our readings is about 6 MB, so nothing would ever move.
# 1 MB makes the balancing visible. Keep the default for real amounts of data.
RANGE_SIZE_MB = 1


def set_up(db):
    admin = db.client.admin
    for name, members in SHARDS.items():
        admin.command("addShard", f"{name}/{','.join(members)}", name=name)
        print(f"shard    {name}")

    # The small collections are not sharded. They all live on this shard.
    admin.command("enableSharding", db.name, primaryShard="shard1")
    setup(db)

    readings = f"{db.name}.{READINGS}"
    admin.command("shardCollection", readings, key=SHARD_KEY)
    admin.command("configureCollectionBalancing", readings, chunkSize=RANGE_SIZE_MB)
    print(f"sharded  {READINGS} by {', '.join(SHARD_KEY)}")


def show_status(db):
    admin = db.client.admin
    print("\nShards")
    shards = admin.command("getShardMap")["map"]
    for name in sorted(shards):
        print(f"  {name}: {shards[name].partition('/')[2]}")

    print(f"\nReadings in {db.name}")
    namespace = f"{db.name}.{READINGS}"
    found = list(admin.aggregate([{"$shardedDataDistribution": {}}, {"$match": {"ns": namespace}}]))
    if not found:
        print("  not sharded yet")
        return
    for shard in sorted(found[0]["shards"], key=lambda s: s["shardName"]):
        print(f"  {shard['shardName']}: {shard['numOwnedDocuments']:,}")
    balanced = admin.command("balancerCollectionStatus", namespace)["balancerCompliant"]
    print("  balanced" if balanced else "  the balancer is still moving data")

    print("\nRanges")
    uuid = db.client.config.collections.find_one({"_id": namespace})["uuid"]
    for chunk in db.client.config.chunks.find({"uuid": uuid}).sort("min", ASCENDING):
        print(f"  {chunk['shard']}: {edge(chunk['min'])} to {edge(chunk['max'])}")


def edge(key):
    """One end of a range, such as "Gabes P002 2024-06-01 00:00"."""
    names = {"MinKey()": "start", "MaxKey()": "end"}
    parts = [
        f"{v:%Y-%m-%d %H:%M}" if hasattr(v, "year") else names.get(repr(v), str(v))
        for v in key.values()
    ]
    return parts[0] if parts[0] in names.values() else " ".join(parts)


def main():
    parser = argparse.ArgumentParser(description="Set up or show the MongoDB cluster.")
    parser.add_argument("--status", action="store_true", help="only show the cluster")
    args = parser.parse_args()
    with open_database() as db:
        if db.client.admin.command("hello").get("msg") != "isdbgrid":
            sys.exit("MONGO_URI is a single MongoDB, not the cluster's router. See docs/cluster.md.")
        if not args.status:
            set_up(db)
        show_status(db)


if __name__ == "__main__":
    main()
