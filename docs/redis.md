# Redis cache

Redis keeps copies of data that is requested often. MongoDB and Neo4j hold the real data,
so the cache can be emptied at any time without losing anything.

## Keys

Values are stored as JSON.

| Key | Holds | Expires after | Built from |
|---|---|---|---|
| `plot:P001:latest` | Latest reading | 5 minutes | MongoDB |
| `plot:P001:status` | `ok`, `watch`, or `no-data` | 5 minutes | Alert rules |
| `alert:P001` | Active alerts and the readings behind them | 5 minutes | Alert rules |
| `recommendation:P001` | Suggested actions | 5 minutes | Alerts and Neo4j |
| `knowledge:gabsi` | Risks, conditions, and treatments for a variety | 24 hours | Neo4j |

Status, alerts, and recommendations all depend on the latest reading. If they lasted
longer than it does, the dashboard could show advice that no longer matches the sensors.
Knowledge rarely changes and is shared by every plot of the same variety, so it lasts longer.

## Reading

1. Look in Redis.
2. **HIT:** return the entry.
3. **MISS:** query the database, store the result with its expiry time, and return it.

The API reports this in the `X-Cache` response header: `HIT`, `MISS`, or `BYPASS` when
Redis is unavailable. The code is in [`cache.py`](../src/api/cache.py).

## Invalidation

| Event | Keys deleted |
|---|---|
| New reading for a plot | That plot's `latest`, `status`, `alert`, and `recommendation` |
| Import script or graph loader run | All of the keys above, for every plot |

Keys are deleted rather than updated, so the next request rebuilds them from the database.
This stays correct even when an old reading arrives late. Expiry times are the safety net
if a deletion is ever missed.

## When Redis is unavailable

The API queries the databases directly: slower, but still working. After a failure it stops
trying Redis for 10 seconds, so requests do not each wait for a timeout.

## Configuration

| Setting | Value | Why |
|---|---|---|
| `save`, `appendonly` | Off | Nothing in the cache needs to survive a restart |
| `maxmemory` | 64 MB | Keeps the cache small |
| `maxmemory-policy` | `allkeys-lru` | When full, drops the least recently used entries |
