"""Tickets for IT, the page for everyone else, and short guides."""

from datetime import UTC, datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Query, Request, Response
from pydantic import Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from homebase.api.common import In, Name, Text, commit, fetch, field_error
from homebase.api.floors import MAX_PICTURE, names_hidden, picture_kind
from homebase.auth import DB, Anyone, Editor, Viewer
from homebase.errors import Problem, conflict
from homebase.models import Floor, FloorItem, Guide, Incident, Org, Place, System, Ticket, TicketFile, TicketNote, User, Work
from homebase.services import helpdesk
from homebase.services.company import as_dict, note
from homebase.services.helpdesk import is_late, join, mail, say, set_status, tell_requester

router = APIRouter()
Priority = Literal["urgent", "normal", "low"]
Status = Literal["new", "doing", "waiting", "solved"]
Kind = Literal["problem", "request"]
FIELDS = [
    "id", "kind", "title", "status", "priority", "requester_id", "assignee_id", "system_id", "item_id", "parent_id", "due_at",
    "waiting_since", "solved_at", "outage", "back_at", "created_at", "updated_at",
]  # fmt: skip
REOPEN = timedelta(days=14)
MAX_FILES = 10


def look(db: Session, who: User) -> None:
    if names_hidden(db, who):
        raise Problem(403, "Names are hidden for your account, and tickets are full of them.", code="forbidden")


def _names(db: Session, ids: set[int | None]) -> dict[int, str]:
    return dict(db.execute(select(User.id, User.name).where(User.id.in_(ids - {None}))).tuples().all())


def _row(t: Ticket, names: dict[int, str], now: datetime) -> dict:
    return {
        **as_dict(t, FIELDS), "late": is_late(t, now), "touches": len(t.affected),
        "requester": names.get(t.requester_id or 0), "assignee": names.get(t.assignee_id or 0),
    }  # fmt: skip


@router.get("/tickets")
def tickets(
    who: Viewer,
    db: DB,
    show: Literal["open", "mine", "solved"] = "open",
    q: str = Query(default="", max_length=100),
    system_id: int | None = None,
    item_id: int | None = None,
    requester_id: int | None = None,
) -> dict:
    look(db, who)
    now = datetime.now(UTC)
    sel = select(Ticket)
    about = [Ticket.system_id == system_id] * (system_id is not None) + [Ticket.item_id == item_id] * (item_id is not None)
    about += [Ticket.requester_id == requester_id] * (requester_id is not None)
    if about:
        sel = sel.where(or_(*about))
    elif show == "solved":
        sel = sel.where(Ticket.status == "solved")
    else:
        sel = sel.where(Ticket.status != "solved")
        if show == "mine":
            sel = sel.where(Ticket.assignee_id == who.id)
    if q.strip():
        word = q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        people = select(User.id).where(User.name.ilike(f"%{word}%"))
        hit = [Ticket.title.ilike(f"%{word}%"), Ticket.body.ilike(f"%{word}%"), Ticket.requester_id.in_(people)]
        if q.strip().lstrip("#").isdigit() and len(q.strip()) < 10:
            hit.append(Ticket.id == int(q.strip().lstrip("#")))
        sel = sel.where(or_(*hit))
    order = Ticket.solved_at.desc() if show == "solved" else Ticket.id.desc()
    rows = list(db.scalars(sel.order_by(order).limit(500)))
    names = _names(db, {x for t in rows for x in (t.requester_id, t.assignee_id)})
    return {"tickets": [_row(t, names, now) for t in rows], "numbers": helpdesk.numbers(db, now)}


