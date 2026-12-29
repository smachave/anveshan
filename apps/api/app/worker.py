from __future__ import annotations

import argparse
import logging
import signal
import threading
from collections.abc import Mapping

from sqlalchemy.orm import Session, sessionmaker

from app.config import get_settings
from app.database import make_engine, make_session_factory
from app.services.documents import add_document, delete_document
from app.services.expansion import expand_node
from app.services.jobs import JobHandler, claim_next_job, execute_job
from app.services.provisioning import bootstrap_workspace
from app.services.recap import recap_workspace
from app.services.sarvam import SarvamService
from app.services.storage import Storage, make_storage

logger = logging.getLogger(__name__)


def default_handlers() -> Mapping[str, JobHandler]:
    return {
        "bootstrap_workspace": bootstrap_workspace,
        "expand_node": expand_node,
        "add_document": add_document,
        "delete_document": delete_document,
        "recap": recap_workspace,
    }


def run_worker(
    session_factory: sessionmaker[Session],
    sarvam: SarvamService,
    storage: Storage,
    *,
    handlers: Mapping[str, JobHandler] | None = None,
    poll_interval: float = 1.0,
    once: bool = False,
    stop_event: threading.Event | None = None,
) -> None:
    handlers = handlers or default_handlers()
    stop = stop_event or threading.Event()

    def _handle_signal(signum: int, _frame: object) -> None:
        logger.info("Received signal %s; finishing current job and stopping", signum)
        stop.set()

    try:
        signal.signal(signal.SIGTERM, _handle_signal)
        signal.signal(signal.SIGINT, _handle_signal)
    except ValueError:
        # Not running in the main thread (e.g. tests).
        pass

    logger.info("Worker started (poll_interval=%ss)", poll_interval)
    while not stop.is_set():
        db = session_factory()
        try:
            job = claim_next_job(db)
        finally:
            db.close()

        if job is None:
            if once:
                break
            stop.wait(poll_interval)
            continue

        logger.info("Claimed job %s (%s)", job.id, job.type)
        execute_job(job.id, session_factory, sarvam, storage, handlers)
        logger.info("Finished job %s (%s)", job.id, job.type)
        if once:
            break
    logger.info("Worker stopped")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Anveshan job worker")
    parser.add_argument("--once", action="store_true", help="Process at most one job and exit")
    parser.add_argument(
        "--poll-interval",
        type=float,
        default=1.0,
        help="Seconds to wait between polls when idle",
    )
    args = parser.parse_args(argv)

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    # Avoid logging every HTTP request (including presigned upload URLs).
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)
    logging.getLogger("httpx2").setLevel(logging.WARNING)
    logging.getLogger("httpcore2").setLevel(logging.WARNING)
    settings = get_settings()
    engine = make_engine(settings.database_url_direct)
    session_factory = make_session_factory(engine)
    sarvam = SarvamService(
        settings.sarvam_api_key,
        builder_model=settings.sarvam_builder_model,
        tutor_model=settings.sarvam_tutor_model,
    )
    storage = make_storage(settings)
    try:
        run_worker(
            session_factory,
            sarvam,
            storage,
            poll_interval=args.poll_interval,
            once=args.once,
        )
    finally:
        sarvam.close()
        engine.dispose()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
