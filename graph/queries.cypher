// Representative queries. Paste one at a time into http://127.0.0.1:7474

// 1. See the graph around plot P001.
MATCH path = (:Plot {id: "P001"})-[:CULTIVATES]->(:Variety)-[:SENSITIVE_TO]->(:Disease)
             -[:FAVORED_BY|HAS_SYMPTOM|TREATED_BY]->()
RETURN path;

// 2. Every risk for P001: documented for its variety, or for pomegranate in general.
MATCH (:Plot {id: "P001"})-[:CULTIVATES]->(v:Variety)<-[:HAS_VARIETY]-(c:Crop)-[:AFFECTED_BY]->(d:Disease)
RETURN d.name AS problem, d.type AS type,
       CASE WHEN EXISTS { (v)-[:SENSITIVE_TO]->(d) } THEN v.name ELSE c.name END AS documented_for
ORDER BY documented_for, problem;

// 3. Rules the API will compare with sensor readings.
MATCH (d:Disease {alert: "sensor"})-[:FAVORED_BY]->(c:Condition)
RETURN d.name AS problem, collect(c.name) AS all_must_be_met
ORDER BY problem;

// 4. From a symptom seen in the field to possible causes and treatments.
MATCH (:Symptom {id: "shoot-dieback"})<-[:HAS_SYMPTOM]-(d:Disease)-[:TREATED_BY]->(t:Treatment)
RETURN d.name AS possible_cause, collect(t.name) AS treatments;

// 5. Treatments that help against the most problems.
MATCH (d:Disease)-[:TREATED_BY]->(t:Treatment)
RETURN t.name AS treatment, count(d) AS problems, collect(d.name) AS helps_with
ORDER BY problems DESC, treatment;

// 6. Claims whose source is missing or has not been opened yet.
MATCH (a)-[r]->(b)
WHERE r.source_checked = false
RETURN a.name AS from, type(r) AS link, b.name AS to, coalesce(r.source, "no source yet") AS source
ORDER BY source, from;
