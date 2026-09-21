"""Small, dependency-free correlation ID support shared by Forkling services."""

from contextvars import ContextVar, Token
import logging
import re
from typing import Callable
from uuid import uuid4

CORRELATION_HEADER = "X-Correlation-ID"
_CORRELATION_ID = ContextVar[str | None]("correlation_id", default=None)
_VALID_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$")


def is_valid_correlation_id(value: str | None) -> bool:
    return isinstance(value, str) and bool(_VALID_ID.fullmatch(value))


def new_correlation_id() -> str:
    return uuid4().hex


def current_correlation_id() -> str | None:
    return _CORRELATION_ID.get()


def ensure_correlation_id() -> str:
    correlation_id = current_correlation_id()
    if correlation_id is None:
        correlation_id = new_correlation_id()
        _CORRELATION_ID.set(correlation_id)
    return correlation_id


def set_correlation_id(value: str | None) -> Token[str | None]:
    return _CORRELATION_ID.set(value if is_valid_correlation_id(value) else new_correlation_id())


def reset_correlation_id(token: Token[str | None]) -> None:
    _CORRELATION_ID.reset(token)


def correlation_headers(headers: dict[str, str] | None = None) -> dict[str, str]:
    result = dict(headers or {})
    result.setdefault(CORRELATION_HEADER, ensure_correlation_id())
    return result


class CorrelationIdFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.correlation_id = current_correlation_id() or "-"
        return True


def configure_correlation_logging(logger: logging.Logger) -> None:
    """Add correlation context to handlers owned by an application logger."""
    for handler in logger.handlers:
        if not any(isinstance(existing, CorrelationIdFilter) for existing in handler.filters):
            handler.addFilter(CorrelationIdFilter())


class CorrelationIdMiddleware:
    """Validate the inbound ID, bind it to this request, and return it to callers."""

    def __init__(self, app: Callable):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        inbound = next((value.decode("latin-1") for name, value in scope.get("headers", []) if name.lower() == b"x-correlation-id"), None)
        token = set_correlation_id(inbound)
        correlation_id = ensure_correlation_id().encode("latin-1")

        async def send_with_correlation(message):
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                if not any(name.lower() == b"x-correlation-id" for name, _ in headers):
                    headers.append((b"x-correlation-id", correlation_id))
                message = {**message, "headers": headers}
            await send(message)

        try:
            await self.app(scope, receive, send_with_correlation)
        finally:
            reset_correlation_id(token)
