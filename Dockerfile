# syntax=docker/dockerfile:1
# ---------------------------------------------------------------------------
# ShortlistOS production image
#
# Stage 1 builds the React SPA. Stage 2 installs the Python dependencies,
# runs the offline test suite inside the image, and serves the SPA and the API
# from one Uvicorn process on port 8000.
# ---------------------------------------------------------------------------

FROM node:22-alpine AS frontend
WORKDIR /app/frontend

# Dependency layer: only re-runs when the lockfile changes.
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY frontend/ ./
RUN npm run build


FROM python:3.11-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY backend ./backend
COPY tests ./tests
COPY pytest.ini ./
COPY --from=frontend /app/frontend/dist ./frontend/dist

# The suite is fully offline (deterministic engine, fake GitHub), so it is a
# reliable build gate as well as a Jenkins stage.
RUN python -m pytest -q

RUN useradd --create-home --uid 10001 appuser \
    && mkdir -p /app/local_storage \
    && chown -R appuser:appuser /app

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import sys, urllib.request; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3).status == 200 else 1)"

CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*"]
