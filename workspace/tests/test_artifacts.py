import io
import tarfile

import pytest

from workspace.services.ArtifactService import ArtifactService


def archive(entries):
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w") as tar:
        for name, kind, content in entries:
            info = tarfile.TarInfo(name)
            info.type = kind
            info.size = len(content) if kind == tarfile.REGTYPE else 0
            if kind in (tarfile.SYMTYPE, tarfile.LNKTYPE):
                info.linkname = "/etc/passwd"
            tar.addfile(info, io.BytesIO(content))
    return buffer.getvalue()


@pytest.mark.parametrize("name,kind", [("../escape", tarfile.REGTYPE), ("/etc/escape", tarfile.REGTYPE), ("link", tarfile.SYMTYPE), ("hard", tarfile.LNKTYPE), ("fifo", tarfile.FIFOTYPE)])
def test_rejects_unsafe_artifacts(tmp_path, name, kind):
    with pytest.raises(ValueError):
        ArtifactService.extract(archive([(name, kind, b"x")]), tmp_path, 100, 10)


def test_quota_and_required_index(tmp_path):
    with pytest.raises(ValueError):
        ArtifactService.extract(archive([("index.html", tarfile.REGTYPE, b"12345")]), tmp_path, 4, 10)
    with pytest.raises(ValueError):
        ArtifactService.extract(archive([("x", tarfile.REGTYPE, b"x")]), tmp_path, 100, 10)


def test_publish_and_rollback_pointer(tmp_path):
    for revision in (1, 2):
        target = tmp_path / "builds" / str(revision)
        target.mkdir(parents=True)
        ArtifactService.extract(archive([("index.html", tarfile.REGTYPE, str(revision).encode())]), target, 100, 10)
        ArtifactService.activate(tmp_path, revision)
        assert (tmp_path / "current" / "index.html").read_text() == str(revision)
    ArtifactService.activate(tmp_path, 1)
    assert ArtifactService.current(tmp_path) == 1
    assert (tmp_path / "builds" / "2" / "index.html").exists()
