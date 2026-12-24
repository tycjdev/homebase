"""One email per problem: what broke, what it stops, who to call. And one when it is fixed."""

from __future__ import annotations

import logging
import smtplib
from datetime import datetime, timedelta
from email.message import EmailMessage
from email.utils import formataddr

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from homebase.config import get_settings
from homebase.models import Checker, Email, FloorItem, Incident, Org, Place, Supplier, System, User
from homebase.services import checks, helpdesk, impact
from homebase.services.company import document

log = logging.getLogger("homebase.alerts")
MAX_TRIES = 100  # about two days, so an alert survives a long outage of the mail server or the internet line


def _people(db: Session) -> list[str]:
    return list(db.scalars(select(User.email).where(User.is_active, User.alerts, User.email.is_not(None), User.role != "staff").order_by(User.id)))


def queue(db: Session, key: str, subject: str, body: str) -> None:
    to = _people(db)
    if to and db.scalar(select(Email.id).where(Email.key == key)) is None:
        db.add(Email(key=key, to=to, subject=" ".join(subject.split())[:300], body=body))


def _join(names: list[str], most: int = 8) -> str:
    return ", ".join(names[:most]) + (f" and {len(names) - most} more" if len(names) > most else "")


def _who(e: dict) -> str:
    people = f"{e['people']} people" if e["people"] != 1 else "1 person"
    parts = [f"{people} ({_join(e['groups'])})"] if e["people"] else []
    if e["customers"]:
        parts.append("customers")
    return " and ".join(parts)


def review(db: Session, at: datetime) -> None:
    """Looks at every open or just-ended problem and decides whether someone needs to hear about it."""
    row = db.get(Checker, 1)
    if row is None or row.blind:
        return
    s = get_settings()
    wait = timedelta(seconds=0 if s.demo_mode else s.alert_after_seconds)  # nobody wants to wait in a demo
    live = list(db.scalars(select(Incident).where(Incident.ended_at.is_(None)).order_by(Incident.started_at, Incident.id)))
    down = {i.system_id for i in live if i.state == "down" and i.system_id}
    # Fixed: only for problems someone was told about.
    for i in db.scalars(select(Incident).where(Incident.ended_at.is_not(None), Incident.alerted_at.is_not(None))
                        .where(Incident.ended_at > at - timedelta(hours=1))):  # fmt: skip
        if db.scalar(select(Email.id).where(Email.key == f"fixed:{i.id}")):
            continue
        again = i.system_id in {x.system_id for x in live}
        if not again and db.scalar(select(Email.id).where(Email.key == f"broke:{i.id}")):
            _fixed(db, i)
    helpdesk.notice_back(db, at)
    # When a cause has just come back, give what stood behind it a moment to come back too.
    settling = db.scalar(select(Incident.id).where(Incident.ended_at > at - wait, Incident.state == "down").limit(1)) is not None
    ready = [i for i in live if i.alerted_at is None and i.started_at <= at - wait]
    if ready:
        doc = document(db)
        states = checks.system_states(db)
        proven = {i for i, s in states.items() if s["strong"]}
        told: set[int] = {i.system_id for i in live if i.alerted_at and i.system_id}
        for i in ready:
            s = db.get(System, i.system_id) if i.system_id else None
            if s is None:
                continue
            # Work that was approved for right now is no surprise. If it runs over, the alarm still comes.
            if work := helpdesk.planned(db, s.id, at):
                i.planned = work.title
                continue
            if i.state == "down":
                # Would this be broken anyway because of something else that is down? Then that is the story.
                others = impact.spread(doc, down - {s.id}, proven)
                if s.id in others and others[s.id] not in impact.spread(doc, [s.id]):
                    root = db.get(System, others[s.id])
                    i.caused_by = root.name if root else None
                    continue
                if i.caused_by and settling:
                    continue
                if s.id in told:  # a second check on the same system failed too
                    i.alerted_at = at
                    continue
            i.caused_by = None
            stopped = impact.spread(doc, [s.id], proven) if i.state == "down" else {}
            e = impact.effect(doc, stopped)
            names = {x["id"]: x["name"] for x in doc["systems"]}
            # People whose desk is plugged into something that just went dark.
            sits = (FloorItem.kind == "desk", FloorItem.person_id.is_not(None), FloorItem.switch_id.in_(list(stopped)))
            e["desks"] = db.scalar(select(func.count()).select_from(FloorItem).where(*sits)) or 0
            i.affected = {**e, "systems": [names[x] for x in stopped if x != s.id]}
            i.alerted_at = at
            told.add(s.id)
            i.planned = None
            _broke(db, i, s, doc, stopped, at)
    db.commit()


