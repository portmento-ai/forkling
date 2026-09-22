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
import time
import webbrowser
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable
from uuid import uuid4

import httpx


ROOT = Path(__file__).resolve().parents[2]
ENV_FILE = Path(os.environ.get("UAT_ENV_FILE", Path(__file__).with_name(".env")))
JSONRPC_VERSION = "2.0"
MCP_PROTOCOL_VERSION = "2025-11-25"
TOKEN_REFRESH_SKEW_SECONDS = 120
REPORT_VERSION = 1


class UatFailure(RuntimeError):
    pass


def uat_log(correlation_id: str, message: str) -> None:
    timestamp = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
    print(f"{timestamp} INFO correlation_id={correlation_id} uat {message}", flush=True)


def report_path() -> Path:
    return Path(os.environ.get("UAT_REPORT_FILE", ROOT / "scripts" / "uat" / "reports" / "latest.json"))


class UatReport:
    """Persist a live-readable summary of this non-idempotent UAT run."""

    def __init__(self, run_id: str, correlation_id: str) -> None:
        now = datetime.now(timezone.utc).isoformat(timespec="seconds")
        self.path = report_path()
        self.data: dict[str, Any] = {
            "version": REPORT_VERSION, "status": "running", "run_id": run_id,
            "correlation_id": correlation_id, "started_at": now, "updated_at": now,
            "finished_at": None, "cases": [], "artifacts": {}, "error": None,
        }
        self.write()

    def write(self) -> None:
        self.data["updated_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.path.with_suffix(self.path.suffix + ".tmp")
        temporary.write_text(json.dumps(self.data, indent=2) + "\n")
        temporary.chmod(0o600)
        temporary.replace(self.path)
        self.path.chmod(0o600)

    def add_artifact(self, name: str, value: str) -> None:
        self.data["artifacts"][name] = value
        self.write()

    def skip(self, case_id: str, name: str, reason: str) -> None:
        self.data["cases"].append({"id": case_id, "name": name, "status": "skipped", "reason": reason})
        self.write()

    def run(self, case_id: str, name: str, action: Callable[[], None]) -> None:
        started_at = datetime.now(timezone.utc)
        case: dict[str, Any] = {"id": case_id, "name": name, "status": "running", "started_at": started_at.isoformat(timespec="seconds")}
        self.data["cases"].append(case)
        self.write()
        try:
            action()
        except Exception as error:
            case.update({"status": "failed", "finished_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "duration_ms": round((datetime.now(timezone.utc) - started_at).total_seconds() * 1000), "error": str(error)})
            self.write()
            raise
        case.update({"status": "passed", "finished_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "duration_ms": round((datetime.now(timezone.utc) - started_at).total_seconds() * 1000)})
        self.write()

    def finish(self, status: str, error: str | None = None) -> None:
        self.data.update({"status": status, "error": error, "finished_at": datetime.now(timezone.utc).isoformat(timespec="seconds")})
        self.write()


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


def oauth_metadata() -> dict[str, Any]:
    issuer = required("UAT_OAUTH_ISSUER_URL").rstrip("/")
    response = httpx.get(f"{issuer}/.well-known/oauth-authorization-server", timeout=30)
    if response.is_error:
        raise UatFailure(f"OAuth metadata request failed ({response.status_code}): {response.text[-500:]}")
    metadata = response.json()
    if not isinstance(metadata, dict):
        raise UatFailure("OAuth metadata response was not an object")
    if not isinstance(metadata.get("device_authorization_endpoint"), str) or not isinstance(metadata.get("token_endpoint"), str):
        raise UatFailure("OAuth application does not advertise Device Authorization Grant. Enable it in Clerk's OAuth application settings.")
    return metadata


def oauth_request_data() -> dict[str, str]:
    data = {
        "client_id": required("UAT_OAUTH_CLIENT_ID"),
        "scope": os.environ.get("UAT_OAUTH_SCOPE", "openid profile email offline_access"),
    }
    if resource := os.environ.get("UAT_OAUTH_RESOURCE", os.environ.get("UAT_MCP_URL", "")).strip():
        data["resource"] = resource
    return data


def token_cache_path() -> Path:
    return Path(os.environ.get("UAT_TOKEN_CACHE_FILE", Path(__file__).with_name(".tokens.json")))


def read_token_cache() -> dict[str, dict[str, Any]]:
    path = token_cache_path()
    if not path.exists():
        return {}
    try:
        cached = json.loads(path.read_text())
    except (OSError, json.JSONDecodeError):
        return {}
    tokens = cached.get("tokens") if isinstance(cached, dict) else None
    return tokens if isinstance(tokens, dict) else {}


def write_token_cache(tokens: dict[str, dict[str, Any]]) -> None:
    path = token_cache_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps({"version": 1, "tokens": tokens}, indent=2) + "\n")
    temporary.chmod(0o600)
    temporary.replace(path)
    path.chmod(0o600)


def client_auth() -> tuple[tuple[str, str] | None, str]:
    client_id = required("UAT_OAUTH_CLIENT_ID")
    client_secret = os.environ.get("UAT_OAUTH_CLIENT_SECRET", "").strip()
    client_type = os.environ.get("UAT_OAUTH_CLIENT_TYPE", "auto").strip().lower()
    if client_type not in {"auto", "public", "confidential"}:
        raise UatFailure("UAT_OAUTH_CLIENT_TYPE must be auto, public, or confidential")
    if client_type == "confidential" and not client_secret:
        raise UatFailure("UAT_OAUTH_CLIENT_SECRET is required when UAT_OAUTH_CLIENT_TYPE=confidential")
    return ((client_id, client_secret) if client_secret and client_type != "public" else None), client_type


def device_authorization_request(endpoint: str, data: dict[str, str]) -> tuple[httpx.Response, tuple[str, str] | None]:
    """Request a device code, supporting Clerk public and confidential clients.

    A public client must not authenticate with a secret.  Developers sometimes
    retain an old secret in their local .env after changing an OAuth app to
    public, which Clerk correctly rejects as an invalid client.  In ``auto``
    mode, retry that specific case as a public client.
    """
    auth, client_type = client_auth()
    response = httpx.post(endpoint, data=data, auth=auth, timeout=30)
    if auth and client_type == "auto" and response.status_code == 401:
        try:
            is_invalid_client = response.json().get("error") == "invalid_client"
        except (ValueError, AttributeError):
            is_invalid_client = False
        if is_invalid_client:
            response = httpx.post(endpoint, data=data, timeout=30)
            auth = None
    return response, auth


def token_record(payload: dict[str, Any], previous: dict[str, Any] | None = None) -> dict[str, Any]:
    access_token = payload.get("access_token")
    if not isinstance(access_token, str):
        raise UatFailure("OAuth token response did not contain an access token")
    refresh_token = payload.get("refresh_token")
    if not isinstance(refresh_token, str) and previous:
        refresh_token = previous.get("refresh_token")
    try:
        expires_in = int(payload.get("expires_in", 0))
    except (TypeError, ValueError):
        expires_in = 0
    return {"access_token": access_token, "refresh_token": refresh_token if isinstance(refresh_token, str) else None, "expires_at": int(time.time()) + max(expires_in, 0)}


def refresh_cached_token(metadata: dict[str, Any], record: dict[str, Any]) -> dict[str, Any] | None:
    refresh_token = record.get("refresh_token")
    if not isinstance(refresh_token, str) or not refresh_token:
        return None
    data = {"client_id": required("UAT_OAUTH_CLIENT_ID"), "grant_type": "refresh_token", "refresh_token": refresh_token}
    auth, client_type = client_auth()
    response = httpx.post(str(metadata["token_endpoint"]), data=data, auth=auth, timeout=30)
    if auth and client_type == "auto" and response.status_code == 401:
        response = httpx.post(str(metadata["token_endpoint"]), data=data, timeout=30)
    if response.is_error:
        return None
    try:
        payload = response.json()
    except ValueError:
        return None
    return token_record(payload, record) if isinstance(payload, dict) else None


def authenticated_token(identity: str, before_interactive: Callable[[], None] | None = None) -> str:
    metadata = oauth_metadata()
    tokens = read_token_cache()
    cached = tokens.get(identity)
    if isinstance(cached, dict):
        access_token = cached.get("access_token")
        expires_at = cached.get("expires_at")
        if isinstance(access_token, str) and isinstance(expires_at, int) and expires_at > time.time() + TOKEN_REFRESH_SKEW_SECONDS:
            print(f"Using cached token for {identity}.")
            return access_token
        refreshed = refresh_cached_token(metadata, cached)
        if refreshed:
            tokens[identity] = refreshed
            write_token_cache(tokens)
            print(f"Refreshed cached token for {identity}.")
            return str(refreshed["access_token"])
        tokens.pop(identity, None)
        write_token_cache(tokens)
    if before_interactive:
        before_interactive()
    return interactive_token(identity, metadata, tokens)


def interactive_token(identity: str, metadata: dict[str, Any], tokens: dict[str, dict[str, Any]]) -> str:
    data = oauth_request_data()
    response, auth = device_authorization_request(str(metadata["device_authorization_endpoint"]), data)
    if response.is_error:
        raise UatFailure(
            "Device authorization request failed "
            f"({response.status_code}): {response.text[-500:]}. "
            "Check that UAT_OAUTH_CLIENT_ID belongs to this issuer, Device Authorization Grant is enabled, "
            "and all UAT_OAUTH_SCOPE values are enabled on the Clerk OAuth application, "
            "and the app is configured as public (remove the secret / set UAT_OAUTH_CLIENT_TYPE=public) "
            "or confidential (use its current client secret / set UAT_OAUTH_CLIENT_TYPE=confidential)."
        )
    device = response.json()
    if not isinstance(device, dict):
        raise UatFailure("Device authorization response was not an object")
    device_code = device.get("device_code")
    verification_url = device.get("verification_uri_complete") or device.get("verification_uri")
    if not isinstance(device_code, str) or not isinstance(verification_url, str):
        raise UatFailure("Device authorization response did not contain a device code and verification URL")
    user_code = device.get("user_code")
    print(f"\nSign in as the {identity} in the browser window now.")
    if isinstance(user_code, str):
        print(f"Verification code: {user_code}")
    print(f"Verification URL: {verification_url}")
    webbrowser.open(verification_url, new=1)

    interval = max(1, int(device.get("interval", 5)))
    deadline = time.monotonic() + int(device.get("expires_in", 600))
    token_data = {**data, "grant_type": "urn:ietf:params:oauth:grant-type:device_code", "device_code": device_code}
    while time.monotonic() < deadline:
        time.sleep(interval)
        token_response = httpx.post(str(metadata["token_endpoint"]), data=token_data, auth=auth, timeout=30)
        payload = token_response.json() if token_response.content else {}
        if token_response.is_success and isinstance(payload, dict) and isinstance(payload.get("access_token"), str):
            tokens[identity] = token_record(payload)
            write_token_cache(tokens)
            return payload["access_token"]
        error = payload.get("error") if isinstance(payload, dict) else None
        if error == "authorization_pending":
            continue
        if error == "slow_down":
            interval += 5
            continue
        detail = payload.get("error_description", error) if isinstance(payload, dict) else token_response.text[-500:]
        raise UatFailure(f"Device authorization failed: {detail}")
    raise UatFailure(f"Timed out waiting for {identity} authorization")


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
        self.correlation_id = correlation_id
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
        uat_log(self.correlation_id, "Initializing MCP client")
        self._request("initialize", {
            "protocolVersion": MCP_PROTOCOL_VERSION,
            "capabilities": {},
            "clientInfo": {"name": "forkling-uat", "version": "0.1.0"},
        })
        self._request("notifications/initialized", notification=True)
        uat_log(self.correlation_id, "MCP client initialized")

    def call(self, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
        uat_log(self.correlation_id, f"Calling MCP tool {name}")
        response = self._request("tools/call", {"name": name, "arguments": arguments})
        assert response is not None
        result = response.get("result")
        if not isinstance(result, dict):
            raise UatFailure(f"{name} returned no result")
        if result.get("isError"):
            raise UatFailure(f"{name} failed: {tool_text(result)}")
        structured = result.get("structuredContent")
        if isinstance(structured, dict):
            uat_log(self.correlation_id, f"MCP tool {name} completed")
            return structured
        text = tool_text(result)
        try:
            parsed = json.loads(text)
        except json.JSONDecodeError as error:
            raise UatFailure(f"{name} returned non-JSON content: {text[:500]}") from error
        if not isinstance(parsed, dict):
            raise UatFailure(f"{name} returned non-object JSON")
        uat_log(self.correlation_id, f"MCP tool {name} completed")
        return parsed

    def expect_denied(self, name: str, arguments: dict[str, Any]) -> None:
        try:
            self.call(name, arguments)
        except UatFailure as error:
            if "Access denied" in str(error) or "not found" in str(error).lower():
                uat_log(self.correlation_id, f"MCP tool {name} correctly denied access")
                return
            raise
        raise UatFailure(f"{name} unexpectedly allowed the access-check identity")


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
    matches = search.get("matches")
    check(
        isinstance(matches, list) and any(match.get("path") == path and run_id in str(match.get("text", "")) for match in matches if isinstance(match, dict)),
        "search_files did not find the UAT marker",
    )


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
    report = UatReport(run_id, correlation_id)
    uat_log(correlation_id, f"Starting UAT run {run_id}")
    owner: McpClient | None = None
    outsider: McpClient | None = None
    created: dict[str, str] = {}
    try:
        owner = McpClient(required("UAT_MCP_URL"), authenticated_token("primary user"), correlation_id)
        outsider = McpClient(
            required("UAT_MCP_URL"),
            authenticated_token("access-check user", lambda: input("\nSign out in the browser, then press Enter to authorize a separate account with no access to these apps. ")),
            correlation_id,
        )
        owner.initialize()
        outsider.initialize()
        personal_id = ""

        def create_personal_app() -> None:
            nonlocal personal_id
            personal = create_app(owner, run_id, collaborative=False)
            personal_id = str(personal["app_id"])
            created["personal_app_id"] = personal_id
            report.add_artifact("personal_app_id", personal_id)

        report.run("personal_app", "Create personal app", create_personal_app)
        report.run("file_lifecycle", "Create, edit, read, and search files", lambda: exercise_files(owner, personal_id, run_id))
        report.run("personal_database", "Create and query personal database", lambda: exercise_database(owner, personal_id, run_id))
        report.run("personal_access", "Deny unapproved user access to personal app", lambda: outsider.expect_denied("get_user_app", {"app_id": personal_id}))

        def search_integrations() -> None:
            providers = owner.call("search_integration_providers", {"query": os.environ.get("UAT_INTEGRATION_QUERY", "slack"), "limit": 10})
            check(providers.get("providers"), "integration search returned no enabled providers")

        report.run("integration_catalog", "Search enabled integrations", search_integrations)

        if not args.skip_shared:
            uat_log(correlation_id, "Running collaborative app journey")
            shared_id = ""

            def create_shared_app() -> None:
                nonlocal shared_id
                shared = create_app(owner, run_id, collaborative=True)
                shared_id = str(shared["app_id"])
                created["shared_app_id"] = shared_id
                report.add_artifact("shared_app_id", shared_id)

            report.run("shared_app", "Create shared app", create_shared_app)
            report.run("shared_database", "Create and query shared database", lambda: exercise_database(owner, shared_id, run_id))
            report.run("shared_access", "Deny unapproved user access to shared app", lambda: outsider.expect_denied("get_user_app", {"app_id": shared_id}))
        else:
            for case_id, name in (("shared_app", "Create shared app"), ("shared_database", "Create and query shared database"), ("shared_access", "Deny unapproved user access to shared app")):
                report.skip(case_id, name, "Skipped with --skip-shared")

        if not args.skip_build:
            uat_log(correlation_id, "Running build and publish journey")
            def build_and_publish() -> None:
                build = owner.call("build", {"app_id": personal_id, "activate": True})
                created["personal_build_id"] = str(build.get("build_id", ""))
                report.add_artifact("personal_build_id", created["personal_build_id"])
                check(build.get("status") == "succeeded", f"build failed: {build.get('error', build)}")
                check(bool(build.get("live_url")), "activated build did not return live_url")

            report.run("build_publish", "Build and publish personal app", build_and_publish)
        else:
            report.skip("build_publish", "Build and publish personal app", "Skipped with --skip-build")

        uat_log(correlation_id, "UAT run passed")
        report.finish("passed")
        print(json.dumps({"status": "passed", "run_id": run_id, "correlation_id": correlation_id, **created}, indent=2))
        return 0
    except (UatFailure, httpx.HTTPError) as error:
        uat_log(correlation_id, f"UAT run failed: {error}")
        report.finish("failed", str(error))
        print(json.dumps({"status": "failed", "run_id": run_id, "correlation_id": correlation_id, "error": str(error), **created}, indent=2), file=sys.stderr)
        return 1
    finally:
        if owner:
            owner.close()
        if outsider:
            outsider.close()


if __name__ == "__main__":
    raise SystemExit(main())
