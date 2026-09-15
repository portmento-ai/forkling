import io
import os
import tarfile
from pathlib import Path, PurePosixPath
from uuid import uuid4


class ArtifactService:
    @staticmethod
    def extract(data: bytes, target: Path, max_bytes: int, max_files: int):
        if len(data) > max_bytes + max_files * 2048 + 10240:
            raise ValueError("Artifact archive too large")
        total, count, seen = 0, 0, set()
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:") as archive:
            for member in archive:
                name = member.name
                parts = name.split("/")
                if not name or PurePosixPath(name).is_absolute() or any(p in ("", ".", "..") for p in parts) or "\\" in name or "\x00" in name:
                    raise ValueError("Unsafe artifact path")
                if not member.isfile() or name in seen:
                    raise ValueError("Artifact must contain unique regular files only")
                seen.add(name)
                total += member.size
                count += 1
                if total > max_bytes or count > max_files:
                    raise ValueError("Artifact quota exceeded")
                destination = target.joinpath(*parts)
                destination.parent.mkdir(parents=True, exist_ok=True)
                with archive.extractfile(member) as source, destination.open("xb") as output:
                    while chunk := source.read(1024 * 1024):
                        output.write(chunk)
                    output.flush()
                    os.fsync(output.fileno())
        if not (target / "index.html").is_file():
            raise ValueError("Build must produce dist/index.html")
        for directory, dirs, files in os.walk(target):
            os.chmod(directory, 0o755)
            for name in files:
                os.chmod(Path(directory) / name, 0o644)

    @staticmethod
    def activate(project: Path, revision: int):
        temporary = project / f".current-{uuid4()}"
        try:
            temporary.symlink_to(f"builds/{revision}", target_is_directory=True)
            os.replace(temporary, project / "current")
            fd = os.open(project, os.O_RDONLY)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)
        finally:
            temporary.unlink(missing_ok=True)

    @staticmethod
    def current(project: Path):
        pointer = project / "current"
        if not pointer.is_symlink():
            return None
        target = os.readlink(pointer)
        parts = target.split("/")
        return int(parts[1]) if len(parts) == 2 and parts[0] == "builds" and parts[1].isdigit() else None
