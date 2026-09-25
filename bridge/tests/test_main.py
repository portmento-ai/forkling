import os

os.environ["BRIDGE_API_TOKEN"] = "test-token"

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


def test_provisions_neon_project_for_collaborative_app(monkeypatch):
    import bridge.main as manager

    captured = {}

    def neon_request(method, path, **kwargs):
        captured.update({"method": method, "path": path, **kwargs})
        return {"project": {"id": "rapid-river-123"}, "connection_uris": [{"connection_uri": "postgresql://user:secret@ep.example.neon.tech/neondb"}]}

    monkeypatch.setattr(manager, "neon_request", neon_request)
    response = TestClient(app).post("/internal/postgres/v1/apps/00000000-0000-4000-8000-000000000001/database", headers=headers())
    assert response.status_code == 200
    assert response.json() == {"projectId": "rapid-river-123", "connectionUri": "postgresql://user:secret@ep.example.neon.tech/neondb"}
    assert captured["method"] == "POST"
    assert captured["path"] == "/projects"


def test_reads_postgres_schema_from_bridge_query(monkeypatch):
    import bridge.main as manager

    monkeypatch.setattr(manager, "postgres_query", lambda request: manager.StatementResult(
        rows=[
            {"table_name": "cards", "column_name": "id", "data_type": "text", "is_nullable": "NO", "primary_key": True},
            {"table_name": "cards", "column_name": "title", "data_type": "text", "is_nullable": "NO", "primary_key": False},
        ],
        rowCount=2,
        command="SELECT",
    ))
    response = TestClient(app).post("/internal/postgres/v1/schema", headers=headers(), json={"connectionUri": "postgresql://user:secret@ep.example.neon.tech/neondb"})
    assert response.status_code == 200
    assert response.json() == [{"name": "cards", "columns": [
        {"name": "id", "type": "text", "notNull": True, "primaryKey": True},
        {"name": "title", "type": "text", "notNull": True, "primaryKey": False},
    ]}]


def test_user_token_query_resolves_app_access_in_bridge(tmp_path, monkeypatch):
    import bridge.main as manager

    app_id = "00000000-0000-4000-8000-000000000001"
    user_id = "00000000-0000-4000-8000-000000000002"
    monkeypatch.setattr(manager, "DATABASE_ROOT", tmp_path)
    monkeypatch.setattr(manager, "authorized_app", lambda requested_app, subject: manager.AppDatabaseContext(
        dialect="sqlite", user_id=user_id, owned=True
    ))
    app.dependency_overrides[manager.authenticated_subject] = lambda: "clerk-user-sub"
    try:
        client = TestClient(app)
        internal = f"/internal/sqlite/v1/apps/{app_id}/users/{user_id}"
        assert client.post(f"{internal}/database", headers=headers()).status_code == 200
        response = client.post(
            f"/internal/postgres/v1/apps/{app_id}/queries",
            json={"sql": "select 1 as one", "parameters": [], "mode": "read"},
        )
        assert response.status_code == 200
        assert response.json()["rows"] == [{"one": 1}]
    finally:
        app.dependency_overrides.clear()


def test_user_token_schema_reports_preview_authority(monkeypatch):
    import bridge.main as manager

    monkeypatch.setattr(manager, "authorized_app", lambda requested_app, subject: manager.AppDatabaseContext(
        dialect="postgres",
        user_id="00000000-0000-4000-8000-000000000002",
        owned=False,
        connection_uri="postgresql://user:secret@ep.example.neon.tech/neondb",
    ))
    monkeypatch.setattr(manager, "postgres_schema", lambda uri: [])
    app.dependency_overrides[manager.authenticated_subject] = lambda: "clerk-user-sub"
    try:
        response = TestClient(app).get("/internal/postgres/v1/apps/00000000-0000-4000-8000-000000000001/schema")
        assert response.status_code == 200
        assert response.json() == {"tables": [], "dialect": "postgres", "canPreviewRows": False}
    finally:
        app.dependency_overrides.clear()
