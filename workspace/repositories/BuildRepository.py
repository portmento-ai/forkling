from fastapi import HTTPException
from sqlalchemy import select

from workspace.models.Build import Build
from workspace.repositories.BaseRepository import BaseRepository


class BuildRepository(BaseRepository[Build]):
    def __init__(self, user_id, db):
        super().__init__(Build, user_id, db)

    def get_revision(self, app_id, revision):
        build = self.db.scalar(select(Build).where(
            Build.app_id == app_id,
            Build.revision == revision,
        ))
        if build is None:
            raise HTTPException(404, "Build not found")
        return build

    def _get_by_uuid(self, uuid):
        return self.db.scalar(select(Build).where(Build.uuid == uuid))
