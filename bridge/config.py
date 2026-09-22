from pathlib import Path

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, PydanticBaseSettingsSource, SettingsConfigDict

from packages.correlation.shared_settings import customise_sources


class BridgeSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parent / ".env",
        extra="ignore",
    )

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

    sqlite_manager_root: Path = Field(default=Path("/data/sqlite"), validation_alias="SQLITE_MANAGER_ROOT")
    sqlite_manager_api_token: SecretStr | None = Field(default=None, validation_alias="SQLITE_MANAGER_API_TOKEN")
    neon_api_key: SecretStr | None = Field(default=None, validation_alias="NEON_API_KEY")
    neon_region_id: str | None = Field(default=None, validation_alias="NEON_REGION_ID")
    neon_org_id: str | None = Field(default=None, validation_alias="NEON_ORG_ID")


settings = BridgeSettings()
