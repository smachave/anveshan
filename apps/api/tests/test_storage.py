from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.services.storage import LocalStorage, VercelBlobStorage, make_storage


def test_local_storage_save_read_delete(tmp_path):
    storage = LocalStorage(tmp_path / "uploads")
    key = "workspaces/abc/documents/def/notes.txt"

    storage.save(key, b"hello anveshan")
    assert storage.read(key) == b"hello anveshan"
    assert (tmp_path / "uploads" / key).exists()

    storage.delete(key)
    assert not (tmp_path / "uploads" / key).exists()
    # Deleting a missing key is a no-op.
    storage.delete(key)


def test_local_storage_rejects_path_traversal(tmp_path):
    storage = LocalStorage(tmp_path / "uploads")
    with pytest.raises(ValueError):
        storage.save("../escape.txt", b"nope")
    with pytest.raises(ValueError):
        storage.read("/etc/passwd")


def test_make_storage_uses_local_without_blob_token(tmp_path):
    settings = SimpleNamespace(
        blob_read_write_token="",
        blob_access="private",
        is_production=False,
        upload_dir=str(tmp_path / "uploads"),
    )
    storage = make_storage(settings)
    assert isinstance(storage, LocalStorage)


def test_make_storage_requires_blob_token_in_production(tmp_path):
    settings = SimpleNamespace(
        blob_read_write_token="",
        blob_access="private",
        is_production=True,
        upload_dir=str(tmp_path / "uploads"),
    )
    with pytest.raises(RuntimeError):
        make_storage(settings)


def test_vercel_blob_storage_uses_sync_sdk(monkeypatch):
    calls: list[tuple[str, tuple, dict]] = []

    class FakeBlobNotFoundError(Exception):
        pass

    class FakeSyncBlob:
        BlobNotFoundError = FakeBlobNotFoundError

        @staticmethod
        def put_blob(pathname, body, **kwargs):
            calls.append(("put", (pathname, body), kwargs))
            return SimpleNamespace(pathname=pathname)

        @staticmethod
        def get_blob(pathname, **kwargs):
            calls.append(("get", (pathname,), kwargs))
            return SimpleNamespace(body=b"stored-bytes")

        @staticmethod
        def delete_blob(pathname, **kwargs):
            calls.append(("delete", (pathname,), kwargs))

    import vercel.blob as blob_module

    monkeypatch.setattr(blob_module, "sync", FakeSyncBlob, raising=False)
    monkeypatch.delenv("BLOB_READ_WRITE_TOKEN", raising=False)
    storage = VercelBlobStorage("vercel_blob_rw_store_secret", access="private")
    assert storage.token == "vercel_blob_rw_store_secret"

    storage.save("workspaces/ws/documents/doc/notes.txt", b"hello")
    assert storage.read("workspaces/ws/documents/doc/notes.txt") == b"stored-bytes"
    storage.delete("workspaces/ws/documents/doc/notes.txt")

    assert calls[0] == (
        "put",
        ("workspaces/ws/documents/doc/notes.txt", b"hello"),
        {"access": "private", "allow_overwrite": True},
    )
    assert calls[1] == (
        "get",
        ("workspaces/ws/documents/doc/notes.txt",),
        {"access": "private"},
    )
    assert calls[2] == (
        "delete",
        ("workspaces/ws/documents/doc/notes.txt",),
        {},
    )


def test_vercel_blob_storage_ignores_missing_blob_on_delete(monkeypatch):
    class FakeBlobNotFoundError(Exception):
        pass

    class FakeSyncBlob:
        BlobNotFoundError = FakeBlobNotFoundError

        @staticmethod
        def delete_blob(pathname, **kwargs):
            raise FakeBlobNotFoundError(pathname)

    import vercel.blob as blob_module

    monkeypatch.setattr(blob_module, "sync", FakeSyncBlob, raising=False)
    storage = VercelBlobStorage("vercel_blob_rw_store_secret")
    storage.delete("missing.txt")
