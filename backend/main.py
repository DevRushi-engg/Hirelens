"""FastAPI application: REST API, multi-agent screening and SPA hosting.

Run locally with::

    uvicorn backend.main:app --reload --port 8000

The same process serves the built React app from ``frontend/dist`` when it
exists, so a single container can host the API and the SPA on one port.
"""

from __future__ import annotations

import logging
import uuid
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from backend.agents.pipeline import run_copilot, screen_candidate
from backend.auth import is_authenticated, router as auth_router
from backend.config import get_settings
from backend.ratelimit import client_address, limiter
from backend.models import (
    Candidate,
    CandidatePatch,
    CopilotRequest,
    CopilotResponse,
    Job,
    JobCreate,
)
from backend.sample_data import SAMPLE_JOB, generate_sample_resumes
from backend.storage import get_storage, utc_now_iso
from backend.tools import build_ics_invite, export_candidates_csv

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("shortlistos.api")

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB per resume
MAX_FILES_PER_SCREEN = 20
StageFilter = Literal["SHORTLISTED", "REVIEW", "REJECTED"]

FRONTEND_DIST = Path(__file__).resolve().parents[1] / "frontend" / "dist"

app = FastAPI(
    title="ShortlistOS",
    description="Evidence-first multi-agent hiring assistant",
    version="1.0.0",
)

app.include_router(auth_router)

_settings_at_import = get_settings()
if _settings_at_import.STORAGE_MODE == "aws" and not _settings_at_import.auth_configured:
    raise RuntimeError(
        "SHORTLISTOS_ADMIN_PASSWORD and SHORTLISTOS_SESSION_SECRET are required "
        "when STORAGE_MODE=aws; refusing to expose candidate data without a login."
    )


def _rate_bucket(path: str) -> tuple[str, int] | None:
    """Map a request path to a limiter bucket and its per-minute budget."""

    settings = get_settings()
    if not settings.RATE_LIMIT_ENABLED:
        return None
    if path == "/auth/login":
        return "login", settings.RATE_LIMIT_LOGIN_PER_MINUTE
    if path.startswith("/api/") and path.endswith("/screen"):
        return "screen", settings.RATE_LIMIT_SCREEN_PER_MINUTE
    if path.startswith("/api/") and path.endswith("/copilot"):
        return "copilot", settings.RATE_LIMIT_COPILOT_PER_MINUTE
    if path.startswith("/api/"):
        return "api", settings.RATE_LIMIT_API_PER_MINUTE
    return None


@app.middleware("http")
async def protect_requests(request: Request, call_next):
    """Rate-limit abusive callers, then require a session for the JSON API."""

    path = request.url.path
    bucket = _rate_bucket(path)
    if bucket is not None:
        forwarded = {key.lower(): value for key, value in request.headers.items()}
        client = client_address(forwarded, request.client.host if request.client else None)
        allowed, retry_after = limiter.allow(client, *bucket)
        if not allowed:
            return JSONResponse(
                status_code=429,
                content={"detail": f"Too many requests. Retry in {retry_after} seconds."},
                headers={"Retry-After": str(retry_after)},
            )

    if path.startswith("/api/") and not is_authenticated(request):
        return JSONResponse(status_code=401, content={"detail": "Authentication required."})

    return await call_next(request)


# Added last so CORS stays the outermost middleware, including on 401/429.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Health
# ---------------------------------------------------------------------------
@app.get("/health")
def health() -> dict:
    """Liveness probe used by Docker, Jenkins and the frontend badge."""

    settings = get_settings()
    return {
        "status": "ok",
        "storage_mode": settings.STORAGE_MODE,
        "gemini_configured": bool(settings.GEMINI_API_KEY.strip()),
        "model": settings.GEMINI_MODEL,
    }


# ---------------------------------------------------------------------------
# Jobs
# ---------------------------------------------------------------------------
@app.get("/api/jobs", response_model=list[Job])
def list_jobs() -> list[Job]:
    return get_storage().list_jobs()


