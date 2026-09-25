"""Private SQLite database manager for Forkling personal apps."""

import base64
import logging
import re
import secrets
import sqlite3
import threading
import time
from collections import defaultdict
from contextlib import contextmanager
from pathlib import Path
from typing import Annotated, Iterator, Literal
from uuid import UUID

from fastapi import Depends, FastAPI, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field
import httpx
import jwt
import psycopg
from fastapi.middleware.cors import CORSMiddleware
from psycopg.rows import dict_row
from psycopg import RawCursor
from psycopg.conninfo import make_conninfo

from .config import settings
from packages.correlation import CorrelationIdFilter, CorrelationIdMiddleware, correlation_headers

DATABASE_ROOT = settings.sqlite_manager_root.resolve()
DATABASE_TOKEN = settings.bridge_api_token.get_secret_value() if settings.bridge_api_token else None
NEON_API_KEY = settings.neon_api_key.get_secret_value() if settings.neon_api_key else None
NEON_REGION_ID = settings.neon_region_id
NEON_ORG_ID = settings.neon_org_id
MAX_SQL_BYTES = 100_000
QUERY_TIMEOUT_SECONDS = 90
MAX_QUERY_ROWS = 10_000
FORBIDDEN_SQL = re.compile(r"\b(?:attach|detach|load_extension)\b|\bvacuum\s+into\b", re.IGNORECASE)
READ_ONLY_SQL = re.compile(r"^\s*(?:select|explain)\b", re.IGNORECASE)
security = HTTPBearer(auto_error=False)
locks: defaultdict[Path, threading.Lock] = defaultdict(threading.Lock)
logger = logging.getLogger(__name__)
if not logger.handlers:
    handler = logging.StreamHandler()
    handler.addFilter(CorrelationIdFilter())
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s correlation_id=%(correlation_id)s %(name)s %(message)s"))
    logger.addHandler(handler)
    logger.propagate = False

app = FastAPI(title="Forkling SQLite Manager")
app.add_middleware(CorrelationIdMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in settings.allowed_origins.split(",") if origin.strip()],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Correlation-ID"],
)

oidc_jwks = jwt.PyJWKClient(settings.oauth_jwks_url) if settings.oauth_jwks_url else None


class QueryRequest(BaseModel):
    sql: str = Field(min_length=1, max_length=MAX_SQL_BYTES)
    parameters: list[object] = Field(default_factory=list, max_length=10_000)
    mode: Literal["read", "write"] = "write"
    no_transaction: bool = False


class StatementResult(BaseModel):
    rows: list[dict[str, object]]
    rowCount: int
    command: str
    truncated: bool = False


class MultiQueryResponse(BaseModel):
    results: list[StatementResult]


class Column(BaseModel):
    name: str
    type: str
    notNull: bool
    primaryKey: bool


class Table(BaseModel):
    name: str
    columns: list[Column]


class CreateDatabaseResponse(BaseModel):
    created: bool


class NeonDatabaseResponse(BaseModel):
    projectId: str
    connectionUri: str


class PostgresQueryRequest(QueryRequest):
    connectionUri: str = Field(min_length=1, max_length=2_000)


class PostgresSchemaRequest(BaseModel):
    connectionUri: str = Field(min_length=1, max_length=2_000)


def verify_service_token(credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(security)]) -> None:
    if DATABASE_TOKEN is None:
        raise HTTPException(503, "SQLite manager is not configured")
    if credentials is None or not secrets.compare_digest(credentials.credentials, DATABASE_TOKEN):
        raise HTTPException(401, "Invalid service credentials")


def authenticated_subject(credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(security)]) -> str:
    """Validate the caller's OIDC token and return its external subject."""
    if not settings.oauth_issuer_url or oidc_jwks is None:
        raise HTTPException(503, "User authentication is not configured")
    if credentials is None:
        raise HTTPException(401, "Authentication is required")
    try:
        signing_key = oidc_jwks.get_signing_key_from_jwt(credentials.credentials)
        options = {"require": ["sub", "exp", "iss"], "verify_aud": bool(settings.oauth_audience)}
        arguments = {"audience": settings.oauth_audience} if settings.oauth_audience else {}
        claims = jwt.decode(
            credentials.credentials,
            signing_key.key,
            algorithms=["RS256"],
            issuer=settings.oauth_issuer_url,
            options=options,
            **arguments,
        )
    except jwt.PyJWTError as error:
        logger.warning("OIDC bearer token rejected: %s", error)
        raise HTTPException(401, "Invalid user credentials") from error
    return str(claims["sub"])


