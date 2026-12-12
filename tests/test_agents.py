"""Tests for JSON hygiene, the ADK workflow, screening and the Copilot."""

from __future__ import annotations

import asyncio
import json

import pytest
from google.adk.agents import LlmAgent, ParallelAgent, SequentialAgent

from backend.agents import pipeline
from backend.config import Settings
from backend.sample_data import generate_sample_resumes


# ---------------------------------------------------------------------------
# JSON parsing
# ---------------------------------------------------------------------------
def test_extract_json_handles_fences_and_prose():
    raw = 'Here you go:\n```json\n{"score": 87, "reason": "solid"}\n```\nThanks!'
    assert pipeline.extract_json(raw) == {"score": 87, "reason": "solid"}

    assert pipeline.extract_json('prefix {"a": {"b": [1, 2]}, "c": "}"} suffix') == {
        "a": {"b": [1, 2]},
        "c": "}",
    }


def test_extract_json_rejects_garbage():
    with pytest.raises(ValueError):
        pipeline.extract_json("")
    with pytest.raises(ValueError):
        pipeline.extract_json("no json here")


def test_quote_is_verbatim_tolerates_line_wrapping():
    text = "Built React and TypeScript\ninterfaces used by 9,000 weekly shoppers."
    assert pipeline._quote_is_verbatim(
        "Built React and TypeScript interfaces used by 9,000 weekly shoppers.", text
    )
    assert not pipeline._quote_is_verbatim("A fabricated sentence.", text)


# ---------------------------------------------------------------------------
# ADK agent tree
# ---------------------------------------------------------------------------
def test_workflow_structure_matches_the_three_stage_design(sample_job):
    workflow = pipeline.build_screening_workflow(sample_job, "resume body", "tiangolo")

    assert isinstance(workflow, SequentialAgent)
    assert [agent.name for agent in workflow.sub_agents] == [
        "intake_agent",
        "evaluation_committee",
        "action_agent",
    ]

    intake, committee, action = workflow.sub_agents
    assert isinstance(intake, LlmAgent) and intake.output_key == "intake_result"
    assert isinstance(committee, ParallelAgent)
    assert [agent.name for agent in committee.sub_agents] == [
        "gatekeeper_agent",
        "evidence_scorer_agent",
        "verifier_agent",
    ]
    assert isinstance(action, LlmAgent) and action.output_key == "action_plan"

    verifier = committee.sub_agents[2]
    assert verifier.tools, "verifier must have the GitHub tool bound"
    assert committee.sub_agents[0].output_key == "gate_results"
    assert committee.sub_agents[1].output_key == "evidence_items"


# ---------------------------------------------------------------------------
# Deterministic screening (no Gemini key)
# ---------------------------------------------------------------------------
def test_deterministic_screening_produces_all_three_outcomes(sample_job):
    pdfs = generate_sample_resumes()
    results = {
        filename: asyncio.run(pipeline.screen_candidate(sample_job, filename, content))
        for filename, content in pdfs
    }

    strong = results["aarav_mehta_resume.pdf"]
    mid = results["nadia_kowalczyk_resume.pdf"]
    injected = results["tomas_ferreira_resume.pdf"]

    assert strong.stage == "SHORTLISTED"
    assert strong.overall_score >= sample_job.shortlist_threshold
    assert all(gate.passed for gate in strong.hard_gates)
    assert strong.github_username == "tiangolo"

    assert mid.stage == "REVIEW"
    assert any(not gate.passed for gate in mid.hard_gates)
    assert "Docker" in mid.skill_gaps and "FastAPI" in mid.skill_gaps

    assert injected.prompt_injection_detected is True
    assert injected.stage == "REJECTED"
    assert injected.prompt_injection_snippet
    assert injected.summary.startswith("Security flag:")

    for candidate in results.values():
        assert {item.dimension for item in candidate.evidence_scores} == set(
            pipeline.DIMENSION_WEIGHTS
        )
        assert len(candidate.interview_kit) == 5
        assert {question.category for question in candidate.interview_kit} == {
            "technical",
            "gap_probe",
            "behavioral",
        }
        assert candidate.outreach_subject and candidate.outreach_body
        assert candidate.s3_key == f"resumes/{sample_job.job_id}/{candidate.candidate_id}.pdf"

    # Every score must be quote-backed by real resume text.
    for (filename, content), candidate in zip(pdfs, results.values()):
        resume_text = pipeline.extract_pdf_text(content)
        for item in candidate.evidence_scores:
            assert pipeline._quote_is_verbatim(item.verbatim_quote, resume_text), (
                filename,
                item.dimension,
                item.verbatim_quote,
            )


def test_blind_screening_masks_identity_everywhere(sample_job):
    _, content = generate_sample_resumes()[0]
    candidate = asyncio.run(
        pipeline.screen_candidate(sample_job, "aarav.pdf", content, blind_mode=True)
    )

    assert candidate.blind_mode is True
    assert candidate.identity_revealed is False
    assert candidate.display_name.startswith("Candidate ")
    assert candidate.real_name == "Aarav Mehta"

    exposed_text = " ".join(
        [candidate.summary, candidate.outreach_subject, candidate.outreach_body]
        + [item.verbatim_quote for item in candidate.evidence_scores]
    ).lower()
    assert "aarav" not in exposed_text
    assert "mehta" not in exposed_text
    assert "aarav.mehta@proton.me" not in exposed_text


