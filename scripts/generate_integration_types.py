#!/usr/bin/env python3
"""Generate TypeScript types from active integration-tool schemas.

An ad-hoc generator: run after a Composio catalog sync when the TypeScript
integration surface needs to be refreshed.
"""

from __future__ import annotations

import json
import logging
import os
import re
import tempfile
from pathlib import Path
from typing import Any

import psycopg

try:  # Supports both `python scripts/...` and module/test imports.
    from .sync_composio_tools import ROOT, configure_logging, load_dotenv, required
except ImportError:
    from sync_composio_tools import ROOT, configure_logging, load_dotenv, required


LOGGER = logging.getLogger("integration_typegen")
DEFAULT_OUTPUT = ROOT / "packages" / "sdk" / "src" / "integrations" / "generated.ts"
IDENTIFIER_RE = re.compile(r"[^A-Za-z0-9_$]")


def requested_toolkits() -> set[str]:
    return {
        slug.strip().lower()
        for slug in os.environ.get("INTEGRATION_TYPEGEN_TOOLKITS", "").split(",")
        if slug.strip()
    }


def output_path() -> Path:
    raw_path = os.environ.get("INTEGRATION_TYPES_OUTPUT")
    if not raw_path:
        return DEFAULT_OUTPUT
    path = Path(raw_path)
    return path if path.is_absolute() else ROOT / path


def identifier(value: str, fallback: str = "Value") -> str:
    value = IDENTIFIER_RE.sub("_", value)
    if not value:
        return fallback
    return f"_{value}" if value[0].isdigit() else value


def pascal_case(value: str) -> str:
    words = [word for word in re.split(r"[^A-Za-z0-9]+", value) if word]
    return identifier(
        "".join(word[:1].upper() + (word[1:].lower() if word.isupper() else word[1:]) for word in words),
        "Tool",
    )


def property_name(value: str) -> str:
    return value if re.match(r"^[A-Za-z_$][A-Za-z0-9_$]*$", value) else json.dumps(value)


def inline_properties(schema: dict[str, Any]) -> dict[str, Any] | None:
    """Support normal JSON Schema and Composio's property-map schema shape."""
    properties = schema.get("properties")
    if isinstance(properties, dict):
        return properties
    keywords = {
        "$defs", "$ref", "additionalProperties", "allOf", "anyOf", "const", "description",
        "enum", "format", "items", "oneOf", "required", "title", "type",
    }
    candidates = {key: value for key, value in schema.items() if key not in keywords}
    if candidates and all(isinstance(value, dict) for value in candidates.values()):
        return candidates
    return None


class TypeRenderer:
    def __init__(self, root: dict[str, Any]) -> None:
        self.root = root
        self.resolving: set[str] = set()

    def resolve_ref(self, reference: str) -> dict[str, Any] | None:
        if not reference.startswith("#/"):
            return None
        value: Any = self.root
        for component in reference[2:].split("/"):
            if not isinstance(value, dict):
                return None
            value = value.get(component.replace("~1", "/").replace("~0", "~"))
        return value if isinstance(value, dict) else None

    def render(self, schema: Any, depth: int = 0) -> str:
        if not isinstance(schema, dict):
            return "unknown"
        reference = schema.get("$ref")
        if isinstance(reference, str):
            target = self.resolve_ref(reference)
            if target is None or reference in self.resolving:
                return "unknown"
            self.resolving.add(reference)
            try:
                return self.render(target, depth)
            finally:
                self.resolving.remove(reference)
        if "const" in schema:
            return json.dumps(schema["const"])
        if isinstance(schema.get("enum"), list) and schema["enum"]:
            return " | ".join(json.dumps(value) for value in schema["enum"])

        union = schema.get("oneOf") or schema.get("anyOf")
        schema_type = schema.get("type")
        if isinstance(union, list) and union:
            result = " | ".join(self.render(item, depth) for item in union)
        elif isinstance(schema_type, list):
            result = " | ".join(self.render({**schema, "type": item}, depth) for item in schema_type)
        elif schema_type == "array":
            result = f"Array<{self.render(schema.get('items', {}), depth + 1)}>"
        elif schema_type == "object" or inline_properties(schema) is not None:
            result = self.render_object(schema, depth)
        elif schema_type in {"string", "number", "integer", "boolean", "null"}:
            result = "number" if schema_type in {"number", "integer"} else schema_type
        else:
            result = "unknown"
        return f"{result} | null" if schema.get("nullable") is True and "null" not in result else result

    def render_object(self, schema: dict[str, Any], depth: int) -> str:
        properties = inline_properties(schema)
        if not properties:
            additional = schema.get("additionalProperties")
            if isinstance(additional, dict):
                return f"Record<string, {self.render(additional, depth + 1)}>"
            return "Record<string, unknown>" if additional is not False else "object"
        required = set(schema.get("required", [])) if isinstance(schema.get("required"), list) else set()
        lines = ["{"]
        padding = "  " * (depth + 1)
        for name, property_schema in properties.items():
            is_required = name in required or (
                isinstance(property_schema, dict) and property_schema.get("required") is True
            )
            lines.append(
                f"{padding}{property_name(name)}{'' if is_required else '?'}: "
                f"{self.render(property_schema, depth + 1)};"
            )
        lines.append(f"{'  ' * depth}}}")
        return "\n".join(lines)


