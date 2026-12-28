"""Pomegranate API.

Run: uv run uvicorn api.main:app --app-dir src --reload
Then open http://127.0.0.1:8000/world for the 3D view, or /docs for the endpoints.
"""

import mimetypes
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from neo4j.exceptions import DriverError
from pymongo.errors import ConnectionFailure, OperationFailure

from api import advice, health, plots
from api.cache import Cache
from api.connections import Connections


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.connections = Connections.from_env()
    app.state.cache = Cache(app.state.connections.redis)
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
app.include_router(plots.router)
app.include_router(advice.router)

# Some Windows computers list .js as plain text, and browsers then refuse to run it.
mimetypes.add_type("text/javascript", ".js")
app.mount("/world", StaticFiles(directory=Path(__file__).parent / "world", html=True), name="world")


@app.exception_handler(ConnectionFailure)
@app.exception_handler(DriverError)
def database_down(request: Request, error: Exception):
    return JSONResponse({"detail": "A database is unavailable. See /health."}, status_code=503)


NO_PRIMARY = 133  # the cluster's router cannot reach the primary of a shard


@app.exception_handler(OperationFailure)
def mongodb_failed(request: Request, error: OperationFailure):
    if error.timeout or error.code == NO_PRIMARY:
        return database_down(request, error)
    raise error  # anything else is a bug, so do not hide it
