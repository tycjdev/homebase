"""People, the computers they carry, and licences."""

from datetime import date

from fastapi import APIRouter, Response
from pydantic import Field
from sqlalchemy import delete, func, select, text, update

from homebase.api.common import Email, In, Name, Text, commit, fetch, field_error
from homebase.api.floors import _known, _place, _values, names_hidden
from homebase.auth import DB, Editor, Viewer
from homebase.errors import Problem, conflict
from homebase.models import Floor, FloorItem, Licence, LicenceSeat, Place, Supplier, Ticket, User, UserSession
from homebase.services.company import apply, as_dict, note, touch

router = APIRouter()
PERSON = ["id", "name", "email", "team", "phone", "place_id", "role", "is_active"]
GEAR = ["device", "maker", "model", "serial", "os", "ip", "warranty_until", "supplier_id"]


@router.get("/people")
def people(who: Viewer, db: DB) -> list[dict]:
    if names_hidden(db, who):
        return []
    return [{**as_dict(u, PERSON), "can_sign_in": bool(u.password_hash and u.is_active)} for u in db.scalars(select(User).order_by(User.name, User.id))]


class PersonIn(In):
    name: Name(120)
    email: Email | None = None
    team: Text(60) = None
    phone: Text(40) = None
    place_id: int | None = None


class PersonEdit(In):
    name: Name(120) | None = None
    team: Text(60) = None
    phone: Text(40) = None
    place_id: int | None = None


def _at(db: DB, pid: int | None) -> None:
    if pid is not None and db.get(Place, pid) is None:
        raise field_error("place_id", "Pick a place from the list.")


@router.post("/people", status_code=201)
def add_person(body: PersonIn, who: Editor, db: DB) -> dict:
    _at(db, body.place_id)
    u = User(**body.model_dump(), role="staff")
    db.add(u)
    note(db, who, f"Added {u.name} to the list of people")
    touch(db)
    commit(db, "Someone already uses that email address.")
    return {"id": u.id}


@router.patch("/people/{uid}")
def edit_person(uid: int, body: PersonEdit, who: Editor, db: DB) -> dict:
    u = fetch(db, User, uid, "That person")
    v = {k: x for k, x in body.model_dump(exclude_unset=True).items() if x is not None or k != "name"}
    _at(db, v.get("place_id"))
    if apply(u, v):
        if "team" in v:
            db.execute(update(FloorItem).where(FloorItem.person_id == uid, FloorItem.kind == "desk").values(team=u.team))
        note(db, who, f"Changed the details of {u.name}")
        touch(db)
    db.commit()
    return {"id": u.id}


@router.post("/people/{uid}/left")
def person_left(uid: int, who: Editor, db: DB) -> dict:
    """Someone leaves the company: their desk, licences and sign-in come free in one go."""
    db.execute(text("select pg_advisory_xact_lock(7204512)"))
    u = fetch(db, User, uid, "That person")
    if u.role != "staff" and who.role != "admin":
        raise Problem(403, "Only an admin can do this for someone from IT.", code="forbidden")
    if u.id == who.id:
        raise conflict("Someone else has to do this for you.", "self")
    if u.role == "admin" and not db.scalar(select(User.id).where(User.role == "admin", User.is_active, User.id != uid).limit(1)):
        raise conflict("Someone has to stay an admin. Make another person an admin first.", "last_admin")
    desks = list(db.scalars(select(FloorItem).where(FloorItem.person_id == uid)))
    freed = {
        "desks": [i.label for i in desks if i.kind == "desk"],
        "computers": [i.device or i.label for i in desks if i.device or i.kind == "computer"],
    }
    for i in desks:
        i.person_id = None
    seats = db.execute(delete(LicenceSeat).where(LicenceSeat.user_id == uid).returning(LicenceSeat.licence_id)).all()
    db.execute(delete(UserSession).where(UserSession.user_id == uid))
    db.execute(update(Ticket).where(Ticket.assignee_id == uid, Ticket.status != "solved").values(assignee_id=None))
    u.is_active, u.alerts, u.password_hash = False, False, None
    note(db, who, f"{u.name} left the company")
    touch(db)
    db.commit()
    return {**freed, "licences": len(seats)}


