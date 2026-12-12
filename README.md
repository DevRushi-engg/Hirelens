# ShortlistOS

**Evidence-first, multi-agent hiring.** ShortlistOS screens resumes against a role rubric, verifies candidate claims against live GitHub data, rejects prompt-injection attacks before any model sees them, and turns the result into a recruiter-ready shortlist, interview kit and outreach draft.

Built as three sequential phases: a FastAPI + `google-adk` backend, a React + Vite + TypeScript frontend, and a single-container delivery pipeline that builds in Jenkins and deploys to AWS via SSM.

---

## What it does

| Capability | Detail |
| --- | --- |
| Multi-agent screening | Intake → parallel gates, evidence scoring and GitHub verification → action assembly |
| Deterministic scoring | Overall score and stage are computed in Python, never by the LLM |
| Verbatim evidence | Every dimension must quote the resume; hallucinated quotes are replaced with real text |
| Claim verification | GitHub profile, public repos and languages via the live REST API with graceful fallbacks |
| Prompt-injection defence | Attacked lines are detected, stripped before the LLM runs, and the candidate is always rejected |
| Blind screening | Names, emails, phones and LinkedIn are redacted before evaluation; identity can be revealed later |
| Recruiter actions | Stage moves, interview kit, ICS calendar invite, CSV export and a storage-aware Copilot |
| Durable storage | Amazon S3 + DynamoDB in the cloud, SQLite + local files offline through the same interface |

---

## Architecture

```
Browser (React SPA, Inter + Tailwind)
        │  HTTPS  443
        ▼
Caddy edge (Let's Encrypt cert, HTTP→HTTPS redirect, HSTS)  ── 16.4.81.12.sslip.io
        │  HTTP  8000 (reachable only from the Jenkins security group)
        ▼
FastAPI (Uvicorn, port 8000) ─── serves frontend/dist for every SPA route
        │
        ├── Request middleware: per-IP rate limits, then session auth on /api/*
        │       └── password + HMAC-signed HttpOnly cookie (no token in the bundle)
        │
        ├── google-adk workflow ── Gemini 3.5 Flash-Lite (when GEMINI_API_KEY is set)
        │       └── deterministic engine fallback when the model is unavailable
        │
        ├── Deterministic tools
        │       ├── PDF text extraction        (pypdf)
        │       ├── Prompt-injection detection
        │       ├── PII redaction (blind mode)
        │       ├── GitHub claim verification  (httpx, 5s timeout)
        │       ├── ICS invite generation
        │       └── CSV export
        │
        └── StorageBackend
                ├── STORAGE_MODE=aws   →   S3 + DynamoDB
                └── STORAGE_MODE=local →   SQLite + ./local_storage
```

### Agent tree

```
SequentialAgent("screening_pipeline")
├── LlmAgent("intake_agent")            → intake_result
├── ParallelAgent("evaluation_committee")
│   ├── LlmAgent("gatekeeper_agent")    → gate_results
│   ├── LlmAgent("evidence_scorer_agent") → evidence_items
│   └── LlmAgent("verifier_agent")      → github_verification  [verify_github_profile tool]
└── LlmAgent("action_agent")            → action_plan
```

The Copilot is a separate `LlmAgent` bound to storage tools (`list_job_candidates`, `compare_candidates`, `update_candidate_stage`, `regenerate_interview_kit`). Without a model key, a deterministic router answers the same intents so the product remains fully usable offline.

### Resilience rules

- Security scanning happens **before** any LLM call; flagged lines never reach the model.
- Every agent response is fence-stripped, validated with Pydantic v2 and repaired once.
- A failed stage falls back to deterministic output; an HTTP 500 is never surfaced for a model error.
- The verifier's answer is treated as a draft: the deterministic GitHub tool re-checks the resume handle.
- GitHub calls use a 5-second timeout and handle 404, rate limits, and network failures.

---

## Scoring rubric

