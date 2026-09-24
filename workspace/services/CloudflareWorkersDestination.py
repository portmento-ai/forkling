"""Cloudflare Workers direct-upload destination for static Vite artifacts."""

import base64
import hashlib
import mimetypes
import logging
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx

from workspace.services.BuildDestination import PublishedVersion


logger = logging.getLogger(__name__)


class CloudflareWorkersError(RuntimeError):
    pass


@dataclass(frozen=True)
class _Asset:
    path: str
    hash: str
    size: int
    content: bytes
    content_type: str


class CloudflareWorkersDestination:
    """Uploads a build as a Worker version, then promotes it on activation."""

    api_base_url = "https://api.cloudflare.com/client/v4"
    readiness_timeout_seconds = 30.0
    readiness_initial_delay_seconds = 0.25
    readiness_max_delay_seconds = 2.0
    worker_module_name = "forkling-assets.mjs"
    worker_module = """export default {
  async fetch(request, env) {
    const response = await env.ASSETS.fetch(request);
    const headers = new Headers(response.headers);
    headers.set(\"Access-Control-Allow-Origin\", \"*\");
    if (headers.get(\"content-type\")?.startsWith(\"text/html\")) {
      headers.set(\"Cache-Control\", \"no-store\");
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
};
"""

    def __init__(self, config, client: httpx.Client | None = None):
        self.account_id = config.cloudflare_account_id
        self.api_token = config.cloudflare_api_token.get_secret_value()
        self.subdomain = config.cloudflare_workers_subdomain
        self.worker_prefix = config.cloudflare_worker_prefix
        self.compatibility_date = config.cloudflare_compatibility_date
        self.client = client or httpx.Client(timeout=httpx.Timeout(60.0, connect=10.0))

    def publish(self, app_id: str, revision: int, artifact: Path) -> PublishedVersion:
        worker_name = self._worker_name(app_id)
        logger.info("Cloudflare publish starting: app=%s revision=%s worker=%s", app_id, revision, worker_name)
        worker_id = self._ensure_worker(worker_name)
        assets = self._assets(artifact)
        logger.info("Cloudflare upload session: worker=%s assets=%s", worker_name, len(assets))
        upload_jwt, buckets = self._upload_session(worker_name, assets)
        completion_jwt = upload_jwt if not buckets else self._upload_assets(upload_jwt, buckets, assets)
        version_id = self._create_version(worker_id, completion_jwt, app_id, revision)
        logger.info("Cloudflare version created: worker=%s version=%s", worker_name, version_id)
        return PublishedVersion(worker_name=worker_name, version_id=version_id)

    def activate(self, app_id: str, revision: int, version: PublishedVersion) -> PublishedVersion:
        if not version.worker_name or not version.version_id:
            raise CloudflareWorkersError("Cloudflare Worker version metadata is missing")
        logger.info("Cloudflare activation starting: worker=%s version=%s", version.worker_name, version.version_id)
        result = self._request(
            "POST",
            f"/accounts/{self.account_id}/workers/scripts/{version.worker_name}/deployments",
            json={
                "strategy": "percentage",
                "versions": [{"version_id": version.version_id, "percentage": 100}],
            },
        )
        deployment_id = result.get("id")
        if not isinstance(deployment_id, str) or not deployment_id:
            raise CloudflareWorkersError("Cloudflare did not return a deployment ID")
        logger.info("Cloudflare version activated: worker=%s deployment=%s", version.worker_name, deployment_id)
        self._wait_until_ready(self.live_url(app_id, version.worker_name))
        return PublishedVersion(version.worker_name, version.version_id, deployment_id)

    def live_url(self, app_id: str, worker_name: str | None = None) -> str:
        return f"https://{worker_name or self._worker_name(app_id)}.{self.subdomain}.workers.dev/"

    def _worker_name(self, app_id: str) -> str:
        return f"{self.worker_prefix}-{app_id}"

    def _wait_until_ready(self, live_url: str) -> None:
        deadline = time.monotonic() + self.readiness_timeout_seconds
        delay = self.readiness_initial_delay_seconds
        last_result = "not reachable"

        while True:
            try:
                response = self.client.get(live_url, headers={"Cache-Control": "no-cache"})
                if response.is_success:
                    logger.info("Cloudflare Worker ready: url=%s status=%s", live_url, response.status_code)
                    return
                last_result = f"HTTP {response.status_code}"
            except httpx.HTTPError as error:
                last_result = type(error).__name__

            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise CloudflareWorkersError(
                    f"Cloudflare Worker did not become reachable within "
                    f"{self.readiness_timeout_seconds:g}s ({last_result})"
                )

            time.sleep(min(delay, remaining))
            delay = min(delay * 2, self.readiness_max_delay_seconds)

    def _ensure_worker(self, worker_name: str) -> str:
        path = f"/accounts/{self.account_id}/workers/workers/{worker_name}"
        response = self.client.get(self.api_base_url + path, headers=self._headers())
        logger.info("Cloudflare request: GET %s status=%s request_id=%s", path, response.status_code, self._request_id(response))
        if response.status_code == 404:
            result = self._request(
                "POST",
                f"/accounts/{self.account_id}/workers/workers",
                json={"name": worker_name, "subdomain": {"enabled": True}},
            )
        elif response.is_success:
            result = self._result(response)
        else:
            self._raise(response, "GET", path)
        worker_id = result.get("id")
        if not isinstance(worker_id, str) or not worker_id:
            raise CloudflareWorkersError("Cloudflare did not return a Worker ID")
        return worker_id

    def _assets(self, artifact: Path) -> dict[str, _Asset]:
        assets: dict[str, _Asset] = {}
        for file in sorted(path for path in artifact.rglob("*") if path.is_file()):
            content = file.read_bytes()
            relative = file.relative_to(artifact).as_posix()
            extension = file.suffix.removeprefix(".")
            digest = hashlib.sha256(base64.b64encode(content) + extension.encode()).hexdigest()[:32]
            if digest in assets:
                raise CloudflareWorkersError("Cloudflare asset hash collision")
            assets[digest] = _Asset(
                path=f"/{relative}", hash=digest, size=len(content), content=content,
                content_type=mimetypes.guess_type(file.name)[0] or "application/octet-stream",
            )
        if "/index.html" not in {asset.path for asset in assets.values()}:
            raise CloudflareWorkersError("Build artifact is missing index.html")
        return assets

    def _upload_session(self, worker_name: str, assets: dict[str, _Asset]) -> tuple[str, list[list[str]]]:
        manifest = {asset.path: {"hash": asset.hash, "size": asset.size} for asset in assets.values()}
        result = self._request(
            "POST",
            f"/accounts/{self.account_id}/workers/scripts/{worker_name}/assets-upload-session",
            json={"manifest": manifest},
        )
        jwt, buckets = result.get("jwt"), result.get("buckets")
        if not isinstance(jwt, str) or not isinstance(buckets, list):
            raise CloudflareWorkersError("Cloudflare returned an invalid asset upload session")
        if not all(isinstance(bucket, list) and all(isinstance(digest, str) for digest in bucket) for bucket in buckets):
            raise CloudflareWorkersError("Cloudflare returned invalid asset upload buckets")
        return jwt, buckets

    def _upload_assets(self, upload_jwt: str, buckets: list[list[str]], assets: dict[str, _Asset]) -> str:
        completion_jwt: str | None = None
        for bucket in buckets:
            bucket_assets = {digest: assets[digest] for digest in bucket if digest in assets}
            if len(bucket_assets) != len(bucket):
                raise CloudflareWorkersError("Cloudflare requested an unknown asset hash")
            files = {
                digest: (None, base64.b64encode(asset.content).decode(), asset.content_type)
                for digest, asset in bucket_assets.items()
            }
            result = self._multipart_request(
                "POST", f"/accounts/{self.account_id}/workers/assets/upload?base64=true",
                headers={"Authorization": f"Bearer {upload_jwt}"}, files=files,
            )
            jwt = result.get("jwt")
            if isinstance(jwt, str):
                completion_jwt = jwt
        if not completion_jwt:
            raise CloudflareWorkersError("Cloudflare did not return an asset upload completion token")
        return completion_jwt

    def _create_version(self, worker_id: str, completion_jwt: str, app_id: str, revision: int) -> str:
        result = self._request(
            "POST",
            f"/accounts/{self.account_id}/workers/workers/{worker_id}/versions",
            json={
                "main_module": self.worker_module_name,
                "compatibility_date": self.compatibility_date,
                "annotations": {
                    "workers/tag": f"forkling-{app_id}-{revision}",
                    "workers/message": f"Forkling app {app_id} revision {revision}",
                },
                "bindings": [{"type": "assets", "name": "ASSETS"}],
                "assets": {"jwt": completion_jwt},
                "modules": [{
                    "name": self.worker_module_name,
                    "content_type": "application/javascript+module",
                    "content_base64": base64.b64encode(self.worker_module.encode()).decode(),
                }],
            },
        )
        version_id = result.get("id")
        if not isinstance(version_id, str) or not version_id:
            raise CloudflareWorkersError("Cloudflare did not return a Worker version ID")
        return version_id

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.api_token}"}

    def _request(self, method: str, path: str, *, json: Any, headers: dict[str, str] | None = None) -> dict[str, Any]:
        try:
            response = self.client.request(method, self.api_base_url + path, headers=headers or self._headers(), json=json)
        except httpx.HTTPError as error:
            logger.error("Cloudflare request failed: %s %s error=%s", method, path, error)
            raise CloudflareWorkersError(f"Cloudflare API request failed: {method} {path}: {error}") from error
        logger.info("Cloudflare request: %s %s status=%s request_id=%s", method, path, response.status_code, self._request_id(response))
        if not response.is_success:
            self._raise(response, method, path)
        return self._result(response)

    def _multipart_request(self, method: str, path: str, *, headers: dict[str, str], files: dict[str, tuple[None, str, str]]) -> dict[str, Any]:
        try:
            response = self.client.request(method, self.api_base_url + path, headers=headers, files=files)
        except httpx.HTTPError as error:
            logger.error("Cloudflare request failed: %s %s error=%s", method, path, error)
            raise CloudflareWorkersError(f"Cloudflare API request failed: {method} {path}: {error}") from error
        logger.info("Cloudflare request: %s %s status=%s request_id=%s", method, path, response.status_code, self._request_id(response))
        if not response.is_success:
            self._raise(response, method, path)
        return self._result(response)

    @staticmethod
    def _result(response: httpx.Response) -> dict[str, Any]:
        try:
            payload = response.json()
        except ValueError as error:
            raise CloudflareWorkersError("Cloudflare returned an invalid response") from error
        if not isinstance(payload, dict) or payload.get("success") is not True or not isinstance(payload.get("result"), dict):
            raise CloudflareWorkersError("Cloudflare returned an unsuccessful response")
        return payload["result"]

    @staticmethod
    def _request_id(response: httpx.Response) -> str:
        return response.headers.get("cf-ray") or response.headers.get("x-request-id") or "none"

    @classmethod
    def _raise(cls, response: httpx.Response, method: str = "GET", path: str = "") -> None:
        try:
            payload = response.json()
            errors = payload.get("errors") if isinstance(payload, dict) else None
            message = errors[0].get("message") if isinstance(errors, list) and errors and isinstance(errors[0], dict) else None
        except ValueError:
            message = None
        request_id = cls._request_id(response)
        raise CloudflareWorkersError(
            f"Cloudflare API request failed ({response.status_code}): {method} {path}: "
            f"{message or 'unknown error'} (request_id={request_id})"
        )
