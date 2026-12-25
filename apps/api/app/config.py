from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

API_DIR = Path(__file__).resolve().parent.parent
# In the worker container the app lives at /app, which has no grandparent.
REPO_ROOT = API_DIR.parents[1] if len(API_DIR.parents) > 1 else API_DIR


class Settings(BaseSettings):
    """Application settings loaded from the environment / apps/api/.env."""

    model_config = SettingsConfigDict(
        env_file=(str(API_DIR / ".env"), str(REPO_ROOT / ".env")),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    sarvam_api_key: str = ""
    database_url: str = ""
    database_url_direct: str = ""
    session_secret: str = "dev-only-change-me"
    app_env: Literal["development", "production"] = "development"
    upload_dir: str = "./data/uploads"
    blob_read_write_token: str = ""
    blob_access: Literal["public", "private"] = "private"
    max_upload_bytes: int = 0
    sarvam_builder_model: str = "deepseekv4.1-flash-1017"
    sarvam_tutor_model: str = "sarvam-105b"

    # Auth cookie settings
    session_cookie_name: str = "anveshan_session"
    session_max_age: int = 60 * 60 * 24 * 30  # 30 days

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def effective_max_upload_bytes(self) -> int:
        """Document upload limit.

        Vercel Functions cap request bodies at 4.5 MB, so production defaults
        to 4 MB unless explicitly overridden. Local development keeps 20 MB.
        """
        if self.max_upload_bytes > 0:
            return self.max_upload_bytes
        if self.is_production:
            return 4 * 1024 * 1024
        return 20 * 1024 * 1024


@lru_cache
def get_settings() -> Settings:
    return Settings()
