# Architecture

```mermaid
flowchart TD
    W[Real Gabès weather] --> S[Sensor simulator]
    S -->|files| I[Import script]
    S -->|live readings| A
    F[Sample farmers, plots, varieties] --> I
    I --> M[(MongoDB)]
    K[Knowledge file] --> L[Graph loader]
    M -->|plots, varieties| L
    L -->|links| N[(Neo4j)]
    L -->|descriptions| M
    M <--> A[FastAPI]
    N --> A
    A <--> R[(Redis)]
    A --> D[Streamlit dashboard]
    A --> V[3D view in the browser]
```

The dashboard and the [3D view](world.md) only talk to the API. The API is the only part that uses all three databases.

## What each database is for

| Database | Holds | Why |
|---|---|---|
| MongoDB | Farmers, plots, varieties, sensor readings, observations, descriptions of diseases and treatments | Flexible documents, and a growing volume of readings that can be sharded |
| Neo4j | How varieties, diseases, conditions, symptoms, and treatments are linked | Questions that follow several links in a row |
| Redis | Latest readings, status, alerts, recommendations | Fast answers to repeated requests |

Diseases, treatments, plots, and varieties appear in both MongoDB and Neo4j, but not
redundantly: MongoDB holds the descriptions, Neo4j holds the links plus the few fields
its queries need. Both use the same IDs.

## Naming

The project brief says "parcel". This project uses **plot** everywhere, so `parcel_id`
in the brief is `plot_id` here.

## Containers

The optional [MongoDB cluster](cluster.md) adds eight more.

| Service | Image | Memory limit |
|---|---|---|
| `mongo` | `mongodb/mongodb-community-server:8.0.40-ubi9-slim` | 512 MB |
| `neo4j` | `neo4j:5.26.35-community-ubi10` | 1.5 GB |
| `redis` | `redis:8.2.13-alpine` | 128 MB (64 MB for cached data) |

All are smaller builds of the official images, so the whole system fits on one laptop.
Ports are only open to the local computer. MongoDB and Redis have no login yet.
Redis is only a cache, so it saves nothing to disk. MongoDB uses port 27117 to avoid
clashing with a MongoDB installed directly on the machine.
