import io
import os
import tarfile
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from workspace.config import settings
from workspace.api.main import app, get_service
from workspace.services.WorkspaceService import WorkspaceService


@pytest.fixture
def client(tmp_path, monkeypatch):
    url = os.environ.get("WORKSPACE_TEST_DATABASE_URL")
    if not url:
        pytest.skip("Set WORKSPACE_TEST_DATABASE_URL to a disposable PostgreSQL database")
    engine = create_engine(url)
    from pathlib import Path
    with engine.connect() as connection:
        for migration in sorted(Path("workspace/database/migrations").glob("migration_*.sql")):
            connection.exec_driver_sql(migration.read_text())
            connection.commit()
        connection.execute(text('truncate capability_grant, integration_connection, app_user_instance, app_version, builds, app, "user" restart identity cascade'))
        connection.commit()
    import importlib
    decorator = importlib.import_module("workspace.decorators.transactional")
    monkeypatch.setattr(decorator, "SessionLocal", sessionmaker(engine, expire_on_commit=False))
    config = settings.model_copy(update={"root": tmp_path})
    service = WorkspaceService(config, None)
    app.dependency_overrides[get_service] = lambda: service
    with TestClient(app) as http:
        http.headers.update({"Authorization": f"Bearer {settings.api_token.get_secret_value()}", "X-User-ID": str(uuid4())})
        assert http.put("/users/me", json={"email": "owner@example.com", "name": "Owner"}).status_code == 200
        yield http, service
    app.dependency_overrides.clear()
    engine.dispose()


def successful_build(snapshot, staging):
    with tarfile.open(snapshot) as source:
        assert "package.json" in source.getnames()
        assert "src/main.js" in source.getnames()
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w") as archive:
        info = tarfile.TarInfo("index.html")
        info.size = 5
        archive.addfile(info, io.BytesIO(b"hello"))
    return buffer.getvalue(), "build passed"


def test_all_endpoints_and_failed_build_preserves_live(client):
    from types import SimpleNamespace
    http, service = client
    service.runner = SimpleNamespace(run=successful_build)
    app_id = str(uuid4())
    base = f"/apps/{app_id}"
    assert http.put(base, json={"name": "Test app"}).status_code == 200
    assert http.put(base, json={"name": "Test app"}).status_code == 200
    assert http.get(base).json()["current_revision"] is None
    assert http.get(base).json()["live_url"] is None
    assert http.get(base).json()["name"] == "Test app"
    from workspace.models import AppUserInstance, CapabilityGrant, UserApp
    from sqlalchemy import select, func
    import importlib
    sessions = importlib.import_module("workspace.decorators.transactional").SessionLocal
    with sessions() as db:
        app_row = db.scalar(select(UserApp))
        instances = list(db.scalars(select(AppUserInstance)))
        assert len(instances) == 1
        assert instances[0].app_id == app_row.id
        assert instances[0].user_id == app_row.owner
        assert db.scalar(select(func.count()).select_from(CapabilityGrant)) == 0
    assert len(http.get(base + "/files").json()["files"]) == 5
    assert http.put(base + "/file", json={"path": "a.txt", "content": "old\n"}).status_code == 200
    assert http.get(base + "/file", params={"path": "a.txt"}).json()["content"] == "old\n"
    assert http.post(base + "/files/read", json={"paths": ["a.txt"]}).status_code == 200
    assert http.get(base + "/files/search", params={"query": "old"}).json()["matches"][0]["path"] == "a.txt"
    assert http.post(base + "/file/edit", json={"path": "a.txt", "old": "old", "new": "new"}).status_code == 200
    assert http.post(base + "/file/patch", json={"path": "a.txt", "patch": "--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-new\n+patched\n"}).status_code == 200
    assert http.post(base + "/file/rename", json={"path": "a.txt", "destination": "b.txt"}).status_code == 200
    assert http.delete(base + "/file", params={"path": "b.txt"}).status_code == 200
    built = http.post(base + "/builds").json()
    assert built["status"] == "succeeded", built
    assert built["activated"] is True
    assert built["live_url"] == f"{settings.public_base_url.rstrip('/')}/{app_id}/"
    first_version = http.get(base).json()["current_version"]
    assert first_version is not None
    assert http.get("/builds/" + built["build_id"]).json()["source_sha256"] == built["source_sha256"]
    assert http.get(base).json()["current_revision"] == 1
    second = http.post(base + "/builds", json={"activate": False}).json()
    assert second["revision"] == 2
    assert http.get(base).json()["current_revision"] == 1
    assert http.post(base + "/activate", json={"revision": 2}).json()["current_revision"] == 2
    assert http.post(base + "/activate", json={"revision": 1}).json()["current_revision"] == 1
    assert http.get(base).json()["current_version"] == first_version

    def fail(snapshot, staging):
        raise RuntimeError("npm failed")

    service.runner = SimpleNamespace(run=fail)
    failed = http.post(base + "/builds").json()
    assert failed["status"] == "failed"
    assert failed["revision"] == 3
    assert http.get(base).json()["current_revision"] == 1
    assert http.post(base + "/activate", json={"revision": 3}).status_code == 409


def test_auth_tenant_isolation_and_path_escape(client):
    http, _ = client
    app_id = str(uuid4())
    base = f"/apps/{app_id}"
    assert http.put(base, json={"name": "Test app"}).status_code == 200
    assert http.put(base + "/file", json={"path": "../escape", "content": "bad"}).status_code == 400
    assert http.get(base, headers={"Authorization": "Bearer wrong"}).status_code == 401
    other = {"X-User-ID": str(uuid4())}
    assert http.put("/users/me", headers=other, json={"email": "other@example.com", "name": "Other"}).status_code == 200
    assert http.get(base, headers=other).status_code == 404
    assert http.put(base, headers=other, json={"name": "Other app"}).status_code == 404
    assert http.put(base + "/file", headers=other, json={"path": "x", "content": "bad"}).status_code == 404


def test_bridge_integration_state_machine(client):
    http, _ = client
    app_id = str(uuid4())
    assert http.put(f"/apps/{app_id}", json={"name": "Integration app"}).status_code == 200

    require_url = f"/bridge/apps/{app_id}/integrations/require"
    assert http.post(require_url, json={"provider": "notion"}).json()["status"] == "connection_required"

    from sqlalchemy import select
    from workspace.models import IntegrationConnection, User, UserApp
    import importlib
    sessions = importlib.import_module("workspace.decorators.transactional").SessionLocal
    with sessions() as db:
        owner = db.scalar(select(User).where(User.uuid == http.headers["X-User-ID"]))
        app_row = db.scalar(select(UserApp).where(UserApp.uuid == app_id))
        assert owner and app_row
        connection = IntegrationConnection(
            name="My Notion",
            user_id=owner.id,
            provider="notion",
            pipedream_account_id="pd-account-123",
        )
        db.add(connection)
        db.flush()
        connection_id = str(connection.uuid)
        db.commit()

    pending = http.post(require_url, json={"provider": "notion"}).json()
    assert pending["status"] == "permission_required"
    assert pending["connections"] == [{
        "connection_id": connection_id,
        "name": "My Notion",
        "provider": "notion",
    }]
    granted = http.post(
        f"/bridge/apps/{app_id}/integrations/notion/grants",
        json={"connection_id": connection_id},
    )
    assert granted.json()["status"] == "ready"
    assert http.post(require_url, json={"provider": "notion"}).json()["status"] == "ready"


def test_body_limit():
    with TestClient(app) as http:
        response = http.put(f"/apps/{uuid4()}/file", content=b"x" * (8 * 1024 * 1024 + 1))
    assert response.status_code == 413
