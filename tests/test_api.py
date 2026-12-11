"""End-to-end API tests against an isolated local storage backend."""

from __future__ import annotations

import csv
import io

from backend.models import Job
from backend.sample_data import SAMPLE_JOB, generate_sample_resumes
from backend.storage import LocalStorageBackend, utc_now_iso


def test_health_reports_local_mode(client):
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["storage_mode"] == "local"
    assert body["gemini_configured"] is False


def test_job_crud(client):
    assert client.get("/api/jobs").json() == []

    payload = SAMPLE_JOB.model_dump()
    created = client.post("/api/jobs", json=payload)
    assert created.status_code == 201
    job = created.json()
    assert job["title"] == payload["title"]
    assert job["candidate_count"] == 0
    assert job["shortlisted_count"] == 0

    fetched = client.get(f"/api/jobs/{job['job_id']}")
    assert fetched.status_code == 200 and fetched.json()["job_id"] == job["job_id"]
    assert len(client.get("/api/jobs").json()) == 1

    assert client.delete(f"/api/jobs/{job['job_id']}").status_code == 204
    assert client.get(f"/api/jobs/{job['job_id']}").status_code == 404
    assert client.delete("/api/jobs/missing").status_code == 404


def test_create_job_validates_payload(client):
    assert client.post("/api/jobs", json={"title": "Incomplete"}).status_code == 422


def test_seed_sample_role_and_candidates(client):
    job = client.post("/api/jobs/seed-sample").json()
    assert job["title"] == "Senior Full-Stack Engineer"
    assert job["must_have_skills"][0] == "Python"

    response = client.post(f"/api/jobs/{job['job_id']}/seed-candidates")
    assert response.status_code == 201
    candidates = response.json()
    assert len(candidates) == 3

    stages = {candidate["display_name"]: candidate["stage"] for candidate in candidates}
    assert stages["Aarav Mehta"] == "SHORTLISTED"
    assert stages["Nadia Kowalczyk"] == "REVIEW"
    assert stages["Tomas Ferreira"] == "REJECTED"

    injected = next(c for c in candidates if c["display_name"] == "Tomas Ferreira")
    assert injected["prompt_injection_detected"] is True
    assert injected["prompt_injection_snippet"]

    refreshed = client.get(f"/api/jobs/{job['job_id']}").json()
    assert refreshed["candidate_count"] == 3
    assert refreshed["shortlisted_count"] == 1

    review_only = client.get(f"/api/jobs/{job['job_id']}/candidates?stage=REVIEW").json()
    assert len(review_only) == 1 and review_only[0]["display_name"] == "Nadia Kowalczyk"

    assert client.get("/api/jobs/missing/candidates").status_code == 404
    assert client.get("/api/jobs/missing/candidates?stage=REVIEW").status_code == 404


def test_screen_upload_blind_mode_and_reveal(client, storage, sample_job):
    _, pdf = generate_sample_resumes()[0]

    response = client.post(
        f"/api/jobs/{sample_job.job_id}/screen",
        files={"files": ("aarav.pdf", pdf, "application/pdf")},
        data={"blind_mode": "true"},
    )
    assert response.status_code == 201
    candidate = response.json()[0]
    assert candidate["blind_mode"] is True
    assert candidate["identity_revealed"] is False
    assert candidate["display_name"].startswith("Candidate ")
    assert candidate["display_name"] != "Aarav Mehta"
    assert candidate["real_name"] == "Aarav Mehta"

    # The original PDF is stored unchanged for later download.
    assert storage.get_resume_bytes(sample_job.job_id, candidate["candidate_id"]) == pdf
    assert client.get(f"/api/jobs/{sample_job.job_id}").json()["candidate_count"] == 1

    revealed = client.patch(
        f"/api/jobs/{sample_job.job_id}/candidates/{candidate['candidate_id']}",
        json={"identity_revealed": True},
    )
    assert revealed.status_code == 200
    assert revealed.json()["display_name"] == "Aarav Mehta"
    assert revealed.json()["identity_revealed"] is True


def test_screen_rejects_non_pdf(client, sample_job):
    response = client.post(
        f"/api/jobs/{sample_job.job_id}/screen",
        files={"files": ("notes.txt", b"plain text", "text/plain")},
    )
    assert response.status_code == 400
    assert "not a PDF" in response.json()["detail"]

    fake_pdf = client.post(
        f"/api/jobs/{sample_job.job_id}/screen",
        files={"files": ("broken.pdf", b"not really a pdf", "application/pdf")},
    )
    assert fake_pdf.status_code == 400


