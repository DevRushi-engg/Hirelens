# ShortlistOS — AWS Change Log

A factual record of every infrastructure change made to the ShortlistOS AWS account,
reconstructed from **AWS CloudTrail** (the authoritative log) and cross-checked against
live `describe-*` output. This is not a proposal and not documentation of intent — it is
what was actually executed.

---

## Prompt for GPT (paste this first)

> You are auditing the AWS deployment of a project called **ShortlistOS**.
> Read this entire document before answering anything.
>
> Rules for your analysis:
> 1. The **timeline** is the record of what was executed, in order. The **current state**
>    section is the authoritative end state. If they disagree, the current state wins —
>    and say so.
> 2. This document describes a **single AWS account** (`189761005684`, region
>    `ap-south-1`). Do not assume any resource exists because another doc mentions it.
> 3. **Infrastructure is not managed by code.** There is no Terraform, CloudFormation or CDK.
>    The repo's `Jenkinsfile` only builds and deploys the application container. Treat every
>    other resource as *manually provisioned* and therefore at risk of drift.
> 4. Distinguish clearly between (a) changes applied directly to AWS, (b) changes applied
>    on the EC2 host filesystem, and (c) changes only recorded in git.
> 5. No secret values appear in this document, by design. Do not ask for them.
> 6. When you identify a risk, quote the specific row or section that supports it.
>
> Useful outputs you can produce: a security review, a "what would break if" analysis,
> an IaC migration plan, or a reconstruction checklist for a new account.

---

## 1. How to read this

| Property | Value |
| --- | --- |
| AWS account | `189761005684` |
| Region | `ap-south-1` (Mumbai) |
| Timezone in timeline | **IST (UTC+05:30)** — CloudTrail reported local offsets |
| Timeline source | `cloudtrail lookup-events`, 2026-12-10 → 2026-12-12 |
| State source | live `aws ec2/iam/s3/dynamodb/ecr describe-*` on 2026-12-12 |
| Identity used | IAM user `hirelens` (operator) |
| Secret values | deliberately excluded |

Three buckets of change are labelled throughout:

- **[AWS]** — an API call against an AWS service (visible in CloudTrail).
- **[HOST]** — a change made inside an EC2 instance (filesystem, Docker, systemd). **Not in CloudTrail.**
- **[GIT]** — a change to the repository only.

---

## 2. Current architecture at a glance

```
                    Internet
                       │
        ┌──────────────┴───────────────┐
        │                              │
  16.4.81.12 :443                43.205.57.136 :443
  (Caddy → :8000)                (Caddy → :8080)
        │                              │
  ┌─────┴──────┐                 ┌─────┴──────┐
  │ App EC2    │                 │ Jenkins EC2│
  │ FastAPI +  │◀── SSM ────────│ pipeline   │
  │ React SPA  │   deploy        │ builds ECR │
  └─────┬──────┘                 └────────────┘
        │
  S3 (PDFs) · DynamoDB (jobs, candidates) · Secrets Manager (3 secrets)
```

- Public entry points: **only 80/443 on both hosts.**
- No public SSH anywhere. Admin access is IAM-authenticated SSM.
- TLS: Let's Encrypt via Caddy, certificates valid to **12 Mar 2027**.

---

## 3. Resource inventory (current state)

### Compute

| Resource | ID | Detail |
| --- | --- | --- |
| App instance | `i-07b8b04c0fb19d80b` | `t3.small`, Amazon Linux 2023, tag `Name=shortlistos-app`, private `172.31.3.117` |
| App Elastic IP | `eipalloc-0a9ee03637564ca81` | `16.4.81.12` |
| App instance profile | `shortlistos-app-profile` | role `shortlistos-app-role` |
| Jenkins instance | `i-09bbaaae108b9c54b` | `t3.small`, Amazon Linux 2023, tag `Name=shortlistos-jenkins`, private `172.31.15.17` |
| Jenkins Elastic IP | `eipalloc-03fda9a65ba39a257` | `43.205.57.136` |
| Jenkins instance profile | `shortlistos-jenkins-profile` | role `shortlistos-jenkins-role` |
| Key pair | created 2026-12-11 17:00:51 IST | used only for the bootstrap window; SSH now closed |

Both instances previously had bootstrap user-data containing credentials. That user-data
was **replaced** with a 132-byte comment block (see §5, Phase D) — verified by decoding
`describe-instance-attribute --attribute userData`.

### Security groups

