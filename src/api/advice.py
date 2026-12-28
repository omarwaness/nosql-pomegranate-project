"""Status, alerts and recommendations. Indicative only."""

from fastapi import APIRouter, Response

from api.dependencies import AdvisorDep, At
from api.models import Knowledge, PlotAlerts, PlotStatus, Recommendation

router = APIRouter(tags=["alerts and recommendations"])


@router.get("/plots/{plot_id}/status")
def plot_status(plot_id: str, advisor: AdvisorDep, at: At, response: Response) -> PlotStatus:
    """`watch` if sensor readings match a problem's conditions, otherwise `ok`."""
    result, response.headers["X-Cache"] = advisor.status(plot_id, at)
    return result


@router.get("/plots/{plot_id}/alerts")
def plot_alerts(plot_id: str, advisor: AdvisorDep, at: At, response: Response) -> PlotAlerts:
    """Active watches and seasonal reminders, with the readings behind them."""
    result, response.headers["X-Cache"] = advisor.alerts(plot_id, at)
    return result


@router.get("/plots/{plot_id}/recommendation")
def plot_recommendation(
    plot_id: str, advisor: AdvisorDep, at: At, response: Response
) -> Recommendation:
    """Documented treatments for the plot's active watches and reminders."""
    result, response.headers["X-Cache"] = advisor.recommendation(plot_id, at)
    return result


@router.get("/varieties/{variety_id}/knowledge")
def variety_knowledge(variety_id: str, advisor: AdvisorDep, response: Response) -> Knowledge:
    """What the graph knows about a variety: risks, conditions, symptoms, treatments."""
    advisor.repository.require_variety(variety_id)
    result, response.headers["X-Cache"] = advisor.knowledge(variety_id)
    return result