def test_patch_stage_and_outreach_updates_counts(client, sample_job):
    candidates = client.post(f"/api/jobs/{sample_job.job_id}/seed-candidates").json()
    review = next(c for c in candidates if c["stage"] == "REVIEW")

    response = client.patch(
        f"/api/jobs/{sample_job.job_id}/candidates/{review['candidate_id']}",
        json={"stage": "SHORTLISTED", "outreach_subject": "Custom subject"},
    )
    assert response.status_code == 200
    assert response.json()["stage"] == "SHORTLISTED"
    assert response.json()["outreach_subject"] == "Custom subject"

    job = client.get(f"/api/jobs/{sample_job.job_id}").json()
    assert job["shortlisted_count"] == 2

    missing_candidate = client.patch(
        f"/api/jobs/{sample_job.job_id}/candidates/nope", json={"stage": "REVIEW"}
    )
    assert missing_candidate.status_code == 404
    missing_job = client.patch("/api/jobs/nope/candidates/x", json={"stage": "REVIEW"})
    assert missing_job.status_code == 404


def test_ics_and_csv_exports(client, sample_job):
    candidates = client.post(f"/api/jobs/{sample_job.job_id}/seed-candidates").json()
    shortlisted = next(c for c in candidates if c["stage"] == "SHORTLISTED")

    invite = client.get(
        f"/api/jobs/{sample_job.job_id}/candidates/{shortlisted['candidate_id']}/invite.ics"
    )
    assert invite.status_code == 200
    assert invite.headers["content-type"].startswith("text/calendar")
    assert invite.text.startswith("BEGIN:VCALENDAR")
    assert "DTSTART:" in invite.text
    assert "attachment" in invite.headers["content-disposition"]

    export = client.get(f"/api/jobs/{sample_job.job_id}/export.csv")
    assert export.status_code == 200
    assert export.headers["content-type"].startswith("text/csv")
    rows = list(csv.DictReader(io.StringIO(export.text)))
    assert len(rows) == 3
    scores = [int(row["overall_score"]) for row in rows]
    assert scores == sorted(scores, reverse=True)

    assert client.get("/api/jobs/nope/export.csv").status_code == 404
    assert (
        client.get(
            f"/api/jobs/{sample_job.job_id}/candidates/nope/invite.ics"
        ).status_code
        == 404
    )


def test_copilot_compare_summarise_and_move(client, storage, sample_job):
    candidates = client.post(f"/api/jobs/{sample_job.job_id}/seed-candidates").json()

    comparison = client.post(
        f"/api/jobs/{sample_job.job_id}/copilot",
        json={"message": "Compare the top 2 candidates"},
    )
    assert comparison.status_code == 200
    assert "comparison" in comparison.json()["reply"].lower()
    assert comparison.json()["actions_taken"] == []

    gaps = client.post(
        f"/api/jobs/{sample_job.job_id}/copilot",
        json={"message": "Summarize skill gaps across all applicants"},
    )
    assert gaps.status_code == 200
    assert "Most common gaps" in gaps.json()["reply"]

    move = client.post(
        f"/api/jobs/{sample_job.job_id}/copilot",
        json={"message": "Move the highest-scoring Review candidate to Shortlisted"},
    )
    assert move.status_code == 200
    body = move.json()
    assert len(body["updated_candidate_ids"]) == 1
    assert body["actions_taken"] and "SHORTLISTED" in body["actions_taken"][0]

    updated_id = body["updated_candidate_ids"][0]
    assert storage.get_candidate(sample_job.job_id, updated_id).stage == "SHORTLISTED"

    assert client.post("/api/jobs/nope/copilot", json={"message": "hi"}).status_code == 404
    assert (
        client.post(
            f"/api/jobs/{sample_job.job_id}/copilot", json={"message": "   "}
        ).status_code
        == 400
    )


def test_local_storage_survives_restart(tmp_path, make_candidate):
    data_dir = tmp_path / "restart"
    first = LocalStorageBackend(data_dir)
    job = Job(
        **SAMPLE_JOB.model_dump(),
        job_id="job_restart",
        created_at=utc_now_iso(),
    )
    first.save_job(job)
    candidate = make_candidate(job_id="job_restart", stage="SHORTLISTED")
    first.save_candidate(candidate, b"%PDF-1.4 persistent")

    # Simulate a process restart with a brand-new backend instance.
    first.close()
    second = LocalStorageBackend(data_dir)

    assert second.get_job("job_restart").candidate_count == 1
    assert second.get_job("job_restart").shortlisted_count == 1
    restored = second.get_candidate("job_restart", candidate.candidate_id)
    assert restored is not None and restored.overall_score == candidate.overall_score
    assert second.get_resume_bytes("job_restart", candidate.candidate_id) == b"%PDF-1.4 persistent"

    second.delete_job("job_restart")
    assert second.get_job("job_restart") is None
    assert second.list_candidates("job_restart") == []
    second.close()
