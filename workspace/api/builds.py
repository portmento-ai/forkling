from uuid import UUID
from fastapi import APIRouter
from workspace.api.dependencies import Service, User

router = APIRouter(prefix="/builds", tags=["builds"])


@router.get("/{build_id}", operation_id="GetBuild")
def get_build(build_id: UUID, user: User, service: Service):
    return service.get_build(user, build_id)
