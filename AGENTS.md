# Project Context: ShortlistOS

You are building **ShortlistOS**, a production-grade, multi-agent AI Hiring Assistant that screens resumes against job postings, verifies candidate claims, shortlists candidates, and executes real recruiting actions.

We are building this in **3 strict sequential phases**:
- **Phase 1**: FastAPI backend, `google-adk` multi-agent pipeline + deterministic tools, AWS S3/DynamoDB storage (with local SQLite fallback), and `pytest` suite.
- **Phase 2**: Responsive React + Vite + TypeScript + Tailwind frontend wired 1:1 to Phase 1's API.
- **Phase 3**: Multi-stage `Dockerfile` (single container serving SPA + API on port `8000`), declarative `Jenkinsfile` (5-stage AWS ECR + SSM deploy), and `README.md`.

Only implement the phase I ask for in each turn. Do not skip ahead or leave half-finished work.

## Non-Negotiable Engineering Rules
1. **Zero Stubs or Fake Implementations**: Never write `TODO`, `pass`, `NotImplementedError`, or fake frontend handlers. Every button, API endpoint, agent tool, and form must work end-to-end.
2. **Strict Schema Contract**: `backend/models.py` is the single source of truth. Never rename JSON fields between backend and frontend.
3. **Zero Secrets in Git or Docker**: Never hardcode API keys, AWS credentials, or account IDs. Read secrets only from environment variables (`GEMINI_API_KEY`, AWS IAM roles, AWS Secrets Manager). Keep `.env` in `.gitignore`.
4. **Resilient Multi-Agent Execution**:
   - Use `google-adk` (`LlmAgent`, `SequentialAgent`, `ParallelAgent`, `InMemoryRunner`) with `GEMINI_MODEL` from env (default `gemini-2.5-flash`).
   - Always sanitize LLM JSON outputs (strip markdown code fences, validate via Pydantic v2, and handle retries/fallbacks cleanly without 500 crashes).
   - External tools (GitHub API via `httpx`) must have a 5-second timeout and graceful fallback on 404/rate-limit/network errors.
5. **Cloud Persistence That Survives Restarts**:
   - `STORAGE_MODE=aws` uses `boto3` (Amazon S3 for PDFs + Amazon DynamoDB for `ShortlistOS_Jobs` and `ShortlistOS_Candidates`, with `Decimal`-safe serialization).
   - `STORAGE_MODE=local` uses SQLite + `./local_storage/` with the exact same interface so local runs and CI `pytest` run fast and offline.
6. **Strict UI/UX Standard (Ashby / Linear Aesthetic — Zero AI Slop)**:
   - Crisp **light mode only**: `#F8F9FA` canvas, `#FFFFFF` surfaces, `1px solid #E5E7EB` borders, `#0F172A` primary text, `#18181B` primary buttons, `#2563EB` accent, soft tinted status pills (`emerald`, `amber`, `rose`).
   - Fonts: `Inter` (UI) and `JetBrains Mono` with `tabular-nums` (scores/metrics).
   - **Banned**: Dark neon/purple gradients, glassmorphism, glowing borders, emojis in UI chrome, broken mobile layouts.
   - Must work cleanly on both desktop and 375px mobile screens.
7. **Explainable, Clean Code**: Keep modules small, typed, and clearly commented—I must be able to explain every file and design decision in a live technical review.

## Verification Rule (Mandatory Every Phase)
Never declare a phase complete until you actually run its verification commands in the terminal (`pytest -v`, `npm run build`, or `docker build` + smoke test) and confirm **100% pass with zero errors**. If anything fails, fix it immediately before replying.