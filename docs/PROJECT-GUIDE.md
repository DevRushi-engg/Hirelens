# ShortlistOS — Complete Build & Operations Guide

> Study companion for the live ShortlistOS deployment.
> Everything here is grounded in the repository at `main` and the live AWS account
> `189761005684` (region `ap-south-1`, AZ `ap-south-1b`). No secret values are
> reproduced in this file.

---

## 0. How to use this guide

Read it in order the first time; the modules build on each other.

| Module | Topic | What you should be able to explain afterwards |
| --- | --- | --- |
| M0 | Mental model | What the product does and the three layers it runs on |
| M1 | Tech stack | Every runtime dependency and why it exists |
| M2 | Domain model | `models.py`, the JSON contract, and both database layouts |
| M3 | Request lifecycle | One resume from upload to shortlist, file by file |
| M4 | Agent system | ADK tree, deterministic fallback, scoring rules, injection defence |
| M5 | Storage layer | One interface, two backends (SQLite vs S3 + DynamoDB) |
| M6 | Frontend | Routes, API client, components, design constraints |
| M7 | Container image | Multi-stage build, in-image tests, non-root runtime |
| M8 | AWS architecture | VPC, EC2, EIP, S3, DynamoDB, ECR, Secrets Manager, SSM, HTTPS edge |
| M9 | IAM & networking | Three identities, one role, exact security-group rules |
| M10 | Jenkins internals | Docker-in-Docker controller, plugins, job, credentials |
| M11 | CI/CD pipeline | GitHub → Jenkins → ECR → SSM → EC2, stage by stage |
| M12 | Operations | Health checks, redeploy, rollback, troubleshooting playbook |
| M13 | Security review | What is protected, what is still a demo shortcut |
| M14 | Cost & cleanup | What costs money and how to stop it safely |

Suggested pace: M0–M4 in one sitting (the product), M5–M7 next (the code),
M8–M11 next (the cloud), M12–M14 last (run it yourself).

---

## M0. Mental model

ShortlistOS is a hiring assistant with three jobs:

1. **Read** a PDF resume and extract structured facts.
2. **Judge** it against a job rubric, with evidence quotes and hard gates.
3. **Act** — persist the candidate, expose exports, and let a recruiter move
   stages or ask a Copilot.

It is deliberately split into layers:

```
Browser ──HTTPS──▶ Caddy edge (Let's Encrypt, HSTS) ──HTTP──▶ React SPA + FastAPI
                                                              │
                                                              ├─▶ rate limiter → session auth on /api/*
                                                              ├─▶ Agent pipeline (Gemini or fallback)
                                                              ├─▶ Deterministic tools (PDF, injection, PII, GitHub, ICS, CSV)
                                                              └─▶ StorageBackend
                                                                   ├── local: SQLite + ./local_storage
                                                                   └── aws:   S3 + DynamoDB
```

Two rules shape the whole design:

- **The model never decides the outcome.** Gemini writes reasoning, gaps,
  questions and outreach; Python computes scores and stages. This makes results
  reproducible and auditable.
- **Every cloud dependency has an offline twin.** The same code runs in CI,
  on a laptop with SQLite, and in AWS with S3/DynamoDB behind one interface.
- **Nothing is public by default.** Every `/api/*` route needs a signed session
  cookie, every request is rate-limited, and the browser only talks HTTPS.

---

## M1. Tech stack

### Backend (`requirements.txt`)

| Package | Version | Role |
| --- | --- | --- |
| `fastapi` | 0.167.0 | HTTP API, upload handling, SPA hosting |
| `uvicorn[standard]` | 0.56.0 | ASGI server |
| `python-multipart` | 0.0.20 | Multipart resume uploads |
| `pydantic` | 2.14.4 | Schema validation, JSON contract |
| `pydantic-settings` | 2.16.4 | Typed environment configuration |
| `google-adk` | 2.16.1 | Multi-agent orchestration (`LlmAgent`, `SequentialAgent`, `ParallelAgent`, `InMemoryRunner`) |
| `httpx` | 0.29.0 | GitHub REST calls with a 5 s timeout |
| `boto3` | 1.40.76 | S3, DynamoDB, Secrets Manager, SSM |
| `pypdf` | 6.1.1 | Resume text extraction |
| `fpdf2` | 2.8.5 | Generating the three demo PDFs |
| `pytest` | 8.3.4 | Test runner |
| `moto[dynamodb,s3]` | 5.1.14 | In-process AWS fakes for offline tests |

Runtime Python is **3.11** (`python:3.11-slim` base image). The frontend build
uses **Node 22 Alpine**.

### Frontend (`frontend/package.json`)

| Package | Version | Role |
| --- | --- | --- |
| `react`, `react-dom` | 18.3.1 | UI runtime |
| `react-router-dom` | 6.28.0 | Client-side routing |
| `recharts` | 2.13.3 | Score and pipeline charts |
| `lucide-react` | 0.468.0 | Icon set (no emoji in UI chrome) |
| `typescript` | 5.6.3 | Strict typing, mirrors `models.py` |
| `vite` | 5.4.11 | Dev server and production build |
| `tailwindcss` | 3.4.17 | Utility CSS, light-only design system |

### Infrastructure

