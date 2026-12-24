"""One list of people: who sits where, and who a stopped system touches."""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from homebase.models import Floor, FloorItem, Group, User
from homebase.services import impact


def by_name(db: Session, names: set[str]) -> dict[str, User]:
    """Finds people by name and adds the ones nobody knows yet, so a pasted seating list fills the list of people too.

    When two people share a name, the one without a desk is meant.
    """
    want = {" ".join(n.split()).lower(): " ".join(n.split()) for n in names}
    seated = set(db.scalars(select(FloorItem.person_id).where(FloorItem.person_id.is_not(None))))
    found: dict[str, User] = {}
    rows = db.scalars(select(User).where(func.lower(User.name).in_(want), User.is_active).order_by(User.id)) if want else []
    for u in rows:
        k = u.name.lower()
        if k not in found or (found[k].id in seated and u.id not in seated):
            found[k] = u
    for k, name in want.items():
        if k not in found:
            found[k] = User(name=name, role="staff")
            db.add(found[k])
    db.flush()
    return found


def touched(db: Session, doc: dict, stopped) -> list[int]:
    """Who notices: people whose desk lost its switch, and people in a group that uses something that stopped."""
    hit = set(impact.effect(doc, stopped)["groups"])
    groups: dict[int, list[Group]] = {}
    for g in db.scalars(select(Group)):
        groups.setdefault(g.place_id, []).append(g)
    sits: dict[int, tuple[int, int | None]] = {}
    q = select(FloorItem.person_id, FloorItem.switch_id, Floor.place_id).join(Floor).where(FloorItem.person_id.is_not(None))
    cut = set()
    for person, switch, place in db.execute(q):
        sits.setdefault(person, (place, switch))
        if switch in stopped:
            cut.add(person)
    out = []
    for u in db.scalars(select(User).where(User.is_active).order_by(User.id)):
        here = groups.get(sits[u.id][0] if u.id in sits else u.place_id or 0, [])
        # A group named after their team is the better match; otherwise everyone at that place counts.
        mine = [g for g in here if u.team and g.name.lower() == u.team.lower()] or here
        if u.id in cut or any(g.name in hit for g in mine):
            out.append(u.id)
    return out
