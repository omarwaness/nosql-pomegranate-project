# Sensor simulator

[`src/simulator/main.py`](../src/simulator/main.py) produces one reading per plot per hour.

```
uv run python src/simulator/main.py --start 2024-07-01 --hours 48 --out readings.jsonl
```

| Option | Default | Meaning |
|---|---|---|
| `--plots` | 3 | Number of plots, from P001 |
| `--start` | 2024-01-01 | First day, from 2023 to 2025 |
| `--hours` | 24 | Number of hours |
| `--seed` | 42 | Same seed and options, same data |
| `--out` | print | JSON Lines file to write |
| `--send` | off | Send the readings to the API instead |
| `--delay` | 1 | With `--send`, seconds to wait between simulated hours |

The sample data only contains P001 to P003. Readings from other plots are rejected on
import until those plots are added to `data/samples/plots.json`.

## Live demo

With the [API](api.md) and [dashboard](dashboard.md) running, turn on "Refresh every
5 seconds" in the dashboard, or open the waterworks in the [3D view](world.md), then run:

```
uv run python src/simulator/main.py --start 2025-04-15 --hours 28 --send
```

Each second adds one simulated hour. After 26 readings, P001 shows a gray mold watch, which is
still active when the simulator stops.
This follows the full path: simulator, API, MongoDB, cache invalidation, graph rules, dashboard.

Readings already stored are skipped, so to repeat the demo from the start, first remove them:

```
docker compose exec mongo mongosh pomegranate --eval 'db.iot_measurements.deleteMany({timestamp: {$gte: ISODate("2025-01-01")}})'
```

Then wait 5 minutes, or run the import script, so the cache forgets the deleted readings.

## Where the values come from

| Reading | Method |
|---|---|
| Air temperature, air humidity, rainfall | Real hourly weather for Gabès, plus a fixed offset per plot and small random variation |
| Soil moisture | Water balance: heat and dry air remove water; rain and irrigation add it |
| Soil salinity | Salt balance: irrigation water brings salt, drainage removes it, and drying concentrates it |

The weather source and license are in [`data/raw/README.md`](../data/raw/README.md).

A plot is irrigated at 05:00 UTC when its soil drops below its own trigger level. The
irrigation itself is not recorded as an event yet.

## Typical results

Three plots, 2023 to 2025, seed 42:

| Reading | Lowest | Average | Highest |
|---|---|---|---|
| Air temperature (°C) | 0.7 | 21.6 | 48.4 |
| Air humidity (%) | 0.5 | 58.8 | 100 |
| Rainfall (mm per hour) | 0 | 0.02 | 18.2 |
| Soil moisture (%) | 11.3 | 16.2 | 19.1 |
| Soil salinity (dS/m) | 2.0 | 4.0 | 6.2 |

## Limitations

- The weather is modelled for the area, not measured in an orchard.
- Field capacity and wilting point follow a study of sandy soil in southeastern Tunisia,
  on potatoes. The reference still has to be identified and checked.
- Root depth, drying rate, irrigation trigger, irrigation water salinity, and leaching
  are project assumptions. No measured salinity for Gabès orchards was found.
- The brief's example of 32% soil moisture is too wet for this sandy soil.
- All plots are in one region.
