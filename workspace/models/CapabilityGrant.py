from datetime import datetime
from uuid import UUID

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, ForeignKeyConstraint, String, UniqueConstraint, func, text
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column

from workspace.models.Base import Base


class CapabilityGrant(Base):
    __tablename__ = "capability_grant"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    uuid: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), unique=True, server_default=text("gen_random_uuid()"))
    app_user_instance_id: Mapped[int] = mapped_column(ForeignKey("app_user_instance.id"))
    grant_type: Mapped[str] = mapped_column(String(32))
    integration_connection_id: Mapped[int | None] = mapped_column(ForeignKey("integration_connection.id"))
    __table_args__ = (CheckConstraint("grant_type in ('integration', 'internet_access')"),
        CheckConstraint("(grant_type = 'integration' and integration_connection_id is not null) or (grant_type = 'internet_access' and integration_connection_id is null)"),)
