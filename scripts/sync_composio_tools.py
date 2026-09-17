#!/usr/bin/env python3
"""Sync the latest Composio catalog into the owned integration registry.

Environment is loaded from scripts/.env when it exists, without replacing
environment variables already supplied by a scheduler or cloud runtime.
"""

from __future__ import annotations

import os
import logging
import time
from pathlib import Path
from typing import Any

import httpx
import psycopg
from psycopg.types.json import Jsonb


ROOT = Path(__file__).resolve().parent.parent
ENV_FILE = Path(os.environ.get("INTEGRATION_SYNC_ENV_FILE", ROOT / "scripts" / ".env"))
DEFAULT_COMPOSIO_BASE_URL = "https://backend.composio.dev"
LOGGER = logging.getLogger("composio_sync")


def load_dotenv(path: Path) -> None:
    """Load a small .env file; the process environment always takes precedence."""
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].lstrip()
        key, separator, value = line.partition("=")
        if not separator or not key.strip():
            raise ValueError(f"Invalid .env entry in {path}: {line!r}")
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        os.environ.setdefault(key.strip(), value)


def configure_logging() -> None:
    level_name = os.environ.get("INTEGRATION_SYNC_LOG_LEVEL", "INFO").upper()
    level = getattr(logging, level_name, None)
    if not isinstance(level, int):
        raise ValueError("INTEGRATION_SYNC_LOG_LEVEL must be a standard logging level, e.g. INFO or DEBUG")
    logging.basicConfig(
        level=level,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        force=True,
    )


