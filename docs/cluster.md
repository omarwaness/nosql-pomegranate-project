# MongoDB cluster

The project runs on a single MongoDB by default. The cluster is a second, optional setup with
the same data model and code. It adds **replication**, so the system survives the loss of a
server, and **sharding**, so readings can be spread over several servers.

```mermaid
flowchart TD
    A[API and scripts] --> M[mongos: router]
    M -.->|where is the data?| C[(config1)]
    M --> S1
    M --> S2
    subgraph S1[shard1: replica set]
        A1[(shard1a)] --- B1[(shard1b)] --- C1[(shard1c)]
    end
    subgraph S2[shard2: replica set]
        A2[(shard2a)] --- B2[(shard2b)] --- C2[(shard2c)]
    end
```

| Part | Role |
|---|---|
| `mongos` | The only address applications use. Sends each query to the right shard. |
| `config1` | Remembers which shard holds which data |
| `shard1`, `shard2` | Each holds part of the readings, in three copies: one primary and two secondaries |

`shard1` also holds the small collections (plots, farmers, and so on), which are not sharded.

## Start it

It needs about 1.1 GB of memory, on top of the other containers.

1. Start everything, including the cluster. The replica sets create themselves the first time
   ([script](../cluster/replica-set.js)).

   ```
   docker compose --profile cluster up -d --wait
   ```

2. In `.env`, point `MONGO_URI` to the router:

   ```
   MONGO_URI=mongodb://127.0.0.1:27118
   ```

3. Set up sharding, then load the data as usual. `setup_cluster.py` also creates the
   collections, so `setup_mongo.py` is not needed.

   ```
   uv run python src/ingestion/setup_cluster.py
   uv run python src/simulator/main.py --start 2024-01-01 --hours 8760 --out readings.jsonl
   uv run python src/ingestion/import_data.py readings.jsonl
   uv run python src/ingestion/load_graph.py
   ```

4. Restart the API.

To see the shards and where the readings are:

```
uv run python src/ingestion/setup_cluster.py --status
```

To go back to the single MongoDB, set `MONGO_URI` to `mongodb://127.0.0.1:27117` and restart the
API. The two setups keep separate data. To stop only the cluster and keep its data:

```
docker compose --profile cluster stop mongos config1 shard1a shard1b shard1c shard2a shard2b shard2c
```

## Replication

A write is confirmed once two of the three members have it (write concern `majority`, the
MongoDB default). If the primary disappears, the other two elect a new one.

| Read | Where | Why |
|---|---|---|
| Latest reading, status, alerts | Primary | They must include the newest reading |
| History for charts, `GET /plots/{id}/measurements` | A secondary if possible | Spares the primary; being slightly behind does not matter |

### Failover experiment

[`failover.py`](../src/experiments/failover.py) writes and reads continuously, stops the primary
of `shard1`, and checks that no confirmed write is missing afterwards. It uses a temporary
database and starts the stopped member again.

```
uv run python src/experiments/failover.py
uv run python src/experiments/failover.py --graceful
```

One run of each on the development laptop:

| Longest pause | Crash (`kill`) | Normal stop (`--graceful`) |
|---|---|---|
| Writes | 10.6 s | 0.5 s |
| Reads from the primary | 10.6 s | 0.1 s |
| Reads, secondaries allowed | 0.1 s | 0.1 s |
| Failed operations | 0 | 0 |
| Confirmed writes lost | 0 | 0 |

After a crash, the others wait 10 seconds without news before they hold an election
(`electionTimeoutMillis`, the MongoDB default). On a normal stop, the primary hands over at once.
Nothing fails because the driver and the router try again by themselves: a reading sent to the
API during a crash was stored after 10 seconds.

### Watch a failover

Open **System** in the [3D view](world.md) while the API uses the cluster. Find the primary of
`shard1` there, then crash it. For `shard1a`:

```
docker compose --profile cluster kill shard1a
```

The shard turns red within a few seconds. About 10 seconds after the crash, another member becomes the
primary and only the crashed one stays red. Bring it back with:

```
docker compose --profile cluster start shard1a
```

### Losing more than one member

If all members of a shard are lost, plots on the other shard keep working. Requests that need the
lost shard get a 503 after about 20 seconds, and `/health` reports MongoDB as down within
2 seconds.

## Sharding

`iot_measurements` is sharded by `{ region: 1, plot_id: 1, timestamp: 1 }`. The reasons and
risks are in [MongoDB](mongodb.md#shard-key).

After importing 26,280 readings, MongoDB split them by itself in a few seconds, for example into
17,164 on `shard1` and 9,116 on `shard2`. What the query plans showed for that split:

| Query | Shards asked | Documents read | Returned |
|---|---|---|---|
| Latest reading of P001 or P003 | 1 | 1 | 1 |
| Latest reading of P002, which was split over both | 2 | 2 | 1 |
| One week of P002 | 1 | 168 | 168 |
| One year of P002 | 2 | 8,760 | 8,760 |
| One week of P003 **without `region`** | 2 | 35,396 | 168 |

The last row is why the API always looks up the plot's region first: without it, every shard reads
all of its data.

## Limits of this setup

- **Everything runs on one computer.** It shows how replication and sharding work, but losing the
  computer loses everything, and it cannot show the speed gained from more machines.
- **One config server and one router.** Losing either stops the whole cluster: without the config
  server, reads failed within 15 seconds in a test. In production there would be three config
  servers and at least two routers.
- **Ranges of 1 MB instead of 128 MB.** With the default, MongoDB only moves data once one shard
  has 384 MB more than the other. A year of readings here is about 6 MB, so nothing would move.
  [`setup_cluster.py`](../src/ingestion/setup_cluster.py) lowers this for the readings only.
- **Three plots in one region.** New readings of a plot always go to the end of its range, so
  with so few plots the writes are not spread evenly.
- **No login**, like the single MongoDB. The router is only reachable from this computer.
