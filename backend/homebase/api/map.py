"""The map: places, systems, what needs what, who uses what, and suppliers."""

from datetime import UTC, date, datetime
from typing import Literal

from fastapi import APIRouter, Response
from pydantic import Field, field_validator
from sqlalchemy import delete, func, select

from homebase.api import agents
from homebase.api.common import In, Name, Text, commit, fetch, field_error
from homebase.api.floors import names_hidden
from homebase.auth import DB, Editor, Viewer
from homebase.errors import Problem, conflict
from homebase.models import (
    AzureVm,
    Checker,
    Floor,
    Group,
    Need,
    Org,
    Place,
    Supplier,
    System,
    Use,
    UseGroup,
    UseNeed,
)
from homebase.services import checks, desks, helpdesk
from homebase.services.company import apply, document, note, touch

router = APIRouter()
Kind = Literal["server", "vm", "database", "storage", "network", "firewall", "computer", "service", "other"]
PlaceKind = Literal["office", "branch", "cloud", "outside", "other"]
MAX_SYSTEMS = 2000


@router.get("/map")
def whole_map(_: Viewer, db: DB) -> dict:
    org = db.get(Org, 1)
    assert org
    azure = {
        v.system_id: {
            "power": v.power, "size": v.size, "region": v.region, "public_ip": v.public_ip, "gone": v.gone_at is not None,
            "cost_month": v.cost_month, "cost_last": v.cost_last, "currency": v.cost_currency,
        }
        for v in db.scalars(select(AzureVm).where(AzureVm.system_id.is_not(None)))
    }  # fmt: skip
    return {"company": org.name, "currency": org.currency, "revision": org.revision, "azure": azure, **document(db)}


@router.get("/status")
def status(who: Viewer, db: DB) -> dict:
    """Asked for every few seconds, so it stays small."""
    org, row = db.get(Org, 1), db.get(Checker, 1)
    now = datetime.now(UTC)
    last = row.last_pass_at if row else None
    waiting = db.scalar(select(func.count()).select_from(AzureVm).where(AzureVm.system_id.is_(None), ~AzureVm.hidden, AzureVm.gone_at.is_(None)))
    return {
        "now": now,
        "revision": org.revision if org else 0,
        "systems": {str(k): v for k, v in checks.system_states(db).items()},
        "desks": {str(k): v for k, v in desks.states(db).items()},
        "checker": {
            "last_pass_at": last,
            "stale": last is None or (now - last).total_seconds() > checks.STALE_SECONDS,
            "blind": bool(row and row.blind),
        },
        "azure": {
            "vms_at": row.azure_vms_at if row else None,
            "costs_at": row.azure_costs_at if row else None,
            "error": row.azure_error if row else None,
            "waiting": waiting,
        },
        "tickets": [] if names_hidden(db, who) else helpdesk.open_work(db, now),
        "agents": [] if names_hidden(db, who) else agents.summary(db),
    }


# ---- places


class PlaceIn(In):
    name: Name(60)
    kind: PlaceKind = "office"


@router.post("/places", status_code=201)
def add_place(body: PlaceIn, who: Editor, db: DB) -> dict:
    p = Place(**body.model_dump())
    db.add(p)
    note(db, who, f"Added the place {p.name}")
    touch(db)
    commit(db, "There is already a place with that name.")
    return {"id": p.id}


@router.patch("/places/{pid}")
def edit_place(pid: int, body: PlaceIn, who: Editor, db: DB) -> dict:
    p = fetch(db, Place, pid, "That place")
    if changed := apply(p, body.model_dump(exclude_unset=True)):
        note(db, who, f"Changed the place {p.name}", None, changed)
        touch(db)
    commit(db, "There is already a place with that name.")
    return {"id": p.id}


@router.delete("/places/{pid}", status_code=204)
def remove_place(pid: int, who: Editor, db: DB) -> Response:
    p = fetch(db, Place, pid, "That place")
    n = db.scalar(select(func.count()).select_from(System).where(System.place_id == pid)) or 0
    g = db.scalar(select(func.count()).select_from(Group).where(Group.place_id == pid)) or 0
    f = db.scalar(select(func.count()).select_from(Floor).where(Floor.place_id == pid)) or 0
    if n or g or f:
        what = [
            f"{n} system{'s' * (n != 1)}" if n else "",
            f"{g} group{'s' * (g != 1)} of people" if g else "",
            "a floor plan" if f else "",
        ]
        raise conflict(f"{p.name} still has {' and '.join(w for w in what if w)}. Move or remove them first.", "not_empty")
    db.delete(p)
    note(db, who, f"Removed the place {p.name}")
    touch(db)
    commit(db, "")
    return Response(status_code=204)


