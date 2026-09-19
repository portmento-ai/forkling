"""Publish built app artifacts to a selectable deployment destination."""

from dataclasses import dataclass
from pathlib import Path
from typing import Protocol


@dataclass(frozen=True)
class PublishedVersion:
    worker_name: str | None = None
    version_id: str | None = None
    deployment_id: str | None = None


class BuildDestination(Protocol):
    def publish(self, app_id: str, revision: int, artifact: Path) -> PublishedVersion: ...

    def activate(self, app_id: str, revision: int, version: PublishedVersion) -> PublishedVersion: ...

    def live_url(self, app_id: str, worker_name: str | None = None) -> str: ...


class LocalBuildDestination:
    """Local filesystem publishing for development without an external destination."""

    def __init__(self, root: Path, public_base_url: str):
        self.root = root
        self.public_base_url = public_base_url.rstrip("/")

    def publish(self, app_id: str, revision: int, artifact: Path) -> PublishedVersion:
        target = self.root / app_id / "builds" / str(revision)
        if target.exists():
            raise RuntimeError("Build revision already exists")
        artifact.rename(target)
        return PublishedVersion()

    def activate(self, app_id: str, revision: int, version: PublishedVersion) -> PublishedVersion:
        from workspace.services.ArtifactService import ArtifactService

        ArtifactService.activate(self.root / app_id, revision)
        return version

    def live_url(self, app_id: str, worker_name: str | None = None) -> str:
        return f"{self.public_base_url}/{app_id}/"
