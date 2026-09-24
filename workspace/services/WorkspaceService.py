import hashlib
import json
import logging
import os
import re
import shutil
import tarfile
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import func, or_, select, text
from sqlalchemy.orm import Session, aliased

from workspace.decorators.transactional import transactional
from workspace.models.Build import Build
from workspace.models.UserApp import UserApp
from workspace.models.User import User
from workspace.models.AppUserInstance import AppUserInstance
from workspace.models.AppVersion import AppVersion
from workspace.repositories.BuildRepository import BuildRepository
from workspace.repositories.UserAppRepository import UserAppRepository
from workspace.services.ArtifactService import ArtifactService
from workspace.services.FileService import FileService
from workspace.services.BridgeDatabaseService import BridgeDatabaseService, BridgeDatabaseError
from workspace.services.BuildDestination import PublishedVersion
from workspace.services.BuildDestinationFactory import create_build_destination
from packages.correlation import ensure_correlation_id


logger = logging.getLogger(__name__)


class WorkspaceService:
    def __init__(self, config, runner):
        self.config, self.runner = config, runner
        self.root = config.root.resolve()
        self.root.mkdir(parents=True, exist_ok=True, mode=0o711)
        self.private = self.root / ".staging"
        self.private.mkdir(exist_ok=True, mode=0o700)
        os.chmod(self.private, 0o700)
        self.build_destination = create_build_destination(config)
        self.sdk_source = Path(__file__).resolve().parents[2] / "packages" / "sdk"
        self.bridge_database = BridgeDatabaseService(config)

    def _path(self, app_id):
        path = self.root / str(UUID(str(app_id)))
        if path.is_symlink():
            raise HTTPException(400, "Unsafe user_app directory")
        return path

    def _app_json(self, user_app, db):
        current_version = db.get(AppVersion, user_app.current_version) if user_app.current_version else None
        current_revision = current_version.revision if current_version else None
        return {"app_id": str(user_app.uuid), "created_at": user_app.created_at, "name": user_app.name,
                "owner": str(db.get(User, user_app.owner).uuid),
                "current_version": str(current_version.uuid) if current_version else None,
                "current_revision": current_revision,
                "database_mode": user_app.database_mode,
                "database_dialect": "postgres" if user_app.database_mode == "collaborative" else "sqlite",
                "cloudflare_worker_name": user_app.cloudflare_worker_name,
                "live_url": user_app.live_url}

    def _live_url(self, app_id, worker_name=None) -> str:
        return self.build_destination.live_url(str(app_id), worker_name)

    @staticmethod
    def _build_json(build, app_id):
        return {"build_id": str(build.uuid), "app_id": str(app_id), "revision": build.revision,
                "status": build.status, "source_sha256": build.source_sha256,
                "logs": build.logs, "error": build.error,
                "created_at": build.created_at, "finished_at": build.finished_at}

    @transactional
    def create_user_app(self, user_id, app_id, name, collaborative=False, auth_sub=None, db_session: Session = None):
        name = name.strip()
        if not name:
            raise HTTPException(422, "App name must not be blank")
        owner = db_session.scalar(select(User).where(User.uuid == user_id))
        if owner is None:
            if auth_sub:
                conflicting_user = db_session.scalar(select(User.uuid).where(User.auth_sub == auth_sub))
                if conflicting_user is not None:
                    raise HTTPException(409, "Authentication subject is linked to a different user UUID; repair the identity mapping")
            owner = User(uuid=user_id, auth_sub=auth_sub, email=f"{user_id}@internal", name="API user")
            db_session.add(owner)
            db_session.flush()
        elif auth_sub and owner.auth_sub != auth_sub:
            if owner.auth_sub:
                raise HTTPException(409, "User authentication subject does not match")
            owner.auth_sub = auth_sub
        # Serialize creation even before there is a user_app row to lock.
        key = int.from_bytes(hashlib.sha256(str(app_id).encode()).digest()[:8], signed=True)
        db_session.execute(text("select pg_advisory_xact_lock(:key)"), {"key": key})
        existing = db_session.scalar(select(UserApp).where(UserApp.uuid == app_id))
        if existing:
            return self._app_json(existing, db_session)
        path = self._path(app_id)
        if path.exists():
            raise HTTPException(409, "App directory exists without metadata; operator recovery required")
        neon_project_id = neon_connection_uri = None
        if collaborative:
            try:
                neon_project_id, neon_connection_uri = self.bridge_database.provision_postgres(app_id)
            except BridgeDatabaseError as error:
                raise HTTPException(503, str(error)) from error
        try:
            path.mkdir(mode=0o711)
            (path / "source").mkdir(mode=0o700)
            (path / "builds").mkdir(mode=0o755)
            files = FileService(path / "source", self.config)
            self._install_sdk(path / "source")
            files.write("package.json", json.dumps({"name": f"app-{app_id}", "private": True,
                    "version": "0.0.0", "type": "module",
                    "scripts": {"dev": "vite", "build": "vite build", "preview": "vite preview"},
                    "dependencies": {"@forkling/sdk": "file:./platform/sdk"},
                    "devDependencies": {"vite": "^7.0.0"}}, indent=2) + "\n")
            files.write("AGENTS.md", """# Forkling app instructions

This is a generated Vite app running inside the Forkling sandbox.

`platform/sdk` is Forkling's bundled local SDK. It is visible so you can
inspect it if needed, but do not edit, move, or delete it. Import it only as
`@forkling/sdk`.

## Database mode

At app creation, explain the data choice to the user and select it with the
`collaborative` option. Use a **personal** app (`collaborative: false`) when
each user needs their own private data, such as an alert tracker or personal
todo list. Use a **collaborative** app (`collaborative: true`) when people work
in the same app and need shared data alongside their own private data, such as
a kanban board or family planner. This choice determines the app database:
personal apps use SQLite; collaborative apps use PostgreSQL.

Use the generated `src/database.ts` helper rather than creating Kysely during
module import. Its `getDb()` function waits for Forkling's trusted iframe
Bridge. Do not select a database dialect or pass database IDs or credentials.
Forkling selects the correct dialect.

```js
import { getDb } from "./database.ts";

const db = await getDb();
```

Only create a database when the app needs persistent data. Use
`create_database` first, then use `query_database` for SELECT/EXPLAIN and
`create_migration` for every schema change. Use `execute_sql` only for data
writes. Both migration creation and data writes regenerate `src/database.ts`,
the typed Kysely helper. Never hand-edit that generated file or bypass its
types with casts. Use
`pull_database_schema` only when you need to regenerate it separately.

## Integrations

Use `@forkling/sdk` for third-party integrations. Do not call provider APIs,
Forkling backend APIs, or OAuth flows directly.

```js
import { integrations } from "@forkling/sdk";

const result = await integrations.execute("slack", "sendMessage", {
  channel: "C123",
  text: "Hello from Forkling",
});
```

The Promise stays pending while Forkling obtains account connection or user
approval outside the iframe. Show ordinary component loading UI while awaiting
it. Handle the final result or thrown error; never retry OAuth or permission
flows from this app.

Before using an integration, use the MCP `search_integration_providers` tool,
then you can search available actions with `get_integration_tools`. Call
`get_integration_tool` for the selected action's description and schemas.
Use its returned action slug and input schema exactly.

Never include app IDs, user IDs, access tokens, provider credentials, database
credentials, or Composio identifiers in SDK calls.
""")
            files.write("index.html", '<!doctype html>\n<html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>New app</title></head><body><div id="app"></div><script type="module" src="/src/main.js"></script></body></html>\n')
        # Builds are served below /<app_id>/, so asset URLs must be relative
        # instead of Vite's default absolute /assets/... URLs.
            files.write("vite.config.js", 'import { defineConfig } from "vite";\n\nexport default defineConfig({ base: "./" });\n')
            files.write("src/main.js", 'import "./style.css";\ndocument.querySelector("#app").textContent = "Hello, world!";\n')
            files.write("src/style.css", 'body { font-family: system-ui, sans-serif; margin: 3rem; }\n')
            user_app = UserApp(
                uuid=app_id, owner=owner.id, name=name,
                database_mode="collaborative" if collaborative else "personal",
                neon_project_id=neon_project_id, neon_connection_uri=neon_connection_uri,
            )
            db_session.add(user_app)
            db_session.flush()
            db_session.add(AppUserInstance(app_id=user_app.id, user_id=owner.id))
            return self._app_json(user_app, db_session)
        except Exception:
            if path.exists():
                shutil.rmtree(path)
            if neon_project_id:
                self.bridge_database.delete_postgres(neon_project_id)
            raise

    def fork_user_app(self, user_id, source_app_id, fork_app_id, auth_sub=None, name=None):
        """Copy the project, run its canonical migrations, then deploy a new Worker."""
        source = self.get_user_app(user_id, source_app_id)
        fork_name = (name or f"{source['name']} (fork)").strip()
        if not fork_name:
            raise HTTPException(422, "App name must not be blank")
        self._create_fork_job(user_id, source_app_id, fork_app_id, fork_name)
        try:
            created = self.create_user_app(user_id, fork_app_id, fork_name, source["database_mode"] == "collaborative", auth_sub)
            self._record_fork_parent(user_id, source_app_id, fork_app_id)
            source_path, target_path = self._path(source_app_id) / "source", self._path(fork_app_id) / "source"
            FileService(source_path, self.config).files()
            shutil.rmtree(target_path)
            shutil.copytree(source_path, target_path, copy_function=shutil.copy2)
            self._apply_fork_migrations(user_id, fork_app_id)
            build = self.build(user_id, fork_app_id, activate=True)
            if build["status"] != "succeeded":
                raise HTTPException(503, "Fork build failed")
            self._finish_fork_job(user_id, fork_app_id, "ready")
            return {**created, "live_url": build["live_url"]}
        except Exception as error:
            detail = error.detail if isinstance(error, HTTPException) and isinstance(error.detail, str) else "Fork creation failed"
            self._finish_fork_job(user_id, fork_app_id, "failed", detail[:500])
            raise

    @transactional
    def _create_fork_job(self, user_id, source_app_id, fork_app_id, name, db_session: Session = None):
        source = UserAppRepository(user_id, db_session).safe_get_by_uuid(source_app_id)
        owner = db_session.scalar(select(User).where(User.uuid == user_id))
        if owner is None:
            raise HTTPException(404, "User not found")
        db_session.execute(text("""
            insert into app_fork_job (target_app_uuid, source_app_id, owner_user_id, name)
            values (:target_app_uuid, :source_app_id, :owner_user_id, :name)
        """), {"target_app_uuid": fork_app_id, "source_app_id": source.id, "owner_user_id": owner.id, "name": name})

    @transactional
    def _finish_fork_job(self, user_id, fork_app_id, status, error=None, db_session: Session = None):
        updated = db_session.execute(text("""
            update app_fork_job job
            set status = :status, error = :error, updated_at = now()
            from "user" owner
            where job.owner_user_id = owner.id
              and owner.uuid = :user_id
              and job.target_app_uuid = :target_app_uuid
        """), {"status": status, "error": error, "user_id": user_id, "target_app_uuid": fork_app_id})
        if updated.rowcount != 1:
            raise HTTPException(404, "Fork job not found")

    @transactional
    def _record_fork_parent(self, user_id, source_app_id, fork_app_id, db_session: Session = None):
        source = UserAppRepository(user_id, db_session).safe_get_by_uuid(source_app_id)
        target = UserAppRepository(user_id, db_session).safe_get_by_uuid(fork_app_id)
        target.forked_from_app_id = source.id

    @transactional
    def _apply_fork_migrations(self, user_id, app_id, db_session: Session = None):
        """Apply project-owned migrations to a newly provisioned database only."""
        target = UserAppRepository(user_id, db_session).safe_get_by_uuid(app_id)
        migrations = self._project_migrations(app_id)
        try:
            if target.database_mode == "collaborative":
                if not target.neon_connection_uri:
                    raise HTTPException(503, "Collaborative database is not provisioned")
            else:
                self.bridge_database.create_sqlite_database(app_id, user_id)
            for filename, sql in migrations:
                self._apply_migration(target, user_id, filename, sql)
        except BridgeDatabaseError as error:
            raise HTTPException(503, str(error)) from error

    def _apply_migration(self, app, user_id, filename: str, sql: str) -> None:
        escaped_filename = filename.replace("'", "''")
        migration_sql = (
            "create table if not exists forkling_schema_migrations "
            "(filename text primary key, applied_at timestamp not null default current_timestamp);\n"
            f"{sql.rstrip()}\n"
            f"insert into forkling_schema_migrations (filename) values ('{escaped_filename}');"
        )
        if app.database_mode == "collaborative":
            self.bridge_database.apply_postgres_migration(app.neon_connection_uri, migration_sql)
        else:
            self.bridge_database.apply_sqlite_migration(app.uuid, user_id, migration_sql)

    @transactional
    def create_migration(self, user_id, app_id, name: str, sql: str, db_session: Session = None):
        app = UserAppRepository(user_id, db_session).lock_by_uuid(app_id)
        slug = re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")
        if not slug:
            raise HTTPException(422, "Migration name must contain letters or numbers")
        migrations = self._project_migrations(app_id)
        number = max((int(filename[:3]) for filename, _ in migrations), default=0) + 1
        filename = f"{number:03d}_{slug}.sql"
        source = self._path(app_id) / "source"
        files = FileService(source, self.config)
        path = f"forkling/migrations/{filename}"
        files.write(path, sql)
        try:
            if app.database_mode == "personal":
                self.bridge_database.create_sqlite_database(app_id, user_id)
            self._apply_migration(app, user_id, filename, sql)
        except BridgeDatabaseError as error:
            files.delete(path)
            raise HTTPException(503, str(error)) from error
        return {"filename": filename, "path": path}

    def _project_migrations(self, app_id) -> list[tuple[str, str]]:
        directory = self._path(app_id) / "source" / "forkling" / "migrations"
        if not directory.exists():
            return []
        if directory.is_symlink() or not directory.is_dir():
            raise HTTPException(400, "Invalid project migrations directory")
        migrations = []
        for path in directory.iterdir():
            if path.is_symlink() or not path.is_file():
                raise HTTPException(400, "Invalid project migration")
            if not re.fullmatch(r"\d{3}_[a-z0-9][a-z0-9_]*\.sql", path.name):
                raise HTTPException(422, "Migration files must be named 001_description.sql")
            try:
                migrations.append((path.name, path.read_text(encoding="utf-8")))
            except UnicodeDecodeError as error:
                raise HTTPException(422, f"Migration {path.name} must be UTF-8") from error
        return sorted(migrations)

    @transactional
    def list_user_apps(self, user_id, db_session: Session = None):
        member_user = aliased(User)
        apps = db_session.scalars(
            select(UserApp)
            .join(User, User.id == UserApp.owner)
            .where(or_(
                User.uuid == user_id,
                select(AppUserInstance.id)
                .join(member_user, AppUserInstance.user_id == member_user.id)
                .where(AppUserInstance.app_id == UserApp.id, member_user.uuid == user_id)
                .exists(),
            ))
            .distinct()
            .order_by(UserApp.created_at.desc(), UserApp.id.desc())
        ).all()
        return [self._app_json(user_app, db_session) for user_app in apps]

    def _install_sdk(self, source: Path) -> None:
        """Copy the built local SDK so the app can install its file dependency."""
        if not (self.sdk_source / "package.json").is_file() or not (self.sdk_source / "dist").is_dir():
            raise HTTPException(503, "Forkling SDK artifact is unavailable")
        platform = source / "platform"
        destination = platform / "sdk"
        if (platform.exists() and (platform.is_symlink() or not platform.is_dir())) or (
            destination.exists() and (destination.is_symlink() or not destination.is_dir())
        ):
            raise HTTPException(400, "Invalid bundled SDK directory")
        destination.mkdir(parents=True, exist_ok=True, mode=0o700)
        shutil.copy2(self.sdk_source / "package.json", destination / "package.json")
        shutil.copytree(self.sdk_source / "dist", destination / "dist", dirs_exist_ok=True)

    @staticmethod
    def _snapshot_sdk(archive, source: Path) -> None:
        sdk = source / "platform" / "sdk"
        if sdk.is_symlink() or not sdk.is_dir():
            raise HTTPException(400, "Invalid bundled SDK directory")
        for path in sdk.rglob("*"):
            if path.is_symlink() or not path.is_file():
                if path.is_dir() and not path.is_symlink():
                    continue
                raise HTTPException(400, "Invalid bundled SDK file")
            info = archive.gettarinfo(str(path), arcname=path.relative_to(source).as_posix())
            info.uid = info.gid = info.mtime = 0
            info.uname = info.gname = ""
            info.mode = 0o644
            with path.open("rb") as stream:
                archive.addfile(info, stream)

    @transactional
    def get_user_app(self, user_id, app_id, db_session: Session = None):
        user_app = UserAppRepository(user_id, db_session).safe_get_by_uuid(app_id)
        if user_app.database_mode == "collaborative" and not user_app.neon_connection_uri:
            try:
                user_app.neon_project_id, user_app.neon_connection_uri = self.bridge_database.provision_postgres(user_app.uuid)
            except BridgeDatabaseError as error:
                raise HTTPException(503, str(error)) from error
        return self._app_json(user_app, db_session)

    @transactional
    def file_operation(self, user_id, app_id, operation, db_session: Session = None, **kwargs):
        UserAppRepository(user_id, db_session).lock_by_uuid(app_id)
        source = self._path(app_id) / "source"
        if source.is_symlink() or not source.is_dir():
            raise HTTPException(409, "Invalid source directory")
        files = FileService(source, self.config)
        if operation == "read_many":
            paths = kwargs["paths"]
            if len(paths) > self.config.max_batch_files:
                raise HTTPException(413, "Too many files")
            results, size = [], 0
            for path in paths:
                result = files.read(path)
                size += len(result["content"].encode())
                if size > self.config.max_source_bytes:
                    raise HTTPException(413, "Batch response too large")
                results.append(result)
            return {"files": results}
        operations = {"list": files.files, "read": files.read, "write": files.write,
                      "edit": files.edit, "patch": files.patch, "rename": files.rename,
                      "delete": files.delete, "search": files.search}
        return operations[operation](**kwargs)

    @transactional
    def reserve_build(self, user_id, app_id, staging, db_session: Session = None):
        user_app = UserAppRepository(user_id, db_session).lock_by_uuid(app_id)
        db_session.execute(text("select pg_advisory_xact_lock(782346192)"))
        active_count = db_session.scalar(select(func.count()).select_from(Build).where(Build.status == "running"))
        if active_count >= self.config.max_concurrent_builds:
            raise HTTPException(429, "Build capacity reached; retry later")
        running = db_session.scalar(select(Build).where(Build.app_id == user_app.id, Build.status == "running"))
        if running:
            raise HTTPException(409, "App already has a running build")
        source = self._path(app_id) / "source"
        if source.is_symlink() or not source.is_dir():
            raise HTTPException(409, "Invalid source directory")
        # Existing apps were created with older SDK artifacts. Refresh the local
        # file dependency immediately before each snapshot so imports added by
        # generated code always resolve in the microVM.
        self._install_sdk(source)
        files = FileService(source, self.config)
        snapshot = staging / "source.tar"
        with tarfile.open(snapshot, "w", format=tarfile.USTAR_FORMAT) as archive:
            for entry in files.files():
                path = files.path(entry["path"])
                info = archive.gettarinfo(str(path), arcname=entry["path"])
                info.uid = info.gid = info.mtime = 0
                info.uname = info.gname = ""
                info.mode = 0o644
                with path.open("rb") as stream:
                    archive.addfile(info, stream)
            self._snapshot_sdk(archive, source)
        with snapshot.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        build = Build(user_id=user_id, app_id=user_app.id, revision=user_app.next_revision,
                      source_sha256=digest)
        user_app.next_revision += 1
        db_session.add(build)
        db_session.flush()
        return self._build_json(build, app_id)

    def build(self, user_id, app_id, activate=True):
        with tempfile.TemporaryDirectory(dir=self.private, prefix="build-") as directory:
            staging = Path(directory)
            reserved = self.reserve_build(user_id, app_id, staging)
            build_id = UUID(reserved["build_id"])
            logger.info(
                "Build %s reserved for app %s (revision %s, activate=%s)",
                build_id, app_id, reserved["revision"], activate,
            )
            try:
                logger.info("Build %s starting microVM runner", build_id)
                data, logs = self.runner.run(staging / "source.tar", staging)
                logger.info("Build %s received artifact (%s bytes)", build_id, len(data))
                artifact = staging / "artifact"
                artifact.mkdir()
                ArtifactService.extract(data, artifact, self.config.max_dist_bytes, self.config.max_files)
                result = self.finish_build(user_id, app_id, build_id, artifact, logs)
                logger.info("Build %s stored revision %s", build_id, result["revision"])
            except Exception as exc:
                error = f"{str(exc)[-15800:]} (correlation_id: {ensure_correlation_id()})"
                logger.error("Build %s failed (%s): %s", build_id, type(exc).__name__, error)
                return self.fail_build(user_id, app_id, build_id, error)
            if activate:
                logger.info("Build %s activating revision %s", build_id, result["revision"])
                activation = self.activate_build(user_id, app_id, result["revision"])
            else:
                logger.info("Build %s activation skipped: activate=False; revision %s is ready for activation", build_id, result["revision"])
            logger.info("Build %s completed (activated=%s)", build_id, activate)
            return {**result, "activated": activate, "live_url": activation["live_url"] if activate else None}

    @transactional
    def finish_build(self, user_id, app_id, build_id, artifact, logs, db_session: Session = None):
        user_app = UserAppRepository(user_id, db_session).lock_by_uuid(app_id)
        build = BuildRepository(user_id, db_session).safe_get_by_uuid(build_id)
        publication = self.build_destination.publish(str(app_id), build.revision, artifact)
        if publication.worker_name:
            user_app.cloudflare_worker_name = publication.worker_name
        build.status, build.logs, build.finished_at = "succeeded", logs[-16000:], datetime.now(timezone.utc)
        db_session.add(AppVersion(
            app_id=build.app_id,
            build_id=build.id,
            revision=build.revision,
            cloudflare_version_id=publication.version_id,
        ))
        return self._build_json(build, app_id)

    @transactional
    def fail_build(self, user_id, app_id, build_id, error, db_session: Session = None):
        build = BuildRepository(user_id, db_session).safe_get_by_uuid(build_id)
        build.status, build.error, build.finished_at = "failed", error, datetime.now(timezone.utc)
        return self._build_json(build, app_id)

    @transactional
    def get_build(self, user_id, build_id, db_session: Session = None):
        build = BuildRepository(user_id, db_session).safe_get_by_uuid(build_id)
        user_app = db_session.get(UserApp, build.app_id)
        return self._build_json(build, user_app.uuid)

    @transactional
    def activate_build(self, user_id, app_id, revision, db_session: Session = None):
        user_app = UserAppRepository(user_id, db_session).lock_by_uuid(app_id)
        build = BuildRepository(user_id, db_session).get_revision(user_app.id, revision)
        if build.status != "succeeded":
            raise HTTPException(409, "Build is not publishable")
        version = db_session.scalar(select(AppVersion).where(AppVersion.build_id == build.id))
        if version is None:
            raise HTTPException(409, "Build has no app version")
        publication = self.build_destination.activate(
            str(app_id),
            revision,
            PublishedVersion(
                worker_name=user_app.cloudflare_worker_name,
                version_id=version.cloudflare_version_id,
                deployment_id=version.cloudflare_deployment_id,
            ),
        )
        version.cloudflare_deployment_id = publication.deployment_id
        version.cloudflare_deployed_at = datetime.now(timezone.utc) if publication.deployment_id else None
        user_app.current_version = version.id
        user_app.live_url = self._live_url(app_id, publication.worker_name or user_app.cloudflare_worker_name)
        db_session.flush()
        return self._app_json(user_app, db_session)