| Layer | Choice |
| --- | --- |
| Compute | 2 × EC2 `t3.small`, Amazon Linux 2023, Docker |
| TLS edge | Caddy 2 container on the app host, Let's Encrypt via `sslip.io` |
| Container registry | Amazon ECR (`shortlistos`) |
| Object storage | Amazon S3 (PDFs + deploy script) |
| Database | Amazon DynamoDB (on-demand) |
| Secrets | AWS Secrets Manager (Gemini key, recruiter password, session secret) |
| Remote execution | AWS Systems Manager `AWS-RunShellScript` |
| CI server | Jenkins LTS in Docker on EC2 |
| Network | Default VPC, one public subnet, Elastic IP for the app |
| Source control | GitHub (`DevRushi-engg/Hirelens`, branch `main`) |

### Application security layer

| Module | Responsibility |
| --- | --- |
| `backend/auth.py` | Password check, HMAC-signed `HttpOnly` cookie, `/auth/login`, `/auth/logout`, `/auth/me` |
| `backend/ratelimit.py` | Thread-safe sliding window per `(client IP, bucket)` |
| `backend/main.py` middleware | Rate limit first, then `401` on `/api/*` without a session |
| `scripts/shortlistos-edge.sh` | Idempotent Caddy install, HTTPS + HSTS + redirect |

---

## M2. Domain model — `backend/models.py`

`models.py` is the **single source of truth** for the JSON contract. The React
types in `frontend/src/types.ts` mirror it field for field; renaming a field
here without changing the frontend is a bug.

### Enumerations

- `Stage` = `SHORTLISTED | REVIEW | REJECTED`
- `Dimension` = `technical_skills | experience_depth | project_impact | role_alignment`
- `QuestionCategory` = `technical | gap_probe | behavioral`

### Entities

**`JobCreate`** (request body) — `title`, `department`, `location`,
`description`, `must_have_skills`, `nice_to_have_skills`,
`min_years_experience`, `shortlist_threshold` (default 75).

**`Job`** (stored) — everything above plus `job_id`, `created_at`,
`candidate_count`, `shortlisted_count`. Counters are denormalised onto the job so
the list page does not need a second query.

**`Candidate`** (stored) — 25 fields, grouped as:

| Group | Fields |
| --- | --- |
| Identity | `candidate_id`, `job_id`, `created_at`, `display_name`, `real_name`, `email`, `github_username` |
| Privacy | `blind_mode`, `identity_revealed` |
| File | `s3_key`, `filename` |
| Decision | `stage`, `overall_score`, `summary` |
| Security | `prompt_injection_detected`, `prompt_injection_snippet` |
| Evidence | `hard_gates[]`, `evidence_scores[]` |
| Verification | `github_verification` |
| Recruiter output | `skill_gaps[]`, `interview_kit[]`, `outreach_subject`, `outreach_body` |

Nested models:

- `EvidenceItem` — `dimension`, `score` (0–100), `reasoning`, `verbatim_quote`
- `GateResult` — `constraint`, `passed`, `evidence`
- `GithubVerification` — `username`, `verified`, `public_repos`,
  `top_languages[]`, `recent_repos[]`, `verdict`
- `InterviewQuestion` — `category`, `question`, `target_gap`,
  `strong_answer_signal`

**`CandidatePatch`** — the only mutable fields: `stage`,
`identity_revealed`, `outreach_subject`, `outreach_body`.

**`CopilotRequest` / `CopilotResponse`** — `message` in; `reply`,
`actions_taken[]`, `updated_candidate_ids[]` out.

### "What database are we using?"

There is **no relational database**. There are two interchangeable document
stores:

| Mode | Engine | Tables / layout |
| --- | --- | --- |
| `local` | SQLite file `local_storage/shortlistos.db` | `jobs(job_id TEXT PK, payload TEXT)` and `candidates(job_id, candidate_id, payload, PK(job_id, candidate_id))`. The `payload` column is the full Pydantic JSON. |
| `aws` | DynamoDB, on-demand | `ShortlistOS_Jobs` (partition key `job_id`, string) and `ShortlistOS_Candidates` (partition key `job_id`, sort key `candidate_id`, both strings). Each item is the full candidate/job document, not a normalised set of columns. |

Resumes live outside the database:

- local → `local_storage/resumes/{job_id}/{candidate_id}.pdf`
- aws → `s3://shortlistos-resumes-rushi-20261211/resumes/{job_id}/{candidate_id}.pdf`

Why DynamoDB works here: access is always "one job" or "candidates for one job",
which the composite key answers directly. Counters are refreshed in code after
every save/patch, so there are no joins.

---

## M3. Request lifecycle

### 3.1 Create a job

`POST /api/jobs` → `JobCreate` validated by FastAPI → `Job` gets a UUID and UTC
timestamp → `storage.save_job()` → row/item written → JSON returned with
`candidate_count = shortlisted_count = 0`.

`POST /api/jobs/seed-sample` builds the demo role from `backend/sample_data.py`
and, on the candidates endpoint, generates three PDFs with `fpdf2`.

### 3.2 Screen one resume

`POST /api/jobs/{job_id}/screen` (multipart: `files[]`, `blind_mode`).

1. **Validate job** — 404 if unknown.
2. **Validate uploads** — at most 20 files, each ≤ 10 MB, extension `.pdf`,
   bytes start with `%PDF`.
