"""Combines sensor readings (MongoDB) with knowledge (Neo4j) into advice."""

from datetime import datetime

from fastapi import HTTPException
from neo4j import Driver, RoutingControl

from api.cache import (
    KNOWLEDGE_TTL,
    READING_TTL,
    Cache,
    alert_key,
    knowledge_key,
    recommendation_key,
    status_key,
)
from api.models import (
    Action,
    Alert,
    Knowledge,
    PlotAlerts,
    PlotStatus,
    Problem,
    Recommendation,
)
from api.repository import Repository
from api.rules import check_all

RISKS_FOR_VARIETY = """
MATCH (v:Variety {id: $variety_id})<-[:HAS_VARIETY]-(c:Crop)-[:AFFECTED_BY]->(d:Disease)
RETURN d {
  .id, .name, .type, .alert,
  documented_for: CASE WHEN EXISTS { (v)-[:SENSITIVE_TO]->(d) } THEN v.name ELSE c.name END,
  conditions: [(d)-[:FAVORED_BY]->(x) | x {.*}],
  symptoms: [(d)-[:HAS_SYMPTOM]->(s) | s.name],
  treatments: [(d)-[:TREATED_BY]->(t) | t {.id, .name}]
} AS problem
ORDER BY d.name
"""


class Advisor:
    def __init__(self, repository: Repository, neo4j: Driver, cache: Cache):
        self.repository = repository
        self.neo4j = neo4j
        self.cache = cache

    def _cached(self, key, ttl, model, load, at):
        # Only the present is cached: looking back in time always runs the queries.
        return (load(), "BYPASS") if at else self.cache.get_or_load(key, ttl, model, load)

    def knowledge(self, variety_id: str) -> tuple[Knowledge, str]:
        def load():
            records, _, _ = self.neo4j.execute_query(
                RISKS_FOR_VARIETY, variety_id=variety_id, routing_=RoutingControl.READ
            )
            if not records:
                # An empty answer would look like "no risks", so report it instead.
                raise HTTPException(
                    503, f"No knowledge for variety {variety_id}. Run load_graph.py."
                )
            problems = [Problem(**record["problem"]) for record in records]

            descriptions = self.repository.treatment_descriptions()
            for problem in problems:
                problem.conditions.sort(key=lambda c: c.name)
                problem.symptoms.sort()
                problem.treatments.sort(key=lambda t: t.name)
                for treatment in problem.treatments:
                    treatment.description = descriptions.get(treatment.id, "")
            return Knowledge(variety_id=variety_id, problems=problems)

        return self.cache.get_or_load(knowledge_key(variety_id), KNOWLEDGE_TTL, Knowledge, load)

    def alerts(self, plot_id: str, at: datetime | None = None) -> tuple[PlotAlerts, str]:
        def load():
            plot = self.repository.plot(plot_id)
            latest = self.repository.latest(plot, at)
            if latest is None:
                return PlotAlerts(plot_id=plot_id, as_of=None, status="no-data")

            now = latest.timestamp
            problems = self.knowledge(plot.variety_id)[0].problems
            longest = max((c.window_hours for p in problems for c in p.conditions), default=0)
            readings = self.repository.readings(plot, now, max(longest, 1))

            found = {"sensor": [], "seasonal": []}
            for problem in problems:
                evidence = check_all(problem.conditions, readings, now)
                if evidence:
                    found[problem.alert].append(
                        Alert(
                            problem_id=problem.id,
                            problem=problem.name,
                            type=problem.type,
                            documented_for=problem.documented_for,
                            evidence=evidence,
                            look_for=problem.symptoms,
                        )
                    )
            return PlotAlerts(
                plot_id=plot_id,
                as_of=now,
                status="watch" if found["sensor"] else "ok",
                watches=found["sensor"],
                reminders=found["seasonal"],
            )

        return self._cached(alert_key(plot_id), READING_TTL, PlotAlerts, load, at)

    def status(self, plot_id: str, at: datetime | None = None) -> tuple[PlotStatus, str]:
        def load():
            alerts = self.alerts(plot_id, at)[0]
            return PlotStatus(
                plot_id=plot_id,
                as_of=alerts.as_of,
                status=alerts.status,
                watches=len(alerts.watches),
            )

        return self._cached(status_key(plot_id), READING_TTL, PlotStatus, load, at)

    def recommendation(
        self, plot_id: str, at: datetime | None = None
    ) -> tuple[Recommendation, str]:
        def load():
            alerts = self.alerts(plot_id, at)[0]
            actions = {}
            if alerts.watches or alerts.reminders:
                variety_id = self.repository.plot(plot_id).variety_id
                problems = {p.id: p for p in self.knowledge(variety_id)[0].problems}
                # Watches first, so a treatment that serves both counts as a watch.
                for reason, group in (("watch", alerts.watches), ("reminder", alerts.reminders)):
                    for alert in group:
                        problem = problems.get(alert.problem_id)
                        for treatment in problem.treatments if problem else []:
                            action = actions.setdefault(
                                treatment.id,
                                Action(
                                    treatment=treatment.name,
                                    description=treatment.description,
                                    helps_with=[],
                                    reason=reason,
                                ),
                            )
                            action.helps_with.append(alert.problem)
            return Recommendation(
                plot_id=plot_id, as_of=alerts.as_of, actions=list(actions.values())
            )

        return self._cached(recommendation_key(plot_id), READING_TTL, Recommendation, load, at)
