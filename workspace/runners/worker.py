"""Worker process that performs one Vite build using the Smol Machines SDK."""

import json
import logging
import sys
import time
from pathlib import Path
from typing import Any

from packages.correlation import CorrelationIdFilter, set_correlation_id

from smol import ConnectOptions, ExecOptions, Machine, MachineConfig, ResourceSpec


logger = logging.getLogger(__name__)

GUEST_WORKSPACE = "/workspace"
GUEST_PROJECT = f"{GUEST_WORKSPACE}/project"
GUEST_SOURCE_ARCHIVE = f"{GUEST_WORKSPACE}/source.tar"
GUEST_ARTIFACT = f"{GUEST_WORKSPACE}/dist.tar"


# The artifact is created inside the guest, after rejecting entries that cannot
# safely be extracted by the host workspace service.
EXPORT_ARTIFACT_SCRIPT = r'''
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const root = '/workspace/project/dist';
if (!fs.lstatSync(root).isDirectory() || fs.lstatSync(root).isSymbolicLink()) throw Error('Invalid dist');
let size = 0, files = [];
const walk = dir => {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name), st = fs.lstatSync(full);
    if (st.isSymbolicLink()) throw Error('Artifact symlink');
    if (st.isDirectory()) walk(full);
    else if (st.isFile()) {
      size += st.size; files.push(path.relative(root, full));
      if (size > Number(process.argv[1]) || files.length > Number(process.argv[2])) throw Error('Artifact quota');
    } else throw Error('Special artifact file');
  }
};
walk(root);
fs.writeFileSync('/workspace/files.list', files.join('\0') + '\0');
cp.execFileSync('tar', ['--format=ustar', '-cf', '/workspace/dist.tar', '-C', root, '--null', '--verbatim-files-from', '-T', '/workspace/files.list']);
'''


def main() -> None:
    if sys.argv[1] == "--cleanup":
        _cleanup_machine(Path(sys.argv[2]), Path(sys.argv[3]))
        return

    _run_build(
        options_file=Path(sys.argv[1]),
        source_archive=Path(sys.argv[2]),
        staging_directory=Path(sys.argv[3]),
    )


def _run_build(options_file: Path, source_archive: Path, staging_directory: Path) -> None:
    options = _read_options(options_file)
    logger.info("Creating Smol %s microVM %s", options["target"], options["name"])
    machine_create_started_at = time.monotonic()
    machine = Machine.create(_machine_config(options), ConnectOptions(target=options["target"]))
    if options["sample_latency"]:
        logger.info(
            "Smol %s microVM %s creation latency: %.3fs",
            options["target"],
            machine.name,
            time.monotonic() - machine_create_started_at,
        )
    logger.info("Created microVM %s", machine.name)
    (staging_directory / "machine.json").write_text(json.dumps({"id": machine.name}))

    microvm_build_started_at = time.monotonic()
    _execute(machine, options, ["mkdir", "-p", GUEST_PROJECT], workdir="/")
    logger.info("Uploading source snapshot (%s bytes)", source_archive.stat().st_size)
    machine.write_file(GUEST_SOURCE_ARCHIVE, source_archive.read_bytes())

    _execute(machine, options, ["tar", "-xf", GUEST_SOURCE_ARCHIVE, "-C", GUEST_PROJECT])
    _execute(
        machine,
        options,
        [
            "sh", "-c",
            "if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; "
            "else npm install --no-audit --no-fund; fi && npm run build -- --outDir dist",
        ],
        workdir=GUEST_PROJECT,
    )
    _execute(
        machine,
        options,
        ["node", "-e", EXPORT_ARTIFACT_SCRIPT, str(options["max_bytes"]), str(options["max_files"])],
    )

    artifact_size = _execute(machine, options, ["stat", "-c", "%s", GUEST_ARTIFACT], timeout=10)
    if int(artifact_size.stdout.strip()) > options["max_bytes"] + options["max_files"] * 2048 + 10240:
        raise ValueError("Artifact archive too large")

    artifact = machine.read_file(GUEST_ARTIFACT)
    if not isinstance(artifact, bytes):
        raise TypeError("SDK did not return binary file data")
    (staging_directory / "dist.tar").write_bytes(artifact)
    logger.info("Downloaded build artifact (%s bytes)", len(artifact))
    if options["sample_latency"]:
        logger.info(
            "Smol %s microVM %s build-process latency: %.3fs",
            options["target"],
            machine.name,
            time.monotonic() - microvm_build_started_at,
        )


def _machine_config(options: dict[str, Any]) -> MachineConfig:
    return MachineConfig(
        name=options["name"],
        image=options["image"],
        # Keep the guest alive while the SDK executes multiple commands.
        command=["sleep", "infinity"],
        persistent=options["target"] == "local",
        resources=ResourceSpec(
            cpus=options["cpus"],
            memory_mb=options["memory_mb"],
            storage_gb=options["storage_gb"],
            network=True,
        ),
        **({"ttl_seconds": options["timeout"] + 120} if options["target"] == "cloud" else {}),
    )


def _execute(machine: Machine, options: dict[str, Any], argv: list[str], *, workdir: str = GUEST_WORKSPACE, timeout: int | None = None):
    logger.info("Running guest command %s in %s", argv[0], workdir)
    result = machine.exec(argv, ExecOptions(workdir=workdir, timeout=timeout or options["timeout"]))
    print(result.stdout[-8000:], flush=True)
    print(result.stderr[-8000:], file=sys.stderr, flush=True)
    result.assert_success()
    return result


def _cleanup_machine(options_file: Path, machine_state_file: Path) -> None:
    options = _read_options(options_file)
    machine_id = options["name"]
    if machine_state_file.exists():
        machine_id = json.loads(machine_state_file.read_text())["id"]
    logger.info("Deleting microVM %s", machine_id)
    Machine.connect(machine_id, conn=ConnectOptions(target=options["target"])).delete()


def _read_options(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text())


if __name__ == "__main__":
    set_correlation_id(__import__("os").getenv("FORKLING_CORRELATION_ID"))
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s correlation_id=%(correlation_id)s %(name)s %(message)s")
    for handler in logging.getLogger().handlers:
        handler.addFilter(CorrelationIdFilter())
    main()
