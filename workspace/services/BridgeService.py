import logging
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from workspace.decorators.transactional import transactional
from workspace.models.AppUserInstance import AppUserInstance
from workspace.models.CapabilityGrant import CapabilityGrant
from workspace.models.IntegrationConnection import IntegrationConnection
from workspace.models.User import User
from workspace.models.UserApp import UserApp


logger = logging.getLogger(__name__)


class BridgeService:
    """Resolve a generated app's access to a user's connected integrations."""

    @staticmethod
    def _provider(provider: str) -> str:
        normalized = provider.strip().lower()
        if not normalized:
            raise HTTPException(422, "Integration provider must not be blank")
        return normalized

    @staticmethod
    def _connection_json(connection: IntegrationConnection) -> dict:
        return {
            "connection_id": str(connection.uuid),
            "name": connection.name,
            "provider": connection.provider,
        }

    def _app_user_instance(self, db_session: Session, app_id: UUID, user_id: UUID) -> AppUserInstance:
        instance = db_session.scalar(
            select(AppUserInstance)
            .join(UserApp, AppUserInstance.app_id == UserApp.id)
            .join(User, AppUserInstance.user_id == User.id)
            .where(UserApp.uuid == app_id, User.uuid == user_id)
        )
        if instance is None:
            raise HTTPException(404, "App user instance not found")
        return instance

    @transactional
    def record_pipedream_connection(
        self,
        user_id: UUID,
        provider: str,
        pipedream_account_id: str,
        name: str,
        db_session: Session | None = None,
    ) -> dict:
        """Persist a connection after the trusted OAuth callback verifies it."""
        provider = self._provider(provider)
        account_id = pipedream_account_id.strip()
        name = name.strip()
        if not account_id or not name:
            raise HTTPException(422, "Connection name and Pipedream account ID are required")
        user = db_session.scalar(select(User).where(User.uuid == user_id))
        if user is None:
            raise HTTPException(404, "User not found")
        connection = db_session.scalar(
            select(IntegrationConnection).where(
                IntegrationConnection.provider == provider,
                IntegrationConnection.pipedream_account_id == account_id,
            )
        )
        if connection and connection.user_id != user.id:
            raise HTTPException(409, "Integration connection belongs to another user")
        if connection is None:
            connection = IntegrationConnection(
                name=name,
                user_id=user.id,
                provider=provider,
                pipedream_account_id=account_id,
            )
            db_session.add(connection)
            db_session.flush()
            logger.info("Bridge connection recorded: user=%s provider=%s", user_id, provider)
        return self._connection_json(connection)

    @transactional
    def require_integration(
        self,
        app_id: UUID,
        user_id: UUID,
        provider: str,
        db_session: Session | None = None,
    ) -> dict:
        provider = self._provider(provider)
        instance = self._app_user_instance(db_session, app_id, user_id)
        grant = db_session.scalar(
            select(CapabilityGrant)
            .join(IntegrationConnection, CapabilityGrant.integration_connection_id == IntegrationConnection.id)
            .where(
                CapabilityGrant.app_user_instance_id == instance.id,
                CapabilityGrant.grant_type == "integration",
                IntegrationConnection.provider == provider,
            )
        )
        if grant:
            connection = db_session.get(IntegrationConnection, grant.integration_connection_id)
            logger.info("Bridge integration ready: app=%s provider=%s", app_id, provider)
            return {
                "status": "ready",
                "app_id": str(app_id),
                "provider": provider,
                "connection": self._connection_json(connection),
            }

        connections = list(
            db_session.scalars(
                select(IntegrationConnection)
                .join(User, IntegrationConnection.user_id == User.id)
                .where(User.uuid == user_id, IntegrationConnection.provider == provider)
                .order_by(IntegrationConnection.name)
            )
        )
        if connections:
            logger.info("Bridge permission required: app=%s provider=%s", app_id, provider)
            return {
                "status": "permission_required",
                "app_id": str(app_id),
                "provider": provider,
                "connections": [self._connection_json(connection) for connection in connections],
            }

        logger.info("Bridge connection required: app=%s provider=%s", app_id, provider)
        return {
            "status": "connection_required",
            "app_id": str(app_id),
            "provider": provider,
        }

    @transactional
    def grant_integration(
        self,
        app_id: UUID,
        user_id: UUID,
        provider: str,
        connection_id: UUID,
        db_session: Session | None = None,
    ) -> dict:
        provider = self._provider(provider)
        instance = self._app_user_instance(db_session, app_id, user_id)
        connection = db_session.scalar(
            select(IntegrationConnection)
            .join(User, IntegrationConnection.user_id == User.id)
            .where(
                IntegrationConnection.uuid == connection_id,
                IntegrationConnection.provider == provider,
                User.uuid == user_id,
            )
        )
        if connection is None:
            raise HTTPException(404, "Integration connection not found")

        grant = db_session.scalar(
            select(CapabilityGrant).where(
                CapabilityGrant.app_user_instance_id == instance.id,
                CapabilityGrant.grant_type == "integration",
                CapabilityGrant.integration_connection_id == connection.id,
            )
        )
        if grant is None:
            db_session.add(
                CapabilityGrant(
                    app_user_instance_id=instance.id,
                    grant_type="integration",
                    integration_connection_id=connection.id,
                )
            )
            logger.info("Bridge integration granted: app=%s provider=%s", app_id, provider)

        return {
            "status": "ready",
            "app_id": str(app_id),
            "provider": provider,
            "connection": self._connection_json(connection),
        }
