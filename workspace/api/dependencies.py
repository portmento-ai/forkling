import secrets
from typing import Annotated
from uuid import UUID

from fastapi import Depends, Header, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from workspace.config import settings
from workspace.runners.BuildRunnerFactory import BuildRunnerFactory
from workspace.services.WorkspaceService import WorkspaceService

security = HTTPBearer(auto_error=False)


def verify_service_credentials(credentials: HTTPAuthorizationCredentials | None) -> None:
    if credentials is None or not secrets.compare_digest(credentials.credentials, settings.api_token.get_secret_value()):
        raise HTTPException(401, "Invalid service credentials", headers={"WWW-Authenticate": "Bearer"})


def identity(credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(security)],
             x_user_id: Annotated[UUID, Header()]) -> UUID:
    verify_service_credentials(credentials)
    return x_user_id


def get_service():
    return WorkspaceService(settings, BuildRunnerFactory.create(settings))


User = Annotated[UUID, Depends(identity)]
Service = Annotated[WorkspaceService, Depends(get_service)]
