"""Floor plans: rooms, desks and what stands on them. Every measure is in metres."""

from collections import Counter
from datetime import date
from typing import Any, Literal

from fastapi import APIRouter, Request, Response
from pydantic import Field, model_validator
from sqlalchemy import delete, func, select, update

from homebase.api.common import In, Name, Text, commit, fetch, field_error
from homebase.auth import DB, Editor, Viewer
from homebase.errors import Problem, conflict
from homebase.models import Floor, FloorItem, Org, Place, RackSlot, Room, Supplier, System, User
from homebase.services.company import apply, as_dict, note, touch
from homebase.services.people import by_name

router = APIRouter()
MAX_FLOORS, MAX_ROOMS, MAX_ITEMS, MAX_PICTURE = 60, 300, 4000, 6 * 1024 * 1024
RoomKind = Literal["office", "open", "meeting", "server", "other"]
ItemKind = Literal["desk", "printer", "wifi", "camera", "screen", "table", "rack", "plant", "other"]
WORD = {"desk": "desk", "wifi": "Wi-Fi point", "rack": "rack"}
ROOM_FIELDS = ["id", "name", "kind", "x", "y", "w", "d", "door", "door_at"]
ITEM_FIELDS = [
    "id", "kind", "x", "y", "turn", "label", "person", "person_id", "team", "device", "maker", "model", "serial", "os", "ip", "warranty_until",
    "supplier_id", "outlet", "switch_id", "switch_port", "system_id", "units", "view", "angle", "aim", "reach", "notes",
]  # fmt: skip
SAY = {
    "ip": "address", "warranty_until": "warranty end", "supplier_id": "supplier", "outlet": "wall socket", "switch_id": "switch",
    "switch_port": "switch port", "system_id": "system on the map", "units": "height", "os": "runs", "view": "how it looks around", "angle": "how wide it sees", "aim": "where it points", "reach": "how far it sees",
}  # fmt: skip


def names_hidden(db: DB, who: User) -> bool:
    org = db.get(Org, 1)
    return bool(org and org.hide_names and who.role == "viewer")


@router.get("/floors")
def floors(who: Viewer, db: DB) -> dict:
    hidden = names_hidden(db, who)
    rooms: dict[int, list] = {}
    items: dict[int, list] = {}
    slots: dict[int, list] = {}
    loose: list[dict] = []  # laptops and spares that stand on no floor
    for r in db.scalars(select(Room).order_by(Room.id)):
        rooms.setdefault(r.floor_id, []).append(as_dict(r, ROOM_FIELDS))
    for s in db.scalars(select(RackSlot).order_by(RackSlot.u.desc())):
        slots.setdefault(s.item_id, []).append(as_dict(s, ["u", "h", "name", "system_id"]))
    for i in db.scalars(select(FloorItem).order_by(FloorItem.id)):
        d = as_dict(i, ITEM_FIELDS)
        if i.kind == "rack":
            d["slots"] = slots.get(i.id, [])
        if hidden:
            # Someone sits there, but not who. Notes and computer names often carry a name too.
            d.update(taken=bool(i.person_id), person=None, person_id=None, notes=None, device="Computer" if i.device else None)
        if i.floor_id is None:
            loose.append(d)
        else:
            items.setdefault(i.floor_id, []).append(d)
    return {
        "names_hidden": hidden,
        "loose": loose,
        "floors": [
            {
                **as_dict(f, ["id", "place_id", "name", "w", "d"]),
                "picture": f.picture_no if f.picture_type else None,
                "rooms": rooms.get(f.id, []),
                "items": items.get(f.id, []),
            }
            for f in db.scalars(select(Floor).order_by(Floor.place_id, Floor.position, Floor.id))
        ],
    }


# ---- floors


def Metres(least: float, most: float, **kw: Any):  # noqa: N802
    return Field(ge=least, le=most, allow_inf_nan=False, **kw)


class FloorIn(In):
    place_id: int
    name: Name(60)
    w: float = Metres(4, 300)
    d: float = Metres(4, 300)


class FloorEdit(In):
    name: Name(60) | None = None
    w: float | None = Metres(4, 300, default=None)
    d: float | None = Metres(4, 300, default=None)


