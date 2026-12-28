"""Stop the primary of a replica set while writing, and measure what happens.

Writes one small document every 50 ms to a temporary database on shard1, kills the
primary's container, and checks that every confirmed write is still there afterwards.
The container is started again at the end. The cluster must be running (docs/cluster.md).

Run: uv run python src/experiments/failover.py [--graceful]
"""

import argparse
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

from dotenv import load_dotenv
from pymongo import MongoClient, ReadPreference, WriteConcern
from pymongo.errors import PyMongoError

ROOT = Path(__file__).resolve().parents[2]
SHARD = "shard1"
DATABASE = "pomegranate_failover"
BEFORE, LIMIT, AFTER = 4, 60, 4  # seconds


def compose(*command):
    subprocess.run(
        ["docker", "compose", "--profile", "cluster", *command],
        cwd=ROOT, check=True, capture_output=True, text=True,
    )  # fmt: skip


def members(client):
    """The shard's members as the router sees them: {name: "primary", "secondary" or "down"}."""
    hosts = client.admin.command("connPoolStats")["replicaSets"][SHARD]["hosts"]
    return {
        h["addr"].split(":")[0]: "down" if not h["ok"] else "primary" if h["ismaster"] else "secondary"
        for h in hosts
    }


def primary(client):
    return next((name for name, role in members(client).items() if role == "primary"), None)


class Worker(threading.Thread):
    """Repeats one operation and remembers when it worked."""

    def __init__(self, operation):
        super().__init__(daemon=True)
        self.operation, self.running = operation, True
        self.done, self.errors = [], 0

    def run(self):
        number = 0
        while self.running:
            try:
                self.operation(number)
                self.done.append((time.monotonic(), number))
            except PyMongoError:
                self.errors += 1
            number += 1
            time.sleep(0.05)

    def pause_after(self, moment):
        """The longest time without a success, starting from the last one before `moment`."""
        times = [t for t, _ in self.done]
        first = max((i for i, t in enumerate(times) if t <= moment), default=0)
        return max((b - a for a, b in zip(times[first:], times[first + 1 :])), default=float("inf"))


def experiment(client, graceful):
    client.drop_database(DATABASE)
    client.admin.command("enableSharding", DATABASE, primaryShard=SHARD)
    items = client[DATABASE].items
    # "majority": a write is confirmed once two of the three members have it.
    safe = items.with_options(write_concern=WriteConcern("majority"))
    safe.insert_one({"_id": "first"})
    copies = items.with_options(read_preference=ReadPreference.SECONDARY_PREFERRED)

    writer = Worker(lambda n: safe.insert_one({"_id": n}))
    reader = Worker(lambda n: items.find_one({"_id": "first"}))
    copy_reader = Worker(lambda n: copies.find_one({"_id": "first"}))
    workers = {
        "Writes": writer,
        "Reads from the primary": reader,
        "Reads, secondaries allowed": copy_reader,
    }
    for worker in workers.values():
        worker.start()
    time.sleep(BEFORE)

    old = primary(client)
    print(f"{'Stopping' if graceful else 'Killing'} {old}, the primary of {SHARD}...")
    stopped = time.monotonic()
    try:
        compose("stop" if graceful else "kill", old)
        while (new := primary(client)) in (None, old) or writer.done[-1][0] < stopped + 1:
            if time.monotonic() - stopped > LIMIT:
                sys.exit(f"No new primary after {LIMIT} seconds.")
            time.sleep(0.2)
        time.sleep(AFTER)
        for worker in workers.values():
            worker.running = False
        for worker in workers.values():
            worker.join(30)

        stored = {d["_id"] for d in items.find({}, {"_id": 1})}
        lost = [n for _, n in writer.done if n not in stored]
        print(f"New primary: {new}\n")
        for name, worker in workers.items():
            print(
                f"{name}: longest pause {worker.pause_after(stopped):.1f} s, "
                f"{len(worker.done)} done, {worker.errors} failed"
            )
        print(f"Confirmed writes lost: {len(lost)}")
    finally:
        compose("start", old)

    restarted = time.monotonic()
    while members(client).get(old) == "down" and time.monotonic() - restarted < LIMIT:
        time.sleep(0.2)
    print(f"\n{old} is back as {members(client)[old]} after {time.monotonic() - restarted:.0f} s")
    return not lost


def main():
    parser = argparse.ArgumentParser(description="Measure a replica set failover.")
    parser.add_argument("--graceful", action="store_true", help="stop normally instead of a crash")
    args = parser.parse_args()
    load_dotenv()
    uri = os.getenv("MONGO_URI") or sys.exit("Set MONGO_URI in .env (see .env.example).")
    with MongoClient(uri, serverSelectionTimeoutMS=5000) as client:
        if client.admin.command("hello").get("msg") != "isdbgrid":
            sys.exit("MONGO_URI is a single MongoDB, not the cluster's router. See docs/cluster.md.")
        try:
            safe = experiment(client, args.graceful)
        finally:
            client.drop_database(DATABASE)
    if not safe:
        sys.exit(1)


if __name__ == "__main__":
    main()
