"""Checks, history, Azure machines, alerts and company settings."""

from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal
from zoneinfo import available_timezones

from fastapi import APIRouter, Query, Response
from pydantic import Field
from sqlalchemy import or_, select

from homebase.api.common import In, Name, Text, commit, fetch, field_error
from homebase.api.map import TAKEN, commit_flush
from homebase.auth import DB, Admin, Editor, Viewer
from homebase.config import get_settings
from homebase.errors import conflict
from homebase.models import AzureVm, Change, Check, Checker, Gap, Incident, Org, Place, System
from homebase.services import alerts, impact, probe
from homebase.services.company import apply, as_dict, document, note, touch

router = APIRouter()
CHECK_FIELDS = [
    "id", "system_id", "kind", "target", "expect_text", "slow_ms", "interval_s", "enabled", "state", "reason", "since",
    "misses", "last_run_at", "last_ok_at", "latency_ms",
]  # fmt: skip


class CheckIn(In):
    kind: Literal["http", "tcp", "ping", "cert"]
    target: Name(500)
    expect_text: Text(200) = None
    slow_ms: int | None = Field(default=None, ge=50, le=10_000)
    interval_s: int = Field(default=60, ge=30, le=86_400)
    enabled: bool = True


def _clean(body: CheckIn) -> dict:
    v = body.model_dump()
    try:
        v["target"] = probe.clean_target(body.kind, body.target)
    except probe.BadTarget as exc:
        raise field_error("target", str(exc)) from None
    if body.kind != "http":
        v["expect_text"] = None
    if body.kind in ("ping", "cert"):
        v["slow_ms"] = None
    if body.kind == "cert":
        v["interval_s"] = max(3600, body.interval_s)
    return v


@router.get("/systems/{sid}/checks")
def list_checks(sid: int, _: Viewer, db: DB) -> list[dict]:
    fetch(db, System, sid, "That system")
    return [as_dict(c, CHECK_FIELDS) for c in db.scalars(select(Check).where(Check.system_id == sid).order_by(Check.id))]


@router.post("/systems/{sid}/checks", status_code=201)
def add_check(sid: int, body: CheckIn, who: Editor, db: DB) -> dict:
    s = fetch(db, System, sid, "That system")
    if len(list(db.scalars(select(Check.id).where(Check.system_id == sid)))) >= 10:
        raise conflict("One system can have up to 10 checks.", "full")
    c = Check(system_id=sid, **_clean(body))
    db.add(c)
    note(db, who, f"Added a check to {s.name}", sid, {"check": [None, f"{c.kind} {c.target}"]})
    commit(db, "")
    return {"id": c.id}


@router.put("/checks/{cid}")
def edit_check(cid: int, body: CheckIn, who: Editor, db: DB) -> dict:
    c = fetch(db, Check, cid, "That check")
    changed = apply(c, _clean(body))
    if changed:
        # A different question starts with a clean slate.
        if {"kind", "target", "expect_text", "enabled"} & set(changed):
            _close(db, c)
        c.next_run_at = datetime.now(UTC)
        s = db.get(System, c.system_id)
        note(db, who, f"Changed a check on {s.name if s else '?'}", c.system_id, changed)
    commit(db, "")
    return {"id": c.id}


def _close(db: DB, c: Check) -> None:
    now = datetime.now(UTC)
    for i in db.scalars(select(Incident).where(Incident.check_id == c.id, Incident.ended_at.is_(None))):
        i.ended_at = now
        i.alerted_at = None  # nobody should be told "it works again" because a check was edited
    c.state, c.reason, c.since, c.misses, c.latency_ms = "none", None, None, 0, None


@router.delete("/checks/{cid}", status_code=204)
def remove_check(cid: int, who: Editor, db: DB) -> Response:
    c = fetch(db, Check, cid, "That check")
    s = db.get(System, c.system_id)
    _close(db, c)
    note(db, who, f"Removed a check from {s.name if s else '?'}", c.system_id, {"check": [f"{c.kind} {c.target}", None]})
    db.flush()
    db.delete(c)
    commit(db, "")
    return Response(status_code=204)


@router.post("/checks/try")
def try_check(body: CheckIn, _: Editor) -> dict:
    """Runs a check once, right now, without saving it."""
    v = _clean(body)
    run = probe.run
    if get_settings().demo_mode:
        from homebase.demo import answer as run
    r = run(v["kind"], v["target"], v["expect_text"], v["slow_ms"])
    return {"state": r.state, "reason": r.reason, "ms": r.ms}


# ---- history


