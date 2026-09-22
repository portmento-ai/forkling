#!/usr/bin/env python3
"""Run ad-hoc UAT journeys against a locally running Forkling MCP service.

This intentionally uses real configured development services and credentials.
It leaves its apps, databases, builds, and logs intact for inspection.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

import httpx


ROOT = Path(__file__).resolve().parents[2]
ENV_FILE = Path(os.environ.get("UAT_ENV_FILE", Path(__file__).with_name(".env")))
JSONRPC_VERSION = "2.0"
MCP_PROTOCOL_VERSION = "2025-11-25"


class UatFailure(RuntimeError):
    pass


def load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    for raw_line in path.read_text().splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        key, separator, value = line.partition("=")
        if not separator or not key.strip():
            raise UatFailure(f"Invalid .env entry in {path}: {raw_line!r}")
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        os.environ.setdefault(key.strip(), value)


def required(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise UatFailure(f"{name} is required; copy scripts/uat/.env.example to scripts/uat/.env.")
    return value


@dataclass(frozen=True)
class OAuthClient:
    client_id: str
    client_secret: str


def oauth_client(prefix: str) -> OAuthClient:
    return OAuthClient(
        client_id=required(f"{prefix}_CLIENT_ID"),
        client_secret=required(f"{prefix}_CLIENT_SECRET"),
    )


def token_for(client: OAuthClient) -> str:
    data = {"grant_type": "client_credentials", "scope": os.environ.get("UAT_OAUTH_SCOPE", "workspace:access")}
    for variable, parameter in (("UAT_OAUTH_AUDIENCE", "audience"), ("UAT_OAUTH_RESOURCE", "resource")):
        if value := os.environ.get(variable, "").strip():
            data[parameter] = value
    response = httpx.post(
        required("UAT_OAUTH_TOKEN_URL"),
        data=data,
        auth=(client.client_id, client.client_secret),
        timeout=30,
    )
    if response.is_error:
        raise UatFailure(f"OAuth token request failed ({response.status_code}): {response.text[-500:]}")
    payload = response.json()
    token = payload.get("access_token") if isinstance(payload, dict) else None
    if not isinstance(token, str) or not token:
        raise UatFailure("OAuth token response did not include access_token")
    return token


def response_payload(response: httpx.Response) -> dict[str, Any]:
    if response.headers.get("content-type", "").startswith("text/event-stream"):
        for line in response.text.splitlines():
            if line.startswith("data:"):
                value = json.loads(line[5:].strip())
                if isinstance(value, dict):
                    return value
        raise UatFailure("MCP event stream did not contain a JSON-RPC message")
    value = response.json()
    if not isinstance(value, dict):
        raise UatFailure("MCP response was not a JSON object")
    return value


class McpClient:
    def __init__(self, url: str, token: str, correlation_id: str) -> None:
        self.url = url
        self.request_id = 0
        self.client = httpx.Client(
            timeout=httpx.Timeout(120.0, connect=15.0),
            headers={
                "Authorization": f"Bearer {token}",
                "X-Correlation-ID": correlation_id,
                "Accept": "application/json, text/event-stream",
            },
        )

    def close(self) -> None:
        self.client.close()

    def _request(self, method: str, params: dict[str, Any] | None = None, notification: bool = False) -> dict[str, Any] | None:
        self.request_id += 1
        body: dict[str, Any] = {"jsonrpc": JSONRPC_VERSION, "method": method}
        if params is not None:
            body["params"] = params
        if not notification:
            body["id"] = self.request_id
        response = self.client.post(self.url, json=body)
        if response.is_error:
            raise UatFailure(f"MCP {method} failed ({response.status_code}): {response.text[-500:]}")
        if notification:
            return None
        payload = response_payload(response)
        if "error" in payload:
            raise UatFailure(f"MCP {method} JSON-RPC error: {payload['error']}")
        return payload

    def initialize(self) -> None:
        self._request("initialize", {
            "protocolVersion": MCP_PROTOCOL_VERSION,
            "capabilities": {},
            "clientInfo": {"name": "forkling-uat", "version": "0.1.0"},
        })
        self._request("notifications/initialized", notification=True)

    def call(self, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        response = self._request("tools/call", {"name": name, "arguments": arguments})
        assert response is not None
        result = response.get("result")
        if not isinstance(result, dict):
            raise UatFailure(f"{name} returned no result")
        if result.get("isError"):
            raise UatFailure(f"{name} failed: {tool_text(result)}")
        structured = result.get("structuredContent")
        if isinstance(structured, dict):
            return structured
        text = tool_text(result)
        try:
            parsed = json.loads(text)
        except json.JSONDecodeError as error:
            raise UatFailure(f"{name} returned non-JSON content: {text[:500]}") from error
        if not isinstance(parsed, dict):
            raise UatFailure(f"{name} returned non-object JSON")
        return parsed

    def expect_denied(self, name: str, arguments: dict[str, Any]) -> None:
        try:
            self.call(name, arguments)
        except UatFailure as error:
            if "Access denied" in str(error) or "not found" in str(error).lower():
                return
            raise
        raise UatFailure(f"{name} unexpectedly allowed the outsider identity")


def tool_text(result: dict[str, Any]) -> str:
    content = result.get("content")
    if not isinstance(content, list):
        return json.dumps(result)
    return "\n".join(str(item.get("text", "")) for item in content if isinstance(item, dict))


def check(condition: bool, message: str) -> None:
    if not condition:
        raise UatFailure(message)


def create_app(client: McpClient, run_id: str, *, collaborative: bool) -> dict[str, Any]:
    app = client.call("create_user_app", {"name": f"UAT {run_id} {'shared' if collaborative else 'personal'}", "collaborative": collaborative})
    check(isinstance(app.get("app_id"), str), "create_user_app did not return app_id")
    return app


def exercise_files(client: McpClient, app_id: str, run_id: str) -> None:
    path = "src/uat-note.txt"
    client.call("write_file", {"app_id": app_id, "path": path, "content": f"created {run_id}\n"})
    client.call("edit_file", {"app_id": app_id, "path": path, "old": "created", "new": "verified"})
    read = client.call("read_file", {"app_id": app_id, "path": path})
    check(run_id in str(read.get("content", "")) and "verified" in str(read.get("content", "")), "edited file content was not returned")
    search = client.call("search_files", {"app_id": app_id, "query": run_id})
    check(search.get("files"), "search_files did not find the UAT marker")


def exercise_database(client: McpClient, app_id: str, run_id: str) -> None:
    client.call("create_database", {"app_id": app_id})
    client.call("execute_sql", {"app_id": app_id, "query": "create table if not exists uat_records (run_id text primary key, value text not null)"})
    client.call("execute_sql", {"app_id": app_id, "query": f"insert into uat_records (run_id, value) values ('{run_id}', 'verified')"})
    result = client.call("query_database", {"app_id": app_id, "query": f"select value from uat_records where run_id = '{run_id}'"})
    check(result.get("rowCount") == 1, "database query did not return the UAT row")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--skip-build", action="store_true", help="Do not invoke the real build/publish path.")
    parser.add_argument("--skip-shared", action="store_true", help="Do not create a real collaborative database.")
    args = parser.parse_args()
    load_dotenv(ENV_FILE)
    run_id = f"uat-{datetime.now(timezone.utc):%Y%m%d%H%M%S}-{uuid4().hex[:8]}"
    correlation_id = f"{run_id}-mcp"
    owner = McpClient(required("UAT_MCP_URL"), token_for(oauth_client("UAT_OAUTH")), correlation_id)
    outsider = McpClient(required("UAT_MCP_URL"), token_for(oauth_client("UAT_OUTSIDER")), correlation_id)
    created: dict[str, str] = {}
    try:
        owner.initialize()
        outsider.initialize()
        personal = create_app(owner, run_id, collaborative=False)
        personal_id = str(personal["app_id"])
        created["personal_app_id"] = personal_id
        exercise_files(owner, personal_id, run_id)
        exercise_database(owner, personal_id, run_id)
        outsider.expect_denied("get_user_app", {"app_id": personal_id})

        providers = owner.call("search_integration_providers", {"query": os.environ.get("UAT_INTEGRATION_QUERY", "slack"), "limit": 10})
        check(providers.get("providers"), "integration search returned no enabled providers")

        if not args.skip_shared:
            shared = create_app(owner, run_id, collaborative=True)
            shared_id = str(shared["app_id"])
            created["shared_app_id"] = shared_id
            exercise_database(owner, shared_id, run_id)
            outsider.expect_denied("get_user_app", {"app_id": shared_id})

        if not args.skip_build:
            build = owner.call("build", {"app_id": personal_id, "activate": True})
            created["personal_build_id"] = str(build.get("build_id", ""))
            check(build.get("status") == "succeeded", f"build failed: {build.get('error', build)}")
            check(bool(build.get("live_url")), "activated build did not return live_url")

        print(json.dumps({"status": "passed", "run_id": run_id, "correlation_id": correlation_id, **created}, indent=2))
        return 0
    except UatFailure as error:
        print(json.dumps({"status": "failed", "run_id": run_id, "correlation_id": correlation_id, "error": str(error), **created}, indent=2), file=sys.stderr)
        return 1
    finally:
        owner.close()
        outsider.close()


if __name__ == "__main__":
    raise SystemExit(main())