class AppDatabaseContext(BaseModel):
    dialect: Literal["sqlite", "postgres"]
    user_id: UUID
    owned: bool
    connection_uri: str | None = None


def platform_connection() -> psycopg.Connection:
    if not all((settings.db_user, settings.db_password, settings.db_host, settings.db_name)):
        raise HTTPException(503, "Platform database is not configured")
    conninfo = make_conninfo(
        user=settings.db_user,
        password=settings.db_password.get_secret_value(),
        host=settings.db_host,
        port=settings.db_port,
        dbname=settings.db_name,
        **({"sslmode": settings.db_sslmode} if settings.db_sslmode else {}),
    )
    try:
        return psycopg.connect(conninfo, connect_timeout=10, row_factory=dict_row)
    except psycopg.Error as error:
        logger.exception("Platform database connection failed")
        raise HTTPException(503, "Platform database is unavailable") from error


def authorized_app(app_id: UUID, auth_sub: str) -> AppDatabaseContext:
    """Resolve storage only after proving this identity has an app instance."""
    with platform_connection() as connection, connection.cursor() as cursor:
        cursor.execute(
            '''
            select a.database_mode, a.neon_connection_uri, viewer.uuid as user_uuid,
                   a.owner = viewer.id as owned
            from app a
            join app_user_instance instance on instance.app_id = a.id
            join "user" viewer on viewer.id = instance.user_id
            where a.uuid = %s and viewer.auth_sub = %s
            limit 1
            ''',
            (app_id, auth_sub),
        )
        row = cursor.fetchone()
    if row is None:
        raise HTTPException(404, "App access was not found")
    dialect = "postgres" if row["database_mode"] == "collaborative" else "sqlite"
    connection_uri = row["neon_connection_uri"]
    if dialect == "postgres" and not connection_uri:
        raise HTTPException(503, "The collaborative database is still being provisioned")
    return AppDatabaseContext(
        dialect=dialect,
        user_id=row["user_uuid"],
        owned=bool(row["owned"]),
        connection_uri=connection_uri,
    )


def database_path(app_id: UUID, user_id: UUID) -> Path:
    return DATABASE_ROOT / str(app_id) / f"{user_id}.sqlite"


def split_statements(sql: str) -> list[str]:
    """Split SQL with SQLite's own statement-completeness check."""
    statements: list[str] = []
    buffered = ""
    for character in sql:
        buffered += character
        if sqlite3.complete_statement(buffered):
            statement = buffered.strip()
            if statement:
                statements.append(statement)
            buffered = ""
    if buffered.strip():
        statements.append(buffered.strip())
    return statements


def validate_query(request: QueryRequest, statements: list[str]) -> None:
    if FORBIDDEN_SQL.search(request.sql):
        raise HTTPException(400, "This SQLite statement is not allowed")
    if request.mode == "read" and any(not READ_ONLY_SQL.match(statement) for statement in statements):
        raise HTTPException(400, "query_database accepts only SELECT or EXPLAIN statements")
    if len(statements) != 1 and request.parameters:
        raise HTTPException(400, "Parameters are supported only for one SQL statement")
    for parameter in request.parameters:
        if parameter is not None and not isinstance(parameter, (str, int, float, bool)):
            raise HTTPException(422, "SQLite parameters must be JSON scalar values")


def json_value(value: object) -> object:
    if isinstance(value, bytes):
        return {"base64": base64.b64encode(value).decode("ascii")}
    return value


