"""Persistence layer with two interchangeable backends.

``LocalStorageBackend`` keeps everything in SQLite plus PDF files on disk, while
``AwsStorageBackend`` stores PDFs in S3 and records in DynamoDB. Both implement
the same abstract interface so the API, agents and tests behave identically in
either mode. Local mode is what CI and the pytest suite use.
"""

from __future__ import annotations

import json
import shutil
import sqlite3
import threading
from abc import ABC, abstractmethod
from datetime import datetime, timezone
from decimal import Decimal
from functools import lru_cache
from pathlib import Path

import boto3
from botocore.exceptions import BotoCoreError, ClientError

from backend.config import get_settings
from backend.models import Candidate, CandidatePatch, Job, Stage


# ---------------------------------------------------------------------------
# Shared helpers
# ---------------------------------------------------------------------------
def compute_display_name(candidate: Candidate | dict) -> str:
    """Return the name the UI should show for a candidate.

    Blind mode masks the identity until the recruiter explicitly reveals it.
    """

    blind_mode = candidate["blind_mode"] if isinstance(candidate, dict) else candidate.blind_mode
    revealed = candidate["identity_revealed"] if isinstance(candidate, dict) else candidate.identity_revealed
    real_name = candidate["real_name"] if isinstance(candidate, dict) else candidate.real_name
    candidate_id = candidate["candidate_id"] if isinstance(candidate, dict) else candidate.candidate_id
    if blind_mode and not revealed:
        return f"Candidate {candidate_id[:6].upper()}"
    return real_name


def apply_patch(candidate: Candidate, patch: CandidatePatch) -> Candidate:
    """Apply a recruiter patch and keep derived fields consistent."""

    updates = patch.model_dump(exclude_none=True)
    if not updates:
        return candidate

    data = candidate.model_dump()
    data.update(updates)
    if "identity_revealed" in updates:
        # Revealing returns the real name; hiding masks it again.
        data["display_name"] = compute_display_name(data)
    return Candidate(**data)


def _sort_candidates(candidates: list[Candidate]) -> list[Candidate]:
    return sorted(candidates, key=lambda c: (-c.overall_score, c.created_at))


# ---------------------------------------------------------------------------
# Abstract interface
# ---------------------------------------------------------------------------
class StorageBackend(ABC):
    """Storage contract shared by the local and AWS implementations."""

    @abstractmethod
    def save_job(self, job: Job) -> Job: ...

    @abstractmethod
    def get_job(self, job_id: str) -> Job | None: ...

    @abstractmethod
    def list_jobs(self) -> list[Job]: ...

    @abstractmethod
    def delete_job(self, job_id: str) -> None: ...

    @abstractmethod
    def save_candidate(self, candidate: Candidate, pdf_bytes: bytes | None = None) -> Candidate: ...

    @abstractmethod
    def list_candidates(self, job_id: str, stage: Stage | None = None) -> list[Candidate]: ...

    @abstractmethod
    def get_candidate(self, job_id: str, candidate_id: str) -> Candidate | None: ...

    @abstractmethod
    def patch_candidate(
        self, job_id: str, candidate_id: str, patch: CandidatePatch
    ) -> Candidate | None: ...

    @abstractmethod
    def get_resume_bytes(self, job_id: str, candidate_id: str) -> bytes | None: ...

    @abstractmethod
    def close(self) -> None: ...


