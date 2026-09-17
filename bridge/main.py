"""Private SQLite database manager for Forkling personal apps."""

import base64
import os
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

DATABASE_ROOT = Path(os.environ.get("SQLITE_MANAGER_ROOT", "/data/sqlite")).resolve()
DATABASE_TOKEN = os.environ.get("SQLITE_MANAGER_API_TOKEN")
MAX_SQL_BYTES = 100_000
QUERY_TIMEOUT_SECONDS = 90
MAX_QUERY_ROWS = 10_000
FORBIDDEN_SQL = re.compile(r"\b(?:attach|detach|load_extension)\b|\bvacuum\s+into\b", re.IGNORECASE)
READ_ONLY_SQL = re.compile(r"^\s*(?:select|explain)\b", re.IGNORECASE)
security = HTTPBearer(auto_error=False)
locks: defaultdict[Path, threading.Lock] = defaultdict(threading.Lock)

app = FastAPI(title="Forkling SQLite Manager")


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


def verify_service_token(credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(security)]) -> None:
    if DATABASE_TOKEN is None:
        raise HTTPException(503, "SQLite manager is not configured")
    if credentials is None or not secrets.compare_digest(credentials.credentials, DATABASE_TOKEN):
        raise HTTPException(401, "Invalid service credentials")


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


@app.post("/internal/sqlite/v1/apps/{app_id}/users/{user_id}/queries", response_model=StatementResult | MultiQueryResponse)
def execute_query(app_id: UUID, user_id: UUID, request: QueryRequest, _: Annotated[None, Depends(verify_service_token)]) -> StatementResult | MultiQueryResponse:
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


@app.get("/internal/sqlite/v1/apps/{app_id}/users/{user_id}/schema", response_model=list[Table])
def schema(app_id: UUID, user_id: UUID, _: Annotated[None, Depends(verify_service_token)]) -> list[Table]:
    path = database_path(app_id, user_id)
    with locks[path], database_connection(path) as connection:
        table_names = connection.execute("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name").fetchall()
        return [Table(name=row["name"], columns=[
            Column(name=column["name"], type=column["type"] or "", notNull=bool(column["notnull"]), primaryKey=bool(column["pk"]))
            for column in connection.execute(f"pragma table_info({quoted_identifier(row['name'])})").fetchall()
        ]) for row in table_names]