@contextmanager
def database_connection(path: Path, *, create: bool = False) -> Iterator[sqlite3.Connection]:
    if not path.exists() and not create:
        raise HTTPException(404, "Database has not been created for this app user")
    if create:
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    connection = sqlite3.connect(path, timeout=5, isolation_level=None)
    connection.row_factory = sqlite3.Row
    try:
        connection.execute("pragma journal_mode = wal")
        connection.execute("pragma foreign_keys = on")
        yield connection
    finally:
        connection.close()


def execute_statement(connection: sqlite3.Connection, statement: str, parameters: list[object]) -> StatementResult:
    cursor = connection.execute(statement, parameters)
    command = statement.lstrip().split(None, 1)[0].upper()
    if cursor.description is None:
        return StatementResult(rows=[], rowCount=max(cursor.rowcount, 0), command=command)
    fetched = cursor.fetchmany(MAX_QUERY_ROWS + 1)
    truncated = len(fetched) > MAX_QUERY_ROWS
    rows = [{column: json_value(value) for column, value in dict(row).items()} for row in fetched[:MAX_QUERY_ROWS]]
    return StatementResult(rows=rows, rowCount=len(rows), command=command, truncated=truncated)


def quoted_identifier(value: str) -> str:
    return '"' + value.replace('"', '""') + '"'


def neon_request(method: str, path: str, **kwargs) -> dict:
    if not NEON_API_KEY or not NEON_REGION_ID:
        raise HTTPException(503, "Neon is not configured")
    try:
        response = httpx.request(method, f"https://console.neon.tech/api/v2{path}", headers=correlation_headers({"Authorization": f"Bearer {NEON_API_KEY}"}), timeout=30, **kwargs)
    except httpx.HTTPError as error:
        raise HTTPException(503, "Neon is unavailable") from error
    if response.is_error:
        message = "Neon rejected the request"
        try:
            error = response.json()
            if isinstance(error, dict):
                for key in ("message", "detail", "error"):
                    if isinstance(error.get(key), str):
                        message = error[key]
                        break
        except ValueError:
            pass
        logger.warning("Neon API request failed: status=%s path=%s message=%s", response.status_code, path, message)
        raise HTTPException(503, f"Neon request failed ({response.status_code}): {message}")
    try:
        payload = response.json()
    except ValueError as error:
        raise HTTPException(503, "Neon returned an invalid response") from error
    if not isinstance(payload, dict):
        raise HTTPException(503, "Neon returned an invalid response")
    return payload


def postgres_query(request: PostgresQueryRequest) -> StatementResult:
    if not request.connectionUri.startswith("postgres"):
        raise HTTPException(422, "Invalid PostgreSQL connection URI")
    if request.mode == "read" and not READ_ONLY_SQL.match(request.sql):
        raise HTTPException(400, "query_database accepts only SELECT or EXPLAIN statements")
    if FORBIDDEN_SQL.search(request.sql):
        raise HTTPException(400, "This PostgreSQL statement is not allowed")
    try:
        with psycopg.connect(request.connectionUri, connect_timeout=10, options="-c statement_timeout=90000") as connection:
            connection.autocommit = request.no_transaction
            with RawCursor(connection, row_factory=dict_row) as cursor:
                cursor.execute(request.sql, request.parameters)
                command = request.sql.lstrip().split(None, 1)[0].upper()
                if cursor.description is None:
                    return StatementResult(rows=[], rowCount=max(cursor.rowcount, 0), command=command)
                rows = cursor.fetchmany(MAX_QUERY_ROWS + 1)
                return StatementResult(rows=rows[:MAX_QUERY_ROWS], rowCount=min(len(rows), MAX_QUERY_ROWS), command=command, truncated=len(rows) > MAX_QUERY_ROWS)
    except psycopg.Error as error:
        raise HTTPException(400, f"PostgreSQL query failed: {error}") from error