@app.post("/api/jobs", response_model=Job, status_code=201)
def create_job(payload: JobCreate) -> Job:
    job = Job(
        **payload.model_dump(),
        job_id=uuid.uuid4().hex,
        created_at=utc_now_iso(),
        candidate_count=0,
        shortlisted_count=0,
    )
    return get_storage().save_job(job)


@app.post("/api/jobs/seed-sample", response_model=Job, status_code=201)
def seed_sample_job() -> Job:
    """Create the demo Senior Full-Stack Engineer role."""

    storage = get_storage()
    job = Job(
        **SAMPLE_JOB.model_dump(),
        job_id=uuid.uuid4().hex,
        created_at=utc_now_iso(),
        candidate_count=0,
        shortlisted_count=0,
    )
    return storage.save_job(job)


@app.get("/api/jobs/{job_id}", response_model=Job)
def get_job(job_id: str) -> Job:
    job = get_storage().get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail=f"Job '{job_id}' not found")
    return job


@app.delete("/api/jobs/{job_id}", status_code=204)
def delete_job(job_id: str) -> Response:
    storage = get_storage()
    if storage.get_job(job_id) is None:
        raise HTTPException(status_code=404, detail=f"Job '{job_id}' not found")
    storage.delete_job(job_id)
    return Response(status_code=204)


# ---------------------------------------------------------------------------
# Candidates
# ---------------------------------------------------------------------------
@app.get("/api/jobs/{job_id}/candidates", response_model=list[Candidate])
def list_candidates(job_id: str, stage: StageFilter | None = Query(default=None)) -> list[Candidate]:
    storage = get_storage()
    if storage.get_job(job_id) is None:
        raise HTTPException(status_code=404, detail=f"Job '{job_id}' not found")
    return storage.list_candidates(job_id, stage=stage)


def _validate_uploads(files: list[UploadFile]) -> None:
    if not files:
        raise HTTPException(status_code=400, detail="Upload at least one PDF resume.")
    if len(files) > MAX_FILES_PER_SCREEN:
        raise HTTPException(
            status_code=400,
            detail=f"Too many files. Screen at most {MAX_FILES_PER_SCREEN} resumes at once.",
        )
    for upload in files:
        name = (upload.filename or "").lower()
        if not name.endswith(".pdf"):
            raise HTTPException(
                status_code=400, detail=f"'{upload.filename}' is not a PDF file."
            )


@app.post("/api/jobs/{job_id}/screen", response_model=list[Candidate], status_code=201)
async def screen_resumes(
    job_id: str,
    files: list[UploadFile] = File(...),
    blind_mode: bool = Form(False),
) -> list[Candidate]:
    """Upload PDFs, run the multi-agent pipeline and persist the candidates."""

    storage = get_storage()
    job = storage.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail=f"Job '{job_id}' not found")

    _validate_uploads(files)

    payloads: list[tuple[str, bytes]] = []
    for upload in files:
        content = await upload.read()
        if len(content) > MAX_UPLOAD_BYTES:
            raise HTTPException(
                status_code=400,
                detail=f"'{upload.filename}' exceeds the 10 MB limit.",
            )
        if not content.startswith(b"%PDF"):
            raise HTTPException(
                status_code=400, detail=f"'{upload.filename}' is not a valid PDF document."
            )
        payloads.append((upload.filename or "resume.pdf", content))

    screened: list[Candidate] = []
    for filename, content in payloads:
        try:
            candidate = await screen_candidate(job, filename, content, blind_mode=blind_mode)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"'{filename}': {exc}") from exc
        except Exception as exc:  # noqa: BLE001 - report which file failed, never leak a traceback
            logger.exception("Screening failed for %s", filename)
            raise HTTPException(
                status_code=502,
                detail=f"Screening failed for '{filename}': {type(exc).__name__}",
            ) from exc
        storage.save_candidate(candidate, content)
        screened.append(candidate)

    return screened


