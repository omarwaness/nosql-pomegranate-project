# Pomegranate Smart Agriculture

An integrated NoSQL system for pomegranate crop management, monitoring, and decision support.

## Status

| Part | Technology | State |
|---|---|---|
| Sensor simulator | Python | Done |
| Document storage | MongoDB | Done on a single node; replication and sharding planned |
| Import and validation | Python | Done |
| Knowledge graph | Neo4j | Done |
| Cache | Redis | Container ready; caching planned with the API |
| REST API | FastAPI | Started: health check |
| Alerts and recommendations | FastAPI | Planned |
| Dashboard | Streamlit | Planned |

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

The scripts in steps 3 and 4 are safe to run again.

| Service | Address |
|---|---|
| MongoDB | `mongodb://127.0.0.1:27117` |
| Neo4j browser | http://127.0.0.1:7474 (user `neo4j`) |
| Redis | `redis://127.0.0.1:6379/0` |

`docker compose down` stops the databases and keeps the data, except the Redis cache. Adding `-v` erases it.

## Documentation

- [Architecture](docs/architecture.md): how the parts fit together
- [Simulator](docs/simulator.md): where the sensor data comes from
- [MongoDB](docs/mongodb.md): collections, validation, indexes, shard key, import
- [Neo4j](docs/neo4j.md): graph model, alert conditions, queries
- [Redis](docs/redis.md): cache keys, expiry times, invalidation
- [API](docs/api.md): endpoints and how to run it

## Project structure

```
data/raw/         real weather data
data/samples/     sample farmers, plots, and varieties
data/knowledge/   pests, diseases, conditions, and treatments, with sources
docs/             documentation
graph/            Cypher constraints and example queries
src/simulator/    sensor simulator
src/ingestion/    setup, import, and graph loading
src/api/          REST API
```

## Disclaimer

This is an academic prototype. Its alerts and recommendations are indicative only and are not agronomic prescriptions.