class Spot(In):
    id: int
    x: float = Field(ge=-2000, le=2000, allow_inf_nan=False)
    y: float = Field(ge=-2000, le=2000, allow_inf_nan=False)


class SpotsIn(In):
    places: list[Spot] = Field(max_length=500)


@router.put("/layout", status_code=204)
def move_places(body: SpotsIn, who: Editor, db: DB) -> Response:
    """Where places stand. An empty list lets the map arrange itself again."""
    spots = {s.id: s for s in body.places}
    for p in db.scalars(select(Place)):
        s = spots.get(p.id)
        if s:
            p.x, p.y = s.x, s.y
        elif not spots:
            p.x = p.y = None
    if not spots:
        for s_ in db.scalars(select(System)):
            s_.col = s_.row = None
        note(db, who, "Let the map arrange itself")
    touch(db)
    db.commit()
    return Response(status_code=204)


# ---- systems


class SystemEdit(In):
    name: Name(80) | None = None
    kind: Kind | None = None
    place_id: int | None = None
    ip: Text(80) = None
    os: Text(80) = None
    cores: int | None = Field(default=None, ge=1, le=4096)
    ram_gb: float | None = Field(default=None, gt=0, le=1e6, allow_inf_nan=False)
    disk_gb: float | None = Field(default=None, gt=0, le=1e8, allow_inf_nan=False)
    disk_used_gb: float | None = Field(default=None, ge=0, le=1e8, allow_inf_nan=False)
    maker: Text(80) = None
    model: Text(120) = None
    serial: Text(80) = None
    supplier_id: int | None = None
    support_phone: Text(40) = None
    support_until: date | None = None
    owner: Text(80) = None
    location: Text(120) = None
    monthly_cost: float | None = Field(default=None, ge=0, le=1e9, allow_inf_nan=False)
    notes: Text(4000) = None

    @field_validator("support_until")
    @classmethod
    def _year(cls, v: date | None) -> date | None:
        if v and not 1990 <= v.year <= 2200:
            raise ValueError("Check the year")
        return v


class SystemIn(SystemEdit):
    name: Name(80)
    kind: Kind = "server"
    place_id: int


def _sane(db: DB, s: System) -> None:
    if db.get(Place, s.place_id) is None:
        raise field_error("place_id", "Pick a place from the list.")
    if s.supplier_id is not None and db.get(Supplier, s.supplier_id) is None:
        raise field_error("supplier_id", "Pick a supplier from the list.")
    if s.disk_used_gb is not None and s.disk_used_gb > (s.disk_gb or 0):
        raise field_error("disk_used_gb", "This is more than the size of the disk.")


@router.post("/systems", status_code=201)
def add_system(body: SystemIn, who: Editor, db: DB) -> dict:
    if (db.scalar(select(func.count()).select_from(System)) or 0) >= MAX_SYSTEMS:
        raise conflict(f"One map holds up to {MAX_SYSTEMS} systems.", "full")
    s = System(**body.model_dump(), confirmed_at=datetime.now(UTC))
    _sane(db, s)
    db.add(s)
    commit_flush(db)
    note(db, who, f"Added {s.name}", s.id)
    touch(db)
    commit(db, TAKEN)
    return {"id": s.id}


TAKEN = "That place already has a system with this name."


def commit_flush(db: DB) -> None:
    from sqlalchemy.exc import IntegrityError

    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise Problem(409, TAKEN, code="taken", errors=[{"field": "name", "message": TAKEN}]) from None


@router.patch("/systems/{sid}")
def edit_system(sid: int, body: SystemEdit, who: Editor, db: DB) -> dict:
    s = fetch(db, System, sid, "That system")
    values = body.model_dump(exclude_unset=True)
    for k in ("name", "kind", "place_id"):
        if k in values and values[k] is None:
            del values[k]
    changed = apply(s, values)
    if "place_id" in changed:
        s.col = s.row = None
    _sane(db, s)
    s.confirmed_at = datetime.now(UTC)
    commit_flush(db)
    if changed:
        note(db, who, f"Changed {s.name}", s.id, changed)
    touch(db)
    commit(db, TAKEN)
    return {"id": s.id, "changed": sorted(changed)}


@router.post("/systems/{sid}/confirm", status_code=204)
def confirm(sid: int, who: Editor, db: DB) -> Response:
    """Someone looked and says the details are still right."""
    s = fetch(db, System, sid, "That system")
    s.confirmed_at = datetime.now(UTC)
    note(db, who, f"Confirmed the details of {s.name}", s.id)
    touch(db)
    db.commit()
    return Response(status_code=204)