**`shortlistos-app-sg` — `sg-0f2ce51f72125212e`**

| Direction | Port | Source | Purpose |
| --- | --- | --- | --- |
| Ingress | 443 | `0.0.0.0/0` | public HTTPS edge |
| Ingress | 80 | `0.0.0.0/0` | ACME challenge + HTTP→HTTPS redirect |
| Ingress | 8000 | `sg-0ccffbbf5fe591b35` | raw app port, Jenkins health check only |
| Egress | all | `0.0.0.0/0` | ECR, S3, DynamoDB, Gemini, GitHub, Let's Encrypt |

**`shortlistos-jenkins-sg` — `sg-0ccffbbf5fe591b35`**

| Direction | Port | Source | Purpose |
| --- | --- | --- | --- |
| Ingress | 443 | `0.0.0.0/0` | Jenkins UI over HTTPS |
| Ingress | 80 | `0.0.0.0/0` | ACME challenge + redirect |
| Egress | all | `0.0.0.0/0` | GitHub, ECR, SSM, Docker Hub |

**Port 22 does not exist on either group.** It was removed deliberately (§5, Phase F).

### Storage

| Resource | Name | Configuration |
| --- | --- | --- |
| S3 bucket | `shortlistos-resumes-rushi-20261211` | all four public-access blocks **on**; SSE-S3 (`AES256`); **versioning Suspended** |
| DynamoDB | `ShortlistOS_Jobs` | on-demand, partition key `job_id`, **2 items** |
| DynamoDB | `ShortlistOS_Candidates` | on-demand, `job_id` + `candidate_id`, **7 items** |
| ECR | `shortlistos` | scan-on-push **on**, mutable tags |

### Secrets (names only — values never recorded here)

| Secret | Created | Purpose |
| --- | --- | --- |
| `shortlistos/gemini-api-key` | 2026-12-11 16:56:57 | LLM provider key |
| `shortlistos/admin-password` | 2026-12-12 11:56:12 | recruiter login (rotated 12:24:39) |
| `shortlistos/session-secret` | 2026-12-12 11:56:13 | HMAC signing key for session cookies |

### IAM

| Principal | Type | Grants |
| --- | --- | --- |
| `shortlistos-app-role` | instance role | inline `shortlistos-app-access` (S3 on one bucket, DynamoDB on two tables, ECR pull on `shortlistos`, `secretsmanager:GetSecretValue` on `shortlistos/*`) + `AmazonSSMManagedInstanceCore` |
| `shortlistos-jenkins-role` | instance role | `AmazonSSMManagedInstanceCore` **only** |
| `hirelens` | operator IAM user | 9 AWS-managed policies + 2 inline (`ShortlistOSInstanceConnect`, `ShortlistOSCloudFront`) |
| `shortlistos-jenkins` | CI IAM user | inline `shortlistos-jenkins-deploy`, 1 active access key |

Both users had their access keys rotated on 2026-12-12; each holds exactly **one active key**.

---

## 4. Timeline summary by objective

| # | Objective | Window (IST) | Result |
| --- | --- | --- | --- |
| A | Create S3, DynamoDB, ECR, first secret | Dec 11, 16:56 | done |
| B | Provision app host, role, Elastic IP | Dec 11, 17:00–17:33 | done |
| C | Provision Jenkins host + deploy identity | Dec 11, 17:33–17:35 | done |
| D | Security hardening: auth, HTTPS, port closure, user-data wipe, key rotation | Dec 12, 11:20–12:26 | done |
| E | Password rotation + operator-IP automation | Dec 12, 12:24 / 14:30 | done, then reversed in F |
| F | Replace IP pinning with HTTPS edge + SSM | Dec 12, 17:21–18:03 | done |

---

## 5. Detailed timeline

### Phase A — Storage and registry (2026-12-11)

| Time | Action | Target | Tag |
| --- | --- | --- | --- |
| 13:26:19 | Attached 7 managed policies to operator user | `hirelens` ← EC2, S3, ECR, SES, SSM, VPC, CloudWatch full access | [AWS] |
| 13:26:23 | Attached `SecretsManagerReadWrite` | `hirelens` | [AWS] |
| 13:51:52 | Created CLI access key | `hirelens` | [AWS] |
| 15:48:18 | Attached `AmazonDynamoDBFullAccess` | `hirelens` | [AWS] |
| 16:56:49 | Created bucket | `shortlistos-resumes-rushi-20261211` | [AWS] |
| 16:56:50 | Enabled all 4 public-access blocks | same bucket | [AWS] |
| 16:56:52 | Set versioning — **result: Suspended** | same bucket | [AWS] |
| 16:56:53 | Created table | `ShortlistOS_Jobs` | [AWS] |
| 16:56:54 | Created table | `ShortlistOS_Candidates` | [AWS] |
| 16:56:55 | Created repository, scan-on-push enabled | `shortlistos` | [AWS] |
| 16:56:57 | Created secret | `shortlistos/gemini-api-key` | [AWS] |