TAKEN = "That place already has a floor with this name."


def _place(db: DB, f: Floor) -> str:
    p = db.get(Place, f.place_id)
    return f"{f.name} at {p.name}" if p else f.name


@router.post("/floors", status_code=201)
def add_floor(body: FloorIn, who: Editor, db: DB) -> dict:
    if db.get(Place, body.place_id) is None:
        raise field_error("place_id", "Pick a place from the list.")
    if (db.scalar(select(func.count()).select_from(Floor)) or 0) >= MAX_FLOORS:
        raise conflict(f"One company holds up to {MAX_FLOORS} floors.", "full")
    last = db.scalar(select(func.max(Floor.position)).where(Floor.place_id == body.place_id))
    f = Floor(**body.model_dump(), position=0 if last is None else last + 1)
    db.add(f)
    note(db, who, f"Added the floor plan {_place(db, f)}")
    touch(db)
    commit(db, TAKEN)
    return {"id": f.id}


@router.patch("/floors/{fid}")
def edit_floor(fid: int, body: FloorEdit, who: Editor, db: DB) -> dict:
    f = fetch(db, Floor, fid, "That floor")
    if changed := apply(f, {k: v for k, v in body.model_dump(exclude_unset=True).items() if v is not None}):
        if "w" in changed or "d" in changed:  # nothing may end up outside the walls
            for r in db.scalars(select(Room).where(Room.floor_id == fid)):
                _fit_room(f, r)
            for i in db.scalars(select(FloorItem).where(FloorItem.floor_id == fid)):
                _fit_item(f, i)
        note(db, who, f"Changed the floor plan {_place(db, f)}", None, changed)
        touch(db)
    commit(db, TAKEN)
    return {"id": f.id}


@router.delete("/floors/{fid}", status_code=204)
def remove_floor(fid: int, who: Editor, db: DB) -> Response:
    f = fetch(db, Floor, fid, "That floor")
    note(db, who, f"Removed the floor plan {_place(db, f)}")
    db.delete(f)
    touch(db)
    db.commit()
    return Response(status_code=204)


# ---- the picture to trace over


def picture_kind(b: bytes) -> str | None:
    """Looks at the file itself, never at what the browser says it is."""
    if b.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if b.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
        return "image/webp"
    return None


@router.get("/floors/{fid}/picture")
def picture(fid: int, _: Viewer, db: DB) -> Response:
    f = fetch(db, Floor, fid, "That floor")
    if not f.picture or not f.picture_type:
        raise Problem(404, "This floor has no picture.", code="not_found")
    return Response(f.picture, media_type=f.picture_type)


@router.put("/floors/{fid}/picture", status_code=204)
async def set_picture(fid: int, request: Request, who: Editor, db: DB) -> Response:
    f = fetch(db, Floor, fid, "That floor")
    data = bytearray()
    async for part in request.stream():
        data += part
        if len(data) > MAX_PICTURE:
            raise Problem(413, "That picture is too big. Use one under 6 MB.", code="too_big")
    kind = picture_kind(bytes(data[:16]))
    if kind is None:
        raise Problem(422, "Use a PNG, JPG or WebP picture.", code="validation")
    f.picture, f.picture_type, f.picture_no = bytes(data), kind, f.picture_no + 1
    note(db, who, f"Put a new picture under {_place(db, f)}")
    touch(db)
    db.commit()
    return Response(status_code=204)


@router.delete("/floors/{fid}/picture", status_code=204)
def remove_picture(fid: int, who: Editor, db: DB) -> Response:
    f = fetch(db, Floor, fid, "That floor")
    if f.picture_type:
        f.picture = f.picture_type = None
        note(db, who, f"Took the picture away from {_place(db, f)}")
        touch(db)
    db.commit()
    return Response(status_code=204)


# ---- rooms


class RoomEdit(In):
    name: Name(60) | None = None
    kind: RoomKind | None = None
    x: float | None = Metres(0, 300, default=None)
    y: float | None = Metres(0, 300, default=None)
    w: float | None = Metres(1, 300, default=None)
    d: float | None = Metres(1, 300, default=None)
    door: Literal["n", "e", "s", "w"] | None = None
    door_at: float | None = Metres(0, 1, default=None)