@router.get("/history")
def history(_: Viewer, db: DB, days: int = Query(default=1, ge=1, le=400)) -> dict:
    now = datetime.now(UTC)
    start = now - timedelta(days=days)
    fields = [
        "id",
        "system_id",
        "system_name",
        "state",
        "reason",
        "started_at",
        "ended_at",
        "caused_by",
        "planned",
        "affected",
        "alerted_at",
    ]
    q = select(Incident).where(or_(Incident.ended_at.is_(None), Incident.ended_at > start))
    gaps = select(Gap).where(or_(Gap.ended_at.is_(None), Gap.ended_at > start))
    first = db.scalar(select(Check.created_at).order_by(Check.created_at).limit(1))
    return {
        "from": start,
        "to": now,
        "first": first,
        "incidents": [as_dict(i, fields) for i in db.scalars(q.order_by(Incident.started_at.desc()).limit(2000))],
        "gaps": [as_dict(g, ["started_at", "ended_at", "reason"]) for g in db.scalars(gaps.order_by(Gap.started_at))],
    }


@router.get("/systems/{sid}/uptime")
def uptime(sid: int, _: Viewer, db: DB, days: int = Query(default=30, ge=1, le=400)) -> dict:
    """Share of the watched time that the system worked. Time when nobody was looking doesn't count either way."""
    fetch(db, System, sid, "That system")
    now = datetime.now(UTC)
    since = db.scalar(select(Check.created_at).where(Check.system_id == sid).order_by(Check.created_at).limit(1))
    if since is None:
        return {"percent": None, "since": None, "problems": 0}
    start = max(since, now - timedelta(days=days))

    def spans(rows) -> list[tuple[datetime, datetime]]:
        cut = sorted((max(a, start), min(b or now, now)) for a, b in rows if (b or now) > start)
        out: list[tuple[datetime, datetime]] = []
        for a, b in cut:
            if out and a <= out[-1][1]:
                out[-1] = (out[-1][0], max(out[-1][1], b))
            elif b > a:
                out.append((a, b))
        return out

    downs = spans(db.execute(select(Incident.started_at, Incident.ended_at).where(Incident.system_id == sid, Incident.state == "down")).all())
    gaps = spans(db.execute(select(Gap.started_at, Gap.ended_at)).all())
    total = (now - start).total_seconds() - sum((b - a).total_seconds() for a, b in gaps)
    lost = sum((b - a).total_seconds() for a, b in downs)
    lost -= sum(max(0.0, (min(b, d) - max(a, c)).total_seconds()) for a, b in downs for c, d in gaps)
    pct = 100 * (1 - lost / total) if total > 60 else None
    return {"percent": None if pct is None else round(max(0.0, pct), 2), "since": start, "problems": len(downs)}


@router.get("/changes")
def changes(_: Viewer, db: DB, system_id: int | None = None, before: int | None = None, limit: int = Query(default=50, ge=1, le=200)) -> list[dict]:
    q = select(Change).order_by(Change.id.desc()).limit(limit)
    if system_id is not None:
        q = q.where(Change.system_id == system_id)
    if before is not None:
        q = q.where(Change.id < before)
    return [as_dict(c, ["id", "at", "who", "summary", "system_id", "fields"]) for c in db.scalars(q)]


# ---- Azure machines


@router.get("/azure")
def azure(_: Viewer, db: DB) -> dict:
    row = db.get(Checker, 1)
    fields = [
        "id", "name", "region", "size", "os", "cores", "ram_gb", "disk_gb", "ip", "public_ip", "power",
        "cost_month", "cost_last", "cost_currency", "seen_at", "gone_at", "hidden", "system_id",
    ]  # fmt: skip
    return {
        "on": get_settings().azure_on or get_settings().demo_mode,
        "vms_at": row.azure_vms_at if row else None,
        "costs_at": row.azure_costs_at if row else None,
        "error": row.azure_error if row else None,
        "vms": [as_dict(v, fields) for v in db.scalars(select(AzureVm).order_by(AzureVm.name, AzureVm.id))],
    }


class PlaceVm(In):
    place_id: int | None = None  # make a new system here
    system_id: int | None = None  # or tie it to one that is already on the map


@router.post("/azure/{vid}/place")
def place_vm(vid: int, body: PlaceVm, who: Editor, db: DB) -> dict:
    v = fetch(db, AzureVm, vid, "That machine")
    if v.system_id:
        raise conflict("That machine is already on the map.", "placed")
    if body.system_id:
        s = fetch(db, System, body.system_id, "That system")
        if db.scalar(select(AzureVm.id).where(AzureVm.system_id == s.id)):
            raise conflict(f"{s.name} already belongs to another Azure machine.", "placed")
    else:
        if body.place_id is None or db.get(Place, body.place_id) is None:
            raise field_error("place_id", "Pick a place from the list.")
        name = v.name[:80]
        taken = set(db.scalars(select(System.name).where(System.place_id == body.place_id)))
        n = 2
        while name in taken:
            name, n = f"{v.name[:74]} {n}", n + 1
        s = System(place_id=body.place_id, name=name, kind="vm", maker="Microsoft Azure", confirmed_at=datetime.now(UTC))
        db.add(s)
        commit_flush(db)
    for f in ("ip", "cores", "ram_gb", "disk_gb"):
        if getattr(v, f) is not None:
            setattr(s, f, getattr(v, f))
    s.os, s.model, s.location = s.os or (v.os or None) and v.os[:80], s.model or v.size, s.location or v.region
    v.system_id, v.hidden = s.id, False
    note(db, who, f"Put the Azure machine {v.name} on the map", s.id)
    touch(db)
    commit(db, TAKEN)
    return {"id": s.id}


