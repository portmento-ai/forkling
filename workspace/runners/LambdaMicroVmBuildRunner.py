import logging
import time
from pathlib import Path
from uuid import uuid4

import boto3
import httpx
from botocore.config import Config

from packages.correlation import correlation_headers


logger = logging.getLogger(__name__)


class LambdaMicroVmBuildRunner:
    """
    Build in an ephemeral AWS Lambda MicroVM.

    The workspace host exchanges source and artifact data through short-lived S3
    URLs. The MicroVM receives no AWS execution role, so project code cannot use
    the host's AWS credentials.
    """

    def __init__(self, config, microvm_client=None, s3_client=None):
        self.config = config
        client_config = Config(
            connect_timeout=10,
            read_timeout=config.build_timeout + 90,
            retries={"mode": "adaptive", "total_max_attempts": 3},
        )
        self.microvms = microvm_client or boto3.client(
            "lambda-microvms",
            region_name=config.lambda_microvm_region,
            config=client_config,
        )
        self.s3 = s3_client or boto3.client(
            "s3",
            region_name=config.lambda_microvm_region,
            config=client_config,
        )

    def run(self, source_archive: Path, staging_directory: Path) -> tuple[bytes, str]:
        job_id = str(uuid4())
        source_key = f"lambda-microvm-builds/{job_id}/source.tar"
        artifact_key = f"lambda-microvm-builds/{job_id}/dist.tar"
        microvm_id = None
        logs = ""

        try:
            self.s3.upload_file(str(source_archive), self.config.lambda_microvm_artifact_bucket, source_key)
            source_url, artifact_url = self._presigned_urls(source_key, artifact_key)
            launched = self.microvms.run_microvm(
                imageIdentifier=self.config.lambda_microvm_image_arn,
                ingressNetworkConnectors=[self._connector("ALL_INGRESS")],
                egressNetworkConnectors=[self._connector("INTERNET_EGRESS")],
                maximumDurationInSeconds=min(self.config.build_timeout + 120, 28800),
                idlePolicy={
                    "autoResumeEnabled": False,
                    "maxIdleDurationSeconds": 60,
                    "suspendedDurationSeconds": 0,
                },
            )
            microvm_id = launched["microvmId"]
            endpoint = launched["endpoint"]
            logger.info("Lambda MicroVM %s launched for build job %s", microvm_id, job_id)
            self._wait_until_running(microvm_id)
            token = self._auth_token(microvm_id)
            logs = self._submit_build(endpoint, token, source_url, artifact_url)
            artifact_path = staging_directory / "lambda-dist.tar"
            self.s3.download_file(self.config.lambda_microvm_artifact_bucket, artifact_key, str(artifact_path))
            artifact = artifact_path.read_bytes()
            logger.info("Lambda MicroVM %s returned a %s-byte artifact", microvm_id, len(artifact))
            return artifact, logs
        finally:
            self._cleanup(microvm_id, source_key, artifact_key)

    def _presigned_urls(self, source_key: str, artifact_key: str) -> tuple[str, str]:
        expires_in = max(900, self.config.build_timeout + 300)
        source_url = self.s3.generate_presigned_url(
            "get_object",
            Params={"Bucket": self.config.lambda_microvm_artifact_bucket, "Key": source_key},
            ExpiresIn=expires_in,
        )
        artifact_url = self.s3.generate_presigned_url(
            "put_object",
            Params={"Bucket": self.config.lambda_microvm_artifact_bucket, "Key": artifact_key},
            ExpiresIn=expires_in,
        )
        return source_url, artifact_url

    def _wait_until_running(self, microvm_id: str) -> None:
        deadline = time.monotonic() + min(self.config.build_timeout, 120)
        while time.monotonic() < deadline:
            state = self.microvms.get_microvm(microvmIdentifier=microvm_id).get("state")
            if state == "RUNNING":
                return
            if state in {"FAILED", "TERMINATED"}:
                raise RuntimeError(f"Lambda MicroVM {microvm_id} entered {state}")
            time.sleep(1)
        raise RuntimeError(f"Lambda MicroVM {microvm_id} did not start within 120 seconds")

    def _auth_token(self, microvm_id: str) -> str:
        response = self.microvms.create_microvm_auth_token(
            microvmIdentifier=microvm_id,
            expirationInMinutes=max(1, min(60, (self.config.build_timeout + 299) // 300)),
            allowedPorts=[{"port": self.config.lambda_microvm_port}],
        )
        return response["authToken"]["X-aws-proxy-auth"]

    def _submit_build(self, endpoint: str, token: str, source_url: str, artifact_url: str) -> str:
        url = endpoint if endpoint.startswith("https://") else f"https://{endpoint}"
        timeout = httpx.Timeout(connect=15, read=self.config.build_timeout + 60, write=30, pool=15)
        with httpx.Client(timeout=timeout) as client:
            response = client.post(
                f"{url.rstrip('/')}/build",
                headers=correlation_headers({
                    "X-aws-proxy-auth": token,
                    "X-aws-proxy-port": str(self.config.lambda_microvm_port),
                }),
                json={
                    "sourceUrl": source_url,
                    "artifactUrl": artifact_url,
                    "maxSourceBytes": self.config.max_source_bytes,
                    "maxArtifactBytes": self.config.max_dist_bytes,
                    "maxFiles": self.config.max_files,
                    "timeoutSeconds": self.config.build_timeout,
                },
            )
        if response.is_error:
            raise RuntimeError(f"Lambda MicroVM build server error ({response.status_code}): {response.text[-8000:]}")
        payload = response.json()
        if not payload.get("succeeded"):
            raise RuntimeError(f"Lambda MicroVM build failed: {payload.get('logs', '')[-8000:]}")
        return str(payload.get("logs", ""))[-16000:]

    def _cleanup(self, microvm_id: str | None, source_key: str, artifact_key: str) -> None:
        if microvm_id:
            try:
                self.microvms.terminate_microvm(microvmIdentifier=microvm_id)
                logger.info("Lambda MicroVM %s terminated", microvm_id)
            except Exception as error:
                logger.warning("Lambda MicroVM %s cleanup failed: %s", microvm_id, error)
        try:
            self.s3.delete_objects(
                Bucket=self.config.lambda_microvm_artifact_bucket,
                Delete={"Objects": [{"Key": source_key}, {"Key": artifact_key}], "Quiet": True},
            )
        except Exception as error:
            logger.warning("Lambda MicroVM build artifact cleanup failed: %s", error)

    def _connector(self, connector: str) -> str:
        return (
            f"arn:aws:lambda:{self.config.lambda_microvm_region}:aws:network-connector:"
            f"aws-network-connector:{connector}"
        )
