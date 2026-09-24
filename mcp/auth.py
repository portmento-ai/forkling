from uuid import UUID, uuid4

from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.mcpserver.exceptions import ToolError
from sqlalchemy import text

from database import SessionLocal


def current_auth_sub() -> str:
    """Return the OIDC subject used only to look up the internal User."""
    access_token = get_access_token()
    if access_token is None or not access_token.subject:
        raise ToolError("Authentication is required.")
    return access_token.subject


def current_user_id() -> UUID:
    """Resolve the canonical internal UUID for the authenticated subject."""
    auth_sub = current_auth_sub()
    with SessionLocal() as db:
        existing = db.scalar(
            text('select uuid from "user" where auth_sub=:auth_sub'),
            {"auth_sub": auth_sub},
        )
        if existing is not None:
            return UUID(str(existing))

        user_id = uuid4()
        created = db.scalar(
            text('''
                insert into "user" (uuid, auth_sub, email, name)
                values (:user_id, :auth_sub, :email, 'API user')
                on conflict do nothing
                returning uuid
            '''),
            {"user_id": user_id, "auth_sub": auth_sub, "email": f"{user_id}@internal"},
        )
        if created is None:
            # Another request may have created the subject while this request
            # was inserting it. Read the persisted canonical UUID.
            created = db.scalar(
                text('select uuid from "user" where auth_sub=:auth_sub'),
                {"auth_sub": auth_sub},
            )
        db.commit()
    if created is None:
        raise ToolError("Unable to resolve the authenticated user.")
    return UUID(str(created))


def authorize_app(user_id: UUID, app_id: str) -> UUID:
    try:
        app_uuid = UUID(app_id)
    except ValueError as error:
        raise ToolError("app_id must be a UUID.") from error

    with SessionLocal() as db:
        auth_sub = current_auth_sub()
        user = db.execute(
            text('select auth_sub from "user" where uuid=:user_id'), {"user_id": user_id}
        ).mappings().one_or_none()
        if user is not None and user["auth_sub"] is not None and user["auth_sub"] != auth_sub:
            raise ToolError("User authentication subject does not match.")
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
