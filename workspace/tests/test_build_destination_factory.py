from pathlib import Path
from types import SimpleNamespace

from pydantic import SecretStr

from workspace.services.BuildDestination import LocalBuildDestination
from workspace.services.BuildDestinationFactory import create_build_destination
from workspace.services.CloudflareWorkersDestination import CloudflareWorkersDestination
from workspace.services.PublishedBuildStore import PublishedBuildStore


def _config(destination: str, bucket: str | None = None):
    return SimpleNamespace(
        publish_destination=destination, published_builds_bucket=bucket, published_builds_prefix="apps",
        root=Path("/tmp/forkling"), public_base_url="https://apps.example.com",
        cloudflare_account_id="account", cloudflare_api_token=SecretStr("token"),
        cloudflare_workers_subdomain="account-name", cloudflare_worker_prefix="forkling-app",
        cloudflare_compatibility_date="2026-09-18",
    )


def test_selects_configured_destination(monkeypatch):
    assert isinstance(create_build_destination(_config("local")), LocalBuildDestination)
    assert isinstance(create_build_destination(_config("s3", "builds")), PublishedBuildStore)
    monkeypatch.setattr("workspace.services.CloudflareWorkersDestination.httpx.Client", lambda **_: object())
    assert isinstance(create_build_destination(_config("cloudflare")), CloudflareWorkersDestination)
