"""Provider-neutral OpenID Connect JWT verification for the MCP server."""

import asyncio
from collections.abc import Mapping
import logging
from typing import Any

import jwt
from mcp.server.auth.provider import AccessToken

from config import settings


logger = logging.getLogger(__name__)


class OidcJwtTokenVerifier:
    """Verify RS256 bearer JWTs with the configured issuer and JWKS."""

    def __init__(self) -> None:
        self._jwks = jwt.PyJWKClient(settings.oauth_jwks_url)

    async def verify_token(self, token: str) -> AccessToken | None:
        try:
            return await asyncio.to_thread(self._verify, token)
        except jwt.PyJWTError as error:
            # Log the verification reason only. Never log the bearer token or
            # decoded user claims because both are credentials/sensitive data.
            logger.warning("OIDC bearer token rejected: %s", error)
            return None
        except Exception:
            logger.exception("OIDC bearer token verification failed unexpectedly")
            return None

    def _verify(self, token: str) -> AccessToken:
        signing_key = self._jwks.get_signing_key_from_jwt(token)
        required_claims = ["sub", "exp", "iss"]
        decode_options = {"require": required_claims, "verify_aud": bool(settings.oauth_audience)}
        decode_arguments: dict[str, Any] = {}
        if settings.oauth_audience:
            required_claims.append("aud")
            decode_arguments["audience"] = settings.oauth_audience
        claims = jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256"],
            issuer=settings.oauth_issuer_url,
            options=decode_options,
            **decode_arguments,
        )
        return AccessToken(
            token=token,
            client_id=str(claims.get("client_id") or claims.get("azp") or "oauth-client"),
            subject=str(claims["sub"]),
            scopes=_scopes(claims),
            expires_at=int(claims["exp"]),
            # The required scope is enforced by the MCP auth middleware.
            resource=settings.oauth_resource_url,
            claims=claims,
        )


def _scopes(claims: Mapping[str, Any]) -> list[str]:
    scope = claims.get("scope", "")
    if isinstance(scope, str):
        return scope.split()
    if isinstance(scope, list) and all(isinstance(item, str) for item in scope):
        return scope
    return []