3. **Per file**, call `screen_candidate(job, filename, bytes, blind_mode)`:
   1. `extract_pdf_text()` (`pypdf`) — no text layer ⇒ controlled error.
   2. `detect_prompt_injection()` — regex signals such as "ignore previous
      instructions", "system prompt", "you are now".
   3. `strip_injection_lines()` — the flagged lines are removed **before**
      anything reaches Gemini.
   4. `_heuristic_intake()` always runs locally to get name/email/GitHub
      (the LLM can refine but cannot invent the GitHub handle).
   5. If `GEMINI_API_KEY` is set: `_run_adk_workflow()` runs the agent tree with
      a 120 s timeout. Any exception or invalid JSON falls back to the
      deterministic engine.
   6. Outputs are normalised: gates parsed, evidence repaired, quotes checked
      against the resume (`_quote_is_verbatim`), GitHub re-verified by the tool.
   7. `_compute_overall()` applies the weights; `_compute_stage()` applies the
      hard rules.
   8. Blind mode: `redact_pii()` replaces name/email/phone/LinkedIn with
      `[REDACTED]` **before** the text is handed to the agent tree, and the
      same redacted text feeds the deterministic engine, the summary and the
      outreach. The real identity stays in `intake_preview` on our side only;
      `display_name` becomes a pseudonym.
   9. Interview kit and outreach are generated (LLM or templates).
   10. `storage.save_candidate(candidate, pdf_bytes)` writes the document and
       the PDF, then refreshes the job counters.
4. Response is `list[Candidate]` (201). A single bad file returns a 400/502
   naming that file; it never returns a raw traceback.

### 3.3 Recruiter actions

- `PATCH .../candidates/{id}` accepts `CandidatePatch`; `apply_patch()` enforces
  that only allowed fields change, and revealing identity flips
  `identity_revealed` without re-scoring.
- `GET .../invite.ics` builds a valid iCalendar invite two business days ahead.
- `GET .../export.csv` ranks candidates by score and escapes formula-leading
  cells.
- `POST .../copilot` either runs a Gemini `LlmAgent` with four storage tools or
  a deterministic router that supports compare / summarise / move-stage.

---

## M4. Agent system — `backend/agents/pipeline.py`

### Tree

```
SequentialAgent("screening_pipeline")
├── LlmAgent("intake_agent")               → intake_result
├── ParallelAgent("evaluation_committee")
│   ├── LlmAgent("gatekeeper_agent")       → gate_results
│   ├── LlmAgent("evidence_scorer_agent")  → evidence_items
│   └── LlmAgent("verifier_agent")         → github_verification  (tool: verify_github_profile)
└── LlmAgent("action_agent")               → action_plan
```

Execution uses `InMemoryRunner` with an app name and a session; final state is
read from the session store, not from stdout. The parallel stage exists because
the three judgements are independent — this is the "multi-agent" part that
matters, not a linear chain of prompts.

### Deterministic fallback (the real engine)

When there is no key, quota exhaustion, timeout, or invalid JSON, the same
functions produce output without a model:

- `_heuristic_intake` — name/email/GitHub/years via regex.
- `_heuristic_gates` — must-have skills present? years ≥ minimum?
- `_heuristic_evidence` — dimension scores from skill coverage, years,
  quantified impact sentences, and role-keyword overlap.
- `_build_interview_kit` — gap-based questions with strong-answer signals.
- `_build_outreach` — templated subject/body.

The fallback is not a stub: it is the path the 55 offline tests exercise, and it
is what makes `pytest` and the Docker build deterministic.

### Scoring and staging

| Dimension | Weight |
| --- | --- |
| `technical_skills` | 35% |
| `experience_depth` | 25% |
| `project_impact` | 20% |
| `role_alignment` | 20% |

```
overall = round(Σ weight × dimension_score)          # clamped 0–100
stage   = REJECTED     if injection or overall < 50
        = SHORTLISTED  if every gate passes and overall ≥ job.shortlist_threshold
        = REVIEW       otherwise
```

The LLM output cannot move a score or a stage. Gates are recomputed
deterministically from the resume text.

### Resilience rules

- Security scan precedes every model call; injected lines never leave the box.
- Blind mode redacts identity before the model call, not after it.
- LLM JSON is fence-stripped (`extract_json`), Pydantic-validated, and repaired
  once before falling back.
- GitHub verification is re-done by the tool; the model's answer is only a hint.
- `httpx` calls use a 5 s timeout and handle 404, rate limit and network errors.
- A model failure logs a warning; it never becomes an HTTP 500.

---

## M5. Storage layer — `backend/storage.py`

`StorageBackend` is an ABC with 11 methods: job CRUD, candidate save/list/get/
patch, resume bytes, close. `get_storage()` reads `STORAGE_MODE` and returns
`LocalStorageBackend` or `AwsStorageBackend`.

### Local

- SQLite connection with `check_same_thread=False` and an `RLock` for the
  threaded Uvicorn workers.
- Jobs and candidates stored as JSON payloads; counts recomputed by
  `_refresh_job_counts`.
- Resume bytes written to `./local_storage/resumes/...`; delete removes both
  rows and files.

### AWS

- `boto3.client("s3")` for objects, `boto3.client("dynamodb")` for the control
  plane (describe/create), `boto3.resource("dynamodb").Table(...)` for reads and
  writes.
- `_ensure_bucket()` and `_ensure_tables()` make the backend self-provisioning
  on first boot (idempotent, safe on an existing stack).
- `_to_dynamo` / `_from_dynamo` convert Python floats to `Decimal` recursively
  and back. This was a real production bug: the low-level client rejected
  plain dicts (`Invalid type for parameter Item.title`). The resource API plus
  the converters is the fix, covered by 9 moto-backed tests.
- `list_candidates` uses `query` on `job_id`; stage filtering and sorting happen
  in Python because the access pattern is small.