class HideVm(In):
    hidden: bool


@router.patch("/azure/{vid}")
def hide_vm(vid: int, body: HideVm, who: Editor, db: DB) -> dict:
    v = fetch(db, AzureVm, vid, "That machine")
    v.hidden = body.hidden
    note(db, who, f"{'Left' if body.hidden else 'Brought back'} the Azure machine {v.name}{' off the map' if body.hidden else ''}")
    db.commit()
    return {"id": v.id}


# ---- only in the sample company: make a made-up machine stop, to see what happens


class Pretend(In):
    stopped: bool


@router.post("/demo/systems/{sid}", status_code=204)
def pretend(sid: int, body: Pretend, _: Editor, db: DB) -> Response:
    if not get_settings().demo_mode:
        raise conflict("This only works in the sample company.", "not_a_demo")
    from homebase.demo import STOPPED  # the sample company isn't loaded otherwise

    fetch(db, System, sid, "That system")
    ids = impact.spread(document(db), [sid])  # what hangs on it stops answering as well
    for c in db.scalars(select(Check).where(Check.system_id.in_(ids))):
        before = (c.expect_text or "").removeprefix(STOPPED) or None
        c.expect_text = STOPPED + (before or "") if body.stopped else before
        c.next_run_at = datetime.now(UTC)
        c.misses = 5 if body.stopped else 0
    db.commit()
    return Response(status_code=204)


# ---- settings, for admins


class Goals(In):
    """Working hours to solve each kind of ticket."""

    urgent: int = Field(ge=1, le=500)
    normal: int = Field(ge=1, le=500)
    low: int = Field(ge=1, le=500)


class OrgIn(In):
    name: Name(80) | None = None
    currency: str | None = Field(default=None, pattern=r"^[A-Z]{3}$")
    anchor: Text(300) = None
    hide_names: bool | None = None
    timezone: Name(60) | None = None
    open_from: int | None = Field(default=None, ge=0, le=23)
    open_to: int | None = Field(default=None, ge=1, le=24)
    open_days: list[Annotated[int, Field(ge=1, le=7)]] | None = Field(default=None, min_length=1, max_length=7)
    goals: Goals | None = None


@router.get("/settings")
def settings(_: Admin, db: DB) -> dict:
    org, s = db.get(Org, 1), get_settings()
    assert org
    return {
        "name": org.name, "currency": org.currency, "anchor": org.anchor, "hide_names": org.hide_names, **as_dict(org, ["timezone", "open_from", "open_to", "open_days", "goals"]), "email_on": bool(s.smtp_host),
        "email_from": s.smtp_from if s.smtp_host else None, "azure_on": s.azure_on, "alert_after_seconds": s.alert_after_seconds,
    }  # fmt: skip


@router.patch("/settings")
def edit_settings(body: OrgIn, who: Admin, db: DB) -> dict:
    org = db.get(Org, 1)
    assert org
    v = body.model_dump(exclude_unset=True)
    v = {k: x for k, x in v.items() if x is not None or k == "anchor"}
    if v.get("anchor"):
        try:
            probe.split_host(v["anchor"])
        except probe.BadTarget as exc:
            raise field_error("anchor", str(exc)) from None
    if "timezone" in v and v["timezone"] not in available_timezones():
        raise field_error("timezone", "Pick a time zone from the list, such as Europe/London.")
    if "open_days" in v:
        v["open_days"] = sorted(set(v["open_days"]))
    if v.get("open_to", org.open_to) <= v.get("open_from", org.open_from):
        raise field_error("open_to", "Closing time comes after opening time.")
    if changed := apply(org, v):
        note(db, who, "Changed the company settings", None, changed)
        touch(db)
    db.commit()
    return {"ok": True}


@router.get("/emails")
def emails(_: Admin, db: DB) -> list[dict]:
    return [as_dict(e, ["id", "to", "subject", "body", "status", "error", "created_at", "sent_at"]) for e in alerts.recent(db)]


@router.post("/emails/test", status_code=202)
def test_email(who: Admin, db: DB) -> dict:
    now = datetime.now(UTC)
    from homebase.models import Email

    db.add(Email(key=f"test:{now.timestamp()}", to=[who.email], subject="Test from Homebase",
                 body=f"If you can read this, alerts will reach you.\n\n{get_settings().base_url}"))  # fmt: skip
    db.commit()
    return {"to": who.email, "email_on": bool(get_settings().smtp_host)}
