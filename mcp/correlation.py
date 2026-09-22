"""Bind an MCP HTTP request's correlation ID to its tool execution context."""

from typing import Any

from packages.correlation import reset_correlation_id, set_correlation_id


class InboundCorrelationMiddleware:
    """Propagate X-Correlation-ID from MCP transport headers to outbound calls."""

    async def __call__(self, context: Any, call_next: Any) -> Any:
        headers = getattr(context.request, "headers", None) or {}
        inbound = next(
            (value for name, value in headers.items() if name.lower() == "x-correlation-id"),
            None,
        )
        token = set_correlation_id(inbound)
        try:
            return await call_next(context)
        finally:
            reset_correlation_id(token)
