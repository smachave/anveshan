from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

API_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = API_DIR.parents[1]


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
    sarvam_builder_model: str = "deepseekv4.1-flash-1017"
    sarvam_tutor_model: str = "sarvam-105b"

    # Auth cookie settings
    session_cookie_name: str = "anveshan_session"
    session_max_age: int = 60 * 60 * 24 * 30  # 30 days

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"


@lru_cache
def get_settings() -> Settings:
    return Settings()
