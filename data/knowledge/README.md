# Pomegranate knowledge

`pomegranate.json` feeds both the Neo4j graph and the MongoDB `diseases` and
`treatments` collections.

- **Links** are written as `[id, source]`. A `null` source still has to be found.
- **`checked: true`** means the page, paper, or abstract was opened and read.
  `false` means the claim comes from a search summary: open the source before citing it.
- **`basis`** says where a condition's limits come from. Many are project assumptions.
- **`alert`** is `sensor` when readings can trigger a watch, or `seasonal` for a
  calendar reminder. All of a problem's conditions must be met.

Treatments are indicative only. Pesticides are left out because their approval in
Tunisia has not been checked.
