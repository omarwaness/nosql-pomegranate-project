"""Load the pomegranate knowledge into Neo4j and MongoDB.

Plots and varieties come from MongoDB, so run import_data.py first.

The graph is rebuilt from the files on every run, so edit the files rather than
the graph. If anything fails, the previous graph is kept.

Run: uv run python src/ingestion/load_graph.py
"""

import json
import sys
from pathlib import Path

from connection import clear_cache, open_database, open_graph

ROOT = Path(__file__).resolve().parents[2]
KNOWLEDGE_FILE = ROOT / "data/knowledge/pomegranate.json"
CONSTRAINTS_FILE = ROOT / "graph/constraints.cypher"
LABELS = ("Plot", "Crop", "Variety", "Disease", "Symptom", "Condition", "Treatment")


def build_graph(knowledge, plots, varieties):
    """Return the graph as {label: nodes} and {(from label, type, to label): links}."""
    diseases = knowledge["diseases"]
    crop = knowledge["crop"]
    sources = knowledge["sources"]

    def link(start, end, source_id):
        source = sources[source_id] if source_id else {}
        properties = {"source_checked": source.get("checked", False)}
        if source:
            properties |= {"source": source["title"], "url": source["url"]}
        return {"from": start, "to": end, "properties": properties}

    def disease_links(field):
        return [link(d["id"], target, source) for d in diseases for target, source in d[field]]

    nodes = {
        "Plot": [{"id": p["_id"], "name": p["_id"]} for p in plots],
        "Crop": [crop],
        "Variety": [{"id": v["_id"], "name": v["name"]} for v in varieties],
        "Disease": [
            {key: d[key] for key in ("id", "name", "type", "alert")} for d in diseases
        ],
        "Symptom": knowledge["symptoms"],
        "Condition": knowledge["conditions"],
        "Treatment": [{"id": t["id"], "name": t["name"]} for t in knowledge["treatments"]],
    }
    links = {
        ("Plot", "CULTIVATES", "Variety"): [
            {"from": p["_id"], "to": p["variety_id"], "properties": {}} for p in plots
        ],
        ("Crop", "HAS_VARIETY", "Variety"): [
            {"from": crop["id"], "to": v["_id"], "properties": {}} for v in varieties
        ],
        ("Crop", "AFFECTED_BY", "Disease"): [
            link(crop["id"], d["id"], d["source"]) for d in diseases
        ],
        ("Variety", "SENSITIVE_TO", "Disease"): [
            link(variety, d["id"], source)
            for d in diseases
            for variety, source in d["sensitive_varieties"]
        ],
        ("Disease", "FAVORED_BY", "Condition"): disease_links("conditions"),
        ("Disease", "HAS_SYMPTOM", "Symptom"): disease_links("symptoms"),
        ("Disease", "TREATED_BY", "Treatment"): disease_links("treatments"),
    }

    # Cypher silently skips a link whose node is missing, so check here.
    ids = {label: {node["id"] for node in items} for label, items in nodes.items()}
    for (start, kind, end), items in links.items():
        for item in items:
            for label, node_id in ((start, item["from"]), (end, item["to"])):
                if node_id not in ids[label]:
                    sys.exit(f"{kind} link uses unknown {label}: {node_id}")
    return nodes, links


def write_graph(tx, nodes, links):
    tx.run(f"MATCH (n:{'|'.join(LABELS)}) DETACH DELETE n").consume()
    for label, items in nodes.items():
        tx.run(f"UNWIND $items AS item CREATE (n:{label}) SET n = item", items=items).consume()
    for (start, kind, end), items in links.items():
        tx.run(
            f"UNWIND $items AS item "
            f"MATCH (a:{start} {{id: item.from}}), (b:{end} {{id: item.to}}) "
            f"CREATE (a)-[r:{kind}]->(b) SET r = item.properties",
            items=items,
        ).consume()


def save_descriptions(db, knowledge):
    """MongoDB keeps the descriptions; the links between them live in Neo4j."""
    sources = knowledge["sources"]
    treatment_sources = {}
    for disease in knowledge["diseases"]:
        used = {disease["source"]}
        for field in ("sensitive_varieties", "conditions", "symptoms", "treatments"):
            used |= {source for _, source in disease[field] if source}
        for treatment, source in disease["treatments"]:
            if source:
                treatment_sources.setdefault(treatment, set()).add(source)

        fields = ("name", "scientific_name", "type", "description")
        document = {k: disease[k] for k in fields if k in disease}
        document["sources"] = sorted(sources[s]["url"] for s in used)
        db.diseases.replace_one({"_id": disease["id"]}, document, upsert=True)

    for treatment in knowledge["treatments"]:
        document = {k: treatment[k] for k in ("name", "type", "description")}
        document["sources"] = sorted(
            sources[s]["url"] for s in treatment_sources.get(treatment["id"], ())
        )
        db.treatments.replace_one({"_id": treatment["id"]}, document, upsert=True)


def main():
    knowledge = json.loads(KNOWLEDGE_FILE.read_text(encoding="utf-8"))
    with open_database() as db:
        plots = list(db.plots.find())
        varieties = list(db.varieties.find())
        if not plots or not varieties:
            sys.exit("No plots or varieties in MongoDB. Run import_data.py first.")
        nodes, links = build_graph(knowledge, plots, varieties)

        with open_graph() as session:
            for statement in CONSTRAINTS_FILE.read_text(encoding="utf-8").split(";"):
                if statement.strip():
                    session.run(statement).consume()
            session.execute_write(write_graph, nodes, links)

        save_descriptions(db, knowledge)
    clear_cache()

    for label, items in nodes.items():
        print(f"{label}: {len(items)}")
    for (_, kind, _), items in links.items():
        print(f"{kind}: {len(items)}")
    print(f"MongoDB: {len(knowledge['diseases'])} diseases, {len(knowledge['treatments'])} treatments")


if __name__ == "__main__":
    main()
