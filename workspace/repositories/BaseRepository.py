from typing import Generic, TypeVar
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

T = TypeVar("T")


class BaseRepository(Generic[T]):
    def __init__(self, model: type[T], user_id: UUID, db: Session):
        self.model, self.user_id, self.db = model, user_id, db

    def _get_by_uuid(self, uuid: UUID):
        return self.db.scalar(select(self.model).where(
            self.model.uuid == uuid, self.model.user_id == self.user_id
        ))

    def safe_get_by_uuid(self, uuid: UUID) -> T:
        item = self._get_by_uuid(uuid)
        if item is None:
            raise HTTPException(404, "Not found")
        return item