def postgres_schema(connection_uri: str) -> list[Table]:
    request = PostgresQueryRequest(
        connectionUri=connection_uri,
        sql="""
            select columns.table_name, columns.column_name, columns.data_type,
                   columns.is_nullable,
                   exists (
                     select 1
                     from information_schema.table_constraints constraints
                     join information_schema.key_column_usage key_columns
                       on constraints.constraint_name = key_columns.constraint_name
                      and constraints.table_schema = key_columns.table_schema
                     where constraints.constraint_type = 'PRIMARY KEY'
                       and constraints.table_schema = columns.table_schema
                       and constraints.table_name = columns.table_name
                       and key_columns.column_name = columns.column_name
                   ) as primary_key
            from information_schema.columns columns
            where columns.table_schema = 'public'
            order by columns.table_name, columns.ordinal_position
        """,
        mode="read",
    )
    rows = postgres_query(request).rows
    tables: dict[str, list[Column]] = {}
    for row in rows:
        table_name = row["table_name"]
        if not isinstance(table_name, str):
            continue
        tables.setdefault(table_name, []).append(Column(
            name=str(row["column_name"]),
            type=str(row["data_type"]),
            notNull=row["is_nullable"] == "NO",
            primaryKey=bool(row["primary_key"]),
        ))
    return [Table(name=name, columns=columns) for name, columns in tables.items()]


def sqlite_query(app_id: UUID, user_id: UUID, request: QueryRequest) -> StatementResult | MultiQueryResponse:
    statements = split_statements(request.sql)
    if not statements:
        raise HTTPException(400, "SQL must contain a statement")
    validate_query(request, statements)
    path = database_path(app_id, user_id)
    deadline = time.monotonic() + QUERY_TIMEOUT_SECONDS
    with locks[path], database_connection(path) as connection:
        connection.set_progress_handler(lambda: 1 if time.monotonic() >= deadline else 0, 1_000)
        try:
            if request.mode == "write" and not request.no_transaction:
                connection.execute("begin")
            results = [execute_statement(connection, statement, request.parameters if len(statements) == 1 else []) for statement in statements]
            if request.mode == "write" and not request.no_transaction:
                connection.execute("commit")
        except sqlite3.Error as error:
            if connection.in_transaction:
                connection.rollback()
            raise HTTPException(400, f"SQLite query failed: {error}") from error
        finally:
            connection.set_progress_handler(None, 0)
    return results[0] if len(results) == 1 else MultiQueryResponse(results=results)


def sqlite_schema(app_id: UUID, user_id: UUID) -> list[Table]:
    path = database_path(app_id, user_id)
    with locks[path], database_connection(path) as connection:
        table_names = connection.execute("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name").fetchall()
        return [Table(name=row["name"], columns=[
            Column(name=column["name"], type=column["type"] or "", notNull=bool(column["notnull"]), primaryKey=bool(column["pk"]))
            for column in connection.execute(f"pragma table_info({quoted_identifier(row['name'])})").fetchall()
        ]) for row in table_names]


@app.get("/internal/sqlite/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/internal/sqlite/v1/apps/{app_id}/users/{user_id}/database", response_model=CreateDatabaseResponse)
def create_database(app_id: UUID, user_id: UUID, _: Annotated[None, Depends(verify_service_token)]) -> CreateDatabaseResponse:
    path = database_path(app_id, user_id)
    with locks[path]:
        created = not path.exists()
        with database_connection(path, create=True):
            pass
    return CreateDatabaseResponse(created=created)


@app.post("/internal/postgres/v1/apps/{app_id}/database", response_model=NeonDatabaseResponse)
def create_postgres_database(app_id: UUID, _: Annotated[None, Depends(verify_service_token)]) -> NeonDatabaseResponse:
    payload = {"project": {"name": f"forkling-{app_id}", "region_id": NEON_REGION_ID}}
    if NEON_ORG_ID:
        payload["org_id"] = NEON_ORG_ID
    result = neon_request("POST", "/projects", json=payload)
    project = result.get("project")
    connection_uris = result.get("connection_uris")
    if not isinstance(project, dict) or not isinstance(project.get("id"), str):
        raise HTTPException(503, "Neon returned an invalid project response")
    if not isinstance(connection_uris, list) or not connection_uris or not isinstance(connection_uris[0], dict):
        raise HTTPException(503, "Neon did not return a connection URI")
    connection_uri = connection_uris[0].get("connection_uri")
    if not isinstance(connection_uri, str) or not connection_uri.startswith("postgres"):
        raise HTTPException(503, "Neon returned an invalid connection URI")
    return NeonDatabaseResponse(projectId=project["id"], connectionUri=connection_uri)


