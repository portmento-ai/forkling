import json
from types import SimpleNamespace

import httpx
from pydantic import SecretStr

from workspace.services.CloudflareWorkersDestination import CloudflareWorkersDestination


def _config():
    return SimpleNamespace(
        cloudflare_account_id="account-1", cloudflare_api_token=SecretStr("token"),
        cloudflare_workers_subdomain="example-account", cloudflare_worker_prefix="forkling-app",
        cloudflare_compatibility_date="2026-09-18",
    )


def _response(request: httpx.Request) -> httpx.Response:
    path = request.url.path
    if request.url.host == "forkling-app-app-1.example-account.workers.dev":
        return httpx.Response(200, text="<main>Forkling</main>")
    if request.method == "GET" and path.endswith("/workers/forkling-app-app-1"):
        return httpx.Response(404, json={"success": False})
    if request.method == "POST" and path.endswith("/workers"):
        return httpx.Response(200, json={"success": True, "result": {"id": "worker-id"}})
    if path.endswith("/assets-upload-session"):
        body = json.loads(request.content)
        digest = next(iter(body["manifest"].values()))["hash"]
        assert "/index.html" in body["manifest"]
        return httpx.Response(200, json={"success": True, "result": {"jwt": "upload-jwt", "buckets": [[digest]]}})
    if path.endswith("/assets/upload"):
        assert request.headers["authorization"] == "Bearer upload-jwt"
        assert request.headers["content-type"].startswith("multipart/form-data;")
        return httpx.Response(200, json={"success": True, "result": {"jwt": "complete-jwt"}})
    if path.endswith("/workers/worker-id/versions"):
        body = json.loads(request.content)
        assert body["assets"] == {"jwt": "complete-jwt"}
        assert body["modules"][0]["name"] == "forkling-assets.mjs"
        return httpx.Response(200, json={"success": True, "result": {"id": "version-id"}})
    if path.endswith("/deployments"):
        body = json.loads(request.content)
        assert body["versions"] == [{"version_id": "version-id", "percentage": 100}]
        return httpx.Response(200, json={"success": True, "result": {"id": "deployment-id"}})
    raise AssertionError(f"Unexpected request: {request.method} {request.url}")


def test_uploads_worker_version_and_promotes_it(tmp_path):
    artifact = tmp_path / "artifact"
    artifact.mkdir()
    (artifact / "index.html").write_text("<main>Forkling</main>")
    (artifact / "app.js").write_text("console.log('Forkling')")
    destination = CloudflareWorkersDestination(_config(), httpx.Client(transport=httpx.MockTransport(_response)))

    version = destination.publish("app-1", 7, artifact)
    deployed = destination.activate("app-1", 7, version)

    assert version.worker_name == "forkling-app-app-1"
    assert version.version_id == "version-id"
    assert deployed.deployment_id == "deployment-id"
    assert destination.live_url("app-1", version.worker_name) == "https://forkling-app-app-1.example-account.workers.dev/"


def test_cloudflare_error_includes_endpoint_and_request_id():
    response = httpx.Response(
        403,
        headers={"cf-ray": "abc123"},
        json={"success": False, "errors": [{"message": "Authentication error"}]},
    )
    try:
        CloudflareWorkersDestination._raise(response, "GET", "/accounts/account/workers/workers/example")
    except RuntimeError as error:
        assert "GET /accounts/account/workers/workers/example" in str(error)
        assert "request_id=abc123" in str(error)
    else:
        raise AssertionError("expected Cloudflare request to fail")


def test_activation_waits_until_public_worker_is_reachable():
    attempts = 0

    def response(request: httpx.Request) -> httpx.Response:
        nonlocal attempts
        if request.url.path.endswith("/deployments"):
            return httpx.Response(200, json={"success": True, "result": {"id": "deployment-id"}})
        if request.url.host == "forkling-app-app-1.example-account.workers.dev":
            attempts += 1
            if attempts == 1:
                raise httpx.ConnectError("not propagated", request=request)
            return httpx.Response(200, text="ready")
        raise AssertionError(f"Unexpected request: {request.method} {request.url}")

    destination = CloudflareWorkersDestination(_config(), httpx.Client(transport=httpx.MockTransport(response)))
    destination.readiness_initial_delay_seconds = 0

    deployed = destination.activate(
        "app-1",
        7,
        SimpleNamespace(worker_name="forkling-app-app-1", version_id="version-id"),
    )

    assert deployed.deployment_id == "deployment-id"
    assert attempts == 2
