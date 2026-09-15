from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from workspace.services.FileService import FileService


@pytest.fixture
def files(tmp_path):
    return FileService(tmp_path, SimpleNamespace(max_file_bytes=100, max_source_bytes=200, max_files=3))


@pytest.mark.parametrize("path", ["../outside", "/etc/passwd", "a/../../b", "a//b", "./x", "a\\b", "x\x00y", "node_modules/x", ".git/config", "dist/index.html"])
def test_confined_paths(files, path):
    with pytest.raises(HTTPException) as error:
        files.write(path, "bad")
    assert error.value.status_code == 400


def test_symlink_rejected(files, tmp_path):
    (tmp_path / "link").symlink_to(tmp_path.parent)
    with pytest.raises(HTTPException):
        files.write("link/escape", "bad")
    with pytest.raises(HTTPException):
        files.files()


def test_edit_conflicts_and_hash(files):
    first = files.write("a.txt", "hello hello\n")
    with pytest.raises(HTTPException):
        files.edit("a.txt", "hello", "world")
    files.edit("a.txt", "hello", "world", replace_all=True, expected_sha256=first["sha256"])
    with pytest.raises(HTTPException) as error:
        files.write("a.txt", "stale", expected_sha256=first["sha256"])
    assert error.value.status_code == 409
    assert files.read("a.txt")["content"] == "world world\n"


def test_patch_is_all_or_nothing(files):
    files.write("a.txt", "one\ntwo\nthree\n")
    patch = "--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-one\n+ONE\n@@ -3 +3 @@\n-wrong\n+THREE\n"
    with pytest.raises(HTTPException):
        files.patch("a.txt", patch)
    assert files.read("a.txt")["content"] == "one\ntwo\nthree\n"
    files.patch("a.txt", patch.replace("-wrong", "-three"))
    assert files.read("a.txt")["content"] == "ONE\ntwo\nTHREE\n"


def test_patch_no_final_newline(files):
    files.write("a.txt", "old")
    files.patch("a.txt", "--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-old\n\\ No newline at end of file\n+new\n\\ No newline at end of file\n")
    assert files.read("a.txt")["content"] == "new"


def test_quotas_rename_delete_search(files):
    files.write("a.txt", "abc\nabc")
    assert files.search("abc", limit=1)["truncated"]
    files.rename("a.txt", "sub/b.txt")
    assert files.files() == [{"path": "sub/b.txt", "size": 7}]
    with pytest.raises(HTTPException) as error:
        files.write("large", "x" * 101)
    assert error.value.status_code == 413
    files.delete("sub/b.txt")
    assert files.files() == []