class RoomIn(RoomEdit):
    name: Name(60)
    kind: RoomKind = "office"
    x: float = Metres(0, 300)
    y: float = Metres(0, 300)
    w: float = Metres(1, 300)
    d: float = Metres(1, 300)
    door_at: float = Metres(0, 1, default=0.5)


def _fit_room(f: Floor, r: Room) -> None:
    r.w, r.d = min(r.w, f.w), min(r.d, f.d)
    r.x, r.y = min(max(r.x, 0), f.w - r.w), min(max(r.y, 0), f.d - r.d)


@router.post("/floors/{fid}/rooms", status_code=201)
def add_room(fid: int, body: RoomIn, who: Editor, db: DB) -> dict:
    f = fetch(db, Floor, fid, "That floor")
    if (db.scalar(select(func.count()).select_from(Room).where(Room.floor_id == fid)) or 0) >= MAX_ROOMS:
        raise conflict(f"One floor holds up to {MAX_ROOMS} rooms.", "full")
    r = Room(floor_id=fid, **body.model_dump())
    _fit_room(f, r)
    db.add(r)
    note(db, who, f"Drew the room {r.name} on {_place(db, f)}")
    touch(db)
    commit(db, "")
    return {"id": r.id}


@router.patch("/rooms/{rid}")
def edit_room(rid: int, body: RoomEdit, who: Editor, db: DB) -> dict:
    r = fetch(db, Room, rid, "That room")
    f = fetch(db, Floor, r.floor_id, "That floor")
    changed = apply(r, {k: v for k, v in body.model_dump(exclude_unset=True).items() if v is not None or k == "door"})
    _fit_room(f, r)
    if told := {k: v for k, v in changed.items() if k in ("name", "kind")}:  # dragging a wall isn't news
        note(db, who, f"Changed the room {r.name} on {_place(db, f)}", None, told)
    touch(db)
    db.commit()
    return {"id": r.id}


@router.delete("/rooms/{rid}", status_code=204)
def remove_room(rid: int, who: Editor, db: DB) -> Response:
    r = fetch(db, Room, rid, "That room")
    f = fetch(db, Floor, r.floor_id, "That floor")
    db.delete(r)
    note(db, who, f"Removed the room {r.name} from {_place(db, f)}")
    touch(db)
    db.commit()
    return Response(status_code=204)


# ---- desks and everything else that stands on the floor


class ItemEdit(In):
    x: float | None = Metres(0, 300, default=None)
    y: float | None = Metres(0, 300, default=None)
    turn: int | None = Field(default=None, ge=0, le=3)
    label: Name(60) | None = None
    person: Text(120) = None
    team: Text(60) = None
    device: Text(80) = None
    maker: Text(80) = None
    model: Text(120) = None
    serial: Text(80) = None
    os: Text(80) = None
    ip: Text(80) = None
    warranty_until: date | None = None
    supplier_id: int | None = None
    outlet: Text(40) = None
    switch_id: int | None = None
    switch_port: Text(20) = None
    system_id: int | None = None
    units: int | None = Field(default=None, ge=1, le=60)
    view: Literal["cone", "round"] | None = None
    angle: int | None = Field(default=None, ge=10, le=350)
    aim: int | None = Field(default=None, ge=0, le=359)
    reach: float | None = Metres(1, 100, default=None)
    notes: Text(4000) = None

    @model_validator(mode="after")
    def _sane(self):
        if self.warranty_until and not 1990 <= self.warranty_until.year <= 2200:
            raise ValueError("Check the year")
        return self


class Slot(In):
    u: int = Field(ge=1, le=60)
    h: int = Field(default=1, ge=1, le=60)
    name: Text(80) = None
    system_id: int | None = None


class ItemIn(ItemEdit):
    kind: ItemKind = "desk"
    x: float = Metres(0, 300)
    y: float = Metres(0, 300)
    turn: int = Field(default=0, ge=0, le=3)
    label: Name(60)
    slots: list[Slot] = Field(default_factory=list, max_length=60)