Versioning is Suspended, not Enabled. This is a real gap: an overwritten or deleted
resume PDF cannot be recovered (§8).

### Phase B — App host and role (2026-12-11)

| Time | Action | Target | Tag |
| --- | --- | --- | --- |
| 16:57:23–16:58:46 | Attempted role/profile creation — **AccessDenied** | (no IAM permission yet) | [AWS] |
| 16:58:05–16:59:15 | Attempted `RunInstances` — failed: malformed AMI, DryRun, Unauthorized, invalid parameter | — | [AWS] |
| 17:00:30 | Created security group | `shortlistos-app-sg` | [AWS] |
| 17:00:45 | Authorized 8000 from `0.0.0.0/0` | app SG | [AWS] |
| 17:00:47 | Authorized 22 from `103.173.240.177/32` | app SG | [AWS] |
| 17:00:51 | Created key pair | bootstrap-only | [AWS] |
| 17:01:03 | Launched app instance | `t3.small` | [AWS] |
| 17:28:13 | Attached `IAMFullAccess` | `hirelens` (unblocked role creation) | [AWS] |
| 17:31:21 | Created role | `shortlistos-app-role` | [AWS] |
| 17:31:24 | Inline policy `shortlistos-app-access` | S3 bucket, 2 tables, ECR repo, later `shortlistos/*` secrets | [AWS] |
| 17:31:26 | Attached `AmazonSSMManagedInstanceCore` | `shortlistos-app-role` | [AWS] |
| 17:31:28 | Created instance profile | `shortlistos-app-profile` | [AWS] |
| 17:31:30 | Added role to profile | — | [AWS] |
| 17:31:54 | **Stopped** app instance (profile cannot attach while running) | `i-07b8b04c0fb19d80b` | [AWS] |
| 17:32:13 | Associated instance profile | app instance | [AWS] |
| 17:32:15 | Allocated Elastic IP | `16.4.81.12` | [AWS] |
| 17:32:18 | Associated Elastic IP | app instance | [AWS] |
| 17:32:20 | **Started** app instance | — | [AWS] |
| 17:33:33 | Set IMDSv2 + hop limit 2 | app instance | [AWS] |

Hop limit 2 is what lets the container read role credentials through IMDSv2 — no static
keys inside the image.

### Phase C — Jenkins host and deploy identity (2026-12-11)

| Time | Action | Target | Tag |
| --- | --- | --- | --- |
| 17:33:37 | Inline policy `shortlistos-jenkins-deploy` | user `shortlistos-jenkins` | [AWS] |
| 17:33:39 | Created access key | `shortlistos-jenkins` | [AWS] |
| 17:34:39 | Created security group | `shortlistos-jenkins-sg` ("8080+22 admin only") | [AWS] |
| 17:34:41 | Authorized 8080 from `103.173.240.177/32` | Jenkins SG | [AWS] |
| 17:34:44 | Authorized 22 from `103.173.240.177/32` | Jenkins SG | [AWS] |
| 17:34:47 | Launched Jenkins instance | `t3.small` | [AWS] |
| 17:45:47 → 18:57:53 | Three `SendCommand` bootstrap runs | app instance | [AWS] |

### Phase D — Hardening (2026-12-12, 11:20–12:26)

