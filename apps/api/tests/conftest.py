from __future__ import annotations

import os
from collections.abc import Generator

import psycopg
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.config import get_settings
from app.database import make_session_factory, normalize_database_url
from app.db import get_db
from app.deps import get_sarvam_service, get_storage
from app.main import app
from app.models import Base
from app.services.storage import LocalStorage
from tests.fakes import FakeSarvamService

TEST_SCHEMA = "anveshan_test"


@pytest.fixture(scope="session")
def test_engine() -> Generator[Engine, None, None]:
    settings = get_settings()
    direct_url = settings.database_url_direct or settings.database_url
    if not direct_url:
        pytest.skip("DATABASE_URL_DIRECT is not configured")

    with psycopg.connect(direct_url, autocommit=True) as conn:
        with conn.cursor() as cur:
            cur.execute(f'DROP SCHEMA IF EXISTS "{TEST_SCHEMA}" CASCADE')
            cur.execute(f'CREATE SCHEMA "{TEST_SCHEMA}"')

    engine = create_engine(
        normalize_database_url(direct_url),
        connect_args={"options": f"-csearch_path={TEST_SCHEMA}"},
        pool_pre_ping=True,
        future=True,
    )
    Base.metadata.create_all(engine)
    try:
        yield engine
    finally:
        engine.dispose()
        with psycopg.connect(direct_url, autocommit=True) as conn:
            with conn.cursor() as cur:
                cur.execute(f'DROP SCHEMA IF EXISTS "{TEST_SCHEMA}" CASCADE')


@pytest.fixture(scope="session")
def session_factory(test_engine: Engine) -> sessionmaker[Session]:
    return make_session_factory(test_engine)


@pytest.fixture(autouse=True)
def clean_tables(test_engine: Engine) -> Generator[None, None, None]:
    yield
    with test_engine.begin() as conn:
        conn.execute(
            text(
                "TRUNCATE TABLE users, workspaces, documents, nodes, sources, "
                "messages, sarvam_sessions, jobs, workspace_events, map_events "
                "CASCADE"
            )
        )


@pytest.fixture
def db_session(session_factory: sessionmaker[Session]) -> Generator[Session, None, None]:
    db = session_factory()
    try:
        yield db
    finally:
        db.close()


@pytest.fixture
def storage(tmp_path) -> LocalStorage:
    return LocalStorage(tmp_path / "uploads")


@pytest.fixture
def fake_sarvam() -> FakeSarvamService:
    return FakeSarvamService()


@pytest.fixture
def client(
    session_factory: sessionmaker[Session],
    storage: LocalStorage,
    fake_sarvam: FakeSarvamService,
) -> Generator[TestClient, None, None]:
    def override_get_db() -> Generator[Session, None, None]:
        db = session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_storage] = lambda: storage
    app.dependency_overrides[get_sarvam_service] = lambda: fake_sarvam
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture
def other_client(client) -> Generator[TestClient, None, None]:
    """A second browser-like client with its own cookie jar."""
    with TestClient(app) as test_client:
        yield test_client