@router.post("/people/{uid}/back")
def person_back(uid: int, who: Editor, db: DB) -> dict:
    u = fetch(db, User, uid, "That person")
    if not u.is_active:
        u.is_active = True
        note(db, who, f"{u.name} is back")
        touch(db)
    db.commit()
    return {"id": u.id}


# ---- computers that stand on no desk: laptops people carry, and spares


class GearIn(In):
    label: Name(60)
    person: Text(120) = None
    device: Text(80) = None
    maker: Text(80) = None
    model: Text(120) = None
    serial: Text(80) = None
    os: Text(80) = None
    ip: Text(80) = None
    warranty_until: date | None = None
    supplier_id: int | None = None
    notes: Text(4000) = None


@router.post("/computers", status_code=201)
def add_computer(body: GearIn, who: Editor, db: DB) -> dict:
    v = _values(db, [body.model_dump()])[0]
    i = FloorItem(kind="computer", floor_id=None, x=0, y=0, **v)
    _known(db, [i])
    db.add(i)
    note(db, who, f"Added the computer {i.label}")
    touch(db)
    commit(db, "")
    return {"id": i.id}


def _loose(db: DB, cid: int) -> FloorItem:
    i = fetch(db, FloorItem, cid, "That computer")
    if i.kind != "computer":
        raise conflict("That one stands on a desk. Change it on the floor plan.", "on_a_desk")
    return i


@router.put("/computers/{cid}")
def edit_computer(cid: int, body: GearIn, who: Editor, db: DB) -> dict:
    i = _loose(db, cid)
    changed = apply(i, _values(db, [body.model_dump()])[0])
    if "ip" in changed:
        i.looked_at = i.seen_at = None
    _known(db, [i])
    if changed:
        note(db, who, f"Changed the computer {i.label}")
        touch(db)
    db.commit()
    return {"id": i.id}


@router.delete("/computers/{cid}", status_code=204)
def remove_computer(cid: int, who: Editor, db: DB) -> Response:
    i = _loose(db, cid)
    note(db, who, f"Removed the computer {i.label}")
    db.delete(i)
    touch(db)
    db.commit()
    return Response(status_code=204)


class Desk(In):
    desk_id: int


def _desk(db: DB, iid: int) -> tuple[FloorItem, str]:
    d = fetch(db, FloorItem, iid, "That desk")
    f = db.get(Floor, d.floor_id) if d.floor_id else None
    if d.kind != "desk" or f is None:
        raise conflict("Pick a desk.", "not_a_desk")
    return d, f"{d.label} on {_place(db, f)}"


@router.post("/computers/{cid}/desk")
def to_desk(cid: int, body: Desk, who: Editor, db: DB) -> dict:
    """Puts a spare on a desk. The computer that stood there becomes the spare."""
    i, (d, where) = _loose(db, cid), _desk(db, body.desk_id)
    had = {k: getattr(d, k) for k in GEAR}
    for k in GEAR:
        setattr(d, k, getattr(i, k))
    d.device = d.device or i.label
    d.looked_at = d.seen_at = None
    note(db, who, f"Put {d.device} on desk {where}")
    if i.person_id and d.person_id is None:
        d.person_id = i.person_id
    old = None
    if had["device"]:
        old = i.label = had["device"][:60]
        for k in GEAR:
            setattr(i, k, had[k])
        i.person_id = i.looked_at = i.seen_at = None
    else:
        db.execute(update(Ticket).where(Ticket.item_id == i.id).values(item_id=d.id))
        db.delete(i)
    touch(db)
    db.commit()
    return {"id": d.id, "spare": old}