| Time | Action | Target | Tag |
| --- | --- | --- | --- |
| 10:39:55–10:40:00 | Rotated operator `/32` `103.173.240.177` → `103.81.242.92` | both SGs, ports 8080 + 22 | [AWS] |
| 10:40:32 | Inline policy `ShortlistOSInstanceConnect` | `hirelens` | [AWS] |
| 10:51:13–16 | Temporary authorize then revoke of 8080 from `203.0.113.7` | Jenkins SG (connectivity test) | [AWS] |
| 11:20:46 | `SendCommand` — pre-hardening verification | app instance | [AWS] |
| 11:25:59 | `SendCommand` — installed Caddy HTTPS edge | app instance | [AWS] |
| 11:56:12 | Created secret | `shortlistos/admin-password` | [AWS] |
| 11:56:13 | Created secret | `shortlistos/session-secret` | [AWS] |
| 11:56:26 | Rewrote inline policy to add `shortlistos/*` secret read | `shortlistos-app-role` | [AWS] |
| 11:57:01 | `AttachUserPolicy CloudFrontFullAccess` — **LimitExceededException** | `hirelens` | [AWS] |
| 11:57:17 | Inline policy `ShortlistOSCloudFront` | `hirelens` | [AWS] |
| 11:58:31 | `CreateDistribution` — **AccessDenied** (account not verified for CloudFront) | — | [AWS] |
| 11:58:48 / 11:58:50 | Authorized 80 and 443 from `0.0.0.0/0` | app SG | [AWS] |
| 11:59:14 → 12:03:11 | `SendCommand` — edge install + app redeploy | app instance | [AWS] |
| 12:04:19 | Authorized 8000 from **Jenkins SG** | app SG | [AWS] |
| 12:04:21 | Revoked 8000 from `0.0.0.0/0` | app SG | [AWS] |
| 12:04:48–12:06:02 | Operator key rotation (create/delete ×2) | `hirelens` | [AWS] |
| 12:06:17 | Created replacement access key | `shortlistos-jenkins` | [AWS] |
| 12:08:27 | Deleted old access key | `shortlistos-jenkins` | [AWS] |
| 12:08:04 / 12:08:05 | `ModifyInstanceAttribute userData` — **IncorrectInstanceState** (must stop first) | both | [AWS] |
| 12:08:38 | Allocated Elastic IP | `43.205.57.136` | [AWS] |
| 12:08:40 | Associated it with Jenkins | `i-09bbaaae108b9c54b` | [AWS] |
| 12:08:54 | Stopped Jenkins instance | — | [AWS] |
| 12:09:27 | Replaced user-data with comment block | Jenkins | [AWS] |
| 12:09:29 | Started Jenkins instance | — | [AWS] |
| 12:10:08 | Stopped app instance | — | [AWS] |
| 12:10:27 | Replaced user-data with comment block | app | [AWS] |
| 12:10:29 | Started app instance | — | [AWS] |
| 12:11:30 / 12:11:32 | Refreshed operator `/32` on port 22 | app SG | [AWS] |
| 12:24:39 | Rotated recruiter password (new secret version) | `shortlistos/admin-password` | [AWS] |
| 12:25:41 | `SendCommand` — restart app with new secret | app instance | [AWS] |

Two short outages occurred here, forced by the "stop before editing user-data" rule.
Application data in S3/DynamoDB was unaffected and survived.

### Phase E — Operator-IP automation (2026-12-12, 14:30–17:22)

| Time | Action | Tag |
| --- | --- | --- |
| 14:30:06–14:30:18 | Rotated `/32` `103.81.242.92` → `152.59.57.179` on 8080, Jenkins 22, app 22 | [AWS] |
| 17:21:53–17:22:05 | Rotated `/32` `152.59.57.179` → `152.59.57.59` on the same three rules | [AWS] |

A cron job on the operator workstation did these rotations every five minutes. **This
design was abandoned in Phase F** and the cron was deleted.

### Phase F — HTTPS edge + SSM, removal of IP pinning (2026-12-12, 17:52–18:03)

