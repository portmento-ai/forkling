"""Translate the authenticated OpenID Connect identity into workspace authorization."""

from uuid import NAMESPACE_URL, UUID, uuid5

from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.mcpserver.exceptions import ToolError
from sqlalchemy import text

from config import settings
from database import SessionLocal


def current_user_id() -> UUID:
    """Return a stable UUID for the OpenID Connect subject on this request."""
    access_token = get_access_token()
    if access_token is None or not access_token.subject:
        raise ToolError("Authentication is required.")
    return uuid5(NAMESPACE_URL, f"{settings.oauth_issuer_url}:{access_token.subject}")


def authorize_app(user_id: UUID, app_id: str) -> UUID:
    try:
        app_uuid = UUID(app_id)
    except ValueError as error:
        raise ToolError("app_id must be a UUID.") from error

    with SessionLocal() as db:
        owner = db.scalar(
            text('select a.id from app a join "user" u on u.id = a.owner where a.uuid=:app_id and u.uuid=:user_id'),
            {"app_id": app_uuid, "user_id": user_id},
        )
        member = db.scalar(
            text('select a.id from app a join app_user_instance i on i.app_id=a.id join "user" u on u.id=i.user_id where a.uuid=:app_id and u.uuid=:user_id'),
            {"app_id": app_uuid, "user_id": user_id},
        )
    if owner is None and member is None:
        raise ToolError("Access denied for this app.")
    return user_id
