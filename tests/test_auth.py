"""Session authentication contract tests."""

from __future__ import annotations

from backend.auth import COOKIE_NAME, create_token


def test_api_requires_a_session(anon_client):
    response = anon_client.get("/api/jobs")
    assert response.status_code == 401
    assert response.json()["detail"] == "Authentication required."


def test_health_and_login_page_stay_public(anon_client):
    assert anon_client.get("/health").status_code == 200
    # The login routes must be reachable without a session.
    assert anon_client.get("/auth/me").status_code == 401
    assert anon_client.post("/auth/login", json={"password": "wrong"}).status_code == 401


def test_wrong_password_does_not_issue_a_cookie(anon_client, storage):
    response = anon_client.post("/auth/login", json={"password": "nope"})
    assert response.status_code == 401
    assert COOKIE_NAME not in response.cookies


def test_login_issues_httponly_cookie_and_unlocks_the_api(anon_client):
    response = anon_client.post("/auth/login", json={"password": "test-password"})
    assert response.status_code == 200
    assert response.json() == {"authenticated": True}
    cookie = response.headers["set-cookie"]
    assert "HttpOnly" in cookie
    assert "SameSite=lax" in cookie

    assert anon_client.get("/auth/me").json() == {"authenticated": True}
    assert anon_client.get("/api/jobs").status_code == 200


def test_logout_clears_the_session(anon_client):
    anon_client.post("/auth/login", json={"password": "test-password"})
    assert anon_client.get("/api/jobs").status_code == 200

    assert anon_client.post("/auth/logout").status_code == 200
    assert anon_client.get("/api/jobs").status_code == 401


def test_tampered_or_expired_tokens_are_rejected(anon_client):
    anon_client.cookies.set(COOKIE_NAME, "9999999999.deadbeef")
    assert anon_client.get("/api/jobs").status_code == 401

    anon_client.cookies.set(COOKIE_NAME, create_token(ttl_hours=-1))
    assert anon_client.get("/api/jobs").status_code == 401

    anon_client.cookies.set(COOKIE_NAME, "not-a-token")
    assert anon_client.get("/api/jobs").status_code == 401
