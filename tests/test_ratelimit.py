"""Rate-limit unit tests and one middleware integration test."""

from __future__ import annotations

from backend.config import get_settings
from backend.ratelimit import SlidingWindowLimiter, client_address


def test_sliding_window_allows_then_blocks():
    limiter = SlidingWindowLimiter()
    assert limiter.allow("1.2.3.4", "login", 2) == (True, 0)
    assert limiter.allow("1.2.3.4", "login", 2) == (True, 0)

    allowed, retry_after = limiter.allow("1.2.3.4", "login", 2)
    assert allowed is False
    assert 1 <= retry_after <= 60


def test_buckets_and_clients_are_independent():
    limiter = SlidingWindowLimiter()
    assert limiter.allow("1.1.1.1", "login", 1)[0] is True
    assert limiter.allow("1.1.1.1", "login", 1)[0] is False
    # A different client or a different bucket still has budget.
    assert limiter.allow("2.2.2.2", "login", 1)[0] is True
    assert limiter.allow("1.1.1.1", "screen", 1)[0] is True


def test_client_address_prefers_the_first_forwarded_hop():
    assert client_address({"x-forwarded-for": "9.9.9.9, 10.0.0.1"}, "10.0.0.2") == "9.9.9.9"
    assert client_address({}, "10.0.0.2") == "10.0.0.2"
    assert client_address({}, None) == "unknown"


def test_login_middleware_returns_429_with_retry_after(anon_client, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
    monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_PER_MINUTE", 2)

    assert anon_client.post("/auth/login", json={"password": "wrong"}).status_code == 401
    assert anon_client.post("/auth/login", json={"password": "wrong"}).status_code == 401

    response = anon_client.post("/auth/login", json={"password": "wrong"})
    assert response.status_code == 429
    assert response.headers["retry-after"].isdigit()
    assert "Retry in" in response.json()["detail"]
