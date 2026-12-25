from __future__ import annotations

import pytest

from app.services.storage import LocalStorage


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
