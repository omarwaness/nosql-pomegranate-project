# 3D view

A 3D model of the plots and of the system behind them, served by the [API](api.md). Start the
API, then open http://127.0.0.1:8000/world. It needs a browser with WebGL and works without
internet access.

It adds no endpoints: everything it shows comes from the same ones the Streamlit
[dashboard](dashboard.md) uses.

## Plots

The plots stand side by side on a terrace, sized by their area. The front of the terrace is cut
open to show the soil. Click a plot for its readings, alerts, and suggested actions; click it
again to go back.

| You see | It means |
|---|---|
| Blue band in the cut soil | Soil moisture, from the wilting point to the field capacity of that soil |
| White patches | Soil salinity above 2.5 dS/m |
| Mist | Air humidity above 82% |
| Clouds, rain, and a gray sky | Rainfall in the reading |
| Blue drip lines | A jump in soil moisture without rain, shown as irrigation |
| Light and sky | The hour of the reading, in Tunisian time |
| Leaves, flowers, and fruit | The month of the reading |
| Flashing lamp on the sensor station | A new reading arrived |
| Amber border and label | An active watch |

## System

A view for developers: the API server, the three databases, the two kinds of client (this page
and the sensors), and the cables between them. Each request travels as a packet with a tag that
says what it carries, such as `GET /plots/P001/latest`, `HIT`, or `200, 12 ms`.

| Packet | Meaning |
|---|---|
| Blue | A request from this page |
| Purple | A new sensor reading |
| Gray | Health check, every 5 seconds (3 with the cluster) |
| Red | A request that got no answer |

A part that is down turns red, with its cable, and the panel says what to do. When the API itself
is down, the state of the databases is unknown, so they turn light gray. The panel also lists
status changes, the latest requests with their status code and time, and the median response time
by cache result. Click a part for more, such as the cached keys in Redis.

To try it, stop one database with `docker compose stop redis`, then bring it back with
`docker compose up -d --wait`.

### With the MongoDB cluster

When the API uses the [cluster](cluster.md), MongoDB is drawn as its parts: the router (`mongos`),
the config server, and the two shards with their three members. The primary of each shard is dark
and labeled, the secondaries are lighter. The panel lists the role of every member.

| You see | It means |
|---|---|
| One red member, amber message | That copy is down, but the other two still answer |
| A red shard | Its primary does not answer, so its data cannot be read right now |
| Red `config1` | The router no longer knows where the data is. Reads fail within seconds |
| Red `mongos`, light gray shards | The router is down, so the state of the shards is unknown |

To watch a failover, see [Watch a failover](cluster.md#watch-a-failover).

## Replay

**Replay the past year** loads the last year of readings. Drag the strip, press **Play**, or use
**Find next watch**, which asks the API for the status every 3 hours of the year. From January to
the first watch in April this takes about half a minute; the plots move through the seasons
meanwhile, and the search can be stopped. A watch shorter than 3 hours can be missed.

For a live demo, open **System** and follow the [simulator instructions](simulator.md#live-demo).

## What is simplified

- The page asks for the latest reading of each plot every few seconds. When it changes, the
  arrival is shown, so it appears shortly after it happened. If several readings arrive in
  between, only one is shown.
- Packets move slower than the real requests, so they can be followed. The times in the tags are
  the real ones. When many requests come at once, some are not drawn.
- Only requests made by this page are visible, not those of other clients. New readings
  are the exception: they are noticed as described above.
- With the cluster, requests are drawn up to the router. Which shard answered is not shown, because
  the API does not report it. Only the health check, which asks every shard, goes further.
- The API does not list cache keys. The panel shows the keys this page has seen, without a time
  left when another client created them.
- The routes are inferred from the `X-Cache` header. On a MISS for alerts the API may also use
  Neo4j, which is not drawn.
- The leaf, flower, and fruit calendar is a project assumption, like the seasons of the
  [alert conditions](neo4j.md).

## Files

| File in `src/api/world/` | Role |
|---|---|
| `index.html`, `style.css` | Page and panels |
| `main.js` | Camera, light, panels, live updates, replay |
| `plots.js` | The plots and the land around them |
| `network.js` | The system, its cables, and the packets |
| `client.js` | Calls the API and reports each request |
| `vendor/` | [Three.js](https://threejs.org) 0.188.0 (MIT), and the Reem Kufi and Atkinson Hyperlegible Next fonts, with their licenses |

There is no build step. Edit a file and reload the page.
