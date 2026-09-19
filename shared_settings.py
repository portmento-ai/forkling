"""Shared Pydantic settings source configuration for the Python services."""

import os
from typing import Any

from pydantic_settings import AWSSecretsManagerSettingsSource, PydanticBaseSettingsSource


def customise_sources(
    settings_cls: type[Any],
    init_settings: PydanticBaseSettingsSource,
    env_settings: PydanticBaseSettingsSource,
    dotenv_settings: PydanticBaseSettingsSource,
    file_secret_settings: PydanticBaseSettingsSource,
) -> tuple[PydanticBaseSettingsSource, ...]:
    """Use AWS Secrets Manager only when explicitly enabled (for Compose)."""
    sources: tuple[PydanticBaseSettingsSource, ...] = (
        init_settings,
        env_settings,
        dotenv_settings,
        file_secret_settings,
    )
    if os.getenv("VIBE_CONFIG_SOURCE", "env").lower() != "aws":
        return sources

    secret_id = os.getenv("AWS_SECRETS_MANAGER_SECRET_ID")
    if not secret_id:
        raise RuntimeError(
            "AWS_SECRETS_MANAGER_SECRET_ID is required when VIBE_CONFIG_SOURCE=aws"
        )
    # Existing service settings use both lower-case database keys and
    # upper-case environment-style keys in their JSON secrets.
    return sources + (AWSSecretsManagerSettingsSource(settings_cls, secret_id, case_sensitive=False),)