@router.post("/desks/{iid}/unplug", status_code=201)
def off_desk(iid: int, who: Editor, db: DB) -> dict:
    """Takes the computer off a desk and keeps it as a spare."""
    d, where = _desk(db, iid)
    if not d.device:
        raise conflict("There is no computer on that desk.", "nothing")
    i = FloorItem(kind="computer", floor_id=None, x=0, y=0, label=d.device[:60], **{k: getattr(d, k) for k in GEAR})
    for k in GEAR:
        setattr(d, k, None)
    d.looked_at = d.seen_at = None
    db.add(i)
    note(db, who, f"Took {i.device} off desk {where}")
    touch(db)
    db.commit()
    return {"id": i.id}


# ---- licences


class LicenceIn(In):
    name: Name(120)
    supplier_id: int | None = None
    seats: int = Field(ge=0, le=1_000_000)
    monthly_cost: float | None = Field(default=None, ge=0, le=1e9, allow_inf_nan=False)
    renews_on: date | None = None
    notes: Text(4000) = None
    people: list[int] = Field(default_factory=list, max_length=10_000)


TAKEN = "There is already a licence with that name."


@router.get("/licences")
def licences(who: Viewer, db: DB) -> list[dict]:
    has: dict[int, list[int]] = {}
    for s in db.scalars(select(LicenceSeat).order_by(LicenceSeat.user_id)):
        has.setdefault(s.licence_id, []).append(s.user_id)
    hidden = names_hidden(db, who)
    fields = ["id", "name", "supplier_id", "seats", "monthly_cost", "renews_on", "notes"]
    rows = db.scalars(select(Licence).order_by(func.lower(Licence.name)))
    return [{**as_dict(x, fields), "used": len(has.get(x.id, [])), "people": [] if hidden else has.get(x.id, [])} for x in rows]


def _fill(db: DB, x: Licence, body: LicenceIn) -> None:
    ids = set(body.people)
    if body.supplier_id is not None and db.get(Supplier, body.supplier_id) is None:
        raise field_error("supplier_id", "Pick a supplier from the list.")
    if len(ids) > body.seats:
        raise field_error("people", f"That is {len(ids)} people for {body.seats} seats.")
    if len(set(db.scalars(select(User.id).where(User.id.in_(ids), User.is_active)))) != len(ids):
        raise field_error("people", "Someone on this list isn't here anymore.")
    apply(x, body.model_dump(exclude={"people"}))
    db.add(x)
    commit_ids(db, x, ids)


def commit_ids(db: DB, x: Licence, ids: set[int]) -> None:
    try:
        db.flush()
    except Exception as exc:
        db.rollback()
        if getattr(getattr(exc, "orig", None), "sqlstate", "") == "23505":
            raise conflict(TAKEN, "taken") from None
        raise
    db.execute(delete(LicenceSeat).where(LicenceSeat.licence_id == x.id))
    db.add_all(LicenceSeat(licence_id=x.id, user_id=i) for i in ids)


@router.post("/licences", status_code=201)
def add_licence(body: LicenceIn, who: Editor, db: DB) -> dict:
    x = Licence()
    _fill(db, x, body)
    note(db, who, f"Added the licence {x.name}")
    commit(db, TAKEN)
    return {"id": x.id}


@router.put("/licences/{lid}")
def edit_licence(lid: int, body: LicenceIn, who: Editor, db: DB) -> dict:
    x = fetch(db, Licence, lid, "That licence")
    _fill(db, x, body)
    note(db, who, f"Changed the licence {x.name}")
    commit(db, TAKEN)
    return {"id": x.id}


@router.delete("/licences/{lid}", status_code=204)
def remove_licence(lid: int, who: Editor, db: DB) -> Response:
    x = fetch(db, Licence, lid, "That licence")
    note(db, who, f"Removed the licence {x.name}")
    db.delete(x)
    db.commit()
    return Response(status_code=204)
