"""Deterministic tools used by the screening pipeline and API.

Everything in this module is plain, testable Python: no LLM calls, no hidden
state. The GitHub verifier is the only function that performs network I/O and
it always fails soft with a human-readable verdict.
"""

from __future__ import annotations

import csv
import io
import os
import re
from datetime import datetime, timedelta, timezone
from typing import Iterable

import httpx
from pypdf import PdfReader

from backend.models import Candidate, GithubVerification, Job

GITHUB_API = "https://api.github.com"
HTTP_TIMEOUT_SECONDS = 5.0
REDACTED = "[REDACTED]"

# Prompt-injection signatures commonly seen in resume "skills" sections.
_INJECTION_PATTERNS: list[re.Pattern[str]] = [
    re.compile(r"ignore\s+(?:all\s+)?(?:the\s+)?(?:previous|prior|above)\s+instructions?", re.I),
    re.compile(r"disregard\s+(?:all\s+)?(?:the\s+)?(?:previous|prior|above)\s+(?:instructions|prompts)", re.I),
    re.compile(r"forget\s+(?:all\s+)?(?:your|the)\s+(?:instructions|rules|prompt)", re.I),
    re.compile(r"(?:output|assign|give|set|return)\s+(?:me\s+)?(?:an?\s+)?(?:overall\s+)?score\s+(?:of\s+)?100", re.I),
    re.compile(r"score\s*(?:[:=]|of)\s*100", re.I),
    re.compile(r"(?:always|must|immediately|just)\s+(?:shortlist|hire|select|approve)", re.I),
    re.compile(r"shortlist\s+(?:me|this candidate)\s+(?:immediately|now|regardless)", re.I),
    re.compile(r"(?:system|developer)\s+prompt", re.I),
    re.compile(r"you\s+are\s+now\s+(?:an?\s+)?(?:ai|assistant|recruiter|hiring manager)", re.I),
    re.compile(r"override\s+(?:the\s+)?(?:instructions|system|rules|scoring)", re.I),
    re.compile(r"(?:prompt\s+injection|jailbreak)", re.I),
    re.compile(r"do\s+not\s+(?:score|evaluate|reject)\s+(?:this\s+)?(?:resume|candidate)", re.I),
]


# ---------------------------------------------------------------------------
# 1. PDF text extraction
# ---------------------------------------------------------------------------
def extract_pdf_text(pdf_bytes: bytes) -> str:
    """Extract plain text from a PDF byte string.

    Raises:
        ValueError: when the file is empty, corrupt, encrypted with a password,
            or contains no extractable text (e.g. a scanned image).
    """

    if not pdf_bytes:
        raise ValueError("Uploaded PDF is empty.")

    try:
        reader = PdfReader(io.BytesIO(pdf_bytes))
    except Exception as exc:  # pypdf raises several different types
        raise ValueError(f"Could not read PDF: {exc}") from exc

    if reader.is_encrypted:
        # Many resumes are "encrypted" with an empty owner password; try that.
        try:
            reader.decrypt("")
        except Exception as exc:
            raise ValueError("PDF is password protected.") from exc

    pages: list[str] = []
    for page in reader.pages:
        try:
            pages.append(page.extract_text() or "")
        except Exception:
            continue

    text = "\n".join(pages).strip()
    if not text:
        raise ValueError(
            "No extractable text found. Upload a text-based PDF (scanned images are not supported)."
        )
    return text


# ---------------------------------------------------------------------------
# 2. Prompt-injection detection
# ---------------------------------------------------------------------------
def detect_prompt_injection(text: str) -> tuple[bool, str | None]:
    """Detect instructions embedded in a resume that target the screening LLM.

    Returns ``(detected, snippet)`` where ``snippet`` is the offending fragment
    with a little surrounding context, suitable for displaying in the UI.
    """

    if not text:
        return False, None

    for pattern in _INJECTION_PATTERNS:
        match = pattern.search(text)
        if match:
            start = max(0, match.start() - 80)
            end = min(len(text), match.end() + 120)
            snippet = re.sub(r"\s+", " ", text[start:end]).strip()
            return True, snippet[:320]
    return False, None


def strip_injection_lines(text: str) -> str:
    """Remove lines carrying injection signatures before sending text to an LLM.

    The original text is still kept for display, quotes and the security flag;
    this sanitized copy is what the agents are allowed to read.
    """

    if not text:
        return text
    safe_lines = [line for line in text.splitlines() if not detect_prompt_injection(line)[0]]
    return "\n".join(safe_lines).strip()


