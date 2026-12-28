# API

FastAPI connects the three databases. Start it with:

```
uv run uvicorn api.main:app --app-dir src --reload
```

Then open http://127.0.0.1:8000/docs to see and try every endpoint, or
http://127.0.0.1:8000/world for the [3D view](world.md).

## Endpoints

| Endpoint | State | Purpose |
|---|---|---|
| `GET /health` | Done | Shows whether each database is reachable |
| `GET /plots` | Done | All plots |
| `GET /plots/{id}` | Done | One plot, with its soil |
| `GET /plots/{id}/latest` | Done | Latest reading, through the cache |
| `GET /plots/{id}/measurements` | Done | History: `hours` (default 72, up to 8,784) before the latest reading |
| `POST /measurements` | Done | Validate and store one reading |
| `GET /plots/{id}/status` | Done | `ok`, `watch`, or `no-data` |
| `GET /plots/{id}/alerts` | Done | Watches and seasonal reminders, with the readings behind them |
| `GET /plots/{id}/recommendation` | Done | Documented treatments for the active alerts |
| `GET /varieties/{id}/knowledge` | Done | What the graph knows about a variety |

### `GET /health`

| `status` | HTTP code | Meaning |
|---|---|---|
| `ok` | 200 | Everything is up |
| `degraded` | 200 | Redis is down: slower, but still working |
| `unavailable` | 503 | MongoDB or Neo4j is down |

```json
{ "status": "ok", "databases": { "mongodb": "up", "neo4j": "up", "redis": "up" }, "cluster": null }
```

The API also starts when a database is down, and reconnects once it is back.
On the [cluster](cluster.md), MongoDB counts as down when any shard cannot be read, and the answer
also lists the members as the router sees them. Without the cluster, `cluster` is `null`.

```json
{ "cluster": {
    "config": { "name": "config", "answers": true, "members": [{ "name": "config1", "role": "primary" }] },
    "shards": [{ "name": "shard1", "answers": true, "members": [
      { "name": "shard1a", "role": "primary" }, { "name": "shard1b", "role": "secondary" },
      { "name": "shard1c", "role": "down" }] }] } }
```

A role is `primary`, `secondary`, `starting`, or `down`. After a crash, the router can show the old
roles for about 10 seconds. `answers` is tested on every call for each shard, so it is `false` at
once. It is not tested for the config server.

### `POST /measurements`

```json
{
  "plot_id": "P001", "sensor_id": "S-P001-01", "timestamp": "2025-01-01T10:00:00Z",
  "air_temperature_c": 18.4, "air_humidity_pct": 61, "soil_moisture_pct": 16.2,
  "rainfall_mm": 0, "soil_salinity_ds_m": 4.1
}
```

| Code | Meaning |
|---|---|
| 201 | Stored, and the plot's cached data was cleared |
| 404 | Unknown plot |
| 409 | This reading is already stored |
| 422 | A value is missing, out of range, or unknown; the time has no time zone or is in the future |

`region` is optional and taken from the plot. The limits are the same as MongoDB's
validation rules, and a test checks that they stay the same.

If MongoDB or Neo4j is needed but down, endpoints answer 503.

## Alerts and recommendations

1. Find the plot's latest reading in MongoDB. Its time counts as "now".
2. Get the risks for the plot's variety from Neo4j, with their conditions.
3. Compare each condition with the readings in its time window.
4. When **all** conditions of a problem are met, it becomes active.

| Kind | Meaning |
|---|---|
| Watch | Sensor readings match the problem's conditions |
| Reminder | It is the season to look for this pest; not a sign of a problem |

- Every alert lists what was observed and where the limit comes from.
- Conditions that must hold for several hours need a reading for every hour. If one is
  missing, the condition does not count as met.
- Recommendations list the treatments the graph links to the active problems. They do not
  consider timing: winter pruning appears with the aphid reminder in spring, for example.
- Conditions are read from the graph, so changing a limit there needs no code change.

## What "now" means

The stored readings are from the past, so alerts treat the time of a plot's **latest
reading** as "now", not the real clock. The reading's date is always returned with the
alert, as `as_of`, so old data is not mistaken for today's.

Endpoints with an `at` parameter can look back to an earlier time, such as
`?at=2024-05-13T06:00:00Z`. These answers skip the cache.

## Tests

```
uv run pytest
```

The containers must be running and the graph loaded. The tests use their own MongoDB
database (`pomegranate_test`) and Redis database (15), so project data is not touched.

## Security

The API has no login, and `uvicorn` only accepts connections from this computer by default.
Add authentication before opening it to a network.