@router.delete("/systems/{sid}", status_code=204)
def remove_system(sid: int, who: Editor, db: DB) -> Response:
    s = fetch(db, System, sid, "That system")
    for ug in db.scalars(select(UseGroup)):
        if sid in ug.path:
            ug.path = [i for i in ug.path if i != sid]
    # A need left alone in its pair is an ordinary need again.
    mates = db.execute(select(Need.system_id, Need.either).where(Need.needs_id == sid, Need.either.is_not(None))).all()
    db.delete(s)
    db.flush()
    for owner, either in mates:
        left = list(db.scalars(select(Need).where(Need.system_id == owner, Need.either == either)))
        if len(left) == 1:
            left[0].either = None
    note(db, who, f"Removed {s.name}", sid)
    touch(db)
    db.commit()
    return Response(status_code=204)


class MoveIn(In):
    place_id: int
    col: int = Field(ge=0, le=60)
    row: int = Field(ge=0, le=60)
    # Where every other system in that place stands now, so moving one doesn't shuffle the rest.
    others: dict[int, tuple[int, int]] = Field(default_factory=dict, max_length=MAX_SYSTEMS)


@router.put("/systems/{sid}/spot", status_code=204)
def move_system(sid: int, body: MoveIn, who: Editor, db: DB) -> Response:
    s = fetch(db, System, sid, "That system")
    place = db.get(Place, body.place_id)
    if place is None:
        raise field_error("place_id", "That place is gone.")
    for o in db.scalars(select(System).where(System.place_id == body.place_id, System.id != sid)):
        spot = body.others.get(o.id)
        if spot and 0 <= spot[0] <= 60 and 0 <= spot[1] <= 60:
            o.col, o.row = spot
    if s.place_id != body.place_id:
        note(db, who, f"Moved {s.name} to {place.name}", s.id)
        s.place_id = body.place_id
    s.col, s.row = body.col, body.row
    commit_flush(db)
    touch(db)
    commit(db, TAKEN)
    return Response(status_code=204)


class NeedItem(In):
    needs_id: int
    either: int | None = Field(default=None, ge=1, le=1000)


class NeedsIn(In):
    needs: list[NeedItem] = Field(max_length=500)


@router.put("/systems/{sid}/needs", status_code=204)
def set_needs(sid: int, body: NeedsIn, who: Editor, db: DB) -> Response:
    s = fetch(db, System, sid, "That system")
    want = {n.needs_id: n.either for n in body.needs}
    if sid in want:
        raise field_error("needs", "A system can't need itself.")
    names = {i: n for i, n in db.execute(select(System.id, System.name).where(System.id.in_(want)))}
    if len(names) != len(want):
        raise field_error("needs", "One of those systems was removed. Reload and try again.")
    have = {n.needs_id: n for n in db.scalars(select(Need).where(Need.system_id == sid))}
    gone = [db.get(System, i) for i in have if i not in want]
    added = [names[i] for i in want if i not in have]
    for i, n in have.items():
        if i in want:
            n.either = want[i]
        else:
            db.delete(n)
    for i, e in want.items():
        if i not in have:
            db.add(Need(system_id=sid, needs_id=i, either=e))
    fields = {}
    if added:
        fields["now needs"] = [None, ", ".join(added)]
    if gone:
        fields["no longer needs"] = [", ".join(g.name for g in gone if g), None]
    note(db, who, f"Changed what {s.name} needs", sid, fields)
    s.confirmed_at = datetime.now(UTC)
    touch(db)
    commit(db, "")
    return Response(status_code=204)


# ---- groups of people and the things they use


class GroupIn(In):
    name: Name(80)
    people: int = Field(ge=1, le=1_000_000)
    place_id: int


@router.post("/groups", status_code=201)
def add_group(body: GroupIn, who: Editor, db: DB) -> dict:
    if db.get(Place, body.place_id) is None:
        raise field_error("place_id", "Pick a place from the list.")
    g = Group(**body.model_dump())
    db.add(g)
    note(db, who, f"Added the group {g.name}")
    touch(db)
    commit(db, "There is already a group with that name.")
    return {"id": g.id}


@router.patch("/groups/{gid}")
def edit_group(gid: int, body: GroupIn, who: Editor, db: DB) -> dict:
    g = fetch(db, Group, gid, "That group")
    if db.get(Place, body.place_id) is None:
        raise field_error("place_id", "Pick a place from the list.")
    if changed := apply(g, body.model_dump()):
        note(db, who, f"Changed the group {g.name}", None, changed)
        touch(db)
    commit(db, "There is already a group with that name.")
    return {"id": g.id}