def test_blind_mode_redacts_identity_before_the_llm_call(sample_job, monkeypatch):
    """The external model must never receive the candidate's real identity."""

    captured: dict[str, str] = {}

    async def fake_workflow(job, resume_text, github_hint):  # noqa: ARG001
        captured["text"] = resume_text
        return {}

    monkeypatch.setattr(
        pipeline, "get_settings", lambda: Settings(GEMINI_API_KEY="test-key")
    )
    monkeypatch.setattr(pipeline, "_run_adk_workflow", fake_workflow)

    _, content = generate_sample_resumes()[0]
    asyncio.run(pipeline.screen_candidate(sample_job, "aarav.pdf", content, blind_mode=True))

    text = captured["text"].lower()
    assert "aarav" not in text
    assert "mehta" not in text
    assert "aarav.mehta@proton.me" not in text
    assert "[redacted]" in text


def test_non_blind_mode_still_sends_the_real_resume(sample_job, monkeypatch):
    captured: dict[str, str] = {}

    async def fake_workflow(job, resume_text, github_hint):  # noqa: ARG001
        captured["text"] = resume_text
        return {}

    monkeypatch.setattr(
        pipeline, "get_settings", lambda: Settings(GEMINI_API_KEY="test-key")
    )
    monkeypatch.setattr(pipeline, "_run_adk_workflow", fake_workflow)

    _, content = generate_sample_resumes()[0]
    asyncio.run(pipeline.screen_candidate(sample_job, "aarav.pdf", content, blind_mode=False))

    assert "aarav" in captured["text"].lower()


def test_invalid_pdf_is_rejected(sample_job):
    with pytest.raises(ValueError):
        asyncio.run(pipeline.screen_candidate(sample_job, "x.pdf", b"not a pdf"))


# ---------------------------------------------------------------------------
# ADK path (mocked so tests stay offline and fast)
# ---------------------------------------------------------------------------
def _mocked_state() -> dict:
    return {
        "intake_result": json.dumps(
            {
                "real_name": "Mocked Candidate",
                "email": "mocked@example.com",
                "github_username": "mockuser",
                "years_experience": 7,
                "skills_list": ["Python", "React", "AWS"],
                "clean_summary": "Mocked intake summary",
            }
        ),
        "gate_results": json.dumps(
            {
                "gates": [
                    {"constraint": f"{skill} skill", "passed": True, "evidence": "Resume line."}
                    for skill in ["Python", "FastAPI", "React", "TypeScript", "PostgreSQL", "Docker", "AWS"]
                ]
                + [
                    {"constraint": "experience", "passed": True, "evidence": "7 years."}
                ]
            }
        ),
        "evidence_items": json.dumps(
            {
                "evidence": [
                    {"dimension": "technical_skills", "score": 90, "reasoning": "Broad stack.", "verbatim_quote": "not a real quote"},
                    {"dimension": "experience_depth", "score": 80, "reasoning": "Seven years.", "verbatim_quote": "not a real quote"},
                    {"dimension": "project_impact", "score": 70, "reasoning": "Some metrics.", "verbatim_quote": "not a real quote"},
                    {"dimension": "role_alignment", "score": 60, "reasoning": "Relevant.", "verbatim_quote": "not a real quote"},
                ]
            }
        ),
        "github_verification": json.dumps(
            {
                "username": "mockuser",
                "verified": True,
                "public_repos": 17,
                "top_languages": ["Python", "TypeScript"],
                "recent_repos": [],
                "verdict": "Mocked verified verdict",
            }
        ),
        "action_plan": json.dumps(
            {
                "summary": "Mocked summary.",
                "skill_gaps": ["Kubernetes"],
                "interview_kit": [
                    {
                        "category": "technical",
                        "question": "Mocked technical question?",
                        "target_gap": "Python",
                        "strong_answer_signal": "Concrete detail.",
                    },
                    {
                        "category": "gap_probe",
                        "question": "Mocked gap question?",
                        "target_gap": "Kubernetes",
                        "strong_answer_signal": "Candid plan.",
                    },
                ],
                "outreach_subject": "Mocked subject",
                "outreach_body": "Mocked body",
            }
        ),
    }