| Dimension | Weight | Signals |
| --- | --- | --- |
| Technical skills | 35% | Must-have coverage, nice-to-have coverage |
| Experience depth | 25% | Years vs minimum, seniority of ownership |
| Project impact | 20% | Quantified outcomes (latency, scale, conversion) |
| Role alignment | 20% | Overlap with the role description and team context |

**Stage rules**

- `REJECTED` — prompt injection detected **or** overall score < 50.
- `SHORTLISTED` — every hard gate passes **and** score ≥ `shortlist_threshold`.
- `REVIEW` — everything else.

Hard gates are the job's must-have skills plus the minimum experience. The LLM may write evidence, gaps, questions and outreach; it cannot change a score or a stage.

---

## API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Status, storage mode, model configuration (public) |
| POST | `/auth/login` | Recruiter password → HttpOnly session cookie |
| POST | `/auth/logout` | Clear the session cookie |
| GET | `/auth/me` | `200` when the caller holds a valid session |
| GET | `/api/jobs` | List roles |
| POST | `/api/jobs` | Create a role from a rubric |
| POST | `/api/jobs/seed-sample` | Create the demo Senior Full-Stack Engineer role |
| GET | `/api/jobs/{job_id}` | Fetch one role with live counts |
| DELETE | `/api/jobs/{job_id}` | Delete a role and its candidates/resumes |
| GET | `/api/jobs/{job_id}/candidates?stage=` | Candidates, optionally filtered by stage |
| POST | `/api/jobs/{job_id}/screen` | Multipart PDF upload (`files`, `blind_mode`) |
| POST | `/api/jobs/{job_id}/seed-candidates?blind_mode=` | Screen the three demo resumes |
| PATCH | `/api/jobs/{job_id}/candidates/{candidate_id}` | Stage, identity reveal, outreach edits |
| GET | `/api/jobs/{job_id}/candidates/{candidate_id}/invite.ics` | Calendar invite |
| GET | `/api/jobs/{job_id}/export.csv` | Ranked CSV export |
| POST | `/api/jobs/{job_id}/copilot` | Recruiter Copilot with persisted actions |

Interactive OpenAPI docs are available at `/docs`.

Every `/api/*` route requires a valid session cookie and returns `401` without
one. The cookie is `HttpOnly`, `SameSite=Lax`, signed with
`SHORTLISTOS_SESSION_SECRET` and expires after `SESSION_TTL_HOURS`. `/health`,
`/auth/*` and the SPA shell stay public. Rate-limit budgets are per client IP and
per endpoint class (login / screen / copilot / general), returned as `429` with
a `Retry-After` header.

### Storage layout

| Mode | Resumes | Jobs | Candidates |
| --- | --- | --- | --- |
| `local` | `local_storage/resumes/{job_id}/{candidate_id}.pdf` | SQLite `jobs` | SQLite `candidates` |
| `aws` | `s3://<bucket>/resumes/{job_id}/{candidate_id}.pdf` | DynamoDB `ShortlistOS_Jobs` | DynamoDB `ShortlistOS_Candidates` |

DynamoDB values are `Decimal`-safe; counts are refreshed on every save and patch.

---

## Repository layout

```
backend/
  main.py            FastAPI routes, request middleware, upload validation, SPA hosting
  auth.py            Password login, HMAC session cookies
  ratelimit.py       Per-IP sliding-window limiter
  models.py          Single source of truth for every JSON field
  tools.py           Six deterministic tools
  storage.py         Local and AWS backends behind one interface
  agents/pipeline.py ADK workflow, JSON hygiene, deterministic engine, Copilot
  sample_data.py     Demo role and three generated PDFs (including an injection attack)
  config.py          Typed environment settings
frontend/
  src/pages/         Login page, roles workspace and job detail workspace
  src/components/    Tables, drawers, charts, modals, toasts, skeletons
  src/api.ts         Typed client for every endpoint
  src/types.ts       Mirrors backend/models.py field for field
scripts/
  shortlistos-edge.sh       Idempotent HTTPS edge (Caddy + Let's Encrypt) setup
  shortlistos-admin.sh      Runs a command on either EC2 host via SSM (no SSH)
tests/               55 offline tests (tools, API, agents, auth, rate limits, storage)
Dockerfile           Multi-stage Node build + Python runtime, tests run in-image
Jenkinsfile          Checkout → Build → Test → Push to ECR → Deploy via SSM
docs/PROJECT-GUIDE.md  Full build, AWS and CI/CD study guide (modules M0–M14)
docs/AWS-CHANGE-LOG.md Authoritative log of every AWS change (from CloudTrail) + GPT audit prompt
```

