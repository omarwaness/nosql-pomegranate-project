# Pomegranate Smart Agriculture

An integrated NoSQL system for pomegranate crop management, monitoring, and decision support.

> **Status:** early development. The architecture below is planned, not yet implemented.

## Architecture

| Layer | Technology | Role |
|---|---|---|
| Sources | Python simulator, CSV/JSON | IoT measurements and field observations |
| Ingestion | Python ETL | Validation, cleaning, and transformation |
| Data | MongoDB | Document storage, with replication and sharding |
| Data | Neo4j | Agricultural and phytosanitary knowledge graph |
| Data | Redis | Low-latency cache |
| API | FastAPI | Data access, alerts, and recommendations |
| Dashboard | Streamlit | Monitoring and decision support |

## Disclaimer

This is an academic prototype. Its alerts and recommendations are indicative only and are not agronomic prescriptions.
