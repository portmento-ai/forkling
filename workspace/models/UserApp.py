from datetime import datetime
from uuid import UUID

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, ForeignKeyConstraint, String, UniqueConstraint, func, text
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column

from workspace.models.Base import Base


class UserApp(Base):
    __tablename__ = "app"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    uuid: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), unique=True, server_default=text("gen_random_uuid()"))
    name: Mapped[str] = mapped_column(String(200))
    owner: Mapped[int] = mapped_column(ForeignKey("user.id"), index=True)
    forked_from_app_id: Mapped[int | None] = mapped_column(ForeignKey("app.id"), nullable=True)
    current_version: Mapped[int | None] = mapped_column(BigInteger)
    next_revision: Mapped[int] = mapped_column(BigInteger, default=1, server_default="1")
    database_mode: Mapped[str] = mapped_column(String(20), default="personal", server_default="personal")
    neon_project_id: Mapped[str | None] = mapped_column(String(128))
    neon_connection_uri: Mapped[str | None] = mapped_column(String)
    cloudflare_worker_name: Mapped[str | None] = mapped_column(String(100))
    live_url: Mapped[str | None] = mapped_column(String)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    __table_args__ = (UniqueConstraint("id", "current_version"), ForeignKeyConstraint(
        ["id", "current_version"], ["app_version.app_id", "app_version.id"],
        name="app_current_version_fk", use_alter=True),)
