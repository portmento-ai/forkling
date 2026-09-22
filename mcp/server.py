"""Entry point for the UserApp MCP server."""

import os
import site
import sys
import logging

# The repository directory is named ``mcp`` too. Prefer the installed SDK.
sys.path[0:0] = site.getsitepackages()

from mcp.server import MCPServer
from mcp.server.auth.settings import AuthSettings

from packages.correlation import CorrelationIdFilter
from config import settings
from correlation import InboundCorrelationMiddleware
from oauth_auth import OidcJwtTokenVerifier
from tools import register_tools


mcp = MCPServer(
    "UserApp MCP",
    instructions=(
        "Create a user app before editing it. Use the returned app_id for file operations. "
        "Build after editing, then activate a successful build to publish it. "
        "For app data, use create_database first when persistent data is needed, "
        "query_database for SELECT or EXPLAIN, execute_sql for schema changes and writes, "
        "and pull_database_schema only when a separate "
        "typed Kysely helper regeneration is needed. execute_sql regenerates it automatically."
    ),
    token_verifier=OidcJwtTokenVerifier(),
    auth=AuthSettings(
        issuer_url=settings.oauth_issuer_url,
        resource_server_url=settings.oauth_resource_url,
        validate_token_resource=True,
    ),
)
register_tools(mcp)
mcp.middleware.insert(0, InboundCorrelationMiddleware())


def _configure_logging() -> None:
    level = os.getenv("MCP_LOG_LEVEL", "INFO").upper()
    format_string = "%(asctime)s %(levelname)s correlation_id=%(correlation_id)s %(name)s %(message)s"
    formatter = logging.Formatter(format_string)
    logging.basicConfig(level=level, format=format_string)
    for handler in logging.getLogger().handlers:
        if not any(isinstance(existing, CorrelationIdFilter) for existing in handler.filters):
            handler.addFilter(CorrelationIdFilter())

    request_logger = logging.getLogger("tools")
    request_logger.setLevel(level)
    request_logger.propagate = False
    if not request_logger.handlers:
        handler = logging.StreamHandler()
        handler.addFilter(CorrelationIdFilter())
        handler.setFormatter(formatter)
        request_logger.addHandler(handler)


_configure_logging()


def main() -> None:
    mcp.run(
        "streamable-http",
        host=os.getenv("MCP_HOST", "127.0.0.1"),
        port=int(os.getenv("MCP_PORT", "8001")),
        # Lets legacy clients survive server restarts without MCP sessions.
        stateless_http=True,
    )


if __name__ == "__main__":
    main()
