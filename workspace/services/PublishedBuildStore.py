import mimetypes
from pathlib import Path

import boto3
from botocore.config import Config

from workspace.services.BuildDestination import PublishedVersion


class PublishedBuildStore:
    def __init__(self, config):
        self.config = config
        self.bucket = config.published_builds_bucket
        self.prefix = config.published_builds_prefix.strip("/")
        self.client = None
        if self.bucket:
            self.client = boto3.client(
                "s3",
                config=Config(retries={"total_max_attempts": 3, "mode": "standard"}),
            )

    @property
    def enabled(self) -> bool:
        return self.client is not None

    def publish(self, app_id, revision: int, artifact: Path) -> PublishedVersion:
        for file in sorted(path for path in artifact.rglob("*") if path.is_file()):
            relative_path = file.relative_to(artifact).as_posix()
            extra_args = {"ContentType": mimetypes.guess_type(file.name)[0] or "application/octet-stream"}
            self.client.upload_file(str(file), self.bucket, self._build_key(app_id, revision, relative_path), ExtraArgs=extra_args)
        return PublishedVersion()

    def activate(self, app_id, revision: int, version: PublishedVersion | None = None) -> PublishedVersion:
        source_prefix = self._build_prefix(app_id, revision)
        current_prefix = self._current_prefix(app_id)
        source_keys = self._object_keys(source_prefix)
        if f"{source_prefix}index.html" not in source_keys:
            raise RuntimeError("Published build is missing index.html")
        current_keys = self._object_keys(current_prefix)

        # Publish assets before the entry page. A browser sees either the old page
        # or a new page whose hashed assets are already available.
        for source_key in sorted(key for key in source_keys if not key.endswith("/index.html")):
            self._copy(source_key, current_prefix + source_key.removeprefix(source_prefix))
        self._copy(f"{source_prefix}index.html", f"{current_prefix}index.html")
        for stale_key in current_keys - {current_prefix + key.removeprefix(source_prefix) for key in source_keys}:
            self.client.delete_object(Bucket=self.bucket, Key=stale_key)
        return version or PublishedVersion()

    def live_url(self, app_id, worker_name=None) -> str:
        return f"{self.config.public_base_url.rstrip('/')}/{app_id}/"

    def _object_keys(self, prefix: str) -> set[str]:
        keys = set()
        paginator = self.client.get_paginator("list_objects_v2")
        for page in paginator.paginate(Bucket=self.bucket, Prefix=prefix):
            keys.update(item["Key"] for item in page.get("Contents", []))
        return keys

    def _copy(self, source_key: str, destination_key: str) -> None:
        self.client.copy_object(
            Bucket=self.bucket,
            Key=destination_key,
            CopySource={"Bucket": self.bucket, "Key": source_key},
            MetadataDirective="COPY",
        )

    def _build_prefix(self, app_id, revision: int) -> str:
        return f"{self.prefix}/{app_id}/builds/{revision}/"

    def _build_key(self, app_id, revision: int, relative_path: str) -> str:
        return f"{self._build_prefix(app_id, revision)}{relative_path}"

    def _current_prefix(self, app_id) -> str:
        return f"{self.prefix}/{app_id}/current/"
