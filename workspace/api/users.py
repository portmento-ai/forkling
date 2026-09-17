from typing import Annotated
from fastapi import APIRouter, Body, Header
from workspace.api.dependencies import Service, User

router = APIRouter(prefix="/users", tags=["users"])


@router.put("/me", operation_id="SaveUserProfile")
def save_user_profile(user: User, service: Service,
                      email: Annotated[str, Body(min_length=3, max_length=320)],
                      name: Annotated[str, Body(min_length=1, max_length=200)],
                      x_auth_sub: Annotated[str | None, Header(max_length=255)] = None):
    from workspace.services.UserService import UserService
    return UserService.save_profile(user, email, name, x_auth_sub)