# ---------------------------------------------------------------------------
# Local backend: SQLite + on-disk PDFs
# ---------------------------------------------------------------------------
class LocalStorageBackend(StorageBackend):
    """SQLite-backed storage for local development and offline tests."""

    def __init__(self, data_dir: str | Path = "./local_storage") -> None:
        self.data_dir = Path(data_dir).expanduser().resolve()
        self.resume_dir = self.data_dir / "resumes"
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.resume_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(
            self.data_dir / "shortlistos.db", check_same_thread=False
        )
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock, self._conn:
            self._conn.execute(
                """
                CREATE TABLE IF NOT EXISTS jobs (
                    job_id TEXT PRIMARY KEY,
                    payload TEXT NOT NULL
                )
                """
            )
            self._conn.execute(
                """
                CREATE TABLE IF NOT EXISTS candidates (
                    job_id TEXT NOT NULL,
                    candidate_id TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    PRIMARY KEY (job_id, candidate_id)
                )
                """
            )

    # -- jobs ---------------------------------------------------------------
    def save_job(self, job: Job) -> Job:
        with self._lock, self._conn:
            self._conn.execute(
                "INSERT OR REPLACE INTO jobs (job_id, payload) VALUES (?, ?)",
                (job.job_id, job.model_dump_json()),
            )
        return job

    def get_job(self, job_id: str) -> Job | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT payload FROM jobs WHERE job_id = ?", (job_id,)
            ).fetchone()
        return Job(**json.loads(row["payload"])) if row else None

    def list_jobs(self) -> list[Job]:
        with self._lock:
            rows = self._conn.execute("SELECT payload FROM jobs").fetchall()
        jobs = [Job(**json.loads(row["payload"])) for row in rows]
        return sorted(jobs, key=lambda job: job.created_at, reverse=True)

    def delete_job(self, job_id: str) -> None:
        with self._lock, self._conn:
            self._conn.execute("DELETE FROM candidates WHERE job_id = ?", (job_id,))
            self._conn.execute("DELETE FROM jobs WHERE job_id = ?", (job_id,))
        shutil.rmtree(self.resume_dir / job_id, ignore_errors=True)

    # -- candidates ---------------------------------------------------------
    def save_candidate(self, candidate: Candidate, pdf_bytes: bytes | None = None) -> Candidate:
        if pdf_bytes is not None:
            target_dir = self.resume_dir / candidate.job_id
            target_dir.mkdir(parents=True, exist_ok=True)
            (target_dir / f"{candidate.candidate_id}.pdf").write_bytes(pdf_bytes)

        with self._lock, self._conn:
            self._conn.execute(
                "INSERT OR REPLACE INTO candidates (job_id, candidate_id, payload) VALUES (?, ?, ?)",
                (candidate.job_id, candidate.candidate_id, candidate.model_dump_json()),
            )
        self._refresh_job_counts(candidate.job_id)
        return candidate

    def list_candidates(self, job_id: str, stage: Stage | None = None) -> list[Candidate]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT payload FROM candidates WHERE job_id = ?", (job_id,)
            ).fetchall()
        candidates = [Candidate(**json.loads(row["payload"])) for row in rows]
        if stage:
            candidates = [c for c in candidates if c.stage == stage]
        return _sort_candidates(candidates)

    def get_candidate(self, job_id: str, candidate_id: str) -> Candidate | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT payload FROM candidates WHERE job_id = ? AND candidate_id = ?",
                (job_id, candidate_id),
            ).fetchone()
        return Candidate(**json.loads(row["payload"])) if row else None

    def patch_candidate(
        self, job_id: str, candidate_id: str, patch: CandidatePatch
    ) -> Candidate | None:
        candidate = self.get_candidate(job_id, candidate_id)
        if candidate is None:
            return None
        updated = apply_patch(candidate, patch)
        return self.save_candidate(updated)

    def get_resume_bytes(self, job_id: str, candidate_id: str) -> bytes | None:
        path = self.resume_dir / job_id / f"{candidate_id}.pdf"
        return path.read_bytes() if path.exists() else None

    # -- helpers ------------------------------------------------------------
    def _refresh_job_counts(self, job_id: str) -> None:
        job = self.get_job(job_id)
        if job is None:
            return
        candidates = self.list_candidates(job_id)
        updated = job.model_copy(
            update={
                "candidate_count": len(candidates),
                "shortlisted_count": sum(1 for c in candidates if c.stage == "SHORTLISTED"),
            }
        )
        self.save_job(updated)

    def close(self) -> None:
        with self._lock:
            self._conn.close()


