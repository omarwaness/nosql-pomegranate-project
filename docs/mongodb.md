# MongoDB

## Collections

| Collection | `_id` | Content | Filled by |
|---|---|---|---|
| `farmers` | `F001` | Name, contact | Import script |
| `plots` | `P001` | Farmer, region, variety, area, soil | Import script |
| `varieties` | `gabsi` | Name | Import script |
| `iot_measurements` | automatic | One sensor reading | Import script |
| `observations` | automatic | What a person saw in the field | Empty for now |
| `diseases` | `gray-mold` | Name, type, description, sources | Graph loader |
| `treatments` | `winter-pruning` | Name, type, description, sources | Graph loader |

A separate collection for irrigation events is planned.

```js
// plots
{ _id: "P001", farmer_id: "F001", region: "Gabes", variety_id: "gabsi", area_ha: 2,
  soil: { type: "sandy", field_capacity_pct: 18.2, wilting_point_pct: 6.4 } }

// iot_measurements
{ plot_id: "P001", region: "Gabes", sensor_id: "S-P001-01",
  timestamp: ISODate("2024-07-01T10:00:00Z"),
  air_temperature_c: 33.1, air_humidity_pct: 41.2, soil_moisture_pct: 14.8,
  rainfall_mm: 0, soil_salinity_ds_m: 4.3 }
```

## Design choices

- **Soil is embedded in the plot** because the two are always read together.
- **Farmers, varieties, and readings are linked by ID** because they are shared or keep growing.
- **One document per reading** keeps queries simple and fits the shard key.
- **`region` is repeated in every reading** because it is part of the shard key.
- **A regular collection, not a time series collection.** Time series collections support
  neither unique indexes nor schema validation
  ([MongoDB documentation](https://www.mongodb.com/docs/v8.0/core/timeseries/timeseries-limitations/)),
  and this project relies on both. The cost is more storage.

## Validation

[`setup_mongo.py`](../src/ingestion/setup_mongo.py) gives every collection a JSON Schema.
Required fields must be present with the right type; extra fields are allowed.

| Reading | Accepted range |
|---|---|
| Air temperature | -20 to 60 °C |
| Air humidity, soil moisture | 0 to 100% |
| Rainfall | 0 to 300 mm |
| Soil salinity | 0 to 100 dS/m |

These limits are what is physically plausible, not what is normal, so heatwaves are kept
and broken sensors are rejected. Observations only require a plot and a date, because
their content varies.

## Indexes

| Collection | Index | Purpose |
|---|---|---|
| `iot_measurements` | `{ region, plot_id, timestamp, sensor_id }`, unique | Supports the shard key, finds a plot's latest reading, blocks duplicates |
| `plots` | `{ farmer_id }` | A farmer's plots |
| `observations` | `{ plot_id, observed_at: -1 }` | A plot's recent observations |

In a test with 2,160 readings, finding a plot's latest reading examined one document.

## Shard key (planned)

The cluster is not deployed yet. The planned key for `iot_measurements` is
`{ region: 1, plot_id: 1, timestamp: 1 }`.

| Question | Answer |
|---|---|
| Main queries | One plot's latest reading or history. With `region` and `plot_id`, they go straight to the right shard. |
| Why not `region` alone? | There are too few regions to spread the data. |
| Why not `timestamp` first? | All new readings would go to the same shard. |
| Write hot spots | Each plot's new readings go to the end of its own range, so writes spread as the number of plots grows. With only a few plots, they may stay on one shard. |
| Risk | A query without `region` can go to every shard. The API should look up the plot's region first. |

## Import

[`import_data.py`](../src/ingestion/import_data.py) loads the sample records, then any
`.jsonl` or `.csv` files of readings.

1. **Clean:** trim text, drop empty values, convert numbers, convert times to UTC.
2. **Check links:** a plot needs a known farmer and variety; a reading needs a known plot
   and the matching region. MongoDB does not check these itself.
3. **Validate:** MongoDB applies the rules above.
4. **Report:** rejected rows are counted and the first ten are shown with line number and
   reason. Valid rows in the same file are still imported.

If a reading already exists for the same plot, time, and sensor, the first one is kept.
Sample records are replaced on every run, so edit the files in `data/samples/`.
