"""Pydantic v2 schemas shared by the API, storage layer and agents.

This module is the single source of truth for the JSON contract between the
FastAPI backend and the React frontend. Field names must not drift.
"""

from typing import Literal

from pydantic import BaseModel, Field

Stage = Literal["SHORTLISTED", "REVIEW", "REJECTED"]
Dimension = Literal[
    "technical_skills",
    "experience_depth",
    "project_impact",
    "role_alignment",
]
QuestionCategory = Literal["technical", "gap_probe", "behavioral"]


# ---------------------------------------------------------------------------
# Jobs
# ---------------------------------------------------------------------------
class JobCreate(BaseModel):
    """Payload accepted when a recruiter creates a new role."""

    title: str
    department: str
    location: str
    description: str
    must_have_skills: list[str]
    nice_to_have_skills: list[str]
    min_years_experience: int
    shortlist_threshold: int = 75


class Job(JobCreate):
    """A persisted job posting with live candidate counters."""

    job_id: str
    created_at: str
    candidate_count: int = 0
    shortlisted_count: int = 0


# ---------------------------------------------------------------------------
# Candidate evaluation building blocks
# ---------------------------------------------------------------------------
class EvidenceItem(BaseModel):
    """One scored dimension backed by a verbatim resume quote."""

    dimension: Dimension
    score: int = Field(ge=0, le=100)
    reasoning: str
    verbatim_quote: str


class GateResult(BaseModel):
    """A single hard requirement check (must-have skill or experience)."""

    constraint: str
    passed: bool
    evidence: str


class GithubVerification(BaseModel):
    """Result of checking a candidate's public GitHub activity."""

    username: str | None = None
    verified: bool = False
    public_repos: int = 0
    top_languages: list[str] = Field(default_factory=list)
    recent_repos: list[dict] = Field(default_factory=list)
    verdict: str = "No GitHub profile listed"


class InterviewQuestion(BaseModel):
    """A tailored interview question with a scoring rubric."""

    category: QuestionCategory
    question: str
    target_gap: str
    strong_answer_signal: str


# ---------------------------------------------------------------------------
# Candidate
# ---------------------------------------------------------------------------
class Candidate(BaseModel):
    """A fully evaluated candidate, persisted per job."""

    candidate_id: str
    job_id: str
    created_at: str

    display_name: str
    real_name: str
    email: str
    github_username: str | None = None

    blind_mode: bool
    identity_revealed: bool

    s3_key: str
    filename: str

    stage: Stage
    overall_score: int = Field(ge=0, le=100)
    summary: str

    prompt_injection_detected: bool
    prompt_injection_snippet: str | None = None

    hard_gates: list[GateResult]
    evidence_scores: list[EvidenceItem]

    github_verification: GithubVerification

    skill_gaps: list[str]
    interview_kit: list[InterviewQuestion]

    outreach_subject: str
    outreach_body: str


class CandidatePatch(BaseModel):
    """Fields a recruiter may edit after screening."""

    stage: Stage | None = None
    identity_revealed: bool | None = None
    outreach_subject: str | None = None
    outreach_body: str | None = None


# ---------------------------------------------------------------------------
# Recruiter Copilot
# ---------------------------------------------------------------------------
class CopilotRequest(BaseModel):
    message: str


class CopilotResponse(BaseModel):
    reply: str
    actions_taken: list[str]
    updated_candidate_ids: list[str]