---

## Run locally

### Backend

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp .env.example .env          # add GEMINI_API_KEY if you have one
.venv/bin/uvicorn backend.main:app --reload --port 8000
```

### Frontend

```bash
cd frontend
npm ci
npm run dev                   # http://localhost:5173, proxies /api to :8000
```

Production build (served by FastAPI):

```bash
cd frontend && npm ci && npm run build
cd .. && .venv/bin/uvicorn backend.main:app --port 8000
```

### Demo walkthrough

1. Open the app and choose **Demo role** (or `POST /api/jobs/seed-sample`).
2. Choose **Seed demo candidates**. Three resumes are generated and screened:
   - Aarav Mehta — strong full-stack profile → **Shortlisted**
   - Nadia Kowalczyk — mid-level profile with visible gaps → **Review**
   - Tomas Ferreira — carries a prompt-injection line → **Rejected** regardless of score
3. Open a candidate to inspect verbatim evidence, gate-by-gate results, GitHub verification, the five-question kit and the outreach draft.
4. Ask the Copilot to compare candidates, summarise gaps, or move the top review candidate to shortlisted.
5. Export the ranked CSV or download a per-candidate `.ics` invite.

### Tests

```bash
.venv/bin/pytest -v
```

The suite forces the deterministic engine (`GEMINI_API_KEY=""`), uses temporary SQLite storage, and stubs GitHub, so it runs offline in under two seconds.

---

## Configuration

| Variable | Default | Notes |
| --- | --- | --- |
| `GEMINI_API_KEY` | empty | Empty → deterministic engine; set → real ADK workflow |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Any supported Gemini text model |
| `STORAGE_MODE` | `local` | `local` or `aws` |
| `AWS_REGION` | `ap-south-1` | Used by the AWS backend |
| `S3_BUCKET_NAME` | empty | Required when `STORAGE_MODE=aws` |
| `DYNAMO_JOBS_TABLE` | `ShortlistOS_Jobs` | Jobs table |
| `DYNAMO_CANDIDATES_TABLE` | `ShortlistOS_Candidates` | Candidates table |
| `LOCAL_DATA_DIR` | `./local_storage` | SQLite + PDF directory in local mode |
| `SHORTLISTOS_ADMIN_PASSWORD` | empty | Recruiter login password (**required** when `STORAGE_MODE=aws`) |
| `SHORTLISTOS_SESSION_SECRET` | empty | HMAC key for session cookies (**required** when `STORAGE_MODE=aws`) |
| `SHORTLISTOS_COOKIE_SECURE` | `false` | Force the `Secure` cookie flag; HTTPS requests also set it automatically |
| `SESSION_TTL_HOURS` | `12` | Session lifetime |
| `RATE_LIMIT_ENABLED` | `true` | Master switch for the sliding-window limiter |
| `RATE_LIMIT_LOGIN_PER_MINUTE` | `5` | Login attempts per IP |
| `RATE_LIMIT_SCREEN_PER_MINUTE` | `10` | Resume-screening calls per IP |
| `RATE_LIMIT_COPILOT_PER_MINUTE` | `20` | Copilot calls per IP |
| `RATE_LIMIT_API_PER_MINUTE` | `120` | Everything else under `/api/*` |
| `GITHUB_TOKEN` | empty | Optional; lifts GitHub API limits from 60 to 5,000 req/hour |

`.env` is gitignored and excluded from the Docker build context. Never commit real keys.

> **Model note:** Google retired `gemini-2.5-flash` for newly issued API keys ("no longer available to new users"). The verified default is now `gemini-3.5-flash-lite`, which completed the full five-call workflow. Each resume costs five model calls (intake + three parallel evaluators + action). On the free tier (15 requests/minute), screening three resumes back-to-back can hit the rate limit; the pipeline detects the 429 and finishes that candidate with the deterministic engine instead of failing the request. Enable billing for consistent LLM execution.

---

## Docker

```bash
docker build -t shortlistos:local .

docker run --rm -p 8000:8000 \
  -e STORAGE_MODE=local \
  shortlistos:local
```

The image:

- builds the SPA in a Node 22 Alpine stage;
- installs pinned Python requirements in `python:3.11-slim`;
- runs the full `pytest` suite during the image build;
- drops to an unprivileged `appuser`;
- serves the API, docs and SPA from one Uvicorn process on port `8000`;
- ships a `HEALTHCHECK` that polls `/health`.

For AWS mode, pass the storage variables and the Gemini key as runtime environment variables. The key is never baked into the image.

---

## AWS deployment

### Live environment

| Resource | Value |
| --- | --- |
| Public URL | `https://16.4.81.12.sslip.io` (Let's Encrypt certificate, HTTP→HTTPS redirect) |
| Origin URL | `http://16.4.81.12:8000` (reachable only from the Jenkins security group) |
| Region | `ap-south-1` |
| S3 bucket | `shortlistos-resumes-rushi-20261211` |
| DynamoDB | `ShortlistOS_Jobs`, `ShortlistOS_Candidates` (on-demand, `job_id` / `job_id`+`candidate_id`) |
| ECR repository | `shortlistos` (scan on push) |
| Secrets Manager | `shortlistos/gemini-api-key`, `shortlistos/admin-password`, `shortlistos/session-secret` |
| App EC2 | `i-07b8b04c0fb19d80b`, `t3.small`, AL2023, tag `Name=shortlistos-app`, Elastic IP `16.4.81.12`, role `shortlistos-app-role` |
| Edge | Caddy container `shortlistos-edge` on the app host, ports 80/443, reverse proxy to `172.17.0.1:8000` |
| App security group | `shortlistos-app-sg` (443/80 public, 8000 from the Jenkins SG only, no public SSH) |
| Jenkins EC2 | `i-09bbaaae108b9c54b`, UI at `https://43.205.57.136.sslip.io` (dedicated Elastic IP, stable across restarts; Caddy edge on 80/443 in front of `:8080`), Jenkins LTS on **JDK 21** + Docker + AWS CLI v2, role `shortlistos-jenkins-role`, security group `shortlistos-jenkins-sg` (80/443 public, no public SSH) |

Verified against the live endpoint: `/health` reports `storage_mode: aws` with the Gemini model configured; the demo role was screened with the real ADK workflow in ~25 s; the three candidates are stored in DynamoDB with their PDFs in S3 (`resumes/<job_id>/<candidate_id>.pdf`); CSV, `.ics` and Copilot all respond; and the job, candidates and counts survive a `docker restart`.

### IAM and SSM

- `shortlistos-app-role` (instance profile `shortlistos-app-profile`) grants S3 object access on the resume bucket, DynamoDB read/write on both tables, ECR pull on `shortlistos`, `secretsmanager:GetSecretValue` on the Gemini secret, and `AmazonSSMManagedInstanceCore`.
- `shortlistos-jenkins-role` (instance profile `shortlistos-jenkins-profile`) grants `AmazonSSMManagedInstanceCore` only, so the CI host can be administered without an SSH port and without static keys.
- The instance metadata hop limit is `2`, so the container picks up role credentials through IMDSv2 without any static keys in its environment.
- The SSM agent reports `Online`, which is what the Jenkins deploy stage targets.
- `shortlistos-jenkins` is a dedicated IAM user with ECR push, S3 deploy-script access, `ec2:DescribeInstances` and the SSM command API - stored only in Jenkins credentials as `shortlistos-aws`.

Elastic IP `16.4.81.12` keeps the URL stable across stop/start, and both instances use `--restart unless-stopped`, so the stack comes back after a reboot.

Manual redeploy (what the pipeline automates):

```bash
aws ecr get-login-password --region ap-south-1 \
  | docker login --username AWS --password-stdin 189761005684.dkr.ecr.ap-south-1.amazonaws.com
docker pull 189761005684.dkr.ecr.ap-south-1.amazonaws.com/shortlistos:latest
docker rm -f shortlistos
docker run -d --name shortlistos --restart unless-stopped -p 8000:8000 \
  --env-file /root/shortlistos.env \
  189761005684.dkr.ecr.ap-south-1.amazonaws.com/shortlistos:latest
```

`/root/shortlistos.env` holds the non-secret storage settings plus the Gemini key pulled from Secrets Manager at deploy time; the container inherits AWS access from the instance role.

### Jenkins pipeline

Jenkins is provisioned and the pipeline job `shortlistos` exists (Pipeline script from SCM, `main`, `Jenkinsfile`) with an **AWS Credentials** entry named `shortlistos-aws`. Build **#1 is green** end to end in 2m 51s and left the app running the image it built and pushed (`shortlistos:build-1`). The five stages are:

1. **Checkout** — logs the commit SHA.
2. **Build image** — multi-stage Docker build with OCI labels.
3. **Test** — runs the in-image pytest suite against the exact artifact.
4. **Push to ECR** — resolves the account dynamically (no account id in git), creates the repo if missing, pushes `build-<n>` and `latest`.
5. **Deploy via SSM** — renders a remote deploy script, uploads it to S3, sends an `AWS-RunShellScript` command to the instance tagged `Name=shortlistos-app`, pulls the image, fetches the Gemini key, recruiter password and session secret from Secrets Manager at runtime, restarts the container, and polls `http://<instance>:8000/health` until healthy.

Deploy via SSM reported `SSM status: Success`, and the pipeline's health check printed `Deployed: https://16.4.81.12.sslip.io`. Rollbacks are a re-run of an earlier build number; the previous image tag remains in ECR.

### HTTPS edge and login

The SPA and API are served at `https://16.4.81.12.sslip.io`. `scripts/shortlistos-edge.sh` installs a Caddy container on the app host which:

- obtains and renews a Let's Encrypt certificate for the `sslip.io` hostname (no domain purchase);
- redirects HTTP to HTTPS and sends HSTS plus `nosniff` / `Referrer-Policy` headers;
- forwards to the published app port with `X-Forwarded-Proto: https`, which is what makes the session cookie `Secure`.

The script is idempotent, so re-running it after a reboot or a host change just rewrites the Caddyfile and restarts the container. The raw port `8000` is no longer public: `shortlistos-app-sg` allows it only from `shortlistos-jenkins-sg`, so the pipeline's health check still works while browsers must use HTTPS.

Sign in with the password in `shortlistos/admin-password` (Secrets Manager). The password is checked server-side and never shipped to the browser; the session is an `HttpOnly` cookie valid for 12 hours. Rotate by updating the secret and re-running the pipeline — the deploy script reads it fresh every time.

### Admin access

Neither instance accepts SSH from the internet. Both are managed through **AWS
Systems Manager Session Manager**, which authenticates with IAM and rides the
instances' outbound 443, so there is no port to pin and no key to leave lying
around:

```bash
./scripts/shortlistos-admin.sh app     'docker ps'
./scripts/shortlistos-admin.sh jenkins 'sudo journalctl -u jenkins -n 50'
```

This replaced an earlier design that pinned ports `22`/`8080` to "the operator's
current public IP". That design failed in production: the operator network sits
behind carrier-grade NAT and egresses from *several* addresses, so
`checkip.amazonaws.com` reported one IP while the instance saw another, and
access broke at random. Both hosts now report `PingStatus: Online` in SSM, and
`22` was closed on both security groups.

Jenkins itself is served like the app: a Caddy container terminates TLS on
`443` and proxies to `127.0.0.1:8080`, so the UI is `https://43.205.57.136.sslip.io`
with a valid Let's Encrypt certificate and the raw `8080` stays private.

Jenkins has a dedicated Elastic IP (`43.205.57.136`), so stopping and starting
the CI host does not change its URL.

---

## Security

- No secrets, account ids or keys exist in git, the Jenkinsfile or the image. The
  Gemini key, recruiter password and session secret are read from Secrets Manager
  at deploy time.
- **Access control:** every `/api/*` route requires a signed `HttpOnly` session
  cookie; the password is only checked server-side. The app refuses to boot with
  `STORAGE_MODE=aws` if the password or signing secret is missing.
- **Transport:** all user traffic goes through the Caddy edge over HTTPS with a
  valid Let's Encrypt certificate, HSTS, and an HTTP→HTTPS redirect. The raw
  application port accepts traffic only from the Jenkins security group.
- **Abuse protection:** per-IP sliding-window limits on login, screening, Copilot
  and general API calls, returning `429` + `Retry-After`.
- Uploads are validated by extension, magic bytes and size (10 MB/file, 20 files/run).
- Resume text is scanned and sanitised before the model sees it; an injection is an automatic rejection.
- Blind mode redacts identity **before** the text is sent to Gemini, and only stores
  the real identity for later reveal.
- Model output can only change wording: scores, gates and stages are recomputed in Python.
- The container runs as a non-root user and exposes only the application port.
- Resume bytes are never logged; GitHub verification only reads public data and
  never blocks screening on failure.

### Key rotation runbook

| Secret | How to rotate | Effect |
| --- | --- | --- |
| Operator IAM key (`hirelens`) | `create-access-key` → update `~/.aws/credentials` (profile `shortlistos`) → `sts get-caller-identity` → `delete-access-key` | none; the app does not use it |
| Jenkins deployer key (`shortlistos-jenkins`) | `create-access-key` → POST the new XML to `/credentials/store/system/domain/_/credential/shortlistos-aws/config.xml` → run a build → `delete-access-key` | next build uses the new key |
| Recruiter password | update secret `shortlistos/admin-password` → re-run the pipeline | new password on the next container start |
| Session secret | update secret `shortlistos/session-secret` → re-run the pipeline | every existing session is logged out |
| Gemini API key | rotate in Google AI Studio → update secret `shortlistos/gemini-api-key` → re-run the pipeline | new key on the next container start |

EC2 user-data on both instances has been cleared and must stay free of secrets:
bootstrap scripts pull from Secrets Manager, never from inline values.

---

## Verification

- `pytest -q` → **55 passed** (offline: deterministic engine, SQLite and moto-backed S3/DynamoDB, plus auth and rate-limit contract tests).
- `npm run build` → TypeScript + Vite production build, zero errors.
- Container smoke test → `/health` `200`, `/api/jobs` `401` without a cookie, `200` after login, SPA served.
- Headless Chrome against the live API → all pages, drawers, Copilot actions and exports render with zero console errors at 1440 px and 390 px.
- Live ADK run → `gemini-3.5-flash-lite` produced validated intake, gates, evidence, verification and action JSON; rate-limited calls fall back cleanly.
- `docker build` → tests pass inside the image.
- `jenkins build shortlistos` → **#4** deployed the auth release, **#5** proved the rotated deployer credential and the HTTPS health check, **#6** re-verified the pipeline after both hosts were stopped to clear user-data. All five stages green, SSM `Success`, edge health `200`.
- `https://16.4.81.12.sslip.io` → valid Let's Encrypt certificate, HTTP redirects to HTTPS, `401` without a session, `429` + `Retry-After` on login abuse, `Secure`/`HttpOnly` cookie.
- AWS hygiene → old operator and Jenkins access keys deleted, EC2 user-data on both hosts contains no secrets.
