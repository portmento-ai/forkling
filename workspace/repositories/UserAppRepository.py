from sqlalchemy import select

from workspace.models.UserApp import UserApp
from workspace.repositories.BaseRepository import BaseRepository


class UserAppRepository(BaseRepository[UserApp]):
    def __init__(self, user_id, db):
        super().__init__(UserApp, user_id, db)

    def _get_by_uuid(self, uuid):
        return self.db.scalar(select(UserApp).where(UserApp.uuid == uuid))

    def lock_by_uuid(self, uuid):
        project = self.safe_get_by_uuid(uuid)
        return self.db.scalar(select(UserApp).where(UserApp.id == project.id).with_for_update())
