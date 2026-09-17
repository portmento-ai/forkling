import os

os.environ["SQLITE_MANAGER_API_TOKEN"] = "test-token"

from fastapi.testclient import TestClient
from bridge.main import app


def headers():
    return {"Authorization": "Bearer test-token"}


def test_executes_one_users_sqlite_query(tmp_path, monkeypatch):
    import bridge.main as manager

    monkeypatch.setattr(manager, "DATABASE_ROOT", tmp_path)
    client = TestClient(app)
    base = "/internal/sqlite/v1/apps/00000000-0000-4000-8000-000000000001/users/00000000-0000-4000-8000-000000000002"
    path = f"{base}/queries"
    assert client.post(f"{base}/database", headers=headers()).json() == {"created": True}
    assert client.post(path, headers=headers(), json={"sql": "create table tasks (id integer primary key, title text)"}).json() == {"rows": [], "rowCount": 0, "command": "CREATE", "truncated": False}
    assert client.post(path, headers=headers(), json={"sql": "insert into tasks (title) values (?)", "parameters": ["Inbox"]}).json()["rowCount"] == 1
    assert client.post(path, headers=headers(), json={"sql": "select id, title from tasks", "mode": "read"}).json()["rows"] == [{"id": 1, "title": "Inbox"}]


def test_rejects_untrusted_and_file_access_sql(tmp_path, monkeypatch):
    import bridge.main as manager

    monkeypatch.setattr(manager, "DATABASE_ROOT", tmp_path)
    client = TestClient(app)
    path = "/internal/sqlite/v1/apps/00000000-0000-4000-8000-000000000001/users/00000000-0000-4000-8000-000000000002/queries"
    assert client.post(path, json={"sql": "select 1"}).status_code == 401
    assert client.post(path, headers=headers(), json={"sql": "attach database '/tmp/outside.sqlite' as outside"}).status_code == 400


def test_read_only_multi_statement_and_schema(tmp_path, monkeypatch):
    import bridge.main as manager

    monkeypatch.setattr(manager, "DATABASE_ROOT", tmp_path)
    client = TestClient(app)
    base = "/internal/sqlite/v1/apps/00000000-0000-4000-8000-000000000001/users/00000000-0000-4000-8000-000000000002"
    assert client.post(f"{base}/queries", headers=headers(), json={"sql": "select 1", "mode": "read"}).status_code == 404
    assert client.post(f"{base}/database", headers=headers()).json() == {"created": True}
    assert client.post(f"{base}/queries", headers=headers(), json={"sql": "create table tasks (id integer primary key, done boolean)"}).status_code == 200
    response = client.post(f"{base}/queries", headers=headers(), json={"sql": "select 1 as one; explain select * from tasks;", "mode": "read"})
    assert response.status_code == 200
    assert len(response.json()["results"]) == 2
    assert client.post(f"{base}/queries", headers=headers(), json={"sql": "delete from tasks", "mode": "read"}).status_code == 400
    assert client.get(f"{base}/schema", headers=headers()).json() == [{"name": "tasks", "columns": [{"name": "id", "type": "INTEGER", "notNull": False, "primaryKey": True}, {"name": "done", "type": "boolean", "notNull": False, "primaryKey": False}]}]
