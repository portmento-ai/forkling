from datetime import datetime
from uuid import UUID

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, ForeignKeyConstraint, String, UniqueConstraint, func, text
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column

from workspace.models.Base import Base


class AppVersion(Base):
    __tablename__ = "app_version"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    uuid: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), unique=True, server_default=text("gen_random_uuid()"))
    app_id: Mapped[int] = mapped_column(ForeignKey("app.id"))
    build_id: Mapped[int] = mapped_column(ForeignKey("builds.id"), unique=True)
    revision: Mapped[int] = mapped_column(BigInteger)
    cloudflare_version_id: Mapped[str | None] = mapped_column(String(100))
    cloudflare_deployment_id: Mapped[str | None] = mapped_column(String(100))
    cloudflare_deployed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_date: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    __table_args__ = (UniqueConstraint("app_id", "revision"), UniqueConstraint("app_id", "id"),)