---

## M6. Frontend — `frontend/`

### Routes

- `/` → `JobsPage` — role cards, create-role modal, sample seed.
- `/jobs/:jobId` → `JobDetailPage` — candidate table, filters, charts, upload
  panel, evidence drawer, Copilot.
- `*` → `NotFoundPage`.

### Authentication gate

`App.tsx` asks `/auth/me` on boot. Three states:

| State | UI |
| --- | --- |
| `checking` | centred brand mark |
| `anonymous` | `LoginPage` (password only) |
| `authenticated` | `Layout` + routes |

`api.ts` listens for `401` on any `/api/*` call and dispatches a
`shortlistos:unauthorized` event, so an expired cookie drops the user back to the
login screen instead of leaving a half-broken workspace. Sign-out lives in the
`Layout` header and calls `/auth/logout`, which clears the cookie server-side.

### Data access

`src/api.ts` is the only place that talks HTTP. `request<T>()` sets JSON
headers, parses FastAPI `detail` errors into `ApiError`, and special-cases 204.
Every endpoint in the backend has a matching method — no fake handlers.

### Components

`CandidateTable`, `CandidateDrawer` (evidence + gates + interview kit +
outreach), `UploadPanel`, `JobForm`, `CopilotPanel`, `EvidenceChart`,
`PipelineChart`, `JobCard`, `Modal`, `SlideOver`, `Toasts`, `Skeletons`,
`ErrorBanner`, `EmptyState`, `Layout`, `Badges`.

### Design contract

- Light mode only: canvas `#F8F9FA`, surfaces `#FFFFFF`, borders `#E5E7EB`,
  text `#0F172A`, primary buttons `#18181B`, accent `#2563EB`, tinted status
  pills (emerald/amber/rose).
- `Inter` for UI, `JetBrains Mono` with `tabular-nums` for scores.
- No gradients, glassmorphism, glow, emoji chrome; 375 px must not overflow.

The SPA is built by Vite into `frontend/dist`, copied into the Python image and
served by FastAPI. That is why one container serves both API and UI on `:8000`.

---

## M7. Container image — `Dockerfile`

Two stages:

1. **`frontend`** (`node:22-alpine`) — `npm ci` from the lockfile, copy the
   source, `npm run build` → `/app/frontend/dist`.
2. **`runtime`** (`python:3.11-slim`) — install `ca-certificates`, install
   `requirements.txt`, copy `backend/`, `tests/`, `pytest.ini`, and the built
   `dist`; run `python -m pytest -q` **inside the image**; create `appuser`
   (uid 10001); `USER appuser`; expose 8000; add a Python `HEALTHCHECK` hitting
   `/health`; start Uvicorn with `--proxy-headers`.

Consequences:

- A broken test fails `docker build`, so a bad image can never reach ECR.
- Tests are offline (deterministic engine + fake GitHub), so the build needs no
  network secrets.
- The container runs unprivileged and is health-checkable by Docker and by the
  pipeline.

`.dockerignore` keeps `.git`, `.venv`, `node_modules`, `local_storage`, `.env`
and test caches out of the context.

---

## M8. AWS architecture

### End-to-end picture

```
Developer                 GitHub                        AWS account 189761005684 (ap-south-1)
─────────                 ──────                        ──────────────────────────────────────
git push main  ─────────▶ DevRushi-engg/Hirelens
                                 │  (Jenkins checks out main)
                                 ▼
                        Jenkins EC2  i-09bbaaae108b9c54b
                        43.205.57.136.sslip.io :443 (EIP, Caddy edge → :8080)
                        Docker: jenkins container
                          ├─ docker CLI → host Docker socket
                          ├─ AWS CLI v2 + credential `shortlistos-aws`
                          └─ Jenkinsfile: build, test, push, deploy
                                 │
                                 ├─ docker build/push ──▶ ECR shortlistos:build-N / :latest
                                 │
                                 └─ SSM SendCommand ───▶ App EC2 i-07b8b04c0fb19d80b
                                                         16.4.81.12 (Elastic IP)
                                                            │
                                              Browser ──HTTPS 443──▶ Caddy edge
                                                                      │ HTTP 8000
                                                                      ▼
                                                                  FastAPI container
                                                                      │
                                                                      ├─ S3 resumes/…pdf
                                                                      ├─ DynamoDB Jobs/Candidates
                                                                      ├─ Secrets Manager keys
                                                                      └─ instance role (no static keys)
```

### Network

| Item | Value |
| --- | --- |
| VPC | `vpc-0e18053bd64be2d38` (default) |
| Subnet | `subnet-03e19388571c0bf9c` (public, `ap-south-1b`) |
| Internet gateway / route table | default VPC public route `0.0.0.0/0` |
| App public address | Elastic IP `16.4.81.12` (`eipalloc-0a9ee03637564ca81`) |
| App private IP | `172.31.3.117` |
| Jenkins public address | Elastic IP `43.205.57.136` (`eipalloc-03fda9a65ba39a257`) |
| Jenkins private IP | `172.31.15.17` |

Neither instance has a private-only subnet, NAT gateway or load balancer. That
is intentional for a demo: fewer moving parts, direct health checks.

### HTTPS edge (why Caddy, not CloudFront)

CloudFront would have been the least invasive option, but the account is
unverified: `CreateDistribution` returns *"Your account must be verified before
you can add new CloudFront resources"*. That requires AWS Support, not code.

