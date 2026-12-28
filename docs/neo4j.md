# Neo4j knowledge graph

## Model

```mermaid
flowchart LR
    Plot -->|CULTIVATES| Variety
    Crop -->|HAS_VARIETY| Variety
    Crop -->|AFFECTED_BY| Disease
    Variety -->|SENSITIVE_TO| Disease
    Disease -->|FAVORED_BY| Condition
    Disease -->|HAS_SYMPTOM| Symptom
    Disease -->|TREATED_BY| Treatment
```

The graph has 43 nodes and 56 links with the sample data.

- **`Disease` covers seven problems**, with a `type` of `disease`, `pest`, or `disorder`.
- **`SENSITIVE_TO` is only used when a source covers that variety.** Otherwise the problem
  is linked to pomegranate in general with `AFFECTED_BY`.
- **`TREATED_BY` starts from the disease.** The brief's example path starts it from the
  environmental condition, but it is the disease that gets treated.
- **Knowledge links carry their source:** `source`, `url`, and `source_checked`.

## Problems covered

| Problem | Type | Documented for Gabsi | Alert |
|---|---|---|---|
| Carob moth | Pest | Yes | Seasonal reminder |
| Pomegranate butterfly | Pest | Yes | Seasonal reminder |
| Pomegranate aphid | Pest | No | Seasonal reminder |
| Coniella stem canker and fruit rot | Disease | Yes | Sensor |
| Alternaria heart rot | Disease | No | Sensor |
| Gray mold | Disease | No | Sensor |
| Fruit cracking | Disorder | No | Sensor |

## Conditions

A condition stores its limits as data, so alert rules can change without changing code.

| Property | Meaning |
|---|---|
| `metric` | Reading to look at, or `month` |
| `check` | `all_hours`, `any_hour`, `sum`, or `month` |
| `min`, `max` | Limits; either can be missing |
| `window_hours` | How far back to look |
| `months` | Months that count, for `month` checks |
| `basis` | Where the limits come from |

A problem becomes active when **all** its conditions are met. The API checks them in
[`rules.py`](../src/api/rules.py); see [the API documentation](api.md).

### How often the rules would trigger

Tested with the API's own code on three years of simulated readings for plot P001:

| Problem | Rule | Season | Days per year |
|---|---|---|---|
| Gray mold | 13 to 24 °C and humidity of 85% or more, for 8 hours | April to June | 5 |
| Alternaria heart rot | At least 1 mm of rain in 24 hours | April to June | 16 |
| Coniella | 25 to 30 °C and humidity of 70% or more, for 8 hours | August to November | 8 |
| Fruit cracking | Soil below 14% in the last 72 hours, and at least 5 mm of rain in 24 hours | August to November | 3 |

Duration matters: without the 8 hours, gray mold would trigger on 44 days a year.

## Loading

[`load_graph.py`](../src/ingestion/load_graph.py) reads
[`pomegranate.json`](../data/knowledge/pomegranate.json), takes plots and varieties from
MongoDB, and applies [`constraints.cypher`](../graph/constraints.cypher), which keeps IDs
unique.

The graph is rebuilt on every run in one transaction, so a failed load keeps the previous
graph. Edit the JSON file rather than the graph: changes made in the Neo4j browser are lost.

## Queries

[`queries.cypher`](../graph/queries.cypher) has six examples:

1. The graph around plot P001
2. Every risk for a plot, by variety or for pomegranate in general
3. The rules to compare with sensor readings
4. From a symptom to possible causes and treatments
5. Treatments that help against the most problems
6. Claims whose source is missing or unchecked

## Limitations

- **14 links still need a source checked.** Query 6 lists them.
- **Season dates, rain amounts, the 70% humidity limit, and the 14% soil limit are project
  assumptions.** Each condition's `basis` says so.
- **Gray mold limits come from greenhouse crops,** not pomegranate.
- **Pesticides are left out** because their approval in Tunisia has not been checked.
