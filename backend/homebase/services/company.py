"""The whole map as one document, and small helpers every change uses."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from homebase.models import Change, Group, Need, Org, Place, Supplier, System, Use, UseGroup, UseNeed, User

SYSTEM_FIELDS = [
    "id", "place_id", "name", "kind", "ip", "os", "cores", "ram_gb", "disk_gb", "disk_used_gb", "maker", "model",
    "serial", "supplier_id", "support_phone", "support_until", "owner", "location", "monthly_cost", "notes",
    "col", "row", "confirmed_at",
]  # fmt: skip


def plain(v: Any) -> Any:
    if isinstance(v, Decimal):
        return float(v)
    if isinstance(v, date | datetime):
        return v.isoformat()
    return v


def as_dict(row: Any, fields: list[str]) -> dict[str, Any]:
    return {f: plain(getattr(row, f)) for f in fields}


def document(db: Session) -> dict[str, Any]:
    uses = []
    need_of: dict[int, list[int]] = {}
    for un in db.scalars(select(UseNeed).order_by(UseNeed.system_id)):
        need_of.setdefault(un.use_id, []).append(un.system_id)
    groups_of: dict[int, list[dict]] = {}
    for ug in db.scalars(select(UseGroup).order_by(UseGroup.group_id)):
        groups_of.setdefault(ug.use_id, []).append({"group_id": ug.group_id, "path": ug.path})
    for u in db.scalars(select(Use).order_by(Use.position, Use.id)):
        uses.append({**as_dict(u, ["id", "name", "customers"]), "needs": need_of.get(u.id, []), "groups": groups_of.get(u.id, [])})
    return {
        "places": [as_dict(p, ["id", "name", "kind", "x", "y"]) for p in db.scalars(select(Place).order_by(Place.id))],
        "systems": [as_dict(s, SYSTEM_FIELDS) for s in db.scalars(select(System).order_by(System.id))],
        "needs": [as_dict(n, ["system_id", "needs_id", "either"]) for n in db.scalars(select(Need).order_by(Need.system_id, Need.needs_id))],
        "groups": [as_dict(g, ["id", "name", "people", "place_id"]) for g in db.scalars(select(Group).order_by(Group.id))],
        "uses": uses,
        "suppliers": [
            as_dict(s, ["id", "name", "phone", "email", "website", "account", "notes"]) for s in db.scalars(select(Supplier).order_by(Supplier.name))
        ],
    }


def touch(db: Session) -> None:
    """Tell open pages that the map changed."""
    db.execute(update(Org).values(revision=Org.revision + 1))


def note(db: Session, who: User | str, summary: str, system_id: int | None = None, fields: dict | None = None) -> None:
    name = who if isinstance(who, str) else who.name
    db.add(Change(who=name[:120], summary=summary[:400], system_id=system_id, fields=fields or None))


def apply(row: Any, values: dict[str, Any]) -> dict[str, list]:
    """Sets the values and returns what really changed as {field: [before, after]}."""
    changed = {}
    for k, v in values.items():
        before = getattr(row, k)
        if isinstance(before, Decimal) and v is not None:
            v = Decimal(str(v)).quantize(Decimal("0.01"))
        if before != v:
            changed[k] = [plain(before), plain(v)]
            setattr(row, k, v)
    return changed