The alternative that needs no domain purchase is **Caddy + `sslip.io`**:
`16.4.81.12.sslip.io` resolves to the Elastic IP, so Let's Encrypt can issue a
real certificate over the HTTP-01 / TLS-ALPN challenge.

```
Internet ──443──▶ Caddy container (ports 80+443, cert in volume caddy_data)
                        │ reverse_proxy 172.17.0.1:8000
                        │ header_up X-Forwarded-Proto https
                        ▼
                  FastAPI container (published on the host as :8000)
```

- `scripts/shortlistos-edge.sh` is idempotent: it rewrites
  `/opt/shortlistos-edge/Caddyfile` and creates or restarts the container.
- Renewal is automatic; there is no cron job.
- The certificate is *not* stored in git or in the image; it lives in the
  `caddy_data` Docker volume.
- `X-Forwarded-Proto: https` is what makes the session cookie `Secure`, and it
  is what the rate limiter uses (first `X-Forwarded-For` hop = real client).

Because the browser must use HTTPS, `shortlistos-app-sg` no longer exposes
`8000` to the internet — only to the Jenkins security group, for health checks.

---

## M9. IAM, access control and networking

### Application access control — `backend/auth.py`

IAM protects AWS; it does not protect the HTTP API. That is this layer.

```
POST /auth/login  {password}
   ├─ constant-time compare against SHORTLISTOS_ADMIN_PASSWORD
   ├─ wrong  → 401 (rate-limited, 5/min/IP)
   └─ right  → Set-Cookie: shortlistos_session=<expiry>.<hmac>
                 HttpOnly; SameSite=Lax; Secure; Max-Age=12h

every /api/* request
   ├─ rate limiter (bucket depends on the path)
   └─ verify_token(cookie) → 401 "Authentication required." when invalid
```

Token format: `<unix_expiry>.<hex HMAC-SHA256(secret, "v1|<expiry>")>`.
It is stateless — no session table, no extra DynamoDB read per request.
Rotating `SHORTLISTOS_SESSION_SECRET` invalidates every session at once, which is
the emergency "log everyone out" button.

Why a cookie and not a bearer token in `localStorage`: JavaScript cannot read an
`HttpOnly` cookie, so an XSS bug cannot exfiltrate the session, and the SPA never
ships a secret. `SameSite=Lax` blocks cross-site form posts from reusing it.

Fail-closed rule: with `STORAGE_MODE=aws`, `main.py` raises at import if the
password or signing secret is missing. A misconfigured deploy therefore fails its
health check instead of serving candidate data anonymously.

### Rate limiting — `backend/ratelimit.py`

A `deque` of timestamps per `(client IP, bucket)` inside a lock. Four buckets:

| Bucket | Default | Path |
| --- | --- | --- |
| `login` | 5/min | `/auth/login` |
| `screen` | 10/min | `/api/jobs/*/screen` |
| `copilot` | 20/min | `/api/jobs/*/copilot` |
| `api` | 120/min | everything else under `/api/` |

Blocked requests get `429` plus `Retry-After`, computed from the oldest event in
the window. `/health` is never limited, so probes and the pipeline stay reliable.

Limitations to be honest about: the counter is in-process (a restart clears it,
and two containers would not share it), and the client IP is taken from the first
`X-Forwarded-For` hop, which is only trustworthy because `:8000` is private to
Caddy and Jenkins. A multi-replica deployment would move this to Redis/ElastiCache
or the load balancer.

### Three identities, three jobs

| Identity | Type | Used by | Purpose |
| --- | --- | --- | --- |
| `hirelens` | IAM **user** (operator) | your laptop / this session | Provisioning, troubleshooting, SSM, ECR/S3/Dynamo inspection, CloudFront/edge setup, key rotation |
| `shortlistos-jenkins` | IAM **user** | Jenkins credential `shortlistos-aws` | Push images, read deploy script, `ssm:SendCommand`, `ec2:DescribeInstances` |
| `shortlistos-app-role` | IAM **role** on the app instance | the running container via IMDSv2 | S3/DynamoDB/ECR pull/Secret read at runtime |

The app container has **no static AWS keys**. boto3 asks the EC2 metadata
service for temporary credentials from the role. The instance metadata hop
limit was raised to **2** so a process inside a container can reach IMDSv2.

### `shortlistos-app-role` permissions

Managed policy: `AmazonSSMManagedInstanceCore` (lets SSM run commands).

Inline `shortlistos-app-access`:

- S3 `GetObject/PutObject/DeleteObject` on
  `arn:aws:s3:::shortlistos-resumes-rushi-20261211/*`, `ListBucket` on the bucket.
- DynamoDB `GetItem/PutItem/UpdateItem/DeleteItem/Query/Scan/Batch*`/`DescribeTable`
  on exactly `ShortlistOS_Jobs` and `ShortlistOS_Candidates`.
- ECR `GetAuthorizationToken` + pull actions on repository `shortlistos`.
- Secrets Manager `GetSecretValue/DescribeSecret` on
  `arn:aws:secretsmanager:ap-south-1:189761005684:secret:shortlistos/*`
  (Gemini key, recruiter password, session signing secret).

Instance profile: `shortlistos-app-profile` → attached to
`i-07b8b04c0fb19d80b`.

The Jenkins instance has **no instance profile**; pipeline AWS calls use the
credential instead. That separation means compromise of the Jenkins host does
not automatically grant the app's runtime role.

### Security groups (exact)

**`shortlistos-app-sg` (`sg-0f2ce51f72125212e`)**

