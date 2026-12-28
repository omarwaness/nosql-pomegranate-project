"""Pomegranate API.

Run: uv run uvicorn api.main:app --app-dir src --reload
Then open http://127.0.0.1:8000/docs
"""

from contextlib import asynccontextmanager

from fastapi import FastAPI

from api import health
from api.connections import Connections


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.connections = Connections.from_env()
    yield
    app.state.connections.close()


app = FastAPI(
    title="Pomegranate Smart Agriculture API",
    description="Monitoring and decision support for pomegranate plots. "
    "Alerts and recommendations are indicative only.",
    version="0.1.0",
    lifespan=lifespan,
)
app.include_router(health.router)