def required(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise ValueError(f"{name} is required")
    return value


def page_size() -> int:
    try:
        value = int(os.environ.get("COMPOSIO_PAGE_SIZE", "500"))
    except ValueError as error:
        raise ValueError("COMPOSIO_PAGE_SIZE must be an integer from 1 to 1000") from error
    if not 1 <= value <= 1000:
        raise ValueError("COMPOSIO_PAGE_SIZE must be an integer from 1 to 1000")
    return value


def requested_toolkits() -> set[str]:
    return {
        slug.strip().lower()
        for slug in os.environ.get("COMPOSIO_TOOLKITS", "").split(",")
        if slug.strip()
    }


def integration_tool_slug(toolkit_slug: str, provider_tool_id: str) -> str:
    """Return the owned toolkit-relative camelCase slug for a provider tool."""
    prefix = f"{toolkit_slug.upper()}_"
    unprefixed = provider_tool_id[len(prefix):] if provider_tool_id.upper().startswith(prefix) else provider_tool_id
    words = [word.lower() for word in unprefixed.split("_") if word]
    if not words:
        raise ValueError(f"Cannot derive integration slug from provider tool {provider_tool_id!r}")
    return words[0] + "".join(word.capitalize() for word in words[1:])


class ComposioCatalog:
    def __init__(self, api_key: str, base_url: str, limit: int) -> None:
        self.client = httpx.Client(
            base_url=base_url.rstrip("/"),
            headers={"x-api-key": api_key},
            timeout=httpx.Timeout(60.0),
        )
        self.limit = limit

    def close(self) -> None:
        self.client.close()

    def pages(self, endpoint: str, params: dict[str, Any]) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        cursor: str | None = None
        page_number = 0
        while True:
            page_number += 1
            started_at = time.monotonic()
            response = self.client.get(
                endpoint,
                params={**params, "limit": self.limit, **({"cursor": cursor} if cursor else {})},
            )
            response.raise_for_status()
            page = response.json()
            items.extend(page["items"])
            cursor = page.get("next_cursor")
            LOGGER.debug(
                "Fetched %s page %d: %d items in %.2fs; more=%s",
                endpoint,
                page_number,
                len(page["items"]),
                time.monotonic() - started_at,
                bool(cursor),
            )
            if not cursor:
                LOGGER.info("Fetched %d items from %s", len(items), endpoint)
                return items

    def toolkits(self) -> list[dict[str, Any]]:
        return self.pages("/api/v3.1/toolkits", {"include_deprecated": "false"})

    def tools(self, toolkit_slug: str) -> list[dict[str, Any]]:
        return self.pages(
            "/api/v3.1/tools",
            {"toolkit_slug": toolkit_slug, "include_deprecated": "false"},
        )


def upsert_toolkit(connection: psycopg.Connection, toolkit: dict[str, Any]) -> int:
    slug = toolkit["slug"].lower()
    with connection.cursor() as cursor:
        cursor.execute(
            """
            insert into integration_toolkit (slug, name)
            values (%s, %s)
            on conflict (slug) do update set name = excluded.name
            returning id
            """,
            (slug, toolkit["name"]),
        )
        return cursor.fetchone()[0]


def upsert_tool(
    connection: psycopg.Connection, toolkit_id: int, toolkit_slug: str, tool: dict[str, Any]
) -> int:
    with connection.cursor() as cursor:
        cursor.execute(
            """
            insert into integration_tool
              (toolkit_id, slug, version, name, description, input_schema_json, output_schema_json)
            values (%s, %s, %s, %s, %s, %s, %s)
            on conflict (toolkit_id, slug) do update set
              version = excluded.version,
              name = excluded.name,
              description = excluded.description,
              input_schema_json = excluded.input_schema_json,
              output_schema_json = excluded.output_schema_json
            returning id
            """,
            (
                toolkit_id,
                integration_tool_slug(toolkit_slug, tool["slug"]),
                tool["version"],
                tool["name"],
                tool.get("human_description") or tool.get("description") or "",
                Jsonb(tool.get("input_parameters") or {}),
                Jsonb(tool.get("output_parameters") or {}),
            ),
        )
        return cursor.fetchone()[0]


def upsert_composio_implementation(
    connection: psycopg.Connection, integration_tool_id: int, toolkit_slug: str, tool: dict[str, Any]
) -> None:
    with connection.cursor() as cursor:
        cursor.execute(
            """
            update integration_tool_implementation
            set active = false
            where integration_tool_id = %s and provider = 'composio'
              and (provider_tool_id <> %s or provider_version <> %s)
            """,
            (integration_tool_id, tool["slug"], tool["version"]),
        )
        cursor.execute(
            """
            insert into integration_tool_implementation
              (integration_tool_id, provider, provider_tool_id, provider_version, config_json, active)
            values (%s, 'composio', %s, %s, %s, true)
            on conflict (integration_tool_id, provider, provider_tool_id, provider_version) do update set
              config_json = excluded.config_json,
              active = true
            """,
            (
                integration_tool_id,
                tool["slug"],
                tool["version"],
                Jsonb({"toolkit_slug": toolkit_slug}),
            ),
        )


def sync() -> None:
    load_dotenv(ENV_FILE)
    configure_logging()
    database_url = required("DATABASE_URL")
    api_key = required("COMPOSIO_API_KEY")
    base_url = os.environ.get("COMPOSIO_BASE_URL", DEFAULT_COMPOSIO_BASE_URL)
    limit = page_size()
    catalog = ComposioCatalog(api_key, base_url, limit)
    filter_slugs = requested_toolkits()
    tool_count = 0
    started_at = time.monotonic()

    LOGGER.info(
        "Starting Composio sync: toolkit_filter=%s page_size=%d base_url=%s",
        ",".join(sorted(filter_slugs)) if filter_slugs else "all",
        limit,
        base_url,
    )

    try:
        with psycopg.connect(database_url) as connection:
            LOGGER.info("Connected to the integration registry")
            acquired = connection.execute(
                "select pg_try_advisory_lock(hashtext('sync-composio-tools'))"
            ).fetchone()[0]
            connection.commit()
            if not acquired:
                raise RuntimeError("another Composio sync is already running")
            LOGGER.info("Acquired Composio sync lock")
            try:
                toolkits = catalog.toolkits()
                selected_toolkits = [
                    toolkit for toolkit in toolkits
                    if not filter_slugs or toolkit["slug"].lower() in filter_slugs
                ]
                LOGGER.info("Selected %d of %d available toolkits", len(selected_toolkits), len(toolkits))
                for position, toolkit in enumerate(selected_toolkits, start=1):
                    toolkit_slug = toolkit["slug"].lower()
                    LOGGER.info("[%d/%d] Fetching %s tools", position, len(selected_toolkits), toolkit_slug)
                    tools = catalog.tools(toolkit_slug)
                    LOGGER.info("[%d/%d] Writing %d %s tools", position, len(selected_toolkits), len(tools), toolkit_slug)
                    with connection.transaction():
                        toolkit_id = upsert_toolkit(connection, toolkit)
                        for tool in tools:
                            integration_tool_id = upsert_tool(connection, toolkit_id, toolkit_slug, tool)
                            upsert_composio_implementation(connection, integration_tool_id, toolkit_slug, tool)
                    tool_count += len(tools)
                    LOGGER.info("[%d/%d] Committed %s (%d tools)", position, len(selected_toolkits), toolkit_slug, len(tools))
            finally:
                connection.execute("select pg_advisory_unlock(hashtext('sync-composio-tools'))")
                connection.commit()
                LOGGER.info("Released Composio sync lock")
    finally:
        catalog.close()
    LOGGER.info("Composio sync complete: %d tools in %.2fs", tool_count, time.monotonic() - started_at)


if __name__ == "__main__":
    try:
        sync()
    except (httpx.HTTPError, psycopg.Error, RuntimeError, ValueError) as error:
        LOGGER.exception("Composio sync failed: %s", error)
        raise SystemExit(1) from error
