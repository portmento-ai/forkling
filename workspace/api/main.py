import logging
import os

from fastapi import FastAPI

from packages.correlation import CorrelationIdFilter, CorrelationIdMiddleware
from workspace.api.RequestLimitMiddleware import RequestLimitMiddleware
from workspace.api import apps, builds, health, users
from workspace.api.dependencies import get_service


def _configure_workspace_logging() -> None:
    """Give application logs a handler; Uvicorn configures only its own loggers."""
    logger = logging.getLogger("workspace")
    level_name = os.getenv("WORKSPACE_LOG_LEVEL", os.getenv("LOG_LEVEL", "INFO")).upper()
    level = getattr(logging, level_name, logging.INFO)
    logger.setLevel(level if isinstance(level, int) else logging.INFO)
    logger.propagate = False
    if logger.handlers:
        return

    handler = logging.StreamHandler()
    handler.addFilter(CorrelationIdFilter())
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s correlation_id=%(correlation_id)s %(name)s %(message)s"))
    logger.addHandler(handler)


_configure_workspace_logging()

app = FastAPI(title="Workspace service", version="0.1.0")
app.add_middleware(RequestLimitMiddleware)
app.add_middleware(CorrelationIdMiddleware)
app.include_router(health.router)
app.include_router(users.router)
app.include_router(apps.router)
app.include_router(builds.router)
