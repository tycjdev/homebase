"""The checker: `python -m homebase.worker`. Tests every system, sends alerts and reads Azure."""

import logging
import signal
import tempfile
import threading
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlalchemy import delete, text

from homebase.config import get_settings
from homebase.db import get_engine, session_factory
from homebase.logging_setup import configure
from homebase.models import AppUpdate, Email, Gap, Incident, UserSession
from homebase.services import alerts, azure, checks, desks, probe

log = logging.getLogger("homebase.worker")
HEARTBEAT = Path(tempfile.gettempdir()) / "homebase-worker"
LOCK = 7_204_511  # only one checker may run at a time
KEEP = timedelta(days=400)
_stop = threading.Event()


def tidy(db) -> None:
    now = datetime.now(UTC)
    db.execute(delete(UserSession).where(UserSession.expires_at < now))
    db.execute(delete(Incident).where(Incident.ended_at < now - KEEP))
    db.execute(delete(Gap).where(Gap.ended_at < now - KEEP))
    db.execute(delete(Email).where(Email.created_at < now - timedelta(days=90), Email.status != "queued"))
    db.execute(delete(AppUpdate).where(AppUpdate.ended_at < now - KEEP))
    db.commit()


def azure_loop() -> None:
    """Azure can be slow, so it gets its own thread and never holds up the checks."""
    while not _stop.is_set():
        try:
            with session_factory()() as db:
                azure.sync(db)
        except Exception:
            log.exception("azure loop error")
        _stop.wait(30)


def desk_loop(run) -> None:
    """Computers on desks are often just switched off. Waiting for them must not hold up the real checks."""
    while not _stop.is_set():
        try:
            with session_factory()() as db:
                desks.look(db, run)
        except Exception:
            log.exception("desk loop error")
        _stop.wait(10)


def demo_loop() -> None:
    from homebase import demo_agents

    while not _stop.is_set():
        try:
            with session_factory()() as db:
                demo_agents.tick(db)
        except Exception:
            log.exception("demo loop error")
        _stop.wait(3)


def main() -> None:
    s = get_settings()
    configure(s.log_level, s.log_json)
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: _stop.set())
    holder = get_engine().connect()
    if not holder.execute(text("select pg_try_advisory_lock(:k)"), {"k": LOCK}).scalar():
        raise SystemExit("Another checker is already running on this database.")
    holder.commit()
    log.info("checker started", extra={"azure": s.azure_on, "email": bool(s.smtp_host)})
    if s.azure_on:
        threading.Thread(target=azure_loop, daemon=True).start()
    run = probe.run
    if s.demo_mode:
        from homebase.demo import answer as run

        threading.Thread(target=demo_loop, daemon=True).start()
    threading.Thread(target=desk_loop, args=(run,), daemon=True).start()
    tidied = 0.0
    while not _stop.is_set():
        try:
            holder.execute(text("select 1"))  # if this connection drops, the lock is gone; stop and be restarted
            holder.commit()
        except Exception:
            log.exception("lost the database connection")
            raise SystemExit(1) from None
        try:
            with session_factory()() as db:
                checks.run_due(db, run)
                now = datetime.now(UTC)
                alerts.review(db, now)
                alerts.send_queued(db, now)
                if time.monotonic() - tidied > 6 * 3600 or not tidied:
                    tidy(db)
                    tidied = time.monotonic()
            HEARTBEAT.touch()
        except Exception:
            log.exception("checker loop error")
            _stop.wait(5)
        _stop.wait(2)
    log.info("checker stopped")


if __name__ == "__main__":
    main()