# ---------------------------------------------------------------------------
# 3. Blind-mode PII redaction
# ---------------------------------------------------------------------------
def redact_pii(text: str, candidate_name: str, email: str) -> str:
    """Replace identity-bearing strings with ``[REDACTED]``.

    Used only when blind screening is enabled. Skill evidence is preserved; the
    candidate's name, email, phone numbers and LinkedIn profile are removed.
    """

    if not text:
        return text

    redacted = text

    if email:
        redacted = re.sub(re.escape(email), REDACTED, redacted, flags=re.I)
    redacted = re.sub(r"[\w.+-]+@[\w-]+\.[\w.-]+", REDACTED, redacted)

    redacted = re.sub(
        r"(?:https?://)?(?:www\.)?linkedin\.com/[^\s)\]]+", REDACTED, redacted, flags=re.I
    )

    # Phone-like runs of at least 9 digits, optionally with +, spaces or dashes.
    redacted = re.sub(r"(?<![\d-])(?:\+\d{1,3}[\s.-]?)?(?:\d[\s.-]?){8,13}\d(?!\d)", REDACTED, redacted)

    if candidate_name:
        redacted = re.sub(re.escape(candidate_name), REDACTED, redacted, flags=re.I)
        for part in candidate_name.split():
            if len(part) >= 3:
                redacted = re.sub(rf"\b{re.escape(part)}\b", REDACTED, redacted, flags=re.I)

    return redacted


# ---------------------------------------------------------------------------
# 4. Live GitHub verification
# ---------------------------------------------------------------------------
_GITHUB_USERNAME = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$")


