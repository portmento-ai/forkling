from pathlib import Path
from sqlalchemy import URL

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, PydanticBaseSettingsSource, SettingsConfigDict

from packages.correlation.shared_settings import customise_sources


class MCPSettings(BaseSettings):
    model_config = SettingsConfigDict(env_file=Path(__file__).resolve().parent / ".env", extra="ignore")

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls,
        init_settings,
        env_settings,
        dotenv_settings,
        file_secret_settings,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        return customise_sources(
            settings_cls,
            init_settings,
            env_settings,
            dotenv_settings,
            file_secret_settings,
        )

    workspace_url: str = Field(validation_alias="MCP_WORKSPACE_URL")
    webapp_url: str = Field(default="http://localhost:3000", validation_alias="MCP_WEBAPP_URL")
    workspace_api_token: SecretStr = Field(validation_alias="WORKSPACE_API_TOKEN", min_length=24)
    sqlite_manager_url: str = Field(validation_alias="MCP_SQLITE_MANAGER_URL")
    sqlite_manager_api_token: SecretStr = Field(validation_alias="SQLITE_MANAGER_API_TOKEN", min_length=1)
    oauth_issuer_url: str = Field(validation_alias="MCP_OAUTH_ISSUER_URL", min_length=1)
    oauth_jwks_url: str = Field(validation_alias="MCP_OAUTH_JWKS_URL", min_length=1)
    oauth_resource_url: str = Field(validation_alias="MCP_OAUTH_RESOURCE_URL", min_length=1)
    oauth_audience: str | None = Field(default=None, validation_alias="MCP_OAUTH_AUDIENCE")
    oauth_required_scopes: str = Field(validation_alias="MCP_OAUTH_REQUIRED_SCOPES", min_length=1)

    @property
    def required_oauth_scopes(self) -> list[str]:
        return self.oauth_required_scopes.split()
    db_user: str = Field(validation_alias="db_user")
    db_password: SecretStr = Field(validation_alias="db_password")
    db_host: str = Field(validation_alias="db_host")
    db_port: int = Field(validation_alias="db_port")
    db_name: str = Field(validation_alias="db_name")

    @property
    def database_url(self):
        return URL.create("postgresql+psycopg", username=self.db_user, password=self.db_password.get_secret_value(), host=self.db_host, port=self.db_port, database=self.db_name)


settings = MCPSettings()
