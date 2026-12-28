# Pomegranate Smart Agriculture

An integrated NoSQL system for pomegranate crop management, monitoring, and decision support.

## Status

| Part | Technology | State |
|---|---|---|
| Sensor simulator | Python | Done |
| Document storage | MongoDB | Done: a single node, or a cluster with replication and sharding |
| Import and validation | Python | Done |
| Knowledge graph | Neo4j | Done |
| Cache | Redis | Done |
| REST API | FastAPI | Done |
| Alerts and recommendations | FastAPI | Done |
| Dashboard | Streamlit | Done |
| 3D view of the plots and the system | Three.js, served by FastAPI | Done |

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) and [uv](https://docs.astral.sh/uv/).

1. Copy `.env.example` to `.env` and set `NEO4J_PASSWORD` (at least 8 characters).
2. Start the databases:

   ```
   docker compose up -d --wait
   ```

3. Create the collections, then generate and import one year of readings:

   ```
   uv run python src/ingestion/setup_mongo.py
   uv run python src/simulator/main.py --start 2024-01-01 --hours 8760 --out readings.jsonl
   uv run python src/ingestion/import_data.py readings.jsonl
   ```

4. Load the knowledge graph:

   ```
   uv run python src/ingestion/load_graph.py
   ```

5. Start the API, then open http://127.0.0.1:8000/docs:

   ```
   uv run uvicorn api.main:app --app-dir src --reload
   ```

6. In a second terminal, start the dashboard:

   ```
   uv run streamlit run src/dashboard/app.py
   ```

   For the 3D view, open http://127.0.0.1:8000/world. It is served by the API and needs no second terminal.

To see readings arrive live, follow the [live demo](docs/simulator.md#live-demo).

The scripts in steps 3 and 4 are safe to run again.

| Service | Address |
|---|---|
| MongoDB | `mongodb://127.0.0.1:27117` |
| MongoDB cluster, if started | `mongodb://127.0.0.1:27118` |
| Neo4j browser | http://127.0.0.1:7474 (user `neo4j`) |
| Redis | `redis://127.0.0.1:6379/0` |

`docker compose down` stops the databases and keeps the data, except the Redis cache. Adding `-v` erases it.

## Documentation

- [Architecture](docs/architecture.md): how the parts fit together
- [Simulator](docs/simulator.md): where the sensor data comes from
- [MongoDB](docs/mongodb.md): collections, validation, indexes, shard key, import
- [MongoDB cluster](docs/cluster.md): replication, failover experiment, sharding
- [Neo4j](docs/neo4j.md): graph model, alert conditions, queries
- [Redis](docs/redis.md): cache keys, expiry times, invalidation
- [API](docs/api.md): endpoints, alerts, tests
- [Dashboard](docs/dashboard.md): what it shows and good example dates
- [3D view](docs/world.md): how to read the plots, the system view, and the replay

## Project structure

```
data/raw/         real weather data
data/samples/     sample farmers, plots, and varieties
data/knowledge/   pests, diseases, conditions, and treatments, with sources
docs/             documentation
cluster/          replica set creation
graph/            Cypher constraints and example queries
src/simulator/    sensor simulator
src/ingestion/    setup, import, and graph loading
src/api/          REST API
src/api/world/    3D view
src/dashboard/    Streamlit dashboard
src/experiments/  repeatable experiments
tests/            automated tests
```

## Disclaimer

This is an academic prototype. Its alerts and recommendations are indicative only and are not agronomic prescriptions.