| Time | Action | Target | Tag |
| --- | --- | --- | --- |
| 17:52:39 / 17:52:47 | Temporary authorize/revoke of 22 from `0.0.0.0/0` | app SG (diagnosis) | [AWS] |
| 17:53:30 / 17:53:32 | Authorized 80 and 443 from `0.0.0.0/0` | Jenkins SG | [AWS] |
| 17:53:51 → 17:54:14 | Temporary 22 window | Jenkins SG | [AWS] |
| 17:54:45 | Created role | `shortlistos-jenkins-role` | [AWS] |
| 17:54:48 | Attached `AmazonSSMManagedInstanceCore` | same role | [AWS] |
| 17:54:50 | Created instance profile | `shortlistos-jenkins-profile` | [AWS] |
| 17:54:52 | Added role to profile | — | [AWS] |
| 17:55:06 | Associated profile with Jenkins instance | `i-09bbaaae108b9c54b` | [AWS] |
| 17:56:37 → 17:57:17 | Temporary 22 windows to restart the SSM agent | Jenkins SG | [AWS] |
| 17:53–17:57 | Installed Caddy edge on Jenkins host, cert issued, Jenkins root URL → `https://43.205.57.136.sslip.io/` | `/opt/shortlistos-edge/Caddyfile` | **[HOST]** |
| 17:57 | Restarted `amazon-ssm-agent` so it picked up the new role | Jenkins instance | **[HOST]** |
| 18:00:14 / 18:00:18 | `SendCommand` verification on both hosts | both | [AWS] |
| 18:00:40 | Revoked 8080 from `152.59.57.59/32` | Jenkins SG | [AWS] |
| 18:00:42 | Revoked 22 from `152.59.57.59/32` | Jenkins SG | [AWS] |
| 18:00:43 | Revoked 22 from `152.59.57.59/32` | app SG | [AWS] |
| 18:01:05 → 18:03:23 | `SendCommand` smoke tests | both | [AWS] |
| 17:5x | Deleted `scripts/shortlistos-sg-update.sh`, its `~/bin` symlink, its log, and the crontab entry | — | [GIT] + [HOST] |
| 17:5x | Added `scripts/shortlistos-admin.sh` (SSM command runner) | — | [GIT] |
| 17:5x | Updated `README.md` and `docs/PROJECT-GUIDE.md` (§3, §5, §7) | — | [GIT] |

**Why IP pinning was abandoned:** the operator network is behind carrier-grade NAT with
several egress addresses. `checkip.amazonaws.com` reported `152.59.57.59`, while the
instance's SSH log recorded `152.59.56.102` — different addresses for the same machine.
Any allowlist keyed on "the current IP" therefore fails intermittently with no visible
cause. Opening 443 to the world (as already done for the app) plus IAM-authenticated SSM
removes the failure mode entirely.

---

## 6. Pipeline history

Builds on the Jenkins job `shortlistos`, all **SUCCESS**, times UTC:

| Build | When | Purpose |
| --- | --- | --- |
| #1 | 2026-12-11 12:41 | first end-to-end deploy |
| #2 | 2026-12-11 13:26 | DynamoDB/S3 wiring |
| #3 | 2026-12-12 05:54 | pre-hardening baseline |
| #4 | 2026-12-12 06:32 | auth + rate limiting |
| #5 | 2026-12-12 06:36 | rotated credentials |
| #6 | 2026-12-12 06:42 | after user-data wipe |
| #7 | 2026-12-12 06:54 | password rotation |
| #8 | 2026-12-12 12:32 | after HTTPS/SSM rework |

Each run: checkout → build image → `pytest` (55 tests) → push to ECR → `SSM SendCommand`
to the app host → health check through the HTTPS edge.

---

## 7. What lives where (important)

| Artefact | Location | Recoverable from git? |
| --- | --- | --- |
| Application code, tests | repo | yes |
| `Jenkinsfile` (the only real automation: build/test/push/SSM-deploy) | repo | yes |
| `scripts/shortlistos-edge.sh` (Caddy setup for the app host, invoked manually — never by CI) | repo | yes, but **not wired into the pipeline** |
| `scripts/shortlistos-admin.sh` (SSM runner) | repo | yes |
| App host Caddyfile | `/opt/shortlistos-edge/Caddyfile` on `i-07b8b04c0fb19d80b` | only if re-run via the script |
| **Jenkins host Caddyfile** | `/opt/shortlistos-edge/Caddyfile` on `i-09bbaaae108b9c54b` | **no — written by hand** |
| IAM roles, profiles, policies | AWS only | no |
| Security group rules | AWS only | no |
| Elastic IP allocations | AWS only | no |
| Secrets Manager values | AWS only | no |
| DynamoDB tables, S3 bucket config | AWS only | no |

Practical consequence: the repository documents the infrastructure but **cannot rebuild
it**. Any new account would need this document (or CloudTrail) as the build guide.

---

## 8. Known gaps and residual risks

Ranked by what would actually hurt:

1. **No infrastructure as code.** Nothing prevents or detects drift. A manual console edit
   would go unnoticed until something breaks.
2. **Operator user is over-privileged.** `hirelens` holds `IAMFullAccess`, `EC2FullAccess`,
   `S3FullAccess`, `DynamoDBFullAccess`, `CloudFrontFullAccess`, `SecretsManagerReadWrite`
   and more, with a long-lived access key. Should be scoped or replaced with SSO + roles.
3. **CI user still uses a long-lived key.** `shortlistos-jenkins` has an active access key
   stored as a Jenkins credential, although the instance now has a role that could replace it.