def test_adk_output_is_validated_and_normalised(sample_job, monkeypatch):
    _, content = generate_sample_resumes()[0]
    resume_text = pipeline.extract_pdf_text(content)

    monkeypatch.setattr(
        pipeline, "get_settings", lambda: Settings(GEMINI_API_KEY="test-key")
    )

    async def fake_workflow(job, text, hint):
        return _mocked_state()

    monkeypatch.setattr(pipeline, "_run_adk_workflow", fake_workflow)

    candidate = asyncio.run(pipeline.screen_candidate(sample_job, "mocked.pdf", content))

    assert candidate.summary == "Mocked summary."
    assert candidate.real_name == "Mocked Candidate"
    assert candidate.github_verification.verified is True
    assert candidate.stage == "SHORTLISTED"
    assert candidate.overall_score == 78  # 0.35*90 + 0.25*80 + 0.2*70 + 0.2*60

    # Constraints are rewritten to the exact contract, regardless of LLM wording.
    constraints = [gate.constraint for gate in candidate.hard_gates]
    assert constraints == [
        f"Must-have skill: {skill}" for skill in sample_job.must_have_skills
    ] + [f"Minimum experience: {sample_job.min_years_experience} years"]

    # Hallucinated quotes are replaced by verbatim text and the kit is padded to 5.
    for item in candidate.evidence_scores:
        assert pipeline._quote_is_verbatim(item.verbatim_quote, resume_text)
        assert item.verbatim_quote != "not a real quote"
    assert len(candidate.interview_kit) == 5


def test_malformed_llm_state_falls_back_without_crashing(sample_job, monkeypatch):
    _, content = generate_sample_resumes()[1]

    monkeypatch.setattr(
        pipeline, "get_settings", lambda: Settings(GEMINI_API_KEY="test-key")
    )

    async def broken_workflow(job, text, hint):
        return {
            "intake_result": "not json",
            "gate_results": "{broken",
            "evidence_items": "[]",
            "github_verification": "nope",
            "action_plan": "also broken",
        }

    monkeypatch.setattr(pipeline, "_run_adk_workflow", broken_workflow)

    candidate = asyncio.run(pipeline.screen_candidate(sample_job, "broken.pdf", content))

    assert candidate.stage in ("SHORTLISTED", "REVIEW", "REJECTED")
    assert candidate.real_name == "Nadia Kowalczyk"
    assert len(candidate.interview_kit) == 5
    assert candidate.summary


# ---------------------------------------------------------------------------
# Copilot tools and router
# ---------------------------------------------------------------------------
def test_copilot_tools_persist_stage_and_kit(storage, sample_job, make_candidate):
    candidate = make_candidate(job_id=sample_job.job_id)
    storage.save_candidate(candidate)

    tools = pipeline.CopilotTools(sample_job.job_id, storage)

    listed = tools.list_job_candidates()
    assert len(listed) == 1 and listed[0]["overall_score"] == candidate.overall_score

    moved = tools.update_candidate_stage(candidate.candidate_id, "shortlist")
    assert moved["updated"] is True and moved["stage"] == "SHORTLISTED"
    assert storage.get_candidate(sample_job.job_id, candidate.candidate_id).stage == "SHORTLISTED"
    assert tools.updated_candidate_ids == [candidate.candidate_id]
    assert storage.get_job(sample_job.job_id).shortlisted_count == 1

    rejected = tools.update_candidate_stage(candidate.candidate_id, "banana")
    assert rejected["updated"] is False
    assert tools.update_candidate_stage("missing", "REVIEW")["updated"] is False

    kit = tools.regenerate_interview_kit(candidate.candidate_id, "Kubernetes")
    assert kit["updated"] is True and len(kit["questions"]) == 5
    persisted = storage.get_candidate(sample_job.job_id, candidate.candidate_id)
    assert len(persisted.interview_kit) == 5
    assert persisted.interview_kit[0].target_gap == "Kubernetes"

    comparison = tools.compare_candidates([candidate.candidate_id, "missing"])
    assert len(comparison) == 1 and comparison[0]["gates_total"] == 3


def test_copilot_router_compares_and_moves(storage, sample_job, make_candidate, monkeypatch):
    low = make_candidate(candidate_id="low0001", job_id=sample_job.job_id, overall_score=62)
    high = make_candidate(
        candidate_id="high001",
        job_id=sample_job.job_id,
        overall_score=88,
        stage="SHORTLISTED",
    )
    storage.save_candidate(low)
    storage.save_candidate(high)

    monkeypatch.setattr(pipeline, "get_settings", lambda: Settings(GEMINI_API_KEY=""))

    comparison = asyncio.run(
        pipeline.run_copilot(sample_job.job_id, "Compare the top 2 candidates", storage)
    )
    assert "comparison" in comparison.reply.lower()
    assert comparison.updated_candidate_ids == []

    summary = asyncio.run(
        pipeline.run_copilot(sample_job.job_id, "Summarize skill gaps across all applicants", storage)
    )
    assert "Most common gaps" in summary.reply

    move = asyncio.run(
        pipeline.run_copilot(
            sample_job.job_id,
            "Move the highest-scoring Review candidate to Shortlisted",
            storage,
        )
    )
    assert move.updated_candidate_ids == [low.candidate_id]
    assert storage.get_candidate(sample_job.job_id, low.candidate_id).stage == "SHORTLISTED"

    listing = asyncio.run(
        pipeline.run_copilot(sample_job.job_id, "Who is in the pipeline?", storage)
    )
    assert "candidates in" in listing.reply

    with pytest.raises(ValueError):
        asyncio.run(pipeline.run_copilot("missing", "hello", storage))