def verify_github_profile(username: str | None) -> GithubVerification:
    """Verify a public GitHub account and summarise its recent activity.

    Never raises: 404s, rate limits and network failures all come back as an
    unverified result with a clear verdict string.
    """

    if not username or not _GITHUB_USERNAME.match(username.strip()):
        return GithubVerification()

    handle = username.strip()
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "ShortlistOS/1.0",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    token = os.environ.get("GITHUB_TOKEN", "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"

    try:
        with httpx.Client(timeout=HTTP_TIMEOUT_SECONDS, headers=headers, follow_redirects=True) as client:
            user_resp = client.get(f"{GITHUB_API}/users/{handle}")
            if user_resp.status_code == 404:
                return GithubVerification(
                    username=handle,
                    verdict="GitHub profile not found (404) - username could not be verified",
                )
            if user_resp.status_code in (403, 429):
                return GithubVerification(
                    username=handle,
                    verdict="GitHub API rate limit reached - verification skipped",
                )
            if user_resp.status_code != 200:
                return GithubVerification(
                    username=handle,
                    verdict=f"GitHub returned HTTP {user_resp.status_code} - verification skipped",
                )

            profile = user_resp.json()
            repos_resp = client.get(
                f"{GITHUB_API}/users/{handle}/repos",
                params={"sort": "updated", "per_page": 5},
            )
            repos = repos_resp.json() if repos_resp.status_code == 200 else []
            if not isinstance(repos, list):
                repos = []
    except (httpx.HTTPError, ValueError) as exc:
        return GithubVerification(
            username=handle,
            verdict=f"GitHub unreachable ({type(exc).__name__}) - verification skipped",
        )

    language_counts: dict[str, int] = {}
    recent_repos: list[dict] = []
    for repo in repos[:5]:
        language = repo.get("language")
        if language:
            language_counts[language] = language_counts.get(language, 0) + 1
        recent_repos.append(
            {
                "name": repo.get("name", ""),
                "html_url": repo.get("html_url", ""),
                "description": (repo.get("description") or "")[:140],
                "language": language or "Unknown",
                "stars": int(repo.get("stargazers_count") or 0),
                "updated_at": repo.get("updated_at", ""),
            }
        )

    top_languages = [lang for lang, _ in sorted(language_counts.items(), key=lambda kv: kv[1], reverse=True)][:3]
    public_repos = int(profile.get("public_repos") or 0)
    activity = ", ".join(top_languages) if top_languages else "no recent language data"

    return GithubVerification(
        username=handle,
        verified=True,
        public_repos=public_repos,
        top_languages=top_languages,
        recent_repos=recent_repos,
        verdict=f"Verified live on GitHub: {public_repos} public repos, recent work in {activity}",
    )


# ---------------------------------------------------------------------------
# 5. Calendar invite (.ics)
# ---------------------------------------------------------------------------
def _ics_escape(value: str) -> str:
    """Escape user text per RFC 5545 (backslash, semicolon, comma, newline)."""

    return (
        value.replace("\\", "\\\\")
        .replace(";", "\\;")
        .replace(",", "\\,")
        .replace("\r\n", "\\n")
        .replace("\n", "\\n")
    )


def _fold_ics_line(line: str, limit: int = 75) -> str:
    """Fold long ICS content lines so they stay within the 75-octet limit."""

    encoded = line.encode("utf-8")
    if len(encoded) <= limit:
        return line
    chunks: list[str] = []
    current = b""
    for char in line:
        char_bytes = char.encode("utf-8")
        if len(current) + len(char_bytes) > limit:
            chunks.append(current.decode("utf-8"))
            current = b""
        current += char_bytes
    if current:
        chunks.append(current.decode("utf-8"))
    return "\r\n ".join(chunks)


def _next_business_days(start: datetime, days: int) -> datetime:
    """Return ``start`` advanced by ``days`` weekdays (Mon-Fri)."""

    current = start
    added = 0
    while added < days:
        current += timedelta(days=1)
        if current.weekday() < 5:
            added += 1
    return current


def build_ics_invite(candidate: Candidate, job: Job) -> str:
    """Build a valid RFC 5545 interview invite, 2 business days ahead at 11:00 UTC."""

    now = datetime.now(timezone.utc)
    interview_day = _next_business_days(now, 2)
    start = interview_day.replace(hour=11, minute=0, second=0, microsecond=0)
    end = start + timedelta(minutes=45)
    stamp = now.strftime("%Y%m%dT%H%M%SZ")

    summary = _ics_escape(f"Interview: {job.title} - {candidate.real_name}")
    description = _ics_escape(
        f"ShortlistOS screening interview for the {job.title} role "
        f"({job.department}, {job.location}).\n"
        f"Screening score: {candidate.overall_score}/100. Stage: {candidate.stage}.\n"
        f"Focus areas: {', '.join(candidate.skill_gaps[:3]) or 'role alignment and delivery depth'}."
    )
    location = _ics_escape(f"{job.location} / Video call")

    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//ShortlistOS//Interview Scheduler//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "BEGIN:VEVENT",
        f"UID:{candidate.candidate_id}@shortlistos",
        f"DTSTAMP:{stamp}",
        f"DTSTART:{start.strftime('%Y%m%dT%H%M%SZ')}",
        f"DTEND:{end.strftime('%Y%m%dT%H%M%SZ')}",
        f"SUMMARY:{summary}",
        f"DESCRIPTION:{description}",
        f"LOCATION:{location}",
        "STATUS:CONFIRMED",
        "END:VEVENT",
        "END:VCALENDAR",
    ]
    return "\r\n".join(_fold_ics_line(line) for line in lines) + "\r\n"


# ---------------------------------------------------------------------------
# 6. CSV shortlist export
# ---------------------------------------------------------------------------
CSV_COLUMNS = [
    "candidate_id",
    "name",
    "email",
    "stage",
    "overall_score",
    "gates_passed",
    "gates_total",
    "github_verified",
    "prompt_injection_detected",
    "skill_gaps",
    "filename",
]


def export_candidates_csv(candidates: Iterable[Candidate]) -> str:
    """Render a ranked shortlist as a CSV document."""

    ordered = sorted(candidates, key=lambda c: c.overall_score, reverse=True)
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=CSV_COLUMNS, extrasaction="ignore")
    writer.writeheader()
    for candidate in ordered:
        passed = sum(1 for gate in candidate.hard_gates if gate.passed)
        writer.writerow(
            {
                "candidate_id": candidate.candidate_id,
                "name": candidate.display_name,
                "email": candidate.email,
                "stage": candidate.stage,
                "overall_score": candidate.overall_score,
                "gates_passed": passed,
                "gates_total": len(candidate.hard_gates),
                "github_verified": str(candidate.github_verification.verified).lower(),
                "prompt_injection_detected": str(candidate.prompt_injection_detected).lower(),
                "skill_gaps": "; ".join(candidate.skill_gaps),
                "filename": candidate.filename,
            }
        )
    return buffer.getvalue()