@router.delete("/groups/{gid}", status_code=204)
def remove_group(gid: int, who: Editor, db: DB) -> Response:
    g = fetch(db, Group, gid, "That group")
    db.delete(g)
    note(db, who, f"Removed the group {g.name}")
    touch(db)
    db.commit()
    return Response(status_code=204)


class UsePeople(In):
    group_id: int
    path: list[int] = Field(default_factory=list, max_length=50)


class UseIn(In):
    name: Name(80)
    customers: bool = False
    needs: list[int] = Field(min_length=1, max_length=50)
    groups: list[UsePeople] = Field(default_factory=list, max_length=500)


def _fill_use(db: DB, u: Use, body: UseIn) -> None:
    asked = set(body.needs) | {i for g in body.groups for i in g.path}
    if len(set(db.scalars(select(System.id).where(System.id.in_(asked))))) != len(asked):
        raise field_error("needs", "One of those systems was removed. Reload and try again.")
    ids = {g.group_id for g in body.groups}
    if len(ids) != len(body.groups) or len(set(db.scalars(select(Group.id).where(Group.id.in_(ids))))) != len(ids):
        raise field_error("groups", "One of those groups was removed. Reload and try again.")
    db.execute(delete(UseNeed).where(UseNeed.use_id == u.id))
    db.execute(delete(UseGroup).where(UseGroup.use_id == u.id))
    db.add_all(UseNeed(use_id=u.id, system_id=i) for i in dict.fromkeys(body.needs))
    db.add_all(UseGroup(use_id=u.id, group_id=g.group_id, path=list(dict.fromkeys(g.path))) for g in body.groups)


@router.post("/uses", status_code=201)
def add_use(body: UseIn, who: Editor, db: DB) -> dict:
    last = db.scalar(select(func.max(Use.position))) or 0
    if db.scalar(select(Use.id).where(Use.name == body.name)):
        raise conflict("That is already on the list.", "taken")
    u = Use(name=body.name, customers=body.customers, position=last + 1)
    db.add(u)
    db.flush()
    _fill_use(db, u, body)
    note(db, who, f"Added {u.name} to what people use")
    touch(db)
    commit(db, "That is already on the list.")
    return {"id": u.id}


@router.put("/uses/{uid}")
def edit_use(uid: int, body: UseIn, who: Editor, db: DB) -> dict:
    u = fetch(db, Use, uid, "That")
    if db.scalar(select(Use.id).where(Use.name == body.name, Use.id != uid)):
        raise conflict("That is already on the list.", "taken")
    u.name, u.customers = body.name, body.customers
    _fill_use(db, u, body)
    note(db, who, f"Changed {u.name} in what people use")
    touch(db)
    commit(db, "That is already on the list.")
    return {"id": u.id}


@router.delete("/uses/{uid}", status_code=204)
def remove_use(uid: int, who: Editor, db: DB) -> Response:
    u = fetch(db, Use, uid, "That")
    db.delete(u)
    note(db, who, f"Removed {u.name} from what people use")
    touch(db)
    db.commit()
    return Response(status_code=204)


# ---- suppliers


class SupplierIn(In):
    name: Name(120)
    phone: Text(40) = None
    email: Text(254) = None
    website: Text(300) = None
    account: Text(80) = None
    notes: Text(4000) = None

    @field_validator("website")
    @classmethod
    def _web(cls, v: str | None) -> str | None:
        if v and "://" not in v:
            v = "https://" + v
        if v and not v.lower().startswith(("https://", "http://")):
            raise ValueError("Start with https://")
        return v


@router.post("/suppliers", status_code=201)
def add_supplier(body: SupplierIn, who: Editor, db: DB) -> dict:
    s = Supplier(**body.model_dump())
    db.add(s)
    note(db, who, f"Added the supplier {s.name}")
    touch(db)
    commit(db, "That supplier is already on the list.")
    return {"id": s.id}


@router.patch("/suppliers/{sid}")
def edit_supplier(sid: int, body: SupplierIn, who: Editor, db: DB) -> dict:
    s = fetch(db, Supplier, sid, "That supplier")
    if changed := apply(s, body.model_dump()):
        note(db, who, f"Changed the supplier {s.name}", None, changed)
        touch(db)
    commit(db, "That supplier is already on the list.")
    return {"id": s.id}


@router.delete("/suppliers/{sid}", status_code=204)
def remove_supplier(sid: int, who: Editor, db: DB) -> Response:
    s = fetch(db, Supplier, sid, "That supplier")
    db.delete(s)
    note(db, who, f"Removed the supplier {s.name}")
    touch(db)
    db.commit()
    return Response(status_code=204)
