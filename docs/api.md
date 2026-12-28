# API

FastAPI connects the three databases. Start it with:

```
uv run uvicorn api.main:app --app-dir src --reload
```

Then open http://127.0.0.1:8000/docs to see and try every endpoint.

## Endpoints

| Endpoint | State | Purpose |
|---|---|---|
| `GET /health` | Done | Shows whether each database is reachable |
| Plots and readings | Planned | List plots, latest reading, history, add a reading |
| Alerts and recommendations | Planned | Apply the graph's conditions to recent readings |

### `GET /health`

| `status` | HTTP code | Meaning |
|---|---|---|
| `ok` | 200 | Everything is up |
| `degraded` | 200 | Redis is down: slower, but still working |
| `unavailable` | 503 | MongoDB or Neo4j is down |

```json
{ "status": "ok", "databases": { "mongodb": "up", "neo4j": "up", "redis": "up" } }
```

The API also starts when a database is down, and reconnects once it is back.

## What "now" means

The stored readings are from the past, so alerts will treat the time of a plot's **latest
reading** as "now", not the real clock. The reading's date will always be shown with the
alert, so old data is not mistaken for today's.