def fetch_tools(connection: psycopg.Connection, toolkit_filter: set[str]) -> list[dict[str, Any]]:
    with connection.cursor(row_factory=psycopg.rows.dict_row) as cursor:
        cursor.execute(
            """
            select toolkit.slug as toolkit_slug, tool.slug as tool_slug, tool.input_schema_json,
                   tool.output_schema_json, implementation.provider_tool_id, implementation.provider_version
            from integration_toolkit toolkit
            join integration_tool tool on tool.toolkit_id = toolkit.id
            join integration_tool_implementation implementation on implementation.integration_tool_id = tool.id
            where toolkit.enabled and tool.enabled and implementation.active
              and implementation.provider = 'composio'
            order by toolkit.slug, tool.slug
            """
        )
        rows = list(cursor.fetchall())
    return [row for row in rows if not toolkit_filter or row["toolkit_slug"] in toolkit_filter]


def render_types(tools: list[dict[str, Any]]) -> str:
    lines = [
        "/* eslint-disable */",
        "/** AUTO-GENERATED by scripts/generate_integration_types.py. Do not edit. */",
        "",
        "export type IntegrationToolKey =",
        *(f'  | "{tool["toolkit_slug"]}.{tool["tool_slug"]}"' for tool in tools),
        "  never;" if not tools else ";",
        "",
    ]
    names: dict[tuple[str, str], tuple[str, str]] = {}
    used_names: set[str] = set()
    for tool in tools:
        provider_prefix = f"{tool['toolkit_slug'].upper()}_"
        unprefixed_slug = tool["tool_slug"]
        if unprefixed_slug.upper().startswith(provider_prefix):
            unprefixed_slug = unprefixed_slug[len(provider_prefix):]
        base = f"{pascal_case(tool['toolkit_slug'])}{pascal_case(unprefixed_slug)}"
        candidate, suffix = base, 2
        while candidate in used_names:
            candidate, suffix = f"{base}{suffix}", suffix + 1
        used_names.add(candidate)
        input_name, output_name = f"{candidate}Input", f"{candidate}Output"
        names[(tool["toolkit_slug"], tool["tool_slug"])] = (input_name, output_name)
        input_schema = tool["input_schema_json"] or {}
        output_schema = tool["output_schema_json"] or {}
        lines.extend([f"export type {input_name} = {TypeRenderer(input_schema).render(input_schema)};", ""])
        lines.extend([f"export type {output_name} = {TypeRenderer(output_schema).render(output_schema)};", ""])

    lines.extend(["export interface IntegrationToolSchemas {"])
    for tool in tools:
        input_name, output_name = names[(tool["toolkit_slug"], tool["tool_slug"])]
        lines.extend([
            f'  "{tool["toolkit_slug"]}.{tool["tool_slug"]}": {{',
            f"    input: {input_name};",
            f"    output: {output_name};",
            "  };",
        ])
    lines.extend(["}", "", "export interface IntegrationToolImplementation {", "  provider: \"composio\";", "  providerToolId: string;", "  providerVersion: string;", "}", ""])
    lines.append("export const integrationToolImplementations = {")
    for tool in tools:
        key = f'{tool["toolkit_slug"]}.{tool["tool_slug"]}'
        lines.append(f'  "{key}": {{ provider: "composio", providerToolId: "{tool["provider_tool_id"]}", providerVersion: "{tool["provider_version"]}" }},')
    lines.extend(["} as const satisfies Record<IntegrationToolKey, IntegrationToolImplementation>;", ""])
    return "\n".join(lines)


def write_output(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as temporary:
        temporary.write(content)
        temporary_path = Path(temporary.name)
    temporary_path.replace(path)


def main() -> None:
    load_dotenv(Path(os.environ.get("INTEGRATION_SYNC_ENV_FILE", ROOT / "scripts" / ".env")))
    configure_logging()
    target, toolkit_filter = output_path(), requested_toolkits()
    LOGGER.info("Generating types: toolkit_filter=%s output=%s", ",".join(sorted(toolkit_filter)) or "all", target)
    with psycopg.connect(required("DATABASE_URL")) as connection:
        tools = fetch_tools(connection, toolkit_filter)
    write_output(target, render_types(tools))
    LOGGER.info("Generated %d input/output type pairs", len(tools))


if __name__ == "__main__":
    try:
        main()
    except (OSError, psycopg.Error, RuntimeError, ValueError) as error:
        LOGGER.exception("Integration type generation failed: %s", error)
        raise SystemExit(1) from error
