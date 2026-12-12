"""AWS storage backend tests against an in-memory S3 + DynamoDB (moto).

These cover the exact failure mode that only appears at runtime: DynamoDB has no
float type and boto3 needs a document-aware client. Running the real backend
through moto keeps the suite offline while exercising real serialization,
pagination, count refresh and S3 cleanup.
"""

from __future__ import annotations

from decimal import Decimal

import pytest
from moto import mock_aws

from backend.models import CandidatePatch, Job
from backend.sample_data import SAMPLE_JOB
from backend.storage import AwsStorageBackend, _from_dynamo, _to_dynamo, utc_now_iso
from tests.conftest import build_candidate

BUCKET = "shortlistos-test-bucket"
JOBS_TABLE = "ShortlistOS_Jobs_Test"
CANDIDATES_TABLE = "ShortlistOS_Candidates_Test"


@pytest.fixture
def aws_storage(monkeypatch, tmp_path):
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "testing")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "testing")
    monkeypatch.setenv("AWS_DEFAULT_REGION", "ap-south-1")
    monkeypatch.setenv("AWS_SESSION_TOKEN", "testing")

    with mock_aws():
        backend = AwsStorageBackend(
            region="ap-south-1",
            bucket=BUCKET,
            jobs_table=JOBS_TABLE,
            candidates_table=CANDIDATES_TABLE,
        )
        yield backend
        backend.close()


@pytest.fixture
def job(aws_storage) -> Job:
    record = Job(
        **SAMPLE_JOB.model_dump(),
        job_id="job_aws",
        created_at=utc_now_iso(),
        candidate_count=0,
        shortlisted_count=0,
    )
    return aws_storage.save_job(record)


def test_dynamo_helpers_round_trip_floats_and_nested_documents():
    document = {
        "score": 82.5,
        "count": 3,
        "flag": True,
        "empty": None,
        "nested": [{"value": 0.1}, "text"],
    }
    converted = _to_dynamo(document)

    assert converted["score"] == Decimal("82.5")
    assert converted["count"] == 3
    assert converted["flag"] is True
    assert converted["nested"][0]["value"] == Decimal("0.1")

    restored = _from_dynamo(converted)
    assert restored["score"] == 82.5
    assert restored["nested"][0]["value"] == 0.1


def test_save_and_get_job_round_trips_every_field(aws_storage, job):
    loaded = aws_storage.get_job(job.job_id)

    assert loaded is not None
    assert loaded.title == job.title
    assert loaded.must_have_skills == job.must_have_skills
    assert loaded.nice_to_have_skills == job.nice_to_have_skills
    assert loaded.shortlist_threshold == job.shortlist_threshold
    assert loaded.min_years_experience == job.min_years_experience
    assert loaded.description == job.description


def test_list_jobs_is_newest_first(aws_storage, job):
    older = job.model_copy(update={"job_id": "job_older", "created_at": "2026-01-01T00:00:00+00:00"})
    newer = job.model_copy(update={"job_id": "job_newer", "created_at": "2026-06-01T00:00:00+00:00"})
    aws_storage.save_job(older)
    aws_storage.save_job(newer)

    assert [item.job_id for item in aws_storage.list_jobs()] == ["job_aws", "job_newer", "job_older"]


def test_save_candidate_stores_pdf_and_refreshes_counts(aws_storage, job):
    candidate = build_candidate(job_id=job.job_id, stage="SHORTLISTED", overall_score=91)
    aws_storage.save_candidate(candidate, pdf_bytes=b"%PDF-1.4 fake resume")

    stored = aws_storage.get_candidate(job.job_id, candidate.candidate_id)
    assert stored is not None
    assert stored.overall_score == 91
    assert stored.stage == "SHORTLISTED"
    assert stored.evidence_scores[0].verbatim_quote.startswith("Built React")
    assert aws_storage.get_resume_bytes(job.job_id, candidate.candidate_id) == b"%PDF-1.4 fake resume"

    refreshed = aws_storage.get_job(job.job_id)
    assert refreshed.candidate_count == 1
    assert refreshed.shortlisted_count == 1


def test_list_candidates_filters_by_stage_and_sorts_by_score(aws_storage, job):
    aws_storage.save_candidate(build_candidate("cand_review", job.job_id, stage="REVIEW", overall_score=68))
    aws_storage.save_candidate(build_candidate("cand_high", job.job_id, stage="SHORTLISTED", overall_score=93))
    aws_storage.save_candidate(build_candidate("cand_low", job.job_id, stage="SHORTLISTED", overall_score=80))

    all_candidates = aws_storage.list_candidates(job.job_id)
    shortlisted = aws_storage.list_candidates(job.job_id, "SHORTLISTED")

    assert [c.candidate_id for c in all_candidates] == ["cand_high", "cand_low", "cand_review"]
    assert [c.candidate_id for c in shortlisted] == ["cand_high", "cand_low"]


def test_patch_candidate_reveals_identity_and_persists(aws_storage, job):
    candidate = build_candidate(job_id=job.job_id, blind_mode=True, identity_revealed=False)
    stored = aws_storage.save_candidate(candidate)
    assert stored.display_name.startswith("Candidate ")

    patched = aws_storage.patch_candidate(
        job.job_id,
        candidate.candidate_id,
        CandidatePatch(identity_revealed=True, stage="SHORTLISTED", outreach_subject="Hello"),
    )

    assert patched is not None
    assert patched.identity_revealed is True
    assert patched.display_name == "Riya Deshmukh"
    assert patched.stage == "SHORTLISTED"
    assert patched.outreach_subject == "Hello"
    assert aws_storage.get_candidate(job.job_id, candidate.candidate_id).stage == "SHORTLISTED"


def test_delete_job_removes_candidates_and_resume_objects(aws_storage, job):
    candidate = build_candidate(job_id=job.job_id)
    aws_storage.save_candidate(candidate, pdf_bytes=b"%PDF-1.4 fake resume")

    aws_storage.delete_job(job.job_id)

    assert aws_storage.get_job(job.job_id) is None
    assert aws_storage.list_candidates(job.job_id) == []
    assert aws_storage.get_resume_bytes(job.job_id, candidate.candidate_id) is None


def test_missing_records_return_none(aws_storage):
    assert aws_storage.get_job("does-not-exist") is None
    assert aws_storage.get_candidate("job", "candidate") is None
    assert aws_storage.get_resume_bytes("job", "candidate") is None


def test_api_seed_endpoint_works_on_aws_storage(aws_storage, monkeypatch):
    """Regression test for the 500 that only appeared against real DynamoDB."""

    from fastapi.testclient import TestClient

    from backend import main as main_module

    monkeypatch.setattr(main_module, "get_storage", lambda: aws_storage)

    with TestClient(main_module.app) as client:
        login = client.post("/auth/login", json={"password": "test-password"})
        assert login.status_code == 200, login.text

        created = client.post("/api/jobs/seed-sample")
        assert created.status_code == 201, created.text
        job_id = created.json()["job_id"]

        listed = client.get("/api/jobs")
        assert listed.status_code == 200
        assert job_id in [job["job_id"] for job in listed.json()]

        fetched = client.get(f"/api/jobs/{job_id}")
        assert fetched.status_code == 200
        assert fetched.json()["candidate_count"] == 0

        deleted = client.delete(f"/api/jobs/{job_id}")
        assert deleted.status_code == 204
        assert client.get(f"/api/jobs/{job_id}").status_code == 404