@app.delete("/internal/postgres/v1/projects/{project_id}")
def delete_postgres_database(project_id: str, _: Annotated[None, Depends(verify_service_token)]) -> dict[str, bool]:
    neon_request("DELETE", f"/projects/{project_id}")
    return {"deleted": True}


@app.post("/internal/postgres/v1/queries", response_model=StatementResult)
def execute_postgres_query(request: PostgresQueryRequest, _: Annotated[None, Depends(verify_service_token)]) -> StatementResult:
    return postgres_query(request)


@app.post("/internal/postgres/v1/schema", response_model=list[Table])
def get_postgres_schema(request: PostgresSchemaRequest, _: Annotated[None, Depends(verify_service_token)]) -> list[Table]:
    if not request.connectionUri.startswith("postgres"):
        raise HTTPException(422, "Invalid PostgreSQL connection URI")
    return postgres_schema(request.connectionUri)


@app.post("/internal/sqlite/v1/apps/{app_id}/users/{user_id}/queries", response_model=StatementResult | MultiQueryResponse)
def execute_query(app_id: UUID, user_id: UUID, request: QueryRequest, _: Annotated[None, Depends(verify_service_token)]) -> StatementResult | MultiQueryResponse:
    return sqlite_query(app_id, user_id, request)


@app.get("/internal/sqlite/v1/apps/{app_id}/users/{user_id}/schema", response_model=list[Table])
def schema(app_id: UUID, user_id: UUID, _: Annotated[None, Depends(verify_service_token)]) -> list[Table]:
    return sqlite_schema(app_id, user_id)


@app.post("/internal/postgres/v1/apps/{app_id}/queries", response_model=StatementResult | MultiQueryResponse)
def execute_authorized_query(
    app_id: UUID,
    request: QueryRequest,
    auth_sub: Annotated[str, Depends(authenticated_subject)],
) -> StatementResult | MultiQueryResponse:
    context = authorized_app(app_id, auth_sub)
    if context.dialect == "postgres":
        return postgres_query(PostgresQueryRequest(
            connectionUri=context.connection_uri or "",
            sql=request.sql,
            parameters=request.parameters,
            mode=request.mode,
            no_transaction=request.no_transaction,
        ))
    return sqlite_query(app_id, context.user_id, request)


@app.get("/internal/postgres/v1/apps/{app_id}/schema")
def get_authorized_schema(
    app_id: UUID,
    auth_sub: Annotated[str, Depends(authenticated_subject)],
) -> dict[str, object]:
    context = authorized_app(app_id, auth_sub)
    tables = postgres_schema(context.connection_uri or "") if context.dialect == "postgres" else sqlite_schema(app_id, context.user_id)
    return {
        "tables": [table.model_dump() for table in tables],
        "dialect": context.dialect,
        "canPreviewRows": context.dialect == "sqlite" or context.owned,
    }


@app.get("/internal/postgres/v1/apps/{app_id}/rows")
def get_authorized_rows(
    app_id: UUID,
    table: str,
    auth_sub: Annotated[str, Depends(authenticated_subject)],
) -> dict[str, object]:
    context = authorized_app(app_id, auth_sub)
    if context.dialect == "postgres" and not context.owned:
        raise HTTPException(403, "Only the app owner can preview rows on a shared app")
    tables = postgres_schema(context.connection_uri or "") if context.dialect == "postgres" else sqlite_schema(app_id, context.user_id)
    selected = next((candidate for candidate in tables if candidate.name == table), None)
    if selected is None:
        raise HTTPException(404, "Table was not found")
    request = QueryRequest(sql=f"select * from {quoted_identifier(selected.name)} limit 5", mode="read")
    if context.dialect == "postgres":
        result = postgres_query(PostgresQueryRequest(connectionUri=context.connection_uri or "", **request.model_dump()))
    else:
        result = sqlite_query(app_id, context.user_id, request)
    if not isinstance(result, StatementResult):
        raise HTTPException(500, "Unexpected database response")
    return {"rows": result.rows, "columns": [column.name for column in selected.columns]}
