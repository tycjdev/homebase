"""Tickets: promised times, the story of each one, and the tickets the map opens by itself."""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from homebase.config import get_settings
from homebase.models import Email, FloorItem, Incident, Org, RackSlot, System, Ticket, TicketNote, User, Work, WorkSystem
from homebase.services.people import touched

SELF = "Homebase"  # the name on notes the app writes itself
AGAIN = timedelta(hours=1)  # a system that stops again this soon goes back to the same ticket


# ---- working hours


def zone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("UTC")


def _day(org: Org, day: date) -> tuple[datetime, datetime] | None:
    if day.isoweekday() not in org.open_days:
        return None
    tz = zone(org.timezone)

    def at(hour: int) -> datetime:
        d, h = (day + timedelta(days=1), 0) if hour >= 24 else (day, hour)
        return datetime.combine(d, time(h), tz).astimezone(UTC)

    return at(org.open_from), at(org.open_to)


def add_hours(org: Org, start: datetime, left: timedelta) -> datetime:
    """The moment this much working time has passed."""
    day = start.astimezone(zone(org.timezone)).date()
    for _ in range(4000):
        span = _day(org, day)
        if span:
            a = max(start, span[0])
            if a < span[1]:
                if span[1] - a >= left:
                    return a + left
                left -= span[1] - a
        day += timedelta(days=1)
    return start + left


def worked(org: Org, a: datetime, b: datetime) -> timedelta:
    """Working time between two moments."""
    tz, total = zone(org.timezone), timedelta()
    day, last = a.astimezone(tz).date(), b.astimezone(tz).date()
    day = max(day, last - timedelta(days=4000))
    while day <= last:
        if span := _day(org, day):
            total += max(timedelta(), min(b, span[1]) - max(a, span[0]))
        day += timedelta(days=1)
    return total


def due(org: Org, t: Ticket, at: datetime) -> datetime:
    return add_hours(org, at, timedelta(hours=org.goals.get(t.priority, 16)))


# ---- the story of a ticket


def say(db: Session, t: Ticket, who: User | None, body: str, kind: str = "event") -> TicketNote:
    n = TicketNote(ticket_id=t.id, who_id=who.id if who else None, who=who.name if who else SELF, kind=kind, body=body)
    db.add(n)
    return n


def link(t: Ticket, staff: bool = False) -> str:
    return f"{get_settings().base_url}/#/{'help' if staff else 'tickets'}/{t.id}"


def mail(db: Session, key: str, to: list[User], subject: str, body: str) -> None:
    addresses = [u.email for u in to if u.email and u.is_active]
    if addresses and db.scalar(select(Email.id).where(Email.key == key)) is None:
        db.add(Email(key=key, to=addresses, subject=" ".join(subject.split())[:300], body=body))


def tell_requester(db: Session, t: Ticket, key: str, body: str) -> None:
    u = db.get(User, t.requester_id) if t.requester_id else None
    if u and u.password_hash:
        mail(db, key, [u], f"Your request {t.id}: {t.title}", f"{body}\n\nSee it here: {link(t, True)}")


def set_status(db: Session, org: Org, t: Ticket, new: str, who: User | None, at: datetime | None = None) -> None:
    """Moves a ticket along. Time spent waiting for the person who asked doesn't count against us."""
    at, old = at or datetime.now(UTC), t.status
    if old == new:
        return
    if old == "waiting" and t.waiting_since:
        if t.due_at:
            t.due_at = add_hours(org, t.due_at, worked(org, t.waiting_since, at))
        t.waiting_since = None
    if new == "waiting":
        t.waiting_since = at
    if new == "solved":
        t.solved_at = at
    elif old == "solved":
        t.solved_at = None
        t.due_at = due(org, t, at)
    t.status = new
    say(db, t, who, {"new": "Opened again", "doing": "Started on it" if old == "new" else "Opened again" if old == "solved" else "Back to work",
                     "waiting": "Waiting for an answer", "solved": "Solved"}[new])  # fmt: skip
    if new == "solved":
        tell_requester(db, t, f"solved:{t.id}:{at.timestamp()}", "This is solved. Still trouble? Answer on the page and it opens again.")
        for child in db.scalars(select(Ticket).where(Ticket.parent_id == t.id, Ticket.status != "solved")):
            set_status(db, org, child, "solved", who, at)


def join(db: Session, t: Ticket, parent: Ticket, who: User | None) -> None:
    t.parent_id = parent.id
    t.system_id = t.system_id or parent.system_id
    say(db, t, who, f"Joined with ticket {parent.id}: {parent.title}")
    name = t.title if t.requester_id is None else getattr(db.get(User, t.requester_id), "name", t.title)
    say(db, parent, who, f"{name} has the same trouble (ticket {t.id})", "private")


# ---- tickets the map opens


