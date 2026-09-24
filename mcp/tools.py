"""MCP tools that proxy authorized requests to Forkling services."""

import logging
import re
from dataclasses import dataclass
from uuid import UUID, uuid4

import httpx
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations
from sqlalchemy import text

from packages.correlation import correlation_headers, ensure_correlation_id

from auth import authorize_app, current_auth_sub, current_user_id
from config import settings
from database import SessionLocal


logger = logging.getLogger(__name__)
SCHEMA_MUTATION_SQL = re.compile(r"\b(?:alter|create|drop|rename|truncate)\b", re.IGNORECASE)


async def _workspace_request(method: str, path: str, user_id: UUID, **kwargs) -> dict | None:
    headers = correlation_headers({
        "Authorization": f"Bearer {settings.workspace_api_token.get_secret_value()}",
        "X-User-ID": str(user_id),
        "X-Auth-Sub": current_auth_sub(),
    })
    logger.info("Workspace request %s %s correlation_id=%s", method, path, ensure_correlation_id())
    try:
        async with httpx.AsyncClient(base_url=settings.workspace_url, timeout=60) as client:
            response = await client.request(method, path, headers=headers, **kwargs)
    except httpx.HTTPError as error:
        raise ToolError(f"Workspace service is unavailable: {error} (correlation_id: {ensure_correlation_id()})") from error
    if response.is_error:
        try:
            detail = response.json().get("detail", response.text)
        except ValueError:
            detail = response.text
        correlation_id = response.headers.get("X-Correlation-ID", ensure_correlation_id())
        raise ToolError(f"Workspace service error ({response.status_code}): {detail} (correlation_id: {correlation_id})")
    return response.json() if response.content else None


def _agent_app_url(app_id: str) -> str:
    return f"{settings.webapp_url.rstrip('/')}/apps/{app_id}"


def _with_agent_app_url(response: dict, app_id: str) -> dict:
    if response.get("live_url"):
        return {**response, "live_url": _agent_app_url(app_id)}
    return response


def _authorized_user(app_id: str) -> UUID:
    return authorize_app(current_user_id(), app_id)


def _build_belongs_to_app(build_id: str, app_id: str) -> None:
    try:
        build_uuid, app_uuid = UUID(build_id), UUID(app_id)
    except ValueError as error:
        raise ToolError("app_id and build_id must be UUIDs.") from error
    with SessionLocal() as session:
        build_app_id = session.execute(
            text('SELECT app.uuid FROM builds JOIN app ON app.id = builds.app_id WHERE builds.uuid = :build_id'),
            {"build_id": build_uuid},
        ).scalar_one_or_none()
    if build_app_id != app_uuid:
        raise ToolError("Build not found in this app.")


def _catalog_rows(statement, parameters: dict) -> list[dict]:
    with SessionLocal() as session:
        return [dict(row) for row in session.execute(text(statement), parameters).mappings()]


@dataclass(frozen=True)
class DatabaseTarget:
    mode: str
    connection_uri: str | None


def _database_target(app_id: str, database: str | None) -> DatabaseTarget:
    if database not in (None, "default"):
        raise ToolError("Only the app's default database is available.")
    try:
        app_uuid = UUID(app_id)
    except ValueError as error:
        raise ToolError("app_id must be a UUID.") from error
    with SessionLocal() as session:
        row = session.execute(
            text('select database_mode, neon_connection_uri from app where uuid = :app_id'), {"app_id": app_uuid}
        ).mappings().one_or_none()
    if row is None:
        raise ToolError("App not found.")
    connection_uri = row["neon_connection_uri"]
    if row["database_mode"] == "collaborative" and not connection_uri:
        raise ToolError("The collaborative database is still being provisioned. Try again shortly.")
    return DatabaseTarget(mode=row["database_mode"], connection_uri=connection_uri)


async def _bridge_request(method: str, path: str, **kwargs) -> object:
    headers = correlation_headers({"Authorization": f"Bearer {settings.bridge_api_token.get_secret_value()}"})
    logger.info("Bridge request %s %s correlation_id=%s", method, path, ensure_correlation_id())
    try:
        async with httpx.AsyncClient(base_url=settings.sqlite_manager_url, timeout=95) as client:
            response = await client.request(method, path, headers=headers, **kwargs)
    except httpx.HTTPError as error:
        raise ToolError(f"Database service is unavailable: {error} (correlation_id: {ensure_correlation_id()})") from error
    if response.is_error:
        try:
            detail = response.json().get("detail", response.text)
        except ValueError:
            detail = response.text
        correlation_id = response.headers.get("X-Correlation-ID", ensure_correlation_id())
        raise ToolError(f"Database service error ({response.status_code}): {detail} (correlation_id: {correlation_id})")
    return response.json() if response.content else None