def _whole(db: Session, t: Ticket, private: bool) -> dict:
    now = datetime.now(UTC)
    q = select(TicketNote).where(TicketNote.ticket_id == t.id).order_by(TicketNote.at, TicketNote.id)
    if not private:
        q = q.where(TicketNote.kind != "private")
    kids = list(db.scalars(select(Ticket).where(Ticket.parent_id == t.id).order_by(Ticket.id))) if private else []
    names = _names(db, {t.requester_id, t.assignee_id, *(k.requester_id for k in kids)})
    out = {
        **_row(t, names, now),
        "body": t.body,
        "notes": [as_dict(n, ["id", "at", "who", "who_id", "kind", "body"]) for n in db.scalars(q)],
        "files": [as_dict(f, ["id", "at", "who"]) for f in db.scalars(select(TicketFile).where(TicketFile.ticket_id == t.id).order_by(TicketFile.id))],
    }
    if private:
        i = db.get(Incident, t.incident_id) if t.incident_id else None
        s = db.get(System, t.system_id) if t.system_id else None
        up = db.get(Ticket, t.parent_id) if t.parent_id else None
        out |= {
            "joined": [_row(k, names, now) for k in kids],
            "parent": {"id": up.id, "title": up.title, "status": up.status} if up else None,
            "affected": t.affected,
            "stopped": i.affected if i else None,
            "where": helpdesk.where_is(db, s) if s else None,
            "work": [as_dict(w, ["id", "title", "status", "starts_at"]) for w in db.scalars(select(Work).where(Work.ticket_id == t.id).order_by(Work.id))],
        }
    return out


@router.get("/tickets/{tid}")
def ticket(tid: int, who: Viewer, db: DB) -> dict:
    look(db, who)
    return _whole(db, fetch(db, Ticket, tid, "That ticket"), True)


class TicketIn(In):
    title: Name(200)
    body: Text(10_000) = None
    kind: Kind = "problem"
    priority: Priority = "normal"
    requester_id: int | None = None
    assignee_id: int | None = None
    system_id: int | None = None
    item_id: int | None = None


class TicketEdit(In):
    title: Name(200) | None = None
    kind: Kind | None = None
    status: Status | None = None
    priority: Priority | None = None
    requester_id: int | None = None
    assignee_id: int | None = None
    system_id: int | None = None
    item_id: int | None = None
    parent_id: int | None = None


def _known(db: Session, v: dict) -> None:
    for field, model, what in (
        ("requester_id", User, "Pick a person from the list."),
        ("system_id", System, "Pick a system from the list."),
        ("item_id", FloorItem, "Pick something from the floor plan."),
    ):
        if v.get(field) is not None and db.get(model, v[field]) is None:
            raise field_error(field, what)
    if v.get("assignee_id") is not None:
        u = db.get(User, v["assignee_id"])
        if u is None or not u.is_active or u.role not in ("editor", "admin"):
            raise field_error("assignee_id", "Pick someone from IT.")


def _desk_of(db: Session, uid: int | None) -> FloorItem | None:
    if uid is None:
        return None
    q = select(FloorItem).where(FloorItem.person_id == uid, FloorItem.kind.in_(("desk", "computer")))
    return db.scalar(q.order_by(FloorItem.floor_id.is_(None), FloorItem.id).limit(1))


def _new(db: Session, who: User, **v) -> Ticket:
    org = db.get(Org, 1)
    assert org
    if v.get("item_id") is None and v.get("system_id") is None and (d := _desk_of(db, v.get("requester_id"))):
        v["item_id"] = d.id  # most requests are about someone's own computer
    t = Ticket(**v)
    t.due_at = helpdesk.due(org, t, datetime.now(UTC))
    if t.assignee_id:
        t.status = "doing"
    db.add(t)
    db.flush()
    return t


@router.post("/tickets", status_code=201)
def add_ticket(body: TicketIn, who: Editor, db: DB) -> dict:
    v = body.model_dump()
    _known(db, v)
    t = _new(db, who, **v)
    say(db, t, who, "Wrote this ticket")
    tell_requester(db, t, f"new:{t.id}", "IT wrote this down for you and will get back to you.")
    commit(db, "")
    return {"id": t.id}


