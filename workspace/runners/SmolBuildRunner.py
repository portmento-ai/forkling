"""Host-side supervision for a build executed through the Smol SDK."""

import json
import logging
import os
import random
import subprocess
import sys
import time
from pathlib import Path
from uuid import uuid4

from packages.correlation import current_correlation_id


logger = logging.getLogger(__name__)
LATENCY_SAMPLE_RATE = 0.25


def should_sample_latency() -> bool:
    return random.random() < LATENCY_SAMPLE_RATE


class SmolBuildRunner:
    """Run the blocking Smol SDK work out-of-process with a host timeout."""

    def __init__(self, config):
        self.config = config

    def run(self, source_archive: Path, staging_directory: Path) -> tuple[bytes, str]:
        machine_name = f"build-{uuid4()}"
        sample_latency = should_sample_latency()
        started_at = time.monotonic()
        options_file = staging_directory / "runner.json"
        machine_state_file = staging_directory / "machine.json"
        worker_log_file = staging_directory / "runner.log"
        options_file.write_text(json.dumps(self._options(machine_name, sample_latency)))
        logger.info("Using Smol %s for microVM %s", self.config.smol_target, machine_name)

        try:
            self._run_worker(source_archive, staging_directory, options_file, worker_log_file)
            logs = worker_log_file.read_text(errors="replace")[-16000:]
            artifact = (staging_directory / "dist.tar").read_bytes()
            logger.info("MicroVM %s completed; retrieved %s-byte artifact", machine_name, len(artifact))
            return artifact, logs
        except subprocess.TimeoutExpired:
            logger.error("MicroVM %s exceeded host timeout of %s seconds", machine_name, self.config.build_timeout)
            raise RuntimeError(f"Build exceeded {self.config.build_timeout} seconds") from None
        finally:
            # This is outside the SDK worker. If the worker is killed while blocked in
            # the SDK, this process can still delete the VM using its saved machine ID.
            self._cleanup_machine(machine_name, options_file, machine_state_file)
            if sample_latency:
                logger.info(
                    "Smol %s build %s total latency: %.3fs",
                    self.config.smol_target,
                    machine_name,
                    time.monotonic() - started_at,
                )

    def _options(self, machine_name: str, sample_latency: bool) -> dict[str, object]:
        return {
            "name": machine_name,
            "target": self.config.smol_target,
            "image": self.config.build_image,
            "cpus": self.config.build_cpus,
            "memory_mb": self.config.build_memory_mb,
            "storage_gb": self.config.build_storage_gb,
            "timeout": self.config.build_timeout,
            "max_bytes": self.config.max_dist_bytes,
            "max_files": self.config.max_files,
            "sample_latency": sample_latency,
        }

    def _run_worker(
        self,
        source_archive: Path,
        staging_directory: Path,
        options_file: Path,
        worker_log_file: Path,
    ) -> None:
        worker_module_command = [sys.executable, "-m", "workspace.runners.worker"]
        logger.info("Starting microVM build worker for %s", options_file.stem)

        with worker_log_file.open("wb") as log:
            result = subprocess.run(
                worker_module_command + [str(options_file), str(source_archive), str(staging_directory)],
                stdout=log,
                stderr=log,
                env=self._worker_environment(),
                timeout=self.config.build_timeout,
                start_new_session=True,
                check=False,
            )

        if result.returncode:
            logs = worker_log_file.read_text(errors="replace")[-16000:]
            logger.error("MicroVM build worker exited with status %s:\n%s", result.returncode, logs)
            raise RuntimeError(f"VM build failed: {logs}")

    def _cleanup_machine(self, machine_name: str, options_file: Path, machine_state_file: Path) -> None:
        if not machine_state_file.exists() and self.config.smol_target != "local":
            return

        logger.info("Cleaning up microVM %s", machine_name)
        cleanup_command = [sys.executable, "-m", "workspace.runners.worker", "--cleanup"]
        try:
            cleanup = subprocess.run(
                cleanup_command + [str(options_file), str(machine_state_file)],
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                timeout=30,
                check=False,
                env=self._worker_environment(),
            )
        except subprocess.TimeoutExpired:
            logger.error("MicroVM %s cleanup exceeded 30 seconds", machine_name)
            return
        if cleanup.returncode:
            # Cleanup must never hide the actual build failure. The build's
            # artifact/result has already been handled by this point.
            output = (cleanup.stdout or "").strip()[-8000:]
            logger.error(
                "MicroVM %s cleanup failed with status %s%s",
                machine_name,
                cleanup.returncode,
                f":\n{output}" if output else "",
            )
            return
        logger.info("MicroVM %s cleaned up", machine_name)

    def _worker_environment(self) -> dict[str, str]:
        """Pass cloud credentials only to the short-lived SDK worker."""
        environment = os.environ.copy()
        if correlation_id := current_correlation_id():
            environment["FORKLING_CORRELATION_ID"] = correlation_id
        if self.config.smol_target == "cloud":
            environment["SMOL_CLOUD_TOKEN"] = self.config.smol_cloud_token.get_secret_value()
            if self.config.smol_cloud_url:
                environment["SMOL_CLOUD_URL"] = self.config.smol_cloud_url
        return environment
