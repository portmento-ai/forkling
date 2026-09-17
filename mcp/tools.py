"""MCP tools that proxy authorized requests to the workspace service."""

from uuid import UUID, uuid4

import httpx
from mcp.server.mcpserver.exceptions import ToolError
from sqlalchemy import text

from auth import authorize_app, current_auth_sub, current_user_id
from config import settings
from database import SessionLocal


async def _workspace_request(method: str, path: str, user_id: UUID, **kwargs) -> dict | None:
    headers = {
        "Authorization": f"Bearer {settings.workspace_api_token.get_secret_value()}",
        "X-User-ID": str(user_id),
        "X-Auth-Sub": current_auth_sub(),
    }
    try:
        async with httpx.AsyncClient(base_url=settings.workspace_url, timeout=60) as client:
            response = await client.request(method, path, headers=headers, **kwargs)
    except httpx.HTTPError as error:
        raise ToolError(f"Workspace service is unavailable: {error}") from error
    if response.is_error:
        try:
            detail = response.json().get("detail", response.text)
        except ValueError:
            detail = response.text
        raise ToolError(f"Workspace service error ({response.status_code}): {detail}")
    return response.json() if response.content else None


def _authorized_user(app_id: str) -> UUID:
    return authorize_app(current_user_id(), app_id)


def _build_belongs_to_app(build_id: str, app_id: str) -> None:
    try:
        build_uuid, app_uuid = UUID(build_id), UUID(app_id)
    except ValueError as error:
        raise ToolError("app_id and build_id must be UUIDs.") from error
    with SessionLocal() as session:
        build_app_id = session.execute(
            text('SELECT app_id FROM builds WHERE uuid = :build_id'), {"build_id": build_uuid}
        ).scalar_one_or_none()
    if build_app_id != app_uuid:
        raise ToolError("Build not found in this app.")


def _catalog_rows(statement, parameters: dict) -> list[dict]:
    with SessionLocal() as session:
        return [dict(row) for row in session.execute(text(statement), parameters).mappings()]


def register_tools(mcp) -> None:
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
    async def create_user_app(name: str) -> dict:
        """Create a new Vite app for the authenticated user and return its generated app ID."""
        return await _workspace_request("PUT", f"/apps/{uuid4()}", current_user_id(), json={"name": name})

    @mcp.tool()
    async def get_user_app(app_id: str) -> dict:
        """Get an accessible UserApp by ID."""
        return await _workspace_request("GET", f"/apps/{app_id}", _authorized_user(app_id))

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
        return await _workspace_request("POST", f"/apps/{app_id}/builds", _authorized_user(app_id), json={"activate": activate})

    @mcp.tool()
    async def get_build(app_id: str, build_id: str) -> dict:
        """Get a build that belongs to an accessible UserApp."""
        user_id = _authorized_user(app_id)
        _build_belongs_to_app(build_id, app_id)
        return await _workspace_request("GET", f"/builds/{build_id}", user_id)

    @mcp.tool()
    async def activate_build(app_id: str, revision: int) -> dict:
        """Activate a prior build revision and return its live_url."""
        return await _workspace_request("POST", f"/apps/{app_id}/activate", _authorized_user(app_id), json={"revision": revision})
