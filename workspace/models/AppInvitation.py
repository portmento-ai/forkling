from datetime import datetime
from uuid import UUID

from sqlalchemy import BigInteger, DateTime, ForeignKey, String, func, text
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column

from workspace.models.Base import Base


class AppInvitation(Base):
    __tablename__ = "app_invitation"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    uuid: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), unique=True, server_default=text("gen_random_uuid()"))
    app_id: Mapped[int] = mapped_column(ForeignKey("app.id"))
    invited_by_user_id: Mapped[int] = mapped_column(ForeignKey("user.id"))
    invitee_email: Mapped[str | None] = mapped_column(String(320))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    role: Mapped[str] = mapped_column(String(32), default="editor", server_default="editor")
    status: Mapped[str] = mapped_column(String(32), default="pending", server_default="pending")
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