def planned(db: Session, system_id: int, at: datetime) -> Work | None:
    """Approved work that is meant to touch this system right now."""
    q = select(Work).join(WorkSystem, WorkSystem.work_id == Work.id)
    return db.scalar(q.where(WorkSystem.system_id == system_id, Work.status == "approved", Work.starts_at <= at, Work.ends_at >= at).limit(1))


def where_is(db: Session, s: System) -> str | None:
    """The rack and slot from the floor plan, or whatever was typed in."""
    slot = db.scalar(select(RackSlot).where(RackSlot.system_id == s.id))
    if slot is None:
        return s.location
    rack = db.get(FloorItem, slot.item_id)
    return f"{rack.label if rack else 'Rack'}, slot {slot.u}"


def open_outage(db: Session, doc: dict, i: Incident, s: System, stopped, story: str, at: datetime) -> Ticket:
    """One ticket per outage. A system that keeps dropping out stays on one ticket."""
    org = db.get(Org, 1)
    assert org
    t = db.scalar(
        select(Ticket)
        .where(Ticket.system_id == s.id, Ticket.outage, or_(Ticket.status != "solved", Ticket.solved_at > at - AGAIN))
        .order_by(Ticket.id.desc())
        .limit(1)
    )
    who = touched(db, doc, stopped)
    if t:
        t.incident_id, t.back_at, t.affected = i.id, None, sorted(set(t.affected) | set(who))
        say(db, t, None, f"{s.name} stopped again. What we saw: {i.reason or 'no answer'}.")
        if t.status == "solved":
            set_status(db, org, t, "doing" if t.assignee_id else "new", None, at)
        return t
    e = i.affected or {}
    bad = bool(who or e.get("people") or e.get("customers") or e.get("desks"))
    t = Ticket(title=f"{s.name} isn't answering", body=story, priority="urgent" if bad else "normal", system_id=s.id, outage=True, incident_id=i.id,
               affected=who)  # fmt: skip
    t.due_at = due(org, t, at)
    db.add(t)
    db.flush()
    say(db, t, None, "Opened by the map, because the checks failed")
    return t


def notice_back(db: Session, at: datetime) -> None:
    """Writes on each outage ticket that the system answers again, and closes the ones nobody had to pick up."""
    org = db.get(Org, 1)
    q = select(Ticket, Incident).join(Incident, Ticket.incident_id == Incident.id)
    fresh = q.where(Ticket.outage, Ticket.back_at.is_(None), Incident.ended_at.is_not(None)).execution_options(populate_existing=True)
    for t, i in db.execute(fresh).all():
        if db.scalar(select(Incident.id).where(Incident.system_id == t.system_id, Incident.ended_at.is_(None), Incident.state == "down").limit(1)):
            continue
        t.back_at = i.ended_at
        if i.alerted_at is None:  # the check itself was changed or removed, which proves nothing
            say(db, t, None, "The check was changed, so nobody knows whether it works again. Have a look.")
            continue
        minutes = max(1, round((i.ended_at - i.started_at).total_seconds() / 60))
        took = f"{minutes} minute{'s' * (minutes != 1)}" if minutes < 120 else f"about {round(minutes / 60)} hours"
        say(db, t, None, f"It answers again, after {took}.")
        if t.status != "solved" and org and t.assignee_id is None:
            set_status(db, org, t, "solved", None, at)


def open_work(db: Session, now: datetime) -> list[dict]:
    """A short line per open ticket, for the badges on the map and the floor plan."""
    q = select(Ticket).where(Ticket.status != "solved").order_by(Ticket.id.desc()).limit(500)
    return [
        {
            "id": t.id, "title": t.title, "status": t.status, "priority": t.priority, "outage": t.outage, "system_id": t.system_id,
            "item_id": t.item_id, "requester_id": t.requester_id, "assignee_id": t.assignee_id, "parent_id": t.parent_id,
            "late": is_late(t, now), "touches": len(t.affected),
        }
        for t in db.scalars(q)
    ]  # fmt: skip


def is_late(t: Ticket, now: datetime) -> bool:
    return bool(t.due_at and t.status not in ("solved", "waiting") and t.due_at < now)


def numbers(db: Session, now: datetime) -> dict:
    """How the last 30 days went."""
    since = now - timedelta(days=30)
    rows = db.execute(select(Ticket.created_at, Ticket.solved_at, Ticket.due_at).where(Ticket.solved_at > since, Ticket.parent_id.is_(None))).all()
    org = db.get(Org, 1)
    took = sorted(worked(org, a, b).total_seconds() / 3600 for a, b, _ in rows) if org else []
    kept = [b <= d for _, b, d in rows if d]
    return {
        "came_in": db.scalar(select(func.count()).select_from(Ticket).where(Ticket.created_at > since)) or 0,
        "solved": len(rows),
        "typical_hours": round(took[len(took) // 2], 1) if took else None,
        "on_time": round(100 * sum(kept) / len(kept)) if kept else None,
    }