4. **S3 versioning is Suspended.** An accidental overwrite or delete of a resume PDF is
   unrecoverable. No lifecycle policy either.
5. **No DynamoDB backups or PITR.** A bad migration or delete is permanent.
6. **Shared recruiter password, no MFA.** One credential for everyone; no per-user audit trail.
7. **Single AZ, no failover.** Both hosts sit in one subnet in `ap-south-1`.
8. **No WAF or rate limiting at the edge.** Abuse protection is in-process, per container,
   and resets on deploy.
9. **No CloudFront / custom domain.** Blocked: the account must be verified by AWS Support
   before CloudFront resources can be created (recorded as `AccessDenied` at 11:58:31 IST).
   The `sslip.io` + Caddy arrangement is the substitute.
10. **Credentials did leak once.** The Gemini key appeared in old bootstrap user-data and in
    chat. User-data is now clear, but **that key has not been rotated** — it needs the
    owner's Google AI Studio account.
11. **Temporary `0.0.0.0/0` windows on port 22** existed for 8–60 seconds during diagnosis
    (17:52, 17:53, 17:56 IST). They are closed now; they are listed here for completeness.
12. **Instance-local changes are invisible to CloudTrail.** If the Jenkins host were
    replaced, its Caddy configuration would be lost with it.

---

## 9. Reproducing this state

The inventory in §3 can be re-derived, no console access needed:

```bash
export AWS_PROFILE=shortlistos

# compute and addressing
aws ec2 describe-instances --query 'Reservations[].Instances[].[InstanceId,State.Name,PublicIpAddress,Tags[?Key==`Name`].Value|[0]]' --output text
aws ec2 describe-addresses --query 'Addresses[].[PublicIp,InstanceId]' --output text

# network exposure
aws ec2 describe-security-groups \
  --group-ids sg-0f2ce51f72125212e sg-0ccffbbf5fe591b35 \
  --query 'SecurityGroups[].[GroupId,IpPermissions[].[FromPort,IpRanges[].CidrIp]]' --output json

# identity
aws iam list-roles --query 'Roles[?starts_with(RoleName,`shortlistos`)].[RoleName,CreateDate]' --output text
aws iam list-attached-role-policies --role-name shortlistos-jenkins-role --output text

# storage
aws s3api get-public-access-block --bucket shortlistos-resumes-rushi-20261211
aws s3api get-bucket-versioning  --bucket shortlistos-resumes-rushi-20261211
aws dynamodb describe-table --table-name ShortlistOS_Jobs --query 'Table.[BillingModeSummary.BillingMode,ItemCount]' --output text

# secrets (names only)
aws secretsmanager list-secrets --query 'SecretList[?starts_with(Name,`shortlistos`)].Name' --output text

# the authoritative change log
aws cloudtrail lookup-events --start-time 2026-12-10T00:00:00Z \
  --query 'Events[].EventName' --output text | tr '\t' '\n' | sort | uniq -c | sort -rn
```

Operational checks:

```bash
./scripts/shortlistos-admin.sh app     'curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8000/health'
./scripts/shortlistos-admin.sh jenkins 'docker ps'
curl -s -o /dev/null -w 'app=%{http_code}\n'     https://16.4.81.12.sslip.io/health
curl -s -o /dev/null -w 'jenkins=%{http_code}\n' https://43.205.57.136.sslip.io/login
```

---

## 10. Secrets policy for this document

Nothing that could be used to authenticate appears above. Specifically excluded:

- Gemini API key value
- recruiter password value (current or previous)
- session-signing secret
- Jenkins admin password
- any AWS access key id or secret
- any session cookie

Only **resource names, identifiers, timestamps and configuration flags** are recorded.
That is enough to audit the deployment and not enough to access it.

---

## 11. Suggested next steps

If this account should become reproducible rather than merely documented:

1. Import the existing resources into **Terraform** (`terraform import`), starting with the
   two security groups, both IAM roles/profiles, and the two Elastic IPs.
2. Move the Jenkins Caddyfile into the repo and have the pipeline apply it, closing the one
   host-only gap in §7.
3. Replace the `shortlistos-jenkins` access key with the instance role, and scope down the
   `hirelens` operator policies.
4. Enable S3 versioning, a lifecycle rule, and DynamoDB PITR.
5. Rotate the Gemini key once the owning Google account is available.
6. Revisit CloudFront after AWS account verification, to retire the `sslip.io` hostname.
