from sqlalchemy import create_mock_engine
from sqlalchemy.orm import configure_mappers

from workspace.models.Base import Base
from workspace.models import Build
from workspace.api.main import app


def test_schema_compiles_with_all_foreign_keys():
    statements = []
    engine = create_mock_engine("postgresql+psycopg://", lambda sql, *args, **kwargs: statements.append(str(sql.compile(dialect=engine.dialect))))
    configure_mappers()
    Base.metadata.create_all(engine)
    assert set(Base.metadata.tables) == {"user", "app", "app_user_instance", "capability_grant", "integration_connection", "app_version", "builds"}
    assert any("app_current_version_fk" in sql for sql in statements)
    assert next(iter(Build.__table__.c.app_id.foreign_keys)).target_fullname == "app.id"


def test_openapi_uses_user_app_names():
    schema = app.openapi()
    assert schema["paths"]["/apps/{app_id}"]["put"]["operationId"] == "CreateUserApp"
    assert schema["paths"]["/apps/{app_id}"]["get"]["operationId"] == "GetUserApp"
    assert not any("/projects" in path for path in schema["paths"])
