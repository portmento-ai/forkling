from pathlib import Path
from typing import Literal

from pydantic import AliasChoices, Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="WORKSPACE_",
        env_file=Path(__file__).resolve().parent / ".env",
        extra="ignore",
    )

    db_user: str = Field(validation_alias="db_user")
    db_password: SecretStr = Field(validation_alias="db_password")
    db_host: str = Field(validation_alias="db_host")
    db_port: int = Field(validation_alias="db_port", ge=1, le=65535)
    db_name: str = Field(validation_alias="db_name")

    bridge_url: str | None = Field(default=None, validation_alias="BRIDGE_URL")
    bridge_api_token: SecretStr | None = Field(default=None, validation_alias="BRIDGE_API_TOKEN")

    @property
    def database_url(self) -> URL:
        return URL.create(
            "postgresql+psycopg",
            username=self.db_user,
            password=self.db_password.get_secret_value(),
            host=self.db_host,
            port=self.db_port,
            database=self.db_name,
        )
    root: Path = Path("/var/lib/platform/projects")
    public_base_url: str = Field(min_length=1)
    api_token: SecretStr = Field(min_length=24)
    max_file_bytes: int = Field(default=2 * 1024 * 1024, gt=0)
    max_source_bytes: int = Field(default=50 * 1024 * 1024, gt=0)
    max_files: int = Field(default=5000, gt=0)
    max_dist_bytes: int = Field(default=100 * 1024 * 1024, gt=0)
    max_batch_files: int = Field(default=100, gt=0)
    build_timeout: int = Field(default=300, ge=10, le=3600)
    build_cpus: int = Field(default=2, ge=1, le=16)
    build_memory_mb: int = Field(default=2048, ge=256, le=32768)
    build_storage_gb: int = Field(default=10, ge=1, le=100)
    max_concurrent_builds: int = Field(default=2, ge=1, le=32)
    build_target: Literal["smol", "lambda_microvm"] = "smol"
    # Smol's own environment variables make the backend explicit for operators.
    smol_target: Literal["local", "cloud"] = Field(
        default="local",
        validation_alias=AliasChoices("SMOL_TARGET", "WORKSPACE_SMOL_TARGET"),
    )
    smol_cloud_token: SecretStr | None = Field(
        default=None,
        validation_alias="SMOL_CLOUD_TOKEN",
    )
    smol_cloud_url: str | None = Field(
        default=None,
        validation_alias="SMOL_CLOUD_URL",
    )
    build_image: str = "node:22-bookworm-slim"
    published_builds_bucket: str | None = Field(
        default=None,
        validation_alias="WORKSPACE_PUBLISHED_BUILDS_BUCKET",
    )
    published_builds_prefix: str = Field(
        default="apps",
        validation_alias="WORKSPACE_PUBLISHED_BUILDS_PREFIX",
    )
    lambda_microvm_region: str | None = None
    lambda_microvm_image_arn: str | None = None
    lambda_microvm_artifact_bucket: str | None = None
    lambda_microvm_port: int = Field(default=8080, ge=1, le=65535)

    @model_validator(mode="after")
    def validate_build_target(self):
        if self.build_target == "smol" and self.smol_target == "cloud" and not self.smol_cloud_token:
            raise ValueError("SMOL_CLOUD_TOKEN is required when SMOL_TARGET=cloud")
        if self.build_target == "lambda_microvm":
            missing = [
                name for name, value in {
                    "lambda_microvm_region": self.lambda_microvm_region,
                    "lambda_microvm_image_arn": self.lambda_microvm_image_arn,
                    "lambda_microvm_artifact_bucket": self.lambda_microvm_artifact_bucket,
                }.items() if not value
            ]
            if missing:
                raise ValueError(f"Lambda MicroVM target requires: {', '.join(missing)}")
        return self


settings = Settings()
