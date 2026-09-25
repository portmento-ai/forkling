from workspace.config import Settings


def test_database_settings_from_dotenv(tmp_path, monkeypatch):
    for key in ("db_user", "db_password", "db_host", "db_port", "db_name", "db_sslmode"):
        monkeypatch.delenv(key, raising=False)
    env = tmp_path / ".env"
    env.write_text(
        "db_user=app\ndb_password=p@ss:/word\ndb_host=localhost\ndb_port=5434\ndb_name=test_app\n"
    )
    config = Settings(
        _env_file=env,
        api_token="test-token-that-is-long-enough",
        public_base_url="https://apps.example.com",
    )
    url = config.database_url
    assert url.username == "app"
    assert url.password == "p@ss:/word"
    assert url.host == "localhost"
    assert url.port == 5434
    assert url.database == "test_app"


def test_database_sslmode_is_added_to_connection_url(tmp_path, monkeypatch):
    for key in ("db_user", "db_password", "db_host", "db_port", "db_name", "db_sslmode"):
        monkeypatch.delenv(key, raising=False)
    env = tmp_path / ".env"
    env.write_text(
        "db_user=app\ndb_password=password\ndb_host=ep-bold-star-a7rdpg55-pooler.ap-southeast-2.aws.neon.tech\ndb_port=5432\ndb_name=neondb\ndb_sslmode=require\n"
    )
    config = Settings(
        _env_file=env,
        api_token="test-token-that-is-long-enough",
        public_base_url="https://apps.example.com",
    )

    url = config.database_url
    assert url.username == "app"
    assert url.host == "ep-bold-star-a7rdpg55-pooler.ap-southeast-2.aws.neon.tech"
    assert url.database == "neondb"
    assert dict(url.query) == {"sslmode": "require"}


def test_cloud_smol_settings_use_smol_environment_variables(tmp_path):
    env = tmp_path / ".env"
    env.write_text(
        "\n".join(
            [
                "db_user=app",
                "db_password=password",
                "db_host=localhost",
                "db_port=5432",
                "db_name=test_app",
                "SMOL_TARGET=cloud",
                "SMOL_CLOUD_TOKEN=smk_test_token",
            ]
        )
    )
    config = Settings(
        _env_file=env,
        api_token="test-token-that-is-long-enough",
        public_base_url="https://apps.example.com",
    )
    assert config.smol_target == "cloud"
    assert config.smol_cloud_token.get_secret_value() == "smk_test_token"


def test_cloudflare_destination_requires_cloudflare_settings(tmp_path):
    env = tmp_path / ".env"
    env.write_text("db_user=app\ndb_password=password\ndb_host=localhost\ndb_port=5432\ndb_name=test_app\n")
    try:
        Settings(
            _env_file=env,
            api_token="test-token-that-is-long-enough",
            public_base_url="https://apps.example.com",
            publish_destination="cloudflare",
        )
    except ValueError as error:
        assert "CLOUDFLARE_ACCOUNT_ID" in str(error)
    else:
        raise AssertionError("expected Cloudflare settings validation to fail")