async def _database_request(target: DatabaseTarget, method: str, path: str, **kwargs) -> object:
    if target.mode == "personal":
        return await _bridge_request(method, path, **kwargs)
    body = kwargs.pop("json", {})
    body["connectionUri"] = target.connection_uri
    return await _bridge_request(method, path, json=body, **kwargs)


def _typescript_type(database_type: str) -> str:
    normalized = database_type.upper()
    if "INT" in normalized or any(token in normalized for token in ("REAL", "FLOA", "DOUB", "NUM", "DEC")):
        return "number"
    if "BOOL" in normalized:
        return "boolean"
    if any(token in normalized for token in ("CHAR", "CLOB", "TEXT", "DATE", "TIME")):
        return "string"
    return "unknown"


def _safe_helper_path(helper_name: str | None) -> str:
    name = helper_name or "database"
    if name.endswith(".ts"):
        name = name[:-3]
    if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", name):
        raise ToolError("helper_name must be a TypeScript identifier, with an optional .ts suffix.")
    return f"src/{name}.ts"


def _schema_helper(schema: list[dict]) -> str:
    lines = [
        "// Generated by Forkling. Do not edit this file manually.",
        "// Change the database schema with execute_sql, then regenerate this helper.",
        'import { createDb, waitForForklingBridge, type Kysely } from "@forkling/sdk";',
        "",
        "export interface Database {",
    ]
    for table in schema:
        lines.append(f'  "{table["name"]}": {{')
        for column in table["columns"]:
            nullable = "" if column["notNull"] or column["primaryKey"] else " | null"
            lines.append(f'    "{column["name"]}": {_typescript_type(column["type"])}{nullable};')
        lines.append("  };")
    lines.extend([
        "}",
        "",
        "let database: Kysely<Database> | undefined;",
        "",
        "/** Waits for Forkling's trusted iframe Bridge before creating Kysely. */",
        "export async function getDb(): Promise<Kysely<Database>> {",
        "  await waitForForklingBridge();",
        "  return database ??= createDb<Database>();",
        "}",
        "",
    ])
    return "\n".join(lines)


async def _pull_database_schema(app_id: str, user_id: UUID, database: str | None, helper_name: str | None) -> dict:
    target = _database_target(app_id, database)
    path = _safe_helper_path(helper_name)
    if target.mode == "personal":
        schema = await _database_request(target, "GET", f"/internal/sqlite/v1/apps/{app_id}/users/{user_id}/schema")
    else:
        schema = await _database_request(target, "POST", "/internal/postgres/v1/schema")
    if not isinstance(schema, list):
        raise ToolError("Database service returned an invalid schema response.")
    await _workspace_request("PUT", f"/apps/{app_id}/file", user_id, json={"path": path, "content": _schema_helper(schema)})
    return {"path": path, "tables": [table["name"] for table in schema]}


