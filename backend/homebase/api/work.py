"""Planned changes to real systems: say what, see what it could stop, get a yes, then do it."""

from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Response
from pydantic import AwareDatetime, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from homebase.api.common import In, Name, Text, commit, field_error
from homebase.auth import DB, Admin, Editor, Viewer
from homebase.errors import Problem, conflict
from homebase.models import FloorItem, System, Ticket, User, Work, WorkSystem
from homebase.services import helpdesk, impact
from homebase.services.company import apply, as_dict, document, note

router = APIRouter()
FIELDS = [
    "id",
    "title",
    "why",
    "steps",
    "way_back",
    "starts_at",
    "ends_at",
    "status",
    "owner_id",
    "decided_at",
    "answer",
    "result",
    "ticket_id",
    "impact",
    "created_at",
]


class WorkIn(In):
    title: Name(160)
    why: Text(4000) = None
    steps: Text(10_000) = None
    way_back: Text(4000) = None
    starts_at: AwareDatetime
    ends_at: AwareDatetime
    systems: list[int] = Field(min_length=1, max_length=100)
    ticket_id: int | None = None


class Yes(In):
    ok: bool
    answer: Text(2000) = None


class Went(In):
    ok: bool
    result: Text(4000) = None


def _out(db: Session, rows: list[Work]) -> list[dict]:
    names = dict(db.execute(select(User.id, User.name)).tuples().all())
    on: dict[int, list[int]] = {}
    for x in db.scalars(select(WorkSystem).where(WorkSystem.work_id.in_([w.id for w in rows])).order_by(WorkSystem.system_id)):
        on.setdefault(x.work_id, []).append(x.system_id)
    return [
        {
            **as_dict(w, FIELDS),
            "systems": on.get(w.id, []),
            "owner": names.get(w.owner_id or 0),
            "decided_by": names.get(w.decided_by_id or 0),
        }
        for w in rows
    ]


@router.get("/work")
def all_work(_: Viewer, db: DB) -> list[dict]:
    return _out(db, list(db.scalars(select(Work).order_by(Work.starts_at.desc(), Work.id.desc()).limit(300))))


def _set(db: Session, w: Work, body: WorkIn) -> None:
    if body.ends_at <= body.starts_at:
        raise field_error("ends_at", "It has to end after it starts.")
    if body.ends_at - body.starts_at > timedelta(days=14):
        raise field_error("ends_at", "Keep it under two weeks, or split it up. Alarms stay quiet for these systems during the work.")
    ids = set(body.systems)
    if len(set(db.scalars(select(System.id).where(System.id.in_(ids))))) != len(ids):
        raise field_error("systems", "Pick systems from the list.")
    if body.ticket_id is not None and db.get(Ticket, body.ticket_id) is None:
        raise field_error("ticket_id", "That ticket is gone.")
    apply(w, body.model_dump(exclude={"systems"}))
    db.add(w)
    db.flush()
    db.execute(delete(WorkSystem).where(WorkSystem.work_id == w.id))
    db.add_all(WorkSystem(work_id=w.id, system_id=i) for i in ids)
    db.flush()


@router.post("/work", status_code=201)
def add_work(body: WorkIn, who: Editor, db: DB) -> dict:
    w = Work(owner_id=who.id, status="draft")
    _set(db, w, body)
    note(db, who, f"Planned the change {w.title}")
    if body.ticket_id and (t := db.get(Ticket, body.ticket_id)):
        helpdesk.say(db, t, who, f"Planned a change for it: {w.title}")
    commit(db, "")
    return {"id": w.id}


@router.put("/work/{wid}")
def edit_work(wid: int, body: WorkIn, who: Editor, db: DB) -> dict:
    w = _mine(db, wid)
    if w.status in ("done", "undone"):
        raise conflict("This change is finished. Plan a new one instead.", "finished")
    again = w.status != "draft"
    _set(db, w, body)
    w.status, w.decided_at, w.decided_by_id, w.answer, w.impact = "draft", None, None, None, None
    note(db, who, f"Changed the plan {w.title}" + (". It needs a new yes" if again else ""))
    commit(db, "")
    return {"id": w.id}


def _mine(db: Session, wid: int) -> Work:
    """Locked, so two people can't decide at the same moment."""
    w = db.scalar(select(Work).where(Work.id == wid).with_for_update())
    if w is None:
        raise Problem(404, "That change was removed.", code="not_found")
    return w