| Direction | Port | Source/Dest | Note |
| --- | --- | --- | --- |
| Ingress | 443 | `0.0.0.0/0` | public HTTPS edge |
| Ingress | 80 | `0.0.0.0/0` | ACME challenge + HTTP→HTTPS redirect |
| Ingress | 8000 | `sg-0ccffbbf5fe591b35` | raw app port, Jenkins health checks only |
| Egress | all | `0.0.0.0/0` | ECR pulls, S3, DynamoDB, Gemini, GitHub, Let's Encrypt |

No ingress on `22`: the host is administered through SSM Session Manager.

**`shortlistos-jenkins-sg` (`sg-0ccffbbf5fe591b35`)**

| Direction | Port | Source/Dest | Note |
| --- | --- | --- | --- |
| Ingress | 443 | `0.0.0.0/0` | Caddy edge, Jenkins UI over HTTPS |
| Ingress | 80 | `0.0.0.0/0` | ACME challenge + HTTP→HTTPS redirect |
| Egress | all | `0.0.0.0/0` | GitHub, ECR, SSM, Docker Hub |

`8080` and `22` are not exposed: Jenkins listens on the host loopback bridge and
Caddy terminates TLS in front of it, exactly like the app.

Security groups are stateful: return traffic is allowed automatically. There are
no NACLs beyond the VPC default allow-all.

### Elastic IP

Both instances have one: `16.4.81.12` for the app and `43.205.57.136` for
Jenkins. That keeps both URLs stable across stop/start — and it was required
during this hardening pass, because clearing the bootstrap user-data meant
stopping each instance.

### Admin access without SSH

Both hosts carry an instance profile with `AmazonSSMManagedInstanceCore` and run
the SSM agent, so `scripts/shortlistos-admin.sh` can run commands on either one:

```bash
./scripts/shortlistos-admin.sh app     'docker ps'
./scripts/shortlistos-admin.sh jenkins 'sudo journalctl -u jenkins -n 50'
```

An earlier revision pinned ports `22`/`8080` to the operator's current public IP
via a five-minute cron. It had to be removed: the operator network is behind
carrier-grade NAT with several egress addresses, so the address reported by
`checkip.amazonaws.com` was not the address the instance saw, and access would
fail intermittently with no visible cause. IAM-authenticated SSM removes the
whole class of problem — and the `22` rules were deleted from both groups.

---

## M10. Jenkins internals

### Controller

- EC2 `i-09bbaaae108b9c54b`, `t3.small`, AL2023, Docker installed by user-data.
- Container `jenkins`: `-u root`, `--restart unless-stopped`, `-p 8080:8080`,
  volume `jenkins_home:/var/jenkins_home`, bind mount
  `/var/run/docker.sock:/var/run/docker.sock`.
- `JAVA_OPTS=-Djenkins.install.runSetupWizard=false`, admin account created by
  `init.groovy.d/security.groovy` from `JENKINS_ADMIN_ID/PASSWORD`.
- The Docker socket mount is what lets pipeline stages run `docker build`,
  `docker run` and `docker push` on the host daemon.

### Custom image

Built from `jenkins/jenkins:lts-jdk21` with:

- `curl`, `unzip`, `jq`, `ca-certificates`, `tar`
- AWS CLI v2
- static Docker CLI
- plugins: `git`, `workflow-aggregator`, `credentials-binding`,
  `plain-credentials`, `aws-credentials` (plus transitive dependencies).

The `timestamps` plugin was removed because it 404s from `updates.jenkins.io`.
If the controller ever updates its core past the image's Java version, it fails
with `Running with Java 17 ... minimum required version (Java 21)`. The fix is
to run the controller on JDK 21 (this image now does).

### Job and credential

- Job `shortlistos`: Pipeline script from SCM,
  `https://github.com/DevRushi-engg/Hirelens.git`, branch `main`, script path
  `Jenkinsfile`. Declarative, `disableConcurrentBuilds`, 30-minute timeout,
  keep 15 builds.
- Credential `shortlistos-aws`: type **AWS Credentials**
  (`AWSCredentialsImpl`), access key + secret for `shortlistos-jenkins`.
  The class name matters for XML import — `AmazonWebServicesCredentialsImpl`
  does not exist in the installed plugin and yields a 500.

Pipeline stages run as the Jenkins controller; there are no separate agents.

---

## M11. CI/CD pipeline — `Jenkinsfile`

```
manual/Jenkins trigger (no GitHub webhook configured)
        │
        ▼
Stage 1  Checkout        checkout scm, print short SHA
Stage 2  Build image     docker build -t shortlistos:build-N -t shortlistos:latest
Stage 3  Test            docker run --rm --entrypoint python … -m pytest -q
Stage 4  Push to ECR     assume credential, login, tag, push build-N + latest
Stage 5  Deploy via SSM  describe app instance, render remote script,
                         upload to s3://…/deploy/shortlistos-deploy.sh,
                         ssm send-command AWS-RunShellScript (JSON params),
                         wait, assert Success, curl /health until green
Post                      docker image prune
```

### Stage 4 — authentication

`withCredentials([AmazonWebServicesCredentialsBinding(credentialsId:
'shortlistos-aws')])` injects `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`
only for that block. `aws sts get-caller-identity` resolves the account so no
account ID is hard-coded; the registry is built from it. The ECR repo is
created if missing, then both tags are pushed.

### Stage 5 — deployment mechanics

