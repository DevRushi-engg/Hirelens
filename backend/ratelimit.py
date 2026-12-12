"""Per-client sliding-window rate limiting.

The deployment runs a single application container, so an in-process limiter is
sufficient and avoids another service. Keys combine the client IP with a bucket
name, which lets login attempts, screening uploads and Copilot calls have
different budgets. Behind CloudFront the viewer address is the first
``X-Forwarded-For`` hop.
"""

from __future__ import annotations

import math
import threading
import time
from collections import deque

WINDOW_SECONDS = 60


class SlidingWindowLimiter:
    """Thread-safe request counter with a rolling time window."""

    def __init__(self) -> None:
        self._events: dict[tuple[str, str], deque[float]] = {}
        self._lock = threading.Lock()

    def allow(self, client: str, bucket: str, limit: int) -> tuple[bool, int]:
        """Record a hit and return ``(allowed, retry_after_seconds)``."""

        if limit <= 0:
            return True, 0

        key = (client, bucket)
        now = time.monotonic()
        with self._lock:
            events = self._events.setdefault(key, deque())
            cutoff = now - WINDOW_SECONDS
            while events and events[0] <= cutoff:
                events.popleft()

            if len(events) >= limit:
                retry_after = max(1, math.ceil(events[0] + WINDOW_SECONDS - now))
                return False, retry_after

            events.append(now)
            return True, 0

    def reset(self) -> None:
        """Clear all counters (used by tests and on configuration changes)."""

        with self._lock:
            self._events.clear()


limiter = SlidingWindowLimiter()


def client_address(headers: dict[str, str], fallback: str | None) -> str:
    """Return the originating viewer address, trusting the first proxy hop."""

    forwarded = headers.get("x-forwarded-for", "")
    if forwarded:
        first = forwarded.split(",")[0].strip()
        if first:
            return first
    return fallback or "unknown"