def foresee(db: Session, ids: list[int]) -> dict:
    """What stops if these systems stop while the work is done."""
    doc = document(db)
    stopped = impact.spread(doc, ids)
    names = {s["id"]: s["name"] for s in doc["systems"]}
    sits = (FloorItem.kind == "desk", FloorItem.person_id.is_not(None), FloorItem.switch_id.in_(list(stopped)))
    return {
        **impact.effect(doc, stopped),
        "desks": db.scalar(select(func.count()).select_from(FloorItem).where(*sits)) or 0,
        "systems": [names[i] for i in stopped if i not in ids],
    }


@router.post("/work/{wid}/ask")
def ask(wid: int, who: Editor, db: DB) -> dict:
    w = _mine(db, wid)
    if w.status not in ("draft", "refused"):
        raise conflict("This was already sent for approval.", "asked")
    if w.ends_at <= datetime.now(UTC):
        raise conflict("Its time has passed. Pick a new time first.", "past")
    if not w.way_back:
        raise conflict("Write down the way back first: what you do if it goes wrong.", "no_way_back")
    w.status, w.answer, w.decided_at, w.decided_by_id = "asked", None, None, None
    w.impact = foresee(db, list(db.scalars(select(WorkSystem.system_id).where(WorkSystem.work_id == wid))))
    note(db, who, f"Asked for a yes on {w.title}")
    admins = db.scalars(select(User).where(User.role == "admin", User.is_active, User.id != who.id))
    helpdesk.mail(db, f"ask:{w.id}:{datetime.now(UTC).timestamp()}", list(admins), f"Your yes is needed: {w.title}",
                  f"{who.name} wants to do this on {w.starts_at:%b %d, %H:%M} UTC.\n\n{w.why or ''}\n\n{helpdesk.get_settings().base_url}/#/work/{w.id}")  # fmt: skip
    db.commit()
    return {"id": w.id}


@router.post("/work/{wid}/decide")
def decide(wid: int, body: Yes, who: Admin, db: DB) -> dict:
    w = _mine(db, wid)
    if w.status != "asked":
        raise conflict("Nobody is waiting for an answer on this one.", "not_asked")
    if w.owner_id == who.id:
        others = db.scalar(
            select(func.count()).select_from(User).where(User.role == "admin", User.is_active, User.id != who.id, User.password_hash.is_not(None))
        )
        if others:
            raise conflict("Someone else has to say yes to your own change.", "own")
    if not body.ok and not body.answer:
        raise field_error("answer", "Say why, so they can fix it.")
    w.status, w.answer, w.decided_by_id, w.decided_at = "approved" if body.ok else "refused", body.answer, who.id, datetime.now(UTC)
    note(db, who, f"Said {'yes' if body.ok else 'no'} to {w.title}")
    if w.ticket_id and (t := db.get(Ticket, w.ticket_id)):
        helpdesk.say(db, t, who, f"{'Approved' if body.ok else 'Refused'} the change: {w.title}")
    owner = db.get(User, w.owner_id) if w.owner_id else None
    if owner and owner.id != who.id:
        helpdesk.mail(
            db,
            f"decided:{w.id}:{w.decided_at.timestamp()}",
            [owner],
            f"{'Approved' if body.ok else 'Refused'}: {w.title}",
            f"{who.name}: {body.answer or 'Go ahead.'}",
        )
    db.commit()
    return {"id": w.id}


@router.post("/work/{wid}/finish")
def finish(wid: int, body: Went, who: Editor, db: DB) -> dict:
    w = _mine(db, wid)
    if w.status != "approved":
        raise conflict("Only approved work can be finished.", "not_approved")
    w.status, w.result = "done" if body.ok else "undone", body.result
    note(db, who, f"{'Finished' if body.ok else 'Took back'} the change {w.title}")
    if w.ticket_id and (t := db.get(Ticket, w.ticket_id)):
        helpdesk.say(db, t, who, f"{'Did' if body.ok else 'Tried and took back'} the change: {w.title}" + (f". {body.result}" if body.result else ""))
    db.commit()
    return {"id": w.id}


@router.delete("/work/{wid}", status_code=204)
def remove(wid: int, who: Editor, db: DB) -> Response:
    w = _mine(db, wid)
    if w.status in ("done", "undone"):
        raise conflict("Finished changes stay, so there is a record.", "finished")
    note(db, who, f"Removed the change {w.title}")
    db.delete(w)
    db.commit()
    return Response(status_code=204)