1. Find the running instance tagged `Name=shortlistos-app`.
2. Read its public IP (used later for the health check).
3. Render `deploy-remote.sh` from placeholders (region, registry, image,
   secret id, bucket, table names) so quoting is predictable.
4. Upload it to `s3://…/deploy/shortlistos-deploy.sh` (the app role can read
   that prefix; the script itself contains no secret).
5. `send-command` with `AWS-RunShellScript` and **JSON parameters** — shell
   shorthand breaks on `&&` and URLs.
6. `wait command-executed`, then check `Status == Success`; on failure print
   `StandardErrorContent` and fail the build.
7. Curl `http://<ip>:8000/health` up to 24 times, 5 s apart.

### What the remote script does

```
aws ecr get-login-password | docker login
docker pull <image>
docker rm -f shortlistos
GEMINI_KEY=$(aws secretsmanager get-secret-value … gemini-api-key …)
ADMIN_PASSWORD=$(aws secretsmanager get-secret-value … admin-password …)
SESSION_SECRET=$(aws secretsmanager get-secret-value … session-secret …)
docker run -d --name shortlistos --restart unless-stopped -p 8000:8000 \
  -e STORAGE_MODE=aws -e AWS_REGION=… -e S3_BUCKET_NAME=… \
  -e DYNAMO_JOBS_TABLE=… -e DYNAMO_CANDIDATES_TABLE=… \
  -e GEMINI_MODEL=gemini-3.5-flash-lite -e GEMINI_API_KEY="$GEMINI_KEY" \
  -e SHORTLISTOS_ADMIN_PASSWORD="$ADMIN_PASSWORD" \
  -e SHORTLISTOS_SESSION_SECRET="$SESSION_SECRET" \
  -e SHORTLISTOS_COOKIE_SECURE=true \
  <image>
docker image prune
```

The container gets all three secrets at start; the instance role supplies AWS
credentials at runtime. Nothing sensitive is written into the Jenkinsfile, and
rotating a secret requires only a rebuild — the next deploy reads it fresh.

The container fails closed: `backend/main.py` raises at import time if
`STORAGE_MODE=aws` and either the password or the signing secret is missing, so a
broken secret configuration can never publish candidate data. The pipeline's
health poll then fails and the build goes red instead of shipping an open API.

---

## M12. Operations

### Daily checks

```bash
curl -s https://16.4.81.12.sslip.io/health      # status, storage_mode, model
curl -s -o /dev/null -w '%{http_code}\n' \
  https://16.4.81.12.sslip.io/api/jobs          # 401 = auth working, 200 = session cookie
```

Expected health:

```json
{"status":"ok","storage_mode":"aws","gemini_configured":true,"model":"gemini-3.5-flash-lite"}
```

### Redeploy a new commit

Push to `main`, then trigger the pipeline (UI or API). The pipeline is the only
supported deploy path; manual `docker run` should match the same flags.

### Rollback

Re-run an older build number; ECR keeps `build-1`, `build-2`, … and the
Jenkinsfile always deploys the image it built. Alternatively, re-run
`docker run` with a previous tag via SSM.

### Host access

```bash
# Both hosts: IAM-authenticated, no SSH port, no IP allowlist.
./scripts/shortlistos-admin.sh app     'docker ps'
./scripts/shortlistos-admin.sh jenkins 'docker ps'
# or an interactive shell:
aws ssm start-session --profile shortlistos --target i-07b8b04c0fb19d80b
```

The Jenkins controller is fronted by the same Caddy edge pattern as the app:
`/opt/shortlistos-edge/Caddyfile` on the Jenkins host terminates TLS on 443 and
reverse-proxies to `172.17.0.1:8080`, so the UI is
`https://43.205.57.136.sslip.io` and `8080` never leaves the box.

### Edge troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Browser shows the certificate as invalid | Let's Encrypt challenge failed | check `docker logs shortlistos-edge`; confirm ports 80/443 are open |
| `acme: invalidContact` | ACME email with a non-public TLD | omit the email from the Caddyfile (the shipped script does) |
| HTTPS works, raw `:8000` times out | expected: 8000 is Jenkins-only | use `https://…sslip.io` |
| Login succeeds but the session drops | cookie marked `Secure` while browsing plain HTTP | use the HTTPS hostname |
| App healthy but 401 everywhere | no session cookie yet | `POST /auth/login`, then retry with the cookie jar |

### Jenkins troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Browser timeout | wrong URL (port 8080 is closed) or Caddy container down | use `https://43.205.57.136.sslip.io`; check `docker ps` via `scripts/shortlistos-admin.sh jenkins` |
| Certificate invalid for Jenkins | ACME challenge failed | `docker logs shortlistos-edge` on the Jenkins host; confirm 80/443 open in `shortlistos-jenkins-sg` |
| SSM `PingStatus: None` | instance profile missing or agent not restarted after attaching it | `sudo systemctl restart amazon-ssm-agent` |
| Container restart loop, "Java 21 required" | core outgrew JDK 17 image | rebuild on `lts-jdk21` |
| Plugin build fails 404 | retired plugin in image | remove it from the Dockerfile |
| `createItem` 500, `Failed to persist` | malformed XML (e.g. unclosed `</scm>`) | validate the XML |
| Credential create 500, `CannotResolveClassException` | wrong class name | use `AWSCredentialsImpl` |
| SSM stage fails on parameters | CLI shorthand quoting | pass `--parameters file://…json` |

---

## M13. Security review

### Controls in place

