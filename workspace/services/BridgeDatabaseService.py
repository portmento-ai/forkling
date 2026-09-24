import httpx

from packages.correlation import correlation_headers


class BridgeDatabaseError(Exception):
    pass


class BridgeDatabaseService:
    def __init__(self, config):
        self.config = config

    def provision_postgres(self, app_id) -> tuple[str, str]:
        response = self._request("POST", f"/internal/postgres/v1/apps/{app_id}/database")
        project_id = response.get("projectId")
        connection_uri = response.get("connectionUri")
        if not isinstance(project_id, str) or not isinstance(connection_uri, str) or not connection_uri.startswith("postgres"):
            raise BridgeDatabaseError("Bridge returned an invalid PostgreSQL database response")
        return project_id, connection_uri

    def delete_postgres(self, project_id: str) -> None:
        try:
            self._request("DELETE", f"/internal/postgres/v1/projects/{project_id}")
        except BridgeDatabaseError:
            pass

    def clone_postgres_schema(self, source_connection_uri: str, target_connection_uri: str) -> None:
        self._request("POST", "/internal/postgres/v1/schema/clone", json={
            "sourceConnectionUri": source_connection_uri, "targetConnectionUri": target_connection_uri,
        })

    def clone_sqlite_schema(self, source_app_id, source_user_id, target_app_id, target_user_id) -> None:
        self._request("POST", f"/internal/sqlite/v1/apps/{source_app_id}/users/{source_user_id}/forks/{target_app_id}/users/{target_user_id}/schema")

    def _request(self, method: str, path: str, json: dict | None = None) -> dict:
        if not self.config.bridge_url or self.config.bridge_api_token is None:
            raise BridgeDatabaseError("Database Bridge is not configured")
        try:
            response = httpx.request(
                method,
                f"{self.config.bridge_url.rstrip('/')}{path}",
                headers=correlation_headers({"Authorization": f"Bearer {self.config.bridge_api_token.get_secret_value()}"}),
                timeout=120, json=json,
            )
        except httpx.HTTPError as error:
            raise BridgeDatabaseError("Database Bridge is unavailable") from error
        if response.is_error:
            message = "Database Bridge rejected the request"
            try:
                error = response.json()
                if isinstance(error, dict) and isinstance(error.get("detail"), str):
                    message = error["detail"]
            except ValueError:
                pass
            raise BridgeDatabaseError(f"Database Bridge provisioning failed ({response.status_code}): {message}")
        try:
            payload = response.json()
        except ValueError as error:
            raise BridgeDatabaseError("Database Bridge returned an invalid response") from error
        if not isinstance(payload, dict):
            raise BridgeDatabaseError("Database Bridge returned an invalid response")
        return payload
