from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import make_engine, make_session_factory
from app.models import Node
from app.services.expansion import _derive_summary

BATCH_SIZE = 200


def backfill_summaries(db: Session, *, batch_size: int = BATCH_SIZE) -> int:
    """Fill nodes.summary from explanation for explored nodes missing a summary."""
    updated = 0
    while True:
        nodes = list(
            db.scalars(
                select(Node)
                .where(Node.explanation.is_not(None), Node.summary.is_(None))
                .order_by(Node.id)
                .limit(batch_size)
            ).all()
        )
        if not nodes:
            break
        for node in nodes:
            node.summary = _derive_summary(node.explanation or "")
        db.commit()
        updated += len(nodes)
    return updated


def main() -> None:
    settings = get_settings()
    engine = make_engine(settings.database_url_direct or settings.database_url)
    session_factory = make_session_factory(engine)
    db = session_factory()
    try:
        updated = backfill_summaries(db)
    finally:
        db.close()
        engine.dispose()
    print(f"Updated {updated} node summaries.")


if __name__ == "__main__":
    main()