@router.patch("/tickets/{tid}")
def edit_ticket(tid: int, body: TicketEdit, who: Editor, db: DB) -> dict:
    t = fetch(db, Ticket, tid, "That ticket")
    v = {k: x for k, x in body.model_dump(exclude_unset=True).items() if x is not None or k not in ("title", "kind", "status", "priority")}
    _known(db, v)
    org = db.get(Org, 1)
    assert org
    now, status = datetime.now(UTC), v.pop("status", None)
    if "parent_id" in v:
        pid = v.pop("parent_id")
        if pid is None and t.parent_id:
            t.parent_id = None
            say(db, t, who, "Taken apart from the other ticket")
        elif pid is not None and pid != t.parent_id:
            up = db.get(Ticket, pid)
            if up is None or up.id == t.id or up.parent_id:
                raise field_error("parent_id", "Pick another open ticket.")
            for k in db.scalars(select(Ticket).where(Ticket.parent_id == t.id)):  # one level is enough for anyone
                k.parent_id = up.id
            join(db, t, up, who)
            if up.status == "solved":
                status = "solved"
    if v.get("priority", t.priority) != t.priority:
        t.priority = v["priority"]
        if t.status != "solved":
            t.due_at = helpdesk.due(org, t, t.created_at)
        say(db, t, who, {"urgent": "Made it urgent", "normal": "Set to normal", "low": "Set to can wait"}[t.priority])
    if "assignee_id" in v and v["assignee_id"] != t.assignee_id:
        t.assignee_id = v["assignee_id"]
        u = db.get(User, t.assignee_id) if t.assignee_id else None
        say(db, t, who, "Took it" if u and u.id == who.id else f"Gave it to {u.name}" if u else "Put it back for anyone")
        if u and u.id != who.id:
            mail(
                db,
                f"yours:{t.id}:{now.timestamp()}",
                [u],
                f"Ticket {t.id} is yours: {t.title}",
                f"{who.name} gave it to you.\n\n{helpdesk.link(t)}",
            )
        if u and t.status == "new" and status is None:
            t.status = "doing"
    for k in ("title", "kind", "requester_id", "system_id", "item_id"):
        if k in v and getattr(t, k) != v[k]:
            setattr(t, k, v[k])
            say(
                db,
                t,
                who,
                {"title": "Changed the title", "kind": "Changed what kind it is", "requester_id": "Changed who asked"}.get(k, "Changed what it is about"),
            )
    if status:
        set_status(db, org, t, status, who, now)
    db.commit()
    return {"id": t.id}


class NoteIn(In):
    body: Name(10_000) | None = None
    text: str = Field(default="", max_length=10_000)
    private: bool = False
    status: Status | None = None


def _words(b: NoteIn) -> str:
    words = (b.text or b.body or "").strip().replace("\x00", "")
    if not words:
        raise field_error("text", "Write something first.")
    return words


@router.post("/tickets/{tid}/notes", status_code=201)
def add_note(tid: int, body: NoteIn, who: Editor, db: DB) -> dict:
    t = fetch(db, Ticket, tid, "That ticket")
    words, org = _words(body), db.get(Org, 1)
    assert org
    n = say(db, t, who, words, "private" if body.private else "reply")
    db.flush()
    if not body.private:
        if t.assignee_id is None:
            t.assignee_id = who.id
        for x in [t, *db.scalars(select(Ticket).where(Ticket.parent_id == t.id, Ticket.status != "solved"))]:
            if x is not t:  # people with the same trouble hear it too
                say(db, x, who, words, "reply")
            if body.status != "solved":
                tell_requester(db, x, f"note:{n.id}:{x.id}", f"{who.name} wrote:\n\n{words}")
        if t.status == "new" and body.status is None:
            set_status(db, org, t, "doing", who)
    t.updated_at = datetime.now(UTC)
    if body.status:
        set_status(db, org, t, body.status, who)
    db.commit()
    return {"id": n.id}


# ---- pictures


