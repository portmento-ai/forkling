from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Body

from workspace.api.dependencies import User
from workspace.services.BridgeService import BridgeService


router = APIRouter(prefix="/bridge", tags=["bridge"])
bridge_service = BridgeService()


@router.put("/integrations/{provider}/connections/{pipedream_account_id}", operation_id="RecordPipedreamConnection")
def record_pipedream_connection(
    provider: str,
    pipedream_account_id: str,
    user: User,
    name: Annotated[str, Body(embed=True, min_length=1, max_length=200)],
):
    """Trusted OAuth callback endpoint; never call this from the generated iframe."""
    return bridge_service.record_pipedream_connection(user, provider, pipedream_account_id, name)


@router.post("/apps/{app_id}/integrations/require", operation_id="RequireIntegration")
def require_integration(
    app_id: UUID,
    user: User,
    provider: Annotated[str, Body(embed=True, min_length=1, max_length=100)],
):
    """Return whether an app can use a user's integration connection."""
    return bridge_service.require_integration(app_id, user, provider)


@router.post("/apps/{app_id}/integrations/{provider}/grants", operation_id="GrantIntegration")
def grant_integration(
    app_id: UUID,
    provider: str,
    user: User,
    connection_id: Annotated[UUID, Body(embed=True)],
):
    """Record the user's approval for this app to use one connection."""
    return bridge_service.grant_integration(app_id, user, provider, connection_id)
