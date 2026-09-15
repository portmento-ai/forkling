import logging
from functools import wraps
from workspace.database.connection import SessionLocal


def transactional(func):
    """
    A decorator for managing SQLAlchemy transactions.
    """

    @wraps(func)
    def wrapper(*args, **kwargs):
        if "db_session" in kwargs:
            raise TypeError("The transaction decorator owns db_session")
        session = SessionLocal()
        session.expire_on_commit = False
        try:
            kwargs["db_session"] = session
            logging.info(f"Starting transaction for {func.__name__} with session {session}")
            result = func(*args, **kwargs)

            logging.info(f"Committing transaction for {func.__name__}")
            # Commit the transaction
            session.commit()
            return result
        except Exception:
            # Roll back the transaction on exception
            session.rollback()
            raise
        finally:
            # Ensure the session is closed
            session.close()

    return wrapper