class ItemsIn(In):
    items: list[ItemIn] = Field(min_length=1, max_length=500)


class ItemChange(ItemEdit):
    id: int


class ItemsEdit(In):
    items: list[ItemChange] = Field(min_length=1, max_length=1000)


class Ids(In):
    ids: list[int] = Field(min_length=1, max_length=1000)


NEEDED = ("x", "y", "turn", "label")


def _fit_item(f: Floor, i: FloorItem) -> None:
    i.x, i.y = min(max(i.x, 0), f.w), min(max(i.y, 0), f.d)


def _known(db: DB, items: list[FloorItem]) -> None:
    """Everything these point at has to exist."""
    for field, model, what in (
        ("supplier_id", Supplier, "Pick a supplier from the list."),
        ("switch_id", System, "Pick a switch from the list."),
        ("system_id", System, "Pick a system from the list."),
    ):
        want = {getattr(i, field) for i in items} - {None}
        if want and len(set(db.scalars(select(model.id).where(model.id.in_(want))))) != len(want):
            raise field_error(field, what)


CAMERA = {"view": "cone", "angle": 90, "aim": 180, "reach": 10.0}


def _values(db: DB, bodies: list[dict]) -> list[dict]:
    """Names of people become the people themselves."""
    who = by_name(db, {b["person"] for b in bodies if b.get("person")})
    for b in bodies:
        if "person" in b:
            name = b.pop("person")
            b["person_id"] = who[" ".join(name.split()).lower()].id if name else None
    return bodies


def _same_team(db: DB, items: list[FloorItem]) -> None:
    """A desk's team is also the team of whoever sits there."""
    for i in items:
        if i.person_id and i.team:
            db.execute(update(User).where(User.id == i.person_id, User.team.is_distinct_from(i.team)).values(team=i.team))


def _counted(items: list[FloorItem]) -> str:
    if len(items) == 1:
        return items[0].label
    kinds = Counter(i.kind for i in items)
    word = WORD.get(next(iter(kinds)), next(iter(kinds))) if len(kinds) == 1 else "thing"
    return f"{len(items)} {word}{'es' if word.endswith('s') else 's'}"


def _own(db: DB, fid: int, ids: set[int]) -> dict[int, FloorItem]:
    rows = {i.id: i for i in db.scalars(select(FloorItem).where(FloorItem.floor_id == fid, FloorItem.id.in_(ids)))}
    if len(rows) != len(ids):
        raise conflict("Something here was removed by someone else. Reload and try again.", "gone")
    return rows


@router.post("/floors/{fid}/items", status_code=201)
def add_items(fid: int, body: ItemsIn, who: Editor, db: DB) -> dict:
    f = fetch(db, Floor, fid, "That floor")
    if (db.scalar(select(func.count()).select_from(FloorItem)) or 0) + len(body.items) > MAX_ITEMS:
        raise conflict(f"The floor plans hold up to {MAX_ITEMS} things together.", "full")
    new = []
    for v in _values(db, [b.model_dump(exclude={"slots"}) for b in body.items]):
        if v["kind"] == "computer":
            raise field_error("kind", "A computer stands on a desk, so add a desk.")
        if v["kind"] == "camera":
            v |= {k: x for k, x in CAMERA.items() if v[k] is None}
        i = FloorItem(floor_id=fid, **v)
        if i.kind == "rack" and i.units is None:
            i.units = 42
        _fit_item(f, i)
        new.append(i)
    _known(db, new)
    db.add_all(new)
    db.flush()
    _same_team(db, new)
    for i, b in zip(new, body.items, strict=True):
        if b.slots:
            _fill(db, i, b.slots)
    note(db, who, f"Put {_counted(new)} on {_place(db, f)}")
    touch(db)
    commit(db, IN_A_RACK)
    return {"ids": [i.id for i in new]}


