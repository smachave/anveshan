from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Protocol


class Storage(Protocol):
    def save(self, key: str, data: bytes) -> None: ...

    def read(self, key: str) -> bytes: ...

    def delete(self, key: str) -> None: ...


class LocalStorage:
    """Local filesystem storage rooted at UPLOAD_DIR."""

    def __init__(self, base_dir: str | Path) -> None:
        self.base_dir = Path(base_dir).resolve()
        self.base_dir.mkdir(parents=True, exist_ok=True)

    def _path(self, key: str) -> Path:
        if not key or Path(key).is_absolute():
            raise ValueError("Invalid storage key")
        path = (self.base_dir / key).resolve()
        if not path.is_relative_to(self.base_dir):
            raise ValueError("Storage key escapes upload directory")
        return path

    def save(self, key: str, data: bytes) -> None:
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    def read(self, key: str) -> bytes:
        return self._path(key).read_bytes()

    def delete(self, key: str) -> None:
        path = self._path(key)
        path.unlink(missing_ok=True)


class VercelBlobStorage:
    """Vercel Blob storage using the synchronous Python SDK.

    The SDK resolves credentials from ``BLOB_READ_WRITE_TOKEN``. We set that
    environment variable from the configured token so the API service and the
    worker daemon can share the same implementation.
    """

    def __init__(self, token: str, *, access: str = "private") -> None:
        if not token or not token.strip():
            raise ValueError("BLOB_READ_WRITE_TOKEN is required for Vercel Blob")
        if access not in ("public", "private"):
            raise ValueError("access must be 'public' or 'private'")
        self.token = token.strip()
        self.access = access
        os.environ["BLOB_READ_WRITE_TOKEN"] = self.token

    @staticmethod
    def _blob() -> Any:
        from vercel.blob import sync as blob

        return blob

    def save(self, key: str, data: bytes) -> None:
        if not key:
            raise ValueError("Invalid storage key")
        blob = self._blob()
        blob.put_blob(
            key,
            data,
            access=self.access,
            allow_overwrite=True,
        )

    def read(self, key: str) -> bytes:
        if not key:
            raise ValueError("Invalid storage key")
        blob = self._blob()
        return blob.get_blob(key, access=self.access).body

    def delete(self, key: str) -> None:
        if not key:
            raise ValueError("Invalid storage key")
        blob = self._blob()
        try:
            blob.delete_blob(key)
        except blob.BlobNotFoundError:
            pass


def make_storage(settings: Any) -> Storage:
    """Choose Vercel Blob when configured, otherwise local storage."""
    token = (getattr(settings, "blob_read_write_token", "") or "").strip()
    if token:
        return VercelBlobStorage(
            token,
            access=getattr(settings, "blob_access", "private"),
        )
    if getattr(settings, "is_production", False):
        raise RuntimeError(
            "BLOB_READ_WRITE_TOKEN is required when APP_ENV=production"
        )
    return LocalStorage(settings.upload_dir)
