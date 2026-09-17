from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from workspace.decorators.transactional import transactional
from workspace.models.User import User


class UserService:
    @staticmethod
    @transactional
    def save_profile(user_id, email, name, auth_sub=None, db_session: Session = None):
        email, name = email.strip().lower(), name.strip()
        if not name or '@' not in email or email.startswith('@') or email.endswith('@'):
            raise HTTPException(422, "Valid email and name are required")
        taken = db_session.scalar(select(User).where(User.email == email, User.uuid != user_id))
        if taken:
            raise HTTPException(409, "Email already in use")
        existing = db_session.scalar(select(User).where(User.uuid == user_id))
        if existing and auth_sub and existing.auth_sub and existing.auth_sub != auth_sub:
            raise HTTPException(409, "User authentication subject does not match")
        values = {"uuid": user_id, "email": email, "name": name}
        if auth_sub:
            values["auth_sub"] = auth_sub
        statement = insert(User).values(**values)
        updates = {"email": email, "name": name}
        if auth_sub and (existing is None or existing.auth_sub is None):
            updates["auth_sub"] = auth_sub
        db_session.execute(statement.on_conflict_do_update(index_elements=[User.uuid], set_=updates))
        return {"id": str(user_id), "email": email, "name": name}
