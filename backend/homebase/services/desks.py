"""Which desk computers are on. Being off is normal here, so nothing in this file raises an alarm."""

from __future__ import annotations

from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from homebase.models import Checker, FloorItem
from homebase.services.probe import Result

EVERY = timedelta(minutes=5)
OLD = timedelta(minutes=15)  # an answer older than this says nothing about now
BATCH = 120
WORKERS = 24


def look(db: Session, run: Callable[..., Result], at: datetime | None = None) -> int:
    """Pings the computers that weren't looked at for a while."""
    at = at or datetime.now(UTC)
    row = db.get(Checker, 1)
    if row and row.blind:  # the checker lost its own connection, so silence means nothing
        return 0
    due = or_(FloorItem.looked_at.is_(None), FloorItem.looked_at <= at - EVERY)
    q = select(FloorItem.id, FloorItem.ip).where(FloorItem.ip.is_not(None), due).order_by(FloorItem.looked_at.nullsfirst()).limit(BATCH)
    jobs = list(db.execute(q))
    db.commit()  # let go of the database while waiting on the network
    if not jobs:
        return 0
    with ThreadPoolExecutor(max_workers=min(WORKERS, len(jobs))) as pool:
        found = list(pool.map(lambda j: run("ping", j.ip, None, None).state == "up", jobs))
    for j, on in zip(jobs, found, strict=True):
        # The address may have changed while we waited; then the answer belongs to another machine.
        same = update(FloorItem).where(FloorItem.id == j.id, FloorItem.ip == j.ip)
        values = {"looked_at": at, "updated_at": FloorItem.updated_at}
        db.execute(same.values(**values, seen_at=at) if on else same.values(**values))
    db.commit()
    return len(jobs)


def states(db: Session, now: datetime | None = None) -> dict[int, dict]:
    """on: True, False, or None when nobody looked lately."""
    now = now or datetime.now(UTC)
    q = select(FloorItem.id, FloorItem.looked_at, FloorItem.seen_at).where(FloorItem.ip.is_not(None))
    return {r.id: {"on": None if r.looked_at is None or now - r.looked_at > OLD else r.seen_at == r.looked_at, "seen": r.seen_at} for r in db.execute(q)}
