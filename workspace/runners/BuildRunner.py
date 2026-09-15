from pathlib import Path
from typing import Protocol


class BuildRunner(Protocol):
    def run(self, source_archive: Path, staging_directory: Path) -> tuple[bytes, str]: ...
