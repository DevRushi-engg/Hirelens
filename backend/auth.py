"""Session authentication for the recruiter UI and the JSON API.

Design
------
* A single recruiter password is configured through the environment
  (``SHORTLISTOS_ADMIN_PASSWORD``). The password is never stored in the SPA.
* Successful login sets an ``HttpOnly`` cookie containing an expiry timestamp
  and an HMAC-SHA256 signature made with ``SHORTLISTOS_SESSION_SECRET``.
* The token is stateless: no server-side session table, no database access on
  every request. Rotating the signing secret invalidates every session.
* ``Secure`` is configurable because local development runs on HTTP while the
  deployed app sits behind CloudFront with TLS.
"""

from __future__ import annotations

import hashlib
import hmac
import time

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

from backend.config import get_settings

COOKIE_NAME = "shortlistos_session"
COOKIE_PATH = "/"
_TOKEN_VERSION = "v1"


class LoginRequest(BaseModel):
    """Payload for :func:`login`."""

    password: str


class AuthStatus(BaseModel):
    """Response for :func:`me` and :func:`login`."""

    authenticated: bool


router = APIRouter(prefix="/auth", tags=["auth"])


# ---------------------------------------------------------------------------
# Token helpers
# ---------------------------------------------------------------------------
def _sign(expires_at: int, secret: str) -> str:
    message = f"{_TOKEN_VERSION}|{expires_at}".encode()
    return hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()


def create_token(ttl_hours: int | None = None) -> str:
    """Return ``<expiry>.<signature>`` for a new session."""

    settings = get_settings()
    ttl = ttl_hours if ttl_hours is not None else settings.SESSION_TTL_HOURS
    expires_at = int(time.time()) + ttl * 3600
    return f"{expires_at}.{_sign(expires_at, settings.SHORTLISTOS_SESSION_SECRET)}"


def verify_token(token: str | None) -> bool:
    """Return True when the cookie is well formed, signed and unexpired."""

    if not token or "." not in token:
        return False
    raw_expiry, signature = token.split(".", 1)
    try:
        expires_at = int(raw_expiry)
    except ValueError:
        return False
    if expires_at <= int(time.time()):
        return False
    expected = _sign(expires_at, get_settings().SHORTLISTOS_SESSION_SECRET)
    return hmac.compare_digest(signature, expected)


def is_authenticated(request: Request) -> bool:
    """True when the current request carries a valid session cookie."""

    settings = get_settings()
    if not settings.auth_configured:
        # Local development / tests without a password configured.
        return True
    return verify_token(request.cookies.get(COOKIE_NAME))


def _cookie_secure(request: Request) -> bool:
    settings = get_settings()
    if settings.SHORTLISTOS_COOKIE_SECURE:
        return True
    forwarded = request.headers.get("x-forwarded-proto", "").split(",")[0].strip()
    return request.url.scheme == "https" or forwarded == "https"


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------
@router.post("/login", response_model=AuthStatus)
def login(payload: LoginRequest, request: Request, response: Response) -> AuthStatus:
    """Check the recruiter password and issue an HttpOnly session cookie."""

    settings = get_settings()
    if not settings.auth_configured:
        raise HTTPException(status_code=503, detail="Authentication is not configured.")

    if not hmac.compare_digest(payload.password, settings.SHORTLISTOS_ADMIN_PASSWORD):
        raise HTTPException(status_code=401, detail="Incorrect password.")

    ttl_seconds = settings.SESSION_TTL_HOURS * 3600
    response.set_cookie(
        key=COOKIE_NAME,
        value=create_token(),
        max_age=ttl_seconds,
        httponly=True,
        samesite="lax",
        secure=_cookie_secure(request),
        path=COOKIE_PATH,
    )
    return AuthStatus(authenticated=True)


@router.post("/logout", response_model=AuthStatus)
def logout(response: Response) -> AuthStatus:
    """Clear the session cookie."""

    response.delete_cookie(key=COOKIE_NAME, path=COOKIE_PATH)
    return AuthStatus(authenticated=False)


@router.get("/me", response_model=AuthStatus)
def me(request: Request) -> AuthStatus:
    """Tell the SPA whether it already has a valid session."""

    if not is_authenticated(request):
        raise HTTPException(status_code=401, detail="Not authenticated.")
    return AuthStatus(authenticated=True)
