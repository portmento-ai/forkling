from typing import Annotated
from uuid import UUID, uuid4
from fastapi import APIRouter, Body, Header, Query
from workspace.api.dependencies import Service, User

router = APIRouter(prefix="/apps", tags=["apps"])


@router.get("", operation_id="GetUserApps")
def get_user_apps(user: User, service: Service):
    return {"apps": service.list_user_apps(user)}


@router.put("/{app_id}", operation_id="CreateUserApp")
def create_user_app(app_id: UUID, user: User, service: Service,
                    name: Annotated[str, Body(embed=True, min_length=1, max_length=200)],
                    collaborative: Annotated[bool, Body(embed=True)] = False,
                    x_auth_sub: Annotated[str | None, Header(max_length=255)] = None):
    return service.create_user_app(user, app_id, name, collaborative, x_auth_sub)


@router.post("/{app_id}/fork", operation_id="ForkUserApp")
def fork_user_app(app_id: UUID, user: User, service: Service,
                  name: Annotated[str | None, Body(embed=True, min_length=1, max_length=200)] = None,
                  fork_app_id: Annotated[UUID | None, Body(embed=True)] = None,
                  x_auth_sub: Annotated[str | None, Header(max_length=255)] = None):
    return service.fork_user_app(user, app_id, fork_app_id or uuid4(), x_auth_sub, name)


@router.post("/{app_id}/migrations", operation_id="CreateMigration")
def create_migration(app_id: UUID, user: User, service: Service,
                     name: Annotated[str, Body(min_length=1, max_length=100)],
                     sql: Annotated[str, Body(min_length=1, max_length=100_000)]):
    return service.create_migration(user, app_id, name, sql)


@router.get("/{app_id}", operation_id="GetUserApp")
def get_user_app(app_id: UUID, user: User, service: Service):
    return service.get_user_app(user, app_id)


@router.get("/{app_id}/files", operation_id="ListFiles")
def list_files(app_id: UUID, user: User, service: Service):
    return {"files": service.file_operation(user, app_id, "list")}


@router.get("/{app_id}/file", operation_id="ReadFile")
def read_file(app_id: UUID, path: str, user: User, service: Service):
    return service.file_operation(user, app_id, "read", name=path)


@router.post("/{app_id}/files/read", operation_id="ReadFiles")
def read_files(app_id: UUID, user: User, service: Service, paths: Annotated[list[str], Body(embed=True, max_length=100)]):
    return service.file_operation(user, app_id, "read_many", paths=paths)


@router.get("/{app_id}/files/search", operation_id="SearchFiles")
def search_files(app_id: UUID, user: User, service: Service, query: Annotated[str, Query(min_length=1, max_length=1000)], limit: Annotated[int, Query(ge=1, le=1000)] = 100):
    return service.file_operation(user, app_id, "search", query=query, limit=limit)


@router.put("/{app_id}/file", operation_id="WriteFile")
def write_file(app_id: UUID, user: User, service: Service, path: Annotated[str, Body()], content: Annotated[str, Body()], expected_sha256: Annotated[str | None, Body()] = None):
    return service.file_operation(user, app_id, "write", name=path, content=content, expected_sha256=expected_sha256)


@router.post("/{app_id}/file/edit", operation_id="EditFile")
def edit_file(app_id: UUID, user: User, service: Service, path: Annotated[str, Body()], old: Annotated[str, Body(min_length=1)], new: Annotated[str, Body()], replace_all: Annotated[bool, Body()] = False, expected_sha256: Annotated[str | None, Body()] = None):
    return service.file_operation(user, app_id, "edit", name=path, old=old, new=new, replace_all=replace_all, expected_sha256=expected_sha256)


@router.post("/{app_id}/file/patch", operation_id="ApplyPatch")
def apply_patch(app_id: UUID, user: User, service: Service, path: Annotated[str, Body()], patch: Annotated[str, Body()], expected_sha256: Annotated[str | None, Body()] = None):
    return service.file_operation(user, app_id, "patch", name=path, patch=patch, expected_sha256=expected_sha256)


@router.post("/{app_id}/file/rename", operation_id="RenameFile")
def rename_file(app_id: UUID, user: User, service: Service, path: Annotated[str, Body()], destination: Annotated[str, Body()]):
    return service.file_operation(user, app_id, "rename", name=path, destination=destination)


@router.delete("/{app_id}/file", operation_id="DeleteFile")
def delete_file(app_id: UUID, path: str, user: User, service: Service):
    return service.file_operation(user, app_id, "delete", name=path)


@router.post("/{app_id}/builds", operation_id="Build")
def build(app_id: UUID, user: User, service: Service, activate: Annotated[bool, Body(embed=True)] = True):
    return service.build(user, app_id, activate)


@router.post("/{app_id}/activate", operation_id="ActivateBuild")
def activate_build(app_id: UUID, user: User, service: Service, revision: Annotated[int, Body(embed=True, gt=0)]):
    return service.activate_build(user, app_id, revision)
