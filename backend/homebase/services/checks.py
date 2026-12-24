"""Decides when a system counts as down, and keeps the history."""

from __future__ import annotations

import logging
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from homebase.models import Check, Checker, Gap, Incident, Org, Place, System
from homebase.services import probe
from homebase.services.probe import Result

log = logging.getLogger("homebase.checks")

MISSES_TO_FAIL = 3
RETRY_SECONDS = 20  # after a miss, look again sooner than usual
STALE_SECONDS = 180  # with no pass for this long, what we show is old
WORKERS = 24
BATCH = 400


def now_utc() -> datetime:
    return datetime.now(UTC)


def checker(db: Session) -> Checker:
    row = db.get(Checker, 1)
    if row is None:
        row = Checker(id=1)
        db.add(row)
        db.flush()
    return row


def open_gap(db: Session, start: datetime, reason: str) -> None:
    if db.scalar(select(Gap).where(Gap.ended_at.is_(None))) is None:
        db.add(Gap(started_at=start, reason=reason))


def close_gap(db: Session, at: datetime) -> None:
    for g in db.scalars(select(Gap).where(Gap.ended_at.is_(None))):
        g.ended_at = at


def woke_up(db: Session, at: datetime) -> None:
    """Called before each pass. A long silence means the checker was off, so record that nobody was looking."""
    row = checker(db)
    if row.last_pass_at and (at - row.last_pass_at).total_seconds() > STALE_SECONDS:
        close_gap(db, row.last_pass_at)
        db.add(Gap(started_at=row.last_pass_at, ended_at=at, reason="off"))


def settle(db: Session, c: Check, r: Result, at: datetime) -> None:
    """Takes in one result. A failure counts only after several misses in a row; good news counts at once."""
    c.last_run_at = at
    c.latency_ms = r.ms
    miss = r.state != "up"
    c.misses = c.misses + 1 if miss and r.state != c.state else 0
    if r.state != "down":
        c.last_ok_at = at
    if miss and c.misses < MISSES_TO_FAIL and c.state != r.state:
        c.next_run_at = at + timedelta(seconds=min(RETRY_SECONDS, c.interval_s))
        return
    c.next_run_at = at + timedelta(seconds=c.interval_s)
    c.reason = r.reason
    if c.state == r.state:
        return
    c.state, c.since, c.misses = r.state, at, 0
    for i in db.scalars(select(Incident).where(Incident.check_id == c.id, Incident.ended_at.is_(None))):
        i.ended_at = at
    db.flush()
    if miss:
        s = db.get(System, c.system_id)
        place = db.get(Place, s.place_id) if s else None
        # Date it from the first miss, not from when we were sure.
        first = at - timedelta(seconds=min(RETRY_SECONDS, c.interval_s) * (MISSES_TO_FAIL - 1))
        db.add(
            Incident(
                check_id=c.id,
                system_id=c.system_id,
                system_name=f"{s.name}, {place.name}" if s and place else "Removed system",
                state=r.state,
                reason=r.reason,
                started_at=max(first, c.created_at),
            )
        )


Runner = Callable[[str, str, str | None, int | None], Result]


def _blind(db: Session, results: dict[int, Result], due: list[Check], run: Runner) -> bool:
    """True when the checker itself seems to be cut off, so its bad news can't be trusted."""
    downs = [c for c in due if results[c.id].state == "down"]
    if not downs:
        return False
    org = db.get(Org, 1)
    if org and org.anchor:
        kind = "tcp" if probe.split_host(org.anchor)[1] else "ping"
        return run(kind, org.anchor, None, None).state == "down"
    # Without an anchor: at least four systems, all of them silent, and not one good answer anywhere just now.
    if len({c.system_id for c in due}) < 4 or len(downs) < len(due):
        return False
    recent = now_utc() - timedelta(seconds=90)
    ids = [c.id for c in due]
    return db.scalar(select(Check.id).where(Check.last_ok_at > recent, Check.id.not_in(ids)).limit(1)) is None


def run_due(db: Session, run: Runner = probe.run, at: datetime | None = None) -> int:
    """One pass: runs every check that is due and records what happened."""
    at = at or now_utc()
    woke_up(db, at)
    row = checker(db)
    due = list(db.scalars(select(Check).where(Check.enabled, Check.next_run_at <= at).order_by(Check.next_run_at).limit(BATCH)))
    # Let go of the database while waiting on the network.
    jobs = [(c.id, c.kind, c.target, c.expect_text, c.slow_ms) for c in due]
    db.commit()
    results: dict[int, Result] = {}
    if jobs:
        with ThreadPoolExecutor(max_workers=min(WORKERS, len(jobs))) as pool:
            futures = {cid: pool.submit(run, *rest) for cid, *rest in jobs}
            results = {cid: f.result() for cid, f in futures.items()}
    done = now_utc() if at.year == now_utc().year and abs((now_utc() - at).total_seconds()) < 300 else at
    # Someone may have changed or removed a check while we were waiting.
    asked = {j[0]: j[1:] for j in jobs}
    due = [
        c
        for c in db.scalars(select(Check).where(Check.id.in_(asked)).with_for_update().execution_options(populate_existing=True))
        if c.enabled and (c.kind, c.target, c.expect_text, c.slow_ms) == asked[c.id]
    ]
    if due:
        blind = _blind(db, results, due, run)
        if blind:
            if not row.blind:
                log.warning("the checker seems to be cut off from the network; keeping the last known state")
                open_gap(db, done, "offline")
            for c in due:
                if results[c.id].state == "down":
                    c.next_run_at = done + timedelta(seconds=RETRY_SECONDS)
                else:
                    settle(db, c, results[c.id], done)
        else:
            if row.blind:
                close_gap(db, done)
            for c in due:
                settle(db, c, results[c.id], done)
        row.blind = blind
    row.last_pass_at = done
    db.commit()
    return len(due)


ORDER = {"down": 3, "warn": 2, "up": 1, "none": 0}


def system_states(db: Session) -> dict[int, dict]:
    """One line per system that has checks: its worst result decides."""
    out: dict[int, dict] = {}
    for c in db.scalars(select(Check).where(Check.enabled).order_by(Check.id)):
        cur = out.setdefault(c.system_id, {"state": "none", "reason": None, "since": None, "at": None, "strong": False, "ms": None, "checks": 0})
        cur["checks"] += 1
        # Only opening a page proves the service itself works. A ping or port only proves the machine is on.
        if c.kind == "http" and c.state in ("up", "warn") and c.misses == 0:
            cur["strong"] = True
        if c.last_run_at and (cur["at"] is None or c.last_run_at > cur["at"]):
            cur["at"] = c.last_run_at
        if c.latency_ms is not None and c.kind != "cert":
            cur["ms"] = max(cur["ms"] or 0, c.latency_ms)
        if ORDER[c.state] > ORDER[cur["state"]]:
            cur.update(state=c.state, reason=c.reason, since=c.since)
    for v in out.values():
        if v["state"] == "down":
            v["strong"] = False
    return out