async def _picture(db: Session, request: Request, t: Ticket, who: User) -> dict:
    if (db.scalar(select(func.count()).select_from(TicketFile).where(TicketFile.ticket_id == t.id)) or 0) >= MAX_FILES:
        raise conflict(f"One ticket holds up to {MAX_FILES} pictures.", "full")
    data = bytearray()
    async for part in request.stream():
        data += part
        if len(data) > MAX_PICTURE:
            raise Problem(413, "That picture is too big. Use one under 6 MB.", code="too_big")
    kind = picture_kind(bytes(data[:16]))
    if kind is None:
        raise Problem(422, "Use a PNG, JPG or WebP picture.", code="validation")
    f = TicketFile(ticket_id=t.id, who=who.name, kind=kind, data=bytes(data))
    db.add(f)
    db.commit()
    return {"id": f.id}


def _own(db: Session, who: User, tid: int) -> Ticket:
    t = fetch(db, Ticket, tid, "That request")
    if t.requester_id != who.id:
        raise Problem(404, "That request wasn't found.", code="not_found")
    return t


@router.post("/tickets/{tid}/files", status_code=201)
async def add_file(tid: int, request: Request, who: Anyone, db: DB) -> dict:
    t = fetch(db, Ticket, tid, "That ticket") if who.role in ("editor", "admin") else _own(db, who, tid)
    return await _picture(db, request, t, who)


@router.get("/files/{fid}")
def file(fid: int, who: Anyone, db: DB) -> Response:
    f = fetch(db, TicketFile, fid, "That picture")
    t = db.get(Ticket, f.ticket_id)
    if (t is None or t.requester_id != who.id) and (who.role == "staff" or names_hidden(db, who)):
        raise Problem(404, "That picture wasn't found.", code="not_found")
    return Response(f.data, media_type=f.kind)


# ---- the page for everyone


def _outages(db: Session, who: User) -> list[Ticket]:
    q = select(Ticket).where(Ticket.outage, Ticket.status != "solved", Ticket.back_at.is_(None)).order_by(Ticket.id.desc())
    return [t for t in db.scalars(q) if who.id in t.affected]


def _plain(db: Session, t: Ticket) -> str:
    """What stopped, in the words people use for it, not the name of a machine."""
    i = db.get(Incident, t.incident_id) if t.incident_id else None
    a = (i.affected if i else None) or {}
    if a.get("desks"):
        return "The network is down"
    uses = a.get("uses") or []
    if uses:
        return f"{' and '.join([', '.join(uses[:-1]), uses[-1]] if len(uses) > 1 else uses)} may not work"
    return "Something you use may not work"


@router.get("/my")
def my_page(who: Anyone, db: DB) -> dict:
    now = datetime.now(UTC)
    mine = list(db.scalars(select(Ticket).where(Ticket.requester_id == who.id).order_by(Ticket.id.desc()).limit(100)))
    names = _names(db, {t.assignee_id for t in mine})
    joined = {t.parent_id for t in mine if t.status != "solved"}
    d = _desk_of(db, who.id)
    f = db.get(Floor, d.floor_id) if d and d.floor_id else None
    p = db.get(Place, f.place_id) if f else None
    return {
        "known": [
            {"id": t.id, "say": _plain(db, t), "since": t.created_at, "working": t.assignee_id is not None, "joined": t.id in joined} for t in _outages(db, who)
        ],
        "tickets": [_row(t, names, now) for t in mine],
        "desk": {
            **as_dict(d, ["label", "device", "maker", "model", "warranty_until"]),
            "where": f"{f.name}, {p.name}" if f and p else None,
            "kind": d.kind,
        }
        if d
        else None,
        "guides": [as_dict(g, ["id", "title", "body"]) for g in db.scalars(select(Guide).where(Guide.staff).order_by(Guide.title))],
    }


class AskIn(In):
    title: Name(200)
    body: Text(10_000) = None
    kind: Kind = "problem"
    same_as: int | None = None  # the outage they already know about


