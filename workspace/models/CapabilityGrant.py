from datetime import datetime
from uuid import UUID

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, ForeignKeyConstraint, Index, String, UniqueConstraint, func, text
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column

from workspace.models.Base import Base


class CapabilityGrant(Base):
    """One row per app instance and provider, recording what the app asked for.

    The bridge upserts a `requested` row on every integration request, so this
    table is also the record of which integrations an app uses, not only the
    ones a user approved.
    """

    __tablename__ = "capability_grant"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    uuid: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), unique=True, server_default=text("gen_random_uuid()"))
    app_user_instance_id: Mapped[int] = mapped_column(ForeignKey("app_user_instance.id"))
    grant_type: Mapped[str] = mapped_column(String(32))
    provider: Mapped[str | None] = mapped_column(String(100))
    status: Mapped[str] = mapped_column(String(32), server_default=text("'requested'"))
    integration_connection_id: Mapped[int | None] = mapped_column(ForeignKey("integration_connection.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_requested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status_changed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    __table_args__ = (CheckConstraint("grant_type in ('integration', 'internet_access')"),
        CheckConstraint("status in ('requested', 'granted', 'revoked')", name="capability_grant_status_check"),
        CheckConstraint("(grant_type = 'integration' and provider is not null) or (grant_type = 'internet_access' and provider is null and integration_connection_id is null)",
            name="capability_grant_shape_check"),
        CheckConstraint("grant_type <> 'integration' or (status = 'granted' and integration_connection_id is not null) or (status <> 'granted' and integration_connection_id is null)",
            name="capability_grant_connection_status_check"),
        Index("capability_grant_integration_provider_unique", "app_user_instance_id", "provider",
            unique=True, postgresql_where=text("grant_type = 'integration'")),)