@router.patch("/floors/{fid}/items")
def edit_items(fid: int, body: ItemsEdit, who: Editor, db: DB) -> dict:
    """Changes one thing or many at once: details, or only where they stand."""
    f = fetch(db, Floor, fid, "That floor")
    rows = _own(db, fid, {b.id for b in body.items})
    told: list[tuple[FloorItem, dict]] = []
    values = _values(db, [b.model_dump(exclude_unset=True, exclude={"id"}) for b in body.items])
    for b, given in zip(body.items, values, strict=True):
        i = rows[b.id]
        v = {k: x for k, x in given.items() if x is not None or k not in NEEDED}
        changed = apply(i, v)
        _fit_item(f, i)
        if "ip" in changed:  # what we saw belongs to the old address
            i.looked_at = i.seen_at = None
        if "units" in changed and i.kind == "rack":
            top = db.scalar(select(func.max(RackSlot.u + RackSlot.h - 1)).where(RackSlot.item_id == i.id)) or 0
            if (i.units or 0) < top:
                raise field_error("units", f"Something sits in slot {top}. Take it out first.")
        # Who sits where stays out of the log, because everyone can read the log.
        if any(k not in ("x", "y", "turn") for k in changed):
            told.append((i, {SAY.get(k, k): x for k, x in changed.items() if k not in ("x", "y", "turn", "person_id", "device", "notes")}))
    _known(db, list(rows.values()))
    db.flush()
    _same_team(db, list(rows.values()))
    if len(told) == 1:
        note(db, who, f"Changed {told[0][0].label} on {_place(db, f)}", None, _readable(db, told[0][1]))
    elif told:
        note(db, who, f"Changed {_counted([t[0] for t in told])} on {_place(db, f)}")
    touch(db)
    db.commit()
    return {"changed": len(told)}


def _readable(db: DB, fields: dict[str, list]) -> dict[str, list]:
    for k, model in (("supplier", Supplier), ("switch", System), ("system on the map", System)):
        if k in fields:
            fields[k] = [getattr(db.get(model, v), "name", None) if v else None for v in fields[k]]
    return fields


@router.post("/floors/{fid}/items/remove", status_code=204)
def remove_items(fid: int, body: Ids, who: Editor, db: DB) -> Response:
    f = fetch(db, Floor, fid, "That floor")
    rows = _own(db, fid, set(body.ids))
    note(db, who, f"Took {_counted(list(rows.values()))} off {_place(db, f)}")
    db.execute(delete(FloorItem).where(FloorItem.id.in_(rows)))
    touch(db)
    db.commit()
    return Response(status_code=204)


# ---- racks

IN_A_RACK = "One of those is already in another rack."


class SlotsIn(In):
    slots: list[Slot] = Field(max_length=60)


def _fill(db: DB, rack: FloorItem, slots: list[Slot]) -> None:
    if rack.kind != "rack":
        raise conflict("Only a rack holds other things.", "not_a_rack")
    used: set[int] = set()
    for s in slots:
        if not s.name and s.system_id is None:
            raise field_error("slots", "Give everything a name or pick a system.")
        spots = set(range(s.u, s.u + s.h))
        if max(spots) > (rack.units or 42):
            raise field_error("slots", f"Slot {max(spots)} is above the top of this rack.")
        if used & spots:
            raise field_error("slots", f"Two things share slot {min(used & spots)}.")
        used |= spots
    ids = [s.system_id for s in slots if s.system_id is not None]
    if len(set(ids)) != len(ids) or len(set(db.scalars(select(System.id).where(System.id.in_(ids))))) != len(ids):
        raise field_error("slots", "Pick each system once, from the list.")
    db.execute(delete(RackSlot).where(RackSlot.item_id == rack.id))
    if ids and db.scalar(select(RackSlot.id).where(RackSlot.system_id.in_(ids)).limit(1)):
        raise field_error("slots", IN_A_RACK)
    db.add_all(RackSlot(item_id=rack.id, u=s.u, h=s.h, name=None if s.system_id else s.name, system_id=s.system_id) for s in slots)


@router.put("/items/{iid}/slots", status_code=204)
def set_slots(iid: int, body: SlotsIn, who: Editor, db: DB) -> Response:
    rack = fetch(db, FloorItem, iid, "That rack")
    _fill(db, rack, body.slots)
    note(db, who, f"Changed what is in {rack.label}")
    touch(db)
    commit(db, IN_A_RACK)
    return Response(status_code=204)
