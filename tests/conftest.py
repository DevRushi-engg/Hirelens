"""Shared pytest fixtures.

The suite runs fully offline: Gemini is disabled, storage is a temporary SQLite
database and the GitHub verifier is stubbed anywhere the API is exercised.
"""

from __future__ import annotations

import os
import tempfile

# Must be set before any backend module is imported.
os.environ["GEMINI_API_KEY"] = ""
os.environ["STORAGE_MODE"] = "local"
os.environ["LOCAL_DATA_DIR"] = tempfile.mkdtemp(prefix="shortlistos-tests-")
os.environ["SHORTLISTOS_ADMIN_PASSWORD"] = "test-password"
os.environ["SHORTLISTOS_SESSION_SECRET"] = "test-session-secret-0123456789"
os.environ["SHORTLISTOS_COOKIE_SECURE"] = "false"
os.environ["RATE_LIMIT_ENABLED"] = "false"

TEST_PASSWORD = os.environ["SHORTLISTOS_ADMIN_PASSWORD"]

import pytest
from fastapi.testclient import TestClient

from backend import main as main_module
from backend.agents import pipeline
from backend.models import (
    Candidate,
    EvidenceItem,
    GateResult,
    GithubVerification,
    InterviewQuestion,
    Job,
)
from backend.sample_data import SAMPLE_JOB
from backend.storage import LocalStorageBackend, utc_now_iso


@pytest.fixture(autouse=True)
def fake_github(monkeypatch):
    """Never hit the live GitHub API from the API/agent tests."""

    def _fake_verify(username: str | None) -> GithubVerification:
        if not username:
            return GithubVerification()
        return GithubVerification(
            username=username,
            verified=True,
            public_repos=17,
            top_languages=["Python", "TypeScript"],
            recent_repos=[
                {
                    "name": "fake-repo",
                    "html_url": f"https://github.com/{username}/fake-repo",
                    "description": "Fixture repository",
                    "language": "Python",
                    "stars": 3,
                    "updated_at": "2026-01-01T00:00:00Z",
                }
            ],
            verdict="Verified live on GitHub (test fixture)",
        )

    monkeypatch.setattr(pipeline, "verify_github_profile", _fake_verify)
    return _fake_verify


@pytest.fixture
def storage(tmp_path):
    backend = LocalStorageBackend(tmp_path / "data")
    yield backend
    backend.close()


@pytest.fixture
def sample_job(storage) -> Job:
    job = Job(
        **SAMPLE_JOB.model_dump(),
        job_id="job_test",
        created_at=utc_now_iso(),
        candidate_count=0,
        shortlisted_count=0,
    )
    return storage.save_job(job)


@pytest.fixture(autouse=True)
def reset_rate_limiter():
    """Keep counters from leaking between tests."""

    from backend.ratelimit import limiter

    limiter.reset()
    yield
    limiter.reset()


@pytest.fixture
def anon_client(storage, monkeypatch) -> TestClient:
    """Unauthenticated API client (used to assert 401 behaviour)."""

    monkeypatch.setattr(main_module, "get_storage", lambda: storage)
    with TestClient(main_module.app) as test_client:
        yield test_client


@pytest.fixture
def client(anon_client) -> TestClient:
    """API client with a valid recruiter session."""

    response = anon_client.post("/auth/login", json={"password": TEST_PASSWORD})
    assert response.status_code == 200, response.text
    yield anon_client


def _evidence() -> list[EvidenceItem]:
    return [
        EvidenceItem(
            dimension="technical_skills",
            score=82,
            reasoning="Strong stack coverage.",
            verbatim_quote="Built React and TypeScript interfaces used by 9,000 weekly shoppers.",
        ),
        EvidenceItem(
            dimension="experience_depth",
            score=74,
            reasoning="Four years of delivery experience.",
            verbatim_quote="Full-stack developer with 4 years of experience building web applications.",
        ),
        EvidenceItem(
            dimension="project_impact",
            score=66,
            reasoning="Some quantified outcomes.",
            verbatim_quote="Improved the cart abandonment dashboard load time from 3.1s to 1.7s.",
        ),
        EvidenceItem(
            dimension="role_alignment",
            score=71,
            reasoning="Relevant product engineering background.",
            verbatim_quote="Maintained Python services for order orchestration and PostgreSQL reporting queries.",
        ),
    ]


def _interview_kit() -> list[InterviewQuestion]:
    return [
        InterviewQuestion(
            category="technical",
            question="How do you structure a React feature end to end?",
            target_gap="React",
            strong_answer_signal="Explains state, API contracts and rollout.",
        ),
        InterviewQuestion(
            category="technical",
            question="Describe a PostgreSQL query you tuned.",
            target_gap="PostgreSQL",
            strong_answer_signal="Shows measurement before and after.",
        ),
        InterviewQuestion(
            category="gap_probe",
            question="How would you close the Docker gap?",
            target_gap="Docker",
            strong_answer_signal="Concrete plan with milestones.",
        ),
        InterviewQuestion(
            category="gap_probe",
            question="What AWS work have you actually shipped?",
            target_gap="AWS",
            strong_answer_signal="Separates personal work from team output.",
        ),
        InterviewQuestion(
            category="behavioral",
            question="Tell me about an incident you owned.",
            target_gap="reliability",
            strong_answer_signal="Clear timeline and prevention step.",
        ),
    ]


def build_candidate(candidate_id: str = "cand0001", job_id: str = "job_test", **overrides) -> Candidate:
    """Create a fully valid Candidate for tool and API tests."""

    payload: dict = {
        "candidate_id": candidate_id,
        "job_id": job_id,
        "created_at": utc_now_iso(),
        "display_name": "Candidate CAND00",
        "real_name": "Riya Deshmukh",
        "email": "riya.deshmukh@example.com",
        "github_username": "riya-dev",
        "blind_mode": False,
        "identity_revealed": False,
        "s3_key": f"resumes/{job_id}/{candidate_id}.pdf",
        "filename": "riya_deshmukh.pdf",
        "stage": "REVIEW",
        "overall_score": 68,
        "summary": "Relevant product engineering experience with a measurable checkout impact.",
        "prompt_injection_detected": False,
        "prompt_injection_snippet": None,
        "hard_gates": [
            GateResult(constraint="Must-have skill: React", passed=True, evidence="Built React interfaces."),
            GateResult(constraint="Must-have skill: Docker", passed=False, evidence="Not mentioned."),
            GateResult(constraint="Minimum experience: 5 years", passed=False, evidence="4 years."),
        ],
        "evidence_scores": _evidence(),
        "github_verification": GithubVerification(
            username="riya-dev",
            verified=True,
            public_repos=11,
            top_languages=["TypeScript"],
            recent_repos=[],
            verdict="Verified live on GitHub: 11 public repos",
        ),
        "skill_gaps": ["Docker", "AWS"],
        "interview_kit": _interview_kit(),
        "outreach_subject": "Next step: Senior Full-Stack Engineer",
        "outreach_body": "Hi Riya, we would like to schedule a conversation.",
    }
    payload.update(overrides)
    return Candidate(**payload)


@pytest.fixture
def make_candidate():
    return build_candidate