# ---------------------------------------------------------------------------
# AWS backend: S3 + DynamoDB
# ---------------------------------------------------------------------------
def _to_dynamo(value):
    """Convert Python primitives into DynamoDB-safe types (floats -> Decimal)."""

    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        return Decimal(value)
    if isinstance(value, float):
        return Decimal(str(value))
    if isinstance(value, dict):
        return {key: _to_dynamo(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_to_dynamo(item) for item in value]
    return value


def _from_dynamo(value):
    """Convert DynamoDB Decimals back into ints/floats for Pydantic."""

    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, dict):
        return {key: _from_dynamo(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_from_dynamo(item) for item in value]
    return value


class AwsStorageBackend(StorageBackend):
    """S3 + DynamoDB storage used when ``STORAGE_MODE=aws``."""

    def __init__(self, region: str, bucket: str, jobs_table: str, candidates_table: str) -> None:
        if not bucket:
            raise ValueError("S3_BUCKET_NAME must be set when STORAGE_MODE=aws.")
        self.region = region
        self.bucket = bucket
        self.jobs_table = jobs_table
        self.candidates_table = candidates_table
        self._s3 = boto3.client("s3", region_name=region)
        self._dynamo = boto3.client("dynamodb", region_name=region)
        self._ensure_bucket()
        self._ensure_tables()

    # -- provisioning (safe to call on an existing stack) ------------------
    def _ensure_bucket(self) -> None:
        try:
            self._s3.head_bucket(Bucket=self.bucket)
            return
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code", "")
            if code not in ("404", "NoSuchBucket", "NotFound"):
                raise

        kwargs = {"Bucket": self.bucket}
        if self.region != "us-east-1":
            kwargs["CreateBucketConfiguration"] = {"LocationConstraint": self.region}
        self._s3.create_bucket(**kwargs)

    def _ensure_tables(self) -> None:
        self._create_table_if_missing(
            self.jobs_table,
            [{"AttributeName": "job_id", "AttributeType": "S"}],
            [{"AttributeName": "job_id", "KeyType": "HASH"}],
        )
        self._create_table_if_missing(
            self.candidates_table,
            [
                {"AttributeName": "job_id", "AttributeType": "S"},
                {"AttributeName": "candidate_id", "AttributeType": "S"},
            ],
            [
                {"AttributeName": "job_id", "KeyType": "HASH"},
                {"AttributeName": "candidate_id", "KeyType": "RANGE"},
            ],
        )

    def _create_table_if_missing(
        self, table_name: str, attributes: list[dict], key_schema: list[dict]
    ) -> None:
        try:
            self._dynamo.describe_table(TableName=table_name)
            return
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") != "ResourceNotFoundException":
                raise

        self._dynamo.create_table(
            TableName=table_name,
            AttributeDefinitions=attributes,
            KeySchema=key_schema,
            BillingMode="PAY_PER_REQUEST",
        )
        self._dynamo.get_waiter("table_exists").wait(
            TableName=table_name, WaiterConfig={"Delay": 1, "MaxAttempts": 30}
        )

    # -- jobs ---------------------------------------------------------------
    def save_job(self, job: Job) -> Job:
        self._dynamo.put_item(
            TableName=self.jobs_table, Item=_to_dynamo(job.model_dump(mode="json"))
        )
        return job

    def get_job(self, job_id: str) -> Job | None:
        response = self._dynamo.get_item(
            TableName=self.jobs_table, Key={"job_id": {"S": job_id}}
        )
        item = response.get("Item")
        return Job(**_from_dynamo(item)) if item else None

    def list_jobs(self) -> list[Job]:
        items: list[dict] = []
        request: dict = {"TableName": self.jobs_table}
        while True:
            response = self._dynamo.scan(**request)
            items.extend(response.get("Items", []))
            last_key = response.get("LastEvaluatedKey")
            if not last_key:
                break
            request["ExclusiveStartKey"] = last_key
        jobs = [Job(**_from_dynamo(item)) for item in items]
        return sorted(jobs, key=lambda job: job.created_at, reverse=True)

    def delete_job(self, job_id: str) -> None:
        for candidate in self.list_candidates(job_id):
            self._dynamo.delete_item(
                TableName=self.candidates_table,
                Key={"job_id": {"S": job_id}, "candidate_id": {"S": candidate.candidate_id}},
            )

        paginator = self._s3.get_paginator("list_objects_v2")
        for page in paginator.paginate(Bucket=self.bucket, Prefix=f"resumes/{job_id}/"):
            objects = [{"Key": obj["Key"]} for obj in page.get("Contents", [])]
            if objects:
                self._s3.delete_objects(Bucket=self.bucket, Delete={"Objects": objects})

        self._dynamo.delete_item(TableName=self.jobs_table, Key={"job_id": {"S": job_id}})

    # -- candidates ---------------------------------------------------------
    def save_candidate(self, candidate: Candidate, pdf_bytes: bytes | None = None) -> Candidate:
        if pdf_bytes is not None:
            self._s3.put_object(
                Bucket=self.bucket,
                Key=candidate.s3_key,
                Body=pdf_bytes,
                ContentType="application/pdf",
                ServerSideEncryption="AES256",
            )
        self._dynamo.put_item(
            TableName=self.candidates_table,
            Item=_to_dynamo(candidate.model_dump(mode="json")),
        )
        self._refresh_job_counts(candidate.job_id)
        return candidate

    def list_candidates(self, job_id: str, stage: Stage | None = None) -> list[Candidate]:
        request: dict = {
            "TableName": self.candidates_table,
            "KeyConditionExpression": "job_id = :job_id",
            "ExpressionAttributeValues": {":job_id": {"S": job_id}},
        }
        if stage:
            request["FilterExpression"] = "#stage = :stage"
            request["ExpressionAttributeNames"] = {"#stage": "stage"}
            request["ExpressionAttributeValues"][":stage"] = {"S": stage}

        items: list[dict] = []
        while True:
            response = self._dynamo.query(**request)
            items.extend(response.get("Items", []))
            last_key = response.get("LastEvaluatedKey")
            if not last_key:
                break
            request["ExclusiveStartKey"] = last_key
        return _sort_candidates([Candidate(**_from_dynamo(item)) for item in items])

    def get_candidate(self, job_id: str, candidate_id: str) -> Candidate | None:
        response = self._dynamo.get_item(
            TableName=self.candidates_table,
            Key={"job_id": {"S": job_id}, "candidate_id": {"S": candidate_id}},
        )
        item = response.get("Item")
        return Candidate(**_from_dynamo(item)) if item else None

    def patch_candidate(
        self, job_id: str, candidate_id: str, patch: CandidatePatch
    ) -> Candidate | None:
        candidate = self.get_candidate(job_id, candidate_id)
        if candidate is None:
            return None
        return self.save_candidate(apply_patch(candidate, patch))

    def get_resume_bytes(self, job_id: str, candidate_id: str) -> bytes | None:
        try:
            response = self._s3.get_object(
                Bucket=self.bucket, Key=f"resumes/{job_id}/{candidate_id}.pdf"
            )
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in ("NoSuchKey", "404", "NotFound"):
                return None
            raise
        return response["Body"].read()

    # -- helpers ------------------------------------------------------------
    def _refresh_job_counts(self, job_id: str) -> None:
        job = self.get_job(job_id)
        if job is None:
            return
        candidates = self.list_candidates(job_id)
        self.save_job(
            job.model_copy(
                update={
                    "candidate_count": len(candidates),
                    "shortlisted_count": sum(1 for c in candidates if c.stage == "SHORTLISTED"),
                }
            )
        )

    def close(self) -> None:
        # boto3 clients are stateless connection pools; nothing to release.
        return None


# ---------------------------------------------------------------------------
# Factory
# ---------------------------------------------------------------------------
@lru_cache(maxsize=1)
def get_storage() -> StorageBackend:
    """Build (once) the storage backend selected by ``STORAGE_MODE``."""

    settings = get_settings()
    if settings.STORAGE_MODE == "aws":
        return AwsStorageBackend(
            region=settings.AWS_REGION,
            bucket=settings.S3_BUCKET_NAME,
            jobs_table=settings.DYNAMO_JOBS_TABLE,
            candidates_table=settings.DYNAMO_CANDIDATES_TABLE,
        )
    return LocalStorageBackend(settings.LOCAL_DATA_DIR)


def utc_now_iso() -> str:
    """Timestamp helper used for ``created_at`` fields (UTC, ISO 8601)."""

    return datetime.now(timezone.utc).isoformat()