def register_tools(mcp) -> None:
    @mcp.tool()
    async def create_database(app_id: str, database: str | None = None) -> dict:
        """Create the default database for a personal app, or prepare the generated helper for a collaborative app. Call this before using database tools or createDb."""
        user_id = _authorized_user(app_id)
        target = _database_target(app_id, database)
        if target.mode == "personal":
            response = await _database_request(target, "POST", f"/internal/sqlite/v1/apps/{app_id}/users/{user_id}/database")
            if not isinstance(response, dict):
                raise ToolError("Database Bridge returned an invalid create response.")
        else:
            response = {"created": False, "shared": True}
        helper = await _pull_database_schema(app_id, user_id, database, None)
        return {"database": "default", **response, "schema_helper": helper}

    @mcp.tool(annotations=ToolAnnotations(readOnlyHint=True))
    async def query_database(app_id: str, query: str, database: str | None = None) -> dict:
        """Run read-only SELECT or EXPLAIN SQL against an app database. Returns rows, rowCount, command, and truncated; multiple statements return results."""
        user_id = _authorized_user(app_id)
        target = _database_target(app_id, database)
        if target.mode == "personal":
            response = await _database_request(target, "POST", f"/internal/sqlite/v1/apps/{app_id}/users/{user_id}/queries", json={"sql": query, "mode": "read"})
        else:
            response = await _database_request(target, "POST", "/internal/postgres/v1/queries", json={"sql": query, "mode": "read"})
        if not isinstance(response, dict):
            raise ToolError("Database service returned an invalid query response.")
        return response

    @mcp.tool(annotations=ToolAnnotations(destructiveHint=True))
    async def execute_sql(app_id: str, query: str, database: str | None = None, no_transaction: bool = False) -> dict:
        """Run data writes against an app database. Use create_migration for every schema change. Runs in one transaction by default, with a 90-second limit."""
        if SCHEMA_MUTATION_SQL.search(query):
            raise ToolError("Schema changes must use create_migration so the project migration files remain canonical.")
        user_id = _authorized_user(app_id)
        target = _database_target(app_id, database)
        if target.mode == "personal":
            response = await _database_request(target, "POST", f"/internal/sqlite/v1/apps/{app_id}/users/{user_id}/queries", json={"sql": query, "mode": "write", "no_transaction": no_transaction})
        else:
            response = await _database_request(target, "POST", "/internal/postgres/v1/queries", json={"sql": query, "mode": "write", "no_transaction": no_transaction})
        if not isinstance(response, dict):
            raise ToolError("Database service returned an invalid query response.")
        helper = await _pull_database_schema(app_id, user_id, database, None)
        return {**response, "schema_helper": helper}

    @mcp.tool(annotations=ToolAnnotations(destructiveHint=True))
    async def create_migration(app_id: str, name: str, sql: str) -> dict:
        """Create and apply the next project migration. This is the only tool for schema changes; it writes forkling/migrations/NNN_name.sql, applies it, and regenerates src/database.ts."""
        user_id = _authorized_user(app_id)
        result = await _workspace_request("POST", f"/apps/{app_id}/migrations", user_id, json={"name": name, "sql": sql})
        if not isinstance(result, dict) or not isinstance(result.get("filename"), str):
            raise ToolError("Workspace returned an invalid migration response.")
        helper = await _pull_database_schema(app_id, user_id, None, None)
        return {**result, "schema_helper": helper}

    @mcp.tool(annotations=ToolAnnotations(readOnlyHint=True))
    async def pull_database_schema(app_id: str, database: str | None = None, helper_name: str | None = None) -> dict:
        """Regenerate the app's typed Kysely helper from its current database schema. Usually execute_sql does this automatically. Generated helpers must not be hand-edited or bypassed with casts."""
        return await _pull_database_schema(app_id, _authorized_user(app_id), database, helper_name)

    @mcp.tool()
    async def search_integration_providers(query: str, limit: int = 20) -> dict:
        """Fuzzy-search enabled integration providers before using integrations.execute in a UserApp."""
        normalized = query.strip()
        if not normalized:
            raise ToolError("query must not be blank.")
        if not 1 <= limit <= 100:
            raise ToolError("limit must be between 1 and 100.")
        rows = _catalog_rows("""
            select slug, name
            from integration_toolkit
            where enabled
              and (slug ilike :contains or name ilike :contains)
            order by case
                when lower(slug) = lower(:query) then 0
                when lower(slug) like lower(:query) || '%' then 1
                when lower(name) like lower(:query) || '%' then 2
                else 3
            end, length(slug), slug
            limit :limit
        """, {"query": normalized, "contains": f"%{normalized}%", "limit": limit})
        return {"providers": rows}

    @mcp.tool()
    async def get_integration_tools(provider: str, query: str, limit: int = 20) -> dict:
        """Fuzzy-search action names for a provider. Call get_integration_tool for one action's schema."""
        provider = provider.strip().lower()
        query = query.strip()
        if not provider:
            raise ToolError("provider must not be blank.")
        if not query:
            raise ToolError("query must not be blank. Search for the action you need.")
        if not 1 <= limit <= 100:
            raise ToolError("limit must be between 1 and 100.")
        rows = _catalog_rows("""
            select tool.slug, tool.name
            from integration_toolkit toolkit
            join integration_tool tool on tool.toolkit_id = toolkit.id
            where toolkit.slug = :provider
              and toolkit.enabled and tool.enabled
              and (tool.slug ilike :contains or tool.name ilike :contains)
              and exists (
                  select 1
                  from integration_tool_implementation implementation
                  where implementation.integration_tool_id = tool.id
                    and implementation.provider = 'composio'
                    and implementation.active
              )
            order by tool.slug
            limit :limit
        """, {"provider": provider, "query": query, "contains": f"%{query}%", "limit": limit})
        return {"provider": provider, "tools": rows}

    @mcp.tool()
    async def get_integration_tool(provider: str, tool: str) -> dict:
        """Get one integration action's description and input/output schemas after searching its name."""
        provider = provider.strip().lower()
        tool = tool.strip()
        if not provider or not tool:
            raise ToolError("provider and tool must not be blank.")
        rows = _catalog_rows("""
            select tool.slug, tool.name, tool.description, tool.input_schema_json, tool.output_schema_json
            from integration_toolkit toolkit
            join integration_tool tool on tool.toolkit_id = toolkit.id
            where toolkit.slug = :provider
              and toolkit.enabled and tool.enabled
              and lower(tool.slug) = lower(:tool)
              and exists (
                  select 1
                  from integration_tool_implementation implementation
                  where implementation.integration_tool_id = tool.id
                    and implementation.provider = 'composio'
                    and implementation.active
              )
        """, {"provider": provider, "tool": tool})
        if not rows:
            raise ToolError("Enabled integration action not found for this provider.")
        return {"provider": provider, "tool": rows[0]}

    @mcp.tool()
    async def create_user_app(name: str, collaborative: bool = False) -> dict:
        """Create a Vite app. Ask whether data is personal or shared first: personal apps give every user their own data (for example, a todo list); collaborative apps let people work on shared and private data (for example, a kanban board) and use PostgreSQL."""
        return await _workspace_request(
            "PUT", f"/apps/{uuid4()}", current_user_id(),
            json={"name": name, "collaborative": collaborative},
        )

    @mcp.tool(annotations=ToolAnnotations(readOnlyHint=True))
    async def get_user_apps() -> dict:
        """List UserApps owned by or shared with the authenticated user."""
        return await _workspace_request("GET", "/apps", current_user_id())

    @mcp.tool()
    async def get_user_app(app_id: str) -> dict:
        """Get an accessible UserApp by ID."""
        response = await _workspace_request("GET", f"/apps/{app_id}", _authorized_user(app_id))
        return _with_agent_app_url(response, app_id)

    @mcp.tool()
    async def list_files(app_id: str) -> dict:
        """List files in a UserApp source workspace."""
        return await _workspace_request("GET", f"/apps/{app_id}/files", _authorized_user(app_id))

    @mcp.tool()
    async def read_file(app_id: str, path: str) -> dict:
        """Read one source file."""
        return await _workspace_request("GET", f"/apps/{app_id}/file", _authorized_user(app_id), params={"path": path})

    @mcp.tool()
    async def read_files(app_id: str, paths: list[str]) -> dict:
        """Read several source files."""
        return await _workspace_request("POST", f"/apps/{app_id}/files/read", _authorized_user(app_id), json={"paths": paths})

    @mcp.tool()
    async def search_files(app_id: str, query: str, limit: int = 100) -> dict:
        """Search source files by content."""
        return await _workspace_request("GET", f"/apps/{app_id}/files/search", _authorized_user(app_id), params={"query": query, "limit": limit})

    @mcp.tool()
    async def write_file(app_id: str, path: str, content: str, expected_sha256: str | None = None) -> dict:
        """Create or replace a source file."""
        body = {"path": path, "content": content}
        if expected_sha256 is not None:
            body["expected_sha256"] = expected_sha256
        return await _workspace_request("PUT", f"/apps/{app_id}/file", _authorized_user(app_id), json=body)

    @mcp.tool()
    async def edit_file(app_id: str, path: str, old: str, new: str, replace_all: bool = False, expected_sha256: str | None = None) -> dict:
        """Replace exactly one matching section in a source file."""
        body = {"path": path, "old": old, "new": new, "replace_all": replace_all}
        if expected_sha256 is not None:
            body["expected_sha256"] = expected_sha256
        return await _workspace_request("POST", f"/apps/{app_id}/file/edit", _authorized_user(app_id), json=body)

    @mcp.tool()
    async def apply_patch(app_id: str, path: str, patch: str, expected_sha256: str | None = None) -> dict:
        """Apply a unified diff to one source file."""
        body = {"path": path, "patch": patch}
        if expected_sha256 is not None:
            body["expected_sha256"] = expected_sha256
        return await _workspace_request("POST", f"/apps/{app_id}/file/patch", _authorized_user(app_id), json=body)

    @mcp.tool()
    async def rename_file(app_id: str, path: str, destination: str) -> dict:
        """Rename or move a source file."""
        return await _workspace_request("POST", f"/apps/{app_id}/file/rename", _authorized_user(app_id), json={"path": path, "destination": destination})

    @mcp.tool()
    async def delete_file(app_id: str, path: str) -> dict:
        """Delete a source file."""
        return await _workspace_request("DELETE", f"/apps/{app_id}/file", _authorized_user(app_id), params={"path": path})

    @mcp.tool()
    async def build(app_id: str, activate: bool = True) -> dict:
        """Build the UserApp source and optionally activate it. Activated builds return live_url."""
        response = await _workspace_request("POST", f"/apps/{app_id}/builds", _authorized_user(app_id), json={"activate": activate})
        return _with_agent_app_url(response, app_id)

    @mcp.tool()
    async def get_build(app_id: str, build_id: str) -> dict:
        """Get a build that belongs to an accessible UserApp."""
        user_id = _authorized_user(app_id)
        _build_belongs_to_app(build_id, app_id)
        return await _workspace_request("GET", f"/builds/{build_id}", user_id)

    @mcp.tool()
    async def activate_build(app_id: str, revision: int) -> dict:
        """Activate a prior build revision and return its live_url."""
        response = await _workspace_request("POST", f"/apps/{app_id}/activate", _authorized_user(app_id), json={"revision": revision})
        return _with_agent_app_url(response, app_id)