@app.post(
    "/api/jobs/{job_id}/seed-candidates",
    response_model=list[Candidate],
    status_code=201,
)
async def seed_candidates(
    job_id: str, blind_mode: bool = Query(default=False)
) -> list[Candidate]:
    """Generate the three demo PDFs and run the real pipeline on them."""

    storage = get_storage()
    job = storage.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail=f"Job '{job_id}' not found")

    screened: list[Candidate] = []
    for filename, content in generate_sample_resumes():
        candidate = await screen_candidate(job, filename, content, blind_mode=blind_mode)
        storage.save_candidate(candidate, content)
        screened.append(candidate)
    return screened


@app.patch(
    "/api/jobs/{job_id}/candidates/{candidate_id}",
    response_model=Candidate,
)
def patch_candidate(job_id: str, candidate_id: str, patch: CandidatePatch) -> Candidate:
    """Update stage, reveal identity or edit the outreach draft."""

    storage = get_storage()
    if storage.get_job(job_id) is None:
        raise HTTPException(status_code=404, detail=f"Job '{job_id}' not found")
    updated = storage.patch_candidate(job_id, candidate_id, patch)
    if updated is None:
        raise HTTPException(status_code=404, detail=f"Candidate '{candidate_id}' not found")
    return updated


# ---------------------------------------------------------------------------
# Actions: calendar invite, CSV export, copilot
# ---------------------------------------------------------------------------
@app.get("/api/jobs/{job_id}/candidates/{candidate_id}/invite.ics")
def candidate_invite(job_id: str, candidate_id: str) -> Response:
    storage = get_storage()
    job = storage.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail=f"Job '{job_id}' not found")
    candidate = storage.get_candidate(job_id, candidate_id)
    if candidate is None:
        raise HTTPException(status_code=404, detail=f"Candidate '{candidate_id}' not found")

    return Response(
        content=build_ics_invite(candidate, job),
        media_type="text/calendar; charset=utf-8",
        headers={
            "Content-Disposition": (
                f'attachment; filename="shortlistos_{candidate_id[:8]}_interview.ics"'
            )
        },
    )


@app.get("/api/jobs/{job_id}/export.csv")
def export_csv(job_id: str) -> Response:
    storage = get_storage()
    if storage.get_job(job_id) is None:
        raise HTTPException(status_code=404, detail=f"Job '{job_id}' not found")

    csv_text = export_candidates_csv(storage.list_candidates(job_id))
    return Response(
        content=csv_text,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="shortlistos_{job_id[:8]}_export.csv"'
        },
    )


@app.post("/api/jobs/{job_id}/copilot", response_model=CopilotResponse)
async def copilot(job_id: str, payload: CopilotRequest) -> CopilotResponse:
    storage = get_storage()
    if storage.get_job(job_id) is None:
        raise HTTPException(status_code=404, detail=f"Job '{job_id}' not found")
    try:
        return await run_copilot(job_id, payload.message, storage)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# ---------------------------------------------------------------------------
# SPA hosting (present only after the frontend has been built)
# ---------------------------------------------------------------------------
if FRONTEND_DIST.is_dir():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")


@app.get("/{full_path:path}", include_in_schema=False)
def spa_fallback(full_path: str) -> FileResponse:
    """Serve the React app for client-side routes such as ``/jobs/<id>``."""

    if full_path.startswith("api/") or full_path == "health":
        raise HTTPException(status_code=404, detail="Not found")

    if full_path:
        requested = (FRONTEND_DIST / full_path).resolve()
        # Prevent path traversal outside the build directory.
        if FRONTEND_DIST.is_dir() and requested.is_file() and FRONTEND_DIST.resolve() in requested.parents:
            return FileResponse(requested)

    index = FRONTEND_DIST / "index.html"
    if index.is_file():
        return FileResponse(index)

    raise HTTPException(
        status_code=404,
        detail="Frontend build not found. Run `npm run build` inside frontend/.",
    )