def _broke(db: Session, i: Incident, s: System, doc: dict, stopped, at: datetime) -> None:
    e = i.affected or {}
    place = db.get(Place, s.place_id)
    supplier = db.get(Supplier, s.supplier_id) if s.supplier_id else None
    phone = s.support_phone or (supplier.phone if supplier else None)
    who = _who(e) if e else ""
    desks = f"{e['desks']} {'person' if e['desks'] == 1 else 'people'} lost the network" if e.get("desks") else ""
    if i.state == "down":
        subject = f"{s.name} is down" + (f": {who} affected" if who else f": {desks}" if desks else "")
        lines = [f"{s.name} at {place.name if place else '?'} stopped answering.", f"What we saw: {i.reason or 'no answer'}."]
        if e.get("uses"):
            lines.append(f"Not working because of it: {_join(e['uses'])}.")
        if desks:
            lines.append(f"{desks} at their desk.")
        if who or not desks:
            lines.append(f"Who notices: {who}." if who else "Nobody is affected as far as the map knows.")
        if e.get("systems"):
            lines.append(f"Systems that need it: {_join(e['systems'])}.")
    else:
        subject = f"{s.name} needs a look"
        lines = [f"{s.name} at {place.name if place else '?'} still works, but something isn't right.", f"What we saw: {i.reason}."]
    details = [("IP address", s.ip), ("Where it is", helpdesk.where_is(db, s)), ("Looked after by", s.owner)]
    details += [("Supplier", supplier.name if supplier else None), ("Support number", phone), ("Serial number", s.serial)]
    lines += [""] + [f"{k}: {v}" for k, v in details if v]
    if i.state == "down":
        t = helpdesk.open_outage(db, doc, i, s, stopped, "\n".join(lines), at)
        lines += ["", f"Ticket {t.id}: {helpdesk.link(t)}"]
    lines += ["", f"See it on the map: {get_settings().base_url}/#/map/{s.id}"]
    queue(db, f"broke:{i.id}", subject, "\n".join(lines))


def _fixed(db: Session, i: Incident) -> None:
    assert i.ended_at
    minutes = max(1, round((i.ended_at - i.started_at).total_seconds() / 60))
    took = f"{minutes} minute{'' if minutes == 1 else 's'}" if minutes < 120 else f"about {round(minutes / 60)} hours"
    name = i.system_name.split(",")[0]
    queue(
        db,
        f"fixed:{i.id}",
        f"{name} works again",
        f"{i.system_name} works again. It was a problem for {took}.\n\n{get_settings().base_url}/#/map",
    )


def send_queued(db: Session, at: datetime) -> int:
    s, n = get_settings(), 0
    q = select(Email).where(Email.status == "queued", Email.next_try_at <= at).order_by(Email.id).limit(20)
    for em in db.scalars(q.with_for_update(skip_locked=True)):
        n += 1
        if not s.smtp_host:
            em.status = "kept"
            continue
        em.tries += 1
        try:
            _send(em, db)
            em.status, em.sent_at, em.error = "sent", at, None
        except (OSError, ValueError, smtplib.SMTPException) as exc:
            em.error = f"{type(exc).__name__}: the mail server didn't take it"
            em.next_try_at = at + timedelta(minutes=min(30, 2**em.tries))
            log.warning("email failed", extra={"email_id": em.id, "error": type(exc).__name__, "tries": em.tries})
            if em.tries >= MAX_TRIES:
                em.status = "failed"
    db.commit()
    return n


def _send(em: Email, db: Session) -> None:
    s, org = get_settings(), db.get(Org, 1)
    msg = EmailMessage()
    msg["From"] = formataddr((f"{org.name if org else 'Company'} IT", s.smtp_from))
    msg["To"] = ", ".join(em.to)
    msg["Subject"] = " ".join(em.subject.split())
    msg["Auto-Submitted"] = "auto-generated"
    msg.set_content(em.body)
    with smtplib.SMTP(s.smtp_host or "", s.smtp_port, timeout=20) as smtp:
        if s.smtp_starttls:
            smtp.starttls()
        if s.smtp_user:
            smtp.login(s.smtp_user, s.smtp_password or "")
        smtp.send_message(msg)


def recent(db: Session) -> list[Email]:
    return list(db.scalars(select(Email).order_by(Email.id.desc()).limit(50)))