@router.post("/my/tickets", status_code=201)
def ask(body: AskIn, who: Anyone, db: DB) -> dict:
    lately = db.scalar(
        select(func.count()).select_from(Ticket).where(Ticket.requester_id == who.id, Ticket.created_at > datetime.now(UTC) - timedelta(hours=1))
    )
    if (lately or 0) >= 20:
        raise Problem(429, "That's a lot of requests in one hour. Add to one you already sent.", code="rate_limited")
    up = None
    if body.same_as is not None:
        up = next((t for t in _outages(db, who) if t.id == body.same_as), None)
        if up is None:
            raise conflict("That was solved in the meantime. Send it again if you still have trouble.", "gone")
        if db.scalar(select(Ticket.id).where(Ticket.parent_id == up.id, Ticket.requester_id == who.id, Ticket.status != "solved")):
            raise conflict("You already told us about this one.", "joined")
    t = _new(db, who, title=body.title, body=body.body, kind=body.kind, requester_id=who.id)
    say(db, t, who, "Sent this in")
    if up:
        join(db, t, up, None)
        t.priority = up.priority
    else:
        it = db.scalars(select(User).where(User.role.in_(("editor", "admin")), User.alerts, User.is_active, User.id != who.id))
        mail(
            db,
            f"asked:{t.id}",
            list(it),
            f"New ticket {t.id}: {t.title}",
            f"{who.name} wrote:\n\n{t.body or t.title}\n\n{helpdesk.link(t)}",
        )
    db.commit()
    return {"id": t.id}


@router.get("/my/tickets/{tid}")
def my_ticket(tid: int, who: Anyone, db: DB) -> dict:
    return _whole(db, _own(db, who, tid), False)


class AnswerIn(In):
    text: str = Field(default="", max_length=10_000)
    fixed: bool = False


@router.post("/my/tickets/{tid}/notes", status_code=201)
def answer(tid: int, body: AnswerIn, who: Anyone, db: DB) -> dict:
    t, org, now = _own(db, who, tid), db.get(Org, 1), datetime.now(UTC)
    assert org
    if body.fixed:
        if t.status != "solved":
            set_status(db, org, t, "solved", who, now)
        db.commit()
        return {"id": t.id}
    words = _words(NoteIn(text=body.text))
    if t.status == "solved" and t.solved_at and now - t.solved_at > REOPEN:
        raise conflict("This was solved a while ago. Send a new request so nobody misses it.", "old")
    n = say(db, t, who, words, "reply")
    db.flush()
    if t.status in ("solved", "waiting"):
        if t.status == "solved":
            t.parent_id = None  # their trouble isn't the one that was solved
        set_status(db, org, t, "doing" if t.assignee_id else "new", who, now)
    t.updated_at = now
    if t.assignee_id and (u := db.get(User, t.assignee_id)):
        mail(db, f"note:{n.id}:{t.id}", [u], f"Ticket {t.id}: {t.title}", f"{who.name} wrote:\n\n{words}\n\n{helpdesk.link(t)}")
    db.commit()
    return {"id": n.id}


# ---- guides


class GuideIn(In):
    title: Name(160)
    body: str = Field(min_length=1, max_length=20_000)
    staff: bool = True


TAKEN = "There is already a guide with that title."


@router.get("/guides")
def guides(_: Viewer, db: DB) -> list[dict]:
    return [as_dict(g, ["id", "title", "body", "staff", "updated_by", "updated_at"]) for g in db.scalars(select(Guide).order_by(Guide.title))]


@router.post("/guides", status_code=201)
def add_guide(body: GuideIn, who: Editor, db: DB) -> dict:
    g = Guide(**body.model_dump(), updated_by=who.name)
    db.add(g)
    note(db, who, f"Wrote the guide {g.title}")
    commit(db, TAKEN)
    return {"id": g.id}


@router.put("/guides/{gid}")
def edit_guide(gid: int, body: GuideIn, who: Editor, db: DB) -> dict:
    g = fetch(db, Guide, gid, "That guide")
    g.title, g.body, g.staff, g.updated_by = body.title, body.body, body.staff, who.name
    note(db, who, f"Changed the guide {g.title}")
    commit(db, TAKEN)
    return {"id": g.id}


@router.delete("/guides/{gid}", status_code=204)
def remove_guide(gid: int, who: Editor, db: DB) -> Response:
    g = fetch(db, Guide, gid, "That guide")
    note(db, who, f"Removed the guide {g.title}")
    db.delete(g)
    db.commit()
    return Response(status_code=204)
