import hashlib
import os
import re
import stat
import tempfile
from pathlib import Path, PurePosixPath

from fastapi import HTTPException


class FileService:
    # Bundled platform files are needed by the Vite build but are not app
    # source. Keep them immutable and out of the agent's workspace view.
    _internal_roots = {"platform"}

    def __init__(self, root: Path, config):
        self.root, self.config = root, config

    def path(self, name: str) -> Path:
        if not name or "\\" in name or "\x00" in name:
            raise HTTPException(400, "Invalid relative path")
        parts = name.split("/")
        if PurePosixPath(name).is_absolute() or any(p in ("", ".", "..") for p in parts):
            raise HTTPException(400, "Invalid relative path")
        if any(p in ("node_modules", ".git", "dist", *self._internal_roots) for p in parts):
            raise HTTPException(400, "Reserved source path")
        current = self.root
        for part in parts:
            current = current / part
            if current.is_symlink():
                raise HTTPException(400, "Symlinks are forbidden")
            if current.exists() and not (current.is_file() or current.is_dir()):
                raise HTTPException(400, "Only regular files and directories are allowed")
        return current

    def files(self):
        result, total = [], 0
        for directory, dirs, files in os.walk(self.root, followlinks=False):
            for name in dirs + files:
                path = Path(directory) / name
                mode = path.lstat().st_mode
                if stat.S_ISLNK(mode) or not (stat.S_ISREG(mode) or stat.S_ISDIR(mode)):
                    raise HTTPException(400, "Unsafe entry in source")
            # The SDK is bundled under platform/ for npm's local file
            # dependency. It is deliberately not editable through workspace
            # APIs and does not count against the app's source quota.
            dirs[:] = [name for name in dirs if name not in self._internal_roots]
            for name in files:
                path = Path(directory) / name
                size = path.stat().st_size
                total += size
                result.append({"path": path.relative_to(self.root).as_posix(), "size": size})
                if len(result) > self.config.max_files or total > self.config.max_source_bytes:
                    raise HTTPException(413, "Source quota exceeded")
        return sorted(result, key=lambda x: x["path"])

    def read(self, name):
        path = self.path(name)
        if not path.is_file():
            raise HTTPException(404, "File not found")
        if path.stat().st_size > self.config.max_file_bytes:
            raise HTTPException(413, "File too large")
        data = path.read_bytes()
        try:
            content = data.decode("utf-8")
        except UnicodeDecodeError:
            raise HTTPException(415, "Only UTF-8 text files are supported")
        return {"path": name, "content": content, "sha256": hashlib.sha256(data).hexdigest()}

    def write(self, name, content, expected_sha256=None):
        path = self.path(name)
        if path.is_dir():
            raise HTTPException(409, "Path is a directory")
        data = content.encode("utf-8")
        if len(data) > self.config.max_file_bytes:
            raise HTTPException(413, "File too large")
        if expected_sha256 is not None:
            if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != expected_sha256:
                raise HTTPException(409, "File changed; read again before editing")
        files = self.files()
        old_size = path.stat().st_size if path.exists() else 0
        if sum(f["size"] for f in files) - old_size + len(data) > self.config.max_source_bytes:
            raise HTTPException(413, "Source quota exceeded")
        if not path.exists() and len(files) >= self.config.max_files:
            raise HTTPException(413, "File count quota exceeded")
        try:
            path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        except FileExistsError:
            raise HTTPException(409, "Parent path is a file")
        fd, temp = tempfile.mkstemp(dir=path.parent, prefix=".write-")
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temp, path)
        finally:
            Path(temp).unlink(missing_ok=True)
        return {"path": name, "sha256": hashlib.sha256(data).hexdigest()}

    def edit(self, name, old, new, replace_all=False, expected_sha256=None):
        if not old:
            raise HTTPException(400, "old must not be empty")
        content = self.read(name)["content"]
        count = content.count(old)
        if count == 0 or (count > 1 and not replace_all):
            raise HTTPException(409, "Expected a unique match; use replace_all for multiple matches")
        return self.write(name, content.replace(old, new, -1 if replace_all else 1), expected_sha256)

    def patch(self, name, patch, expected_sha256=None):
        original = self.read(name)["content"].splitlines(keepends=True)
        lines = patch.splitlines(keepends=True)
        if len(lines) < 3 or lines[0].rstrip("\r\n") != f"--- a/{name}" or lines[1].rstrip("\r\n") != f"+++ b/{name}":
            raise HTTPException(400, "Expected a single-file unified diff with matching a/ and b/ paths")
        # Convert the standard no-final-newline marker before comparing hunks.
        normalized = []
        for line in lines[2:]:
            if line.rstrip("\r\n") == "\\ No newline at end of file":
                if not normalized or normalized[-1][0] not in " +-":
                    raise HTTPException(400, "Invalid newline marker")
                normalized[-1] = normalized[-1].removesuffix("\n")
            else:
                normalized.append(line)
        output, cursor, i = [], 0, 0
        if not normalized:
            raise HTTPException(400, "Patch has no hunks")
        while i < len(normalized):
            match = re.fullmatch(r"@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@[^\n]*\n?", normalized[i])
            if not match:
                raise HTTPException(400, "Invalid unified diff hunk")
            start, old_count, new_start, new_count = (int(match[1]), int(match[2] or 1), int(match[3]), int(match[4] or 1))
            offset = start - 1 if old_count else start
            if offset < cursor or offset > len(original):
                raise HTTPException(409, "Patch hunk is out of range")
            output.extend(original[cursor:offset])
            if (new_start - 1 if new_count else new_start) != len(output):
                raise HTTPException(400, "Inconsistent new hunk position")
            cursor, removed, added = offset, 0, 0
            i += 1
            while i < len(normalized) and not normalized[i].startswith("@@"):
                line = normalized[i]
                if not line or line[0] not in " +-":
                    raise HTTPException(400, "Invalid diff line")
                if line[0] in " -":
                    if cursor >= len(original) or original[cursor] != line[1:]:
                        raise HTTPException(409, "Patch context does not match")
                    cursor += 1
                    removed += 1
                if line[0] in " +":
                    output.append(line[1:])
                    added += 1
                i += 1
            if (removed, added) != (old_count, new_count):
                raise HTTPException(400, "Incorrect hunk counts")
        output.extend(original[cursor:])
        return self.write(name, "".join(output), expected_sha256)

    def rename(self, name, destination):
        source, target = self.path(name), self.path(destination)
        if not source.is_file():
            raise HTTPException(404, "File not found")
        if target.exists():
            raise HTTPException(409, "Destination already exists")
        try:
            target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        except FileExistsError:
            raise HTTPException(409, "Parent path is a file")
        os.rename(source, target)
        return {"path": destination}

    def delete(self, name):
        path = self.path(name)
        if not path.is_file():
            raise HTTPException(404, "File not found")
        path.unlink()
        return {"deleted": name}

    def search(self, query, limit=100):
        if not query:
            raise HTTPException(400, "Query must not be empty")
        matches = []
        for entry in self.files():
            try:
                content = self.read(entry["path"])["content"]
            except HTTPException as exc:
                if exc.status_code in (413, 415):
                    continue
                raise
            for number, line in enumerate(content.splitlines(), 1):
                if query in line:
                    if len(matches) == limit:
                        return {"matches": matches, "truncated": True}
                    matches.append({"path": entry["path"], "line": number, "text": line[:2000]})
        return {"matches": matches, "truncated": False}
