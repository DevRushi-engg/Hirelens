"""Application configuration.

All runtime configuration is read from environment variables (or a local
``.env`` file that is never committed). The settings object is cached so the
rest of the application can import :func:`get_settings` cheaply.
"""

from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Typed application settings loaded from the environment."""

    model_config = SettingsConfigDict(
        env_file=(".env", "backend/.env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # Google Gemini / ADK
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-3.5-flash-lite"

    # Storage selection
    STORAGE_MODE: Literal["local", "aws"] = "local"

    # AWS (only used when STORAGE_MODE == "aws")
    AWS_REGION: str = "ap-south-1"
    S3_BUCKET_NAME: str = ""
    DYNAMO_JOBS_TABLE: str = "ShortlistOS_Jobs"
    DYNAMO_CANDIDATES_TABLE: str = "ShortlistOS_Candidates"

    # Local persistence
    LOCAL_DATA_DIR: str = "./local_storage"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return the process-wide settings singleton."""

    return Settings()
