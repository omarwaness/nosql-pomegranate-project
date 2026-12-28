# 3D view

A 3D model of the plots and of the system behind them, served by the [API](api.md). Start the
API, then open http://127.0.0.1:8000/world. It needs a browser with WebGL and works without
internet access.

It adds no endpoints: everything it shows comes from the same ones the Streamlit
[dashboard](dashboard.md) uses.

## Orchard

Each island is one plot, sized by its area. Click a plot for its readings, alerts, and
suggested actions; click it again to go back.

| You see | It means |
|---|---|
| Blue band in the soil | Soil moisture, from the wilting point to the field capacity of that soil |
| White patches | Soil salinity above 2.5 dS/m |
| Mist | Air humidity above 82% |
| Cloud and rain | Rainfall in the last reading |
| Blue channels | Rain, or a jump in soil moisture without rain, shown as irrigation |
| Light and sky | The hour of the reading, in Tunisian time |
| Leaves, flowers, and fruit | The month of the reading |
| Blinking lamp on the mast | A new reading arrived |
| Amber frame and label | An active watch |

## Waterworks

The API is a noria, the water wheel of an oasis. Requests move through its pipes as water:

| Color | Meaning |
|---|---|
| Blue | This page asks for data |
| Red | A new sensor reading arrives |
| Cream | Health check |
| Orange-red | A request to a database that is down |

The route follows the `X-Cache` header: a HIT stops at Redis, a MISS goes on to MongoDB, and a
BYPASS skips Redis. A database that is down goes dark.

- **MongoDB** is the stack of documents.
- **Redis** has one crystal per cached answer. It shrinks as the key gets closer to expiring.
- **Neo4j** is the real knowledge graph: problems in pink, conditions in blue, symptoms in
  yellow, treatments in green. Problems with an active watch glow amber.

## Replay

**Replay the past year** loads the last year of readings. Drag the strip, press **Play**, or use
**Find next watch**, which asks the API for the status every 3 hours of the year. From January to
the first watch in April this takes about half a minute; the orchard moves through the seasons
meanwhile, and the search can be stopped. A watch shorter than 3 hours can be missed.

For a live demo, open the waterworks and follow the [simulator instructions](simulator.md#live-demo).

## What is simplified

- The page asks for the latest reading of each plot every few seconds. When it changes, the
  arrival is shown, so it appears shortly after it happened. If several readings arrive in
  between, only one is shown.
- Only requests made by this page are visible, not those of other clients.
- The API does not list cache keys. The crystals are the keys this page has seen, and their time
  left is an estimate when another client created them.
- The routes are inferred from the `X-Cache` header. On a MISS for alerts the API may also use
  Neo4j, which is not drawn.
- The leaf, flower, and fruit calendar is a project assumption, like the seasons of the
  [alert conditions](neo4j.md).

## Files

| File in `src/api/world/` | Role |
|---|---|
| `index.html`, `style.css` | Page and panels |
| `main.js` | Camera, light, panels, live updates, replay |
| `orchard.js` | The plots |
| `waterworks.js` | The system and its pipes |
| `client.js` | Calls the API and reports each request |
| `vendor/` | [Three.js](https://threejs.org) 0.188.0 (MIT), and the Reem Kufi and Atkinson Hyperlegible Next fonts, with their licenses |

There is no build step. Edit a file and reload the page.
