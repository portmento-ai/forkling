"""Apply idempotent SQL migrations for the workspace database."""

from pathlib import Path

from workspace.database.connection import engine


def main() -> None:
    migrations = sorted(
        Path(__file__).with_name("migrations").glob("migration_*.sql"),
        key=lambda path: int(path.stem.split("_")[-1]),
    )
    with engine.connect() as connection:
        for migration in migrations:
            connection.exec_driver_sql(migration.read_text())
            connection.commit()


if __name__ == "__main__":
    main()