| Area | Control |
| --- | --- |
| API access | Password login → HMAC-signed `HttpOnly` cookie; every `/api/*` route returns `401` without it; fail-closed boot in AWS mode |
| Abuse | Per-IP sliding window on login, screen, copilot, API; `429` + `Retry-After` |
| Transport | HTTPS via Caddy + Let's Encrypt, HSTS, HTTP→HTTPS redirect, `Secure` cookie |
| Network | Public 80/443 only on both hosts; `8000` reachable only from the Jenkins SG; no public SSH — admin access is IAM-authenticated SSM |
| Secrets | Gemini key, recruiter password, session secret all in Secrets Manager, injected at deploy time; nothing in git or the image |
| AWS runtime | Instance role via IMDSv2, no static keys in the container; role limited to one bucket, two tables, one repo, the `shortlistos/*` secrets |
| Candidate PII | Private S3 (four public-access blocks, SSE-S3), private DynamoDB, PII redacted before the LLM in blind mode |
| LLM boundary | Injection scan + line stripping before the call; per-resume input; no storage tool on screening agents; quotes re-checked; scores/gates/stages recomputed in Python |
| Uploads | Extension + magic-byte + size checks (10 MB, 20 files) |
| Container | Non-root `appuser`, health check, no resume text in logs |
| Keys | Operator and Jenkins access keys rotated after the demo; old keys deleted and user-data cleared |

### Residual risks (documented, not hidden)

1. **Gemini data handling.** Blind mode now redacts identity before the call, but
   non-blind mode intentionally sends the full resume. There is no zero-retention
   agreement, DLP, or customer-managed key; that is a Google API tier decision.
   The Gemini key itself can only be rotated from the Google account.
2. **One shared recruiter password.** No MFA, no per-user accounts, no audit trail
   of who viewed which candidate. A real deployment needs SSO (Cognito/OIDC) and
   an access log.
3. **No WAF.** Volumetric attacks are handled by AWS's baseline, not by rules you
   control.
4. **`sslip.io` dependency.** The certificate hostname encodes the IP, so changing
   the Elastic IP means re-issuing the certificate and updating `EDGE_URL`.
5. **In-process rate limiter.** Resets on restart and is not shared across
   replicas; fine for one container, not for horizontal scaling.
6. **PII at rest is plaintext in DynamoDB.** Field-level or KMS CMK encryption is
   the next hardening step; S3 is already encrypted at rest (SSE-S3).
7. **Jenkins admin password is still in the container environment.** Visible to
   anyone who can run `docker inspect` on the Jenkins host.
8. **Single AZ, single instance.** No redundancy; either host going down is a
   full outage for its role.
9. **Manual pipeline trigger.** No GitHub webhook; a push does not deploy by itself.
10. **No ECR lifecycle policy, no DynamoDB PITR, no S3 lifecycle.** Storage grows
    and there is no point-in-time recovery.

---

## M14. Cost and cleanup

Running costs are dominated by:

- 2 × `t3.small` EC2 instances (≈ $0.0208/h each in `ap-south-1`)
- 2 Elastic IPs (app + Jenkins; billed hourly under current AWS pricing)
- ECR storage (~130 MB per image × 5 tags)
- S3 (~tens of KB) and DynamoDB on-demand (negligible at demo volume)
- Secrets Manager (~$0.40/secret/month × 3)
- Data transfer out (small)

Safe pause:

```bash
aws ec2 stop-instances --instance-ids i-07b8b04c0fb19d80b i-09bbaaae108b9c54b
```

Both URLs stay reserved by their Elastic IPs. Stopping Jenkins does not affect
the running app. Start again with `start-instances`; the containers come back
through their `--restart unless-stopped` policy.

Full teardown (destructive) would delete the instances, EIP, ECR repo, S3
bucket (including resumes), DynamoDB tables, Secrets Manager secret, IAM role/
profile/user and security groups. Do it in that order and confirm the bucket is
empty first.

---

## Appendix A — Verification commands used

```bash
.venv/bin/pytest -q                       # 55 passed
npm run build                             # from frontend/, zero TS errors
docker build -t shortlistos:local .       # tests run inside the image
curl -s https://16.4.81.12.sslip.io/health
curl -s -o /dev/null -w '%{http_code}' https://16.4.81.12.sslip.io/api/jobs   # 401
curl -c jar -H 'Content-Type: application/json' \
  -d '{"password":"…"}' https://16.4.81.12.sslip.io/auth/login               # 200 + HttpOnly; Secure
curl -b jar https://16.4.81.12.sslip.io/api/jobs                             # 200
aws ssm get-command-invocation …
aws ec2 describe-instance-attribute --attribute userData --instance-id …     # no secrets
```

Build history during the hardening pass: **#4** deployed the auth release,
**#5** proved the rotated Jenkins credential and the HTTPS health check,
**#6** re-verified the pipeline after the instances were stopped to clear
user-data.

## Appendix B — Glossary

- **ADK** — Google Agent Development Kit; composes agents into workflows.
- **Gate** — a hard requirement (must-have skill, minimum years) that must pass
  for a shortlist.
- **EIP** — Elastic IP, a static public IPv4 owned by the account.
- **IMDSv2** — instance metadata service v2, session-token based; hop limit 2
  lets containers use it.
- **SSM** — AWS Systems Manager; `AWS-RunShellScript` executes commands on the
  instance without SSH.
- **ECR** — Elastic Container Registry; stores the Docker image.
- **Blind mode** — identity redaction before evaluation.
- **Deterministic engine** — the non-LLM scoring path used offline and as a
  fallback.
