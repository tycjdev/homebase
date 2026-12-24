"""The agent on company computers: what is installed there, and updating what is behind.

An agent asks us, never the other way round. It can do two things: say what is installed, and bring an app that is
already there to the version it reported as newest. There is no way to send it a command or a new program.
"""

import re
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BeforeValidator, Field
from sqlalchemy import case, delete, func, select, update
from sqlalchemy.dialects.postgresql import insert

from homebase.api.common import In, fetch
from homebase.api.floors import names_hidden
from homebase.auth import DB, Admin, Editor, Viewer
from homebase.config import get_settings
from homebase.errors import Problem, conflict, not_found
from homebase.models import Agent, AgentApp, AppUpdate, FloorItem, Org
from homebase.security import hash_token, new_token
from homebase.services.company import as_dict, note, touch

router = APIRouter()
KEY_LASTS = timedelta(days=7)
ASK_LASTS = timedelta(days=7)  # an update nobody could start by then is dropped, so it never comes as a surprise
OPEN = ("waiting", "running")
PACKAGE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._+-]{1,150}$")
VERSION = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._+-]{0,70}$")
FACTS = ["os", "maker", "model", "serial", "ram_gb", "disk_gb", "disk_free_gb", "can_update", "needs_restart", "version", "seen_at", "scanned_at"]
# What Windows' own installer means with its numbers.
SAID = {
    0x8A15002B: "The newer version doesn't fit this computer.",
    0x8A150014: "The app wasn't found anymore.",
    0x8A150101: "The app was open. Ask them to close it, then try again.",
    0x8A150102: "Another installation was running. Try again later.",
    0x8A150103: "A file of the app was in use. Close it and try again.",
    0x8A150105: "The disk is full.",
    0x8A150107: "The computer had no internet connection.",
    0x8A15010A: "The computer has to restart first.",
    0x8A15010C: "Someone at the computer cancelled it.",
    0x8A150111: "Another app was using it. Close that one and try again.",
}
RESTART = {3010, 1641, 0x8A150109, 0x8A15010B}  # it worked, and a restart finishes it


def Cut(n: int):  # noqa: N802
    """Text from a machine. Too long is cut off, never a reason to refuse the whole report."""

    def tidy(v: Any) -> Any:
        return (" ".join(v.replace("\x00", "").split())[:n].strip() or None) if isinstance(v, str) else v

    return Annotated[str | None, BeforeValidator(tidy)]


# ---- what the agent calls


class Join(In):
    key: str = Field(max_length=200)
    machine: str = Field(min_length=8, max_length=160)
    host: str = Field(min_length=1, max_length=80)


@router.post("/agent/join", status_code=201)
def join(body: Join, db: DB) -> dict:
    org = db.get(Org, 1)
    good = org and org.agent_key_hash and org.agent_key_until and org.agent_key_until > datetime.now(UTC)
    if not good or hash_token(body.key) != org.agent_key_hash:
        raise Problem(403, "This setup command is no longer valid. Make a new one in Homebase, under Apps.", code="key")
    token = new_token()
    values = {"host": body.host.strip(), "token_hash": hash_token(token), "scan_wanted": True}
    db.execute(insert(Agent).values(machine=body.machine, **values).on_conflict_do_update(index_elements=["machine"], set_=values))
    note(db, "Homebase agent", f"{values['host']} now reports its apps")
    db.commit()
    return {"token": token}


def _agent(request: Request, db: DB) -> Agent:
    kind, _, token = request.headers.get("authorization", "").partition(" ")
    a = db.scalar(select(Agent).where(Agent.token_hash == hash_token(token))) if kind.lower() == "bearer" and token else None
    if a is None:
        raise Problem(401, "This computer isn't known here anymore. Run the setup command again.", code="unknown_agent")
    return a


Caller = Annotated[Agent, Depends(_agent)]


class CheckIn(In):
    version: Cut(20) = None
    can_update: bool = False
    needs_restart: bool = False


def _item(db: DB, host: str) -> FloorItem | None:
    """The computer on our list with this name, at a desk or not."""
    name = func.coalesce(FloorItem.device, case((FloorItem.kind == "computer", FloorItem.label)))
    q = select(FloorItem).where(FloorItem.kind.in_(("desk", "computer")), func.lower(name) == host.lower()).order_by(FloorItem.id).limit(1)
    return db.scalar(q)


@router.post("/agent/checkin")
def checkin(body: CheckIn, a: Caller, db: DB) -> dict:
    now = datetime.now(UTC)
    a.version, a.can_update, a.needs_restart, a.seen_at = body.version, body.can_update, body.needs_restart, now
    # Only one copy of the agent runs at a time, so an update still marked as running was cut off.
    cut_off = {"state": "failed", "ended_at": now, "message": "It was cut off, most likely by a restart. Check now, then try again if needed."}
    db.execute(update(AppUpdate).where(AppUpdate.agent_id == a.id, AppUpdate.state == "running").values(**cut_off))
    late = {"state": "cancelled", "ended_at": now, "message": "The computer didn't show up for a week."}
    db.execute(update(AppUpdate).where(AppUpdate.agent_id == a.id, AppUpdate.state == "waiting", AppUpdate.asked_at < now - ASK_LASTS).values(**late))
    if item := _item(db, a.host):  # it just spoke to us, which says more than a ping
        db.execute(update(FloorItem).where(FloorItem.id == item.id).values(looked_at=now, seen_at=now, updated_at=FloorItem.updated_at))
    jobs = db.scalars(select(AppUpdate).where(AppUpdate.agent_id == a.id, AppUpdate.state == "waiting").order_by(AppUpdate.id)) if a.can_update else ()
    out = {"scan": a.scan_wanted, "updates": [as_dict(j, ["id", "package", "to_version"]) for j in jobs]}
    db.commit()
    return out


class AppIn(In):
    name: Cut(200)
    version: Cut(80) = None
    publisher: Cut(160) = None
    package: Cut(160) = None
    latest: Cut(80) = None


class Report(In):
    os: Cut(80) = None
    maker: Cut(80) = None
    model: Cut(120) = None
    serial: Cut(80) = None
    ram_gb: int | None = Field(default=None, ge=0, le=100_000)
    disk_gb: int | None = Field(default=None, ge=0, le=10_000_000)
    disk_free_gb: int | None = Field(default=None, ge=0, le=10_000_000)
    apps: list[AppIn] = Field(max_length=5000)


@router.post("/agent/report", status_code=204)
def report(body: Report, a: Caller, db: DB) -> Response:
    now = datetime.now(UTC)
    for k, v in body.model_dump(exclude={"apps"}).items():
        setattr(a, k, v)
    a.scanned_at, a.seen_at, a.scan_wanted = now, now, False
    db.execute(delete(AgentApp).where(AgentApp.agent_id == a.id))
    rows = {}
    for x in body.apps:
        if x.name:
            package = x.package if x.package and PACKAGE.match(x.package) else None
            latest = x.latest if package and x.latest and x.latest != x.version and VERSION.match(x.latest) else None
            rows[(x.name.lower(), x.version)] = {
                "agent_id": a.id,
                "name": x.name,
                "version": x.version,
                "publisher": x.publisher,
                "package": package,
                "latest": latest,
            }
    if rows:
        db.execute(insert(AgentApp), list(rows.values()))
    # Fill in what nobody had written down yet. What people wrote stays.
    item, filled = _item(db, a.host), False
    if item:
        for k in ("maker", "model", "serial", "os"):
            if not getattr(item, k) and getattr(a, k):
                setattr(item, k, getattr(a, k))
                filled = True
    if filled:
        note(db, "Homebase agent", f"Filled in details of {a.host}")
        touch(db)
    db.commit()
    return Response(status_code=204)


class Outcome(In):
    state: Literal["running", "done"]
    code: int | None = Field(default=None, ge=-(2**31), lt=2**32)


@router.post("/agent/updates/{uid}")
def outcome(uid: int, body: Outcome, a: Caller, db: DB) -> dict:
    u = fetch(db, AppUpdate, uid, "That update")
    if u.agent_id != a.id:
        raise not_found("That update")
    db.refresh(u, with_for_update=True)
    now, before = datetime.now(UTC), u.state
    if body.state == "running":
        if before != "waiting":  # someone cancelled it in the meantime
            db.rollback()
            return {"go": False}
        u.state, u.started_at = "running", now
    elif before == "running":
        code = (body.code or 0) % 2**32
        good = code == 0 or code in RESTART
        u.state, u.ended_at = "done" if good else "failed", now
        u.message = ("Restart the computer to finish." if code in RESTART else None) if good else SAID.get(code, f"The installer stopped with code {code:#x}.")
        a.scan_wanted = True
        note(db, u.asked_by, f"{'Updated' if good else 'Could not update'} {u.name} on {a.host}{f' to {u.to_version}' if good else ''}")
    a.seen_at = now
    db.commit()
    return {"go": True}


# ---- what people see


def summary(db: DB) -> list[dict]:
    """One short line per agent, sent along with the live status."""
    behind = dict(db.execute(select(AgentApp.agent_id, func.count()).where(AgentApp.latest.is_not(None)).group_by(AgentApp.agent_id)).all())
    busy = dict(db.execute(select(AppUpdate.agent_id, func.count()).where(AppUpdate.state.in_(OPEN)).group_by(AppUpdate.agent_id)).all())
    q = select(Agent.id, Agent.host, Agent.scanned_at).order_by(func.lower(Agent.host), Agent.id)
    return [{"id": r.id, "host": r.host, "behind": behind.get(r.id, 0), "busy": busy.get(r.id, 0), "scanned": r.scanned_at is not None} for r in db.execute(q)]


def _hidden(db: DB, who) -> None:
    if names_hidden(db, who):
        raise Problem(403, "An admin chose to hide whose computer is whose from people who can only look.", code="forbidden")


JOB = ["id", "agent_id", "package", "name", "from_version", "to_version", "state", "asked_by", "asked_at", "started_at", "ended_at", "message"]


@router.get("/agents/{aid}")
def agent(aid: int, who: Viewer, db: DB) -> dict:
    _hidden(db, who)
    a = fetch(db, Agent, aid, "That computer")
    apps = db.scalars(select(AgentApp).where(AgentApp.agent_id == aid).order_by(func.lower(AgentApp.name), AgentApp.id))
    jobs = db.scalars(select(AppUpdate).where(AppUpdate.agent_id == aid).order_by(AppUpdate.id.desc()).limit(30))
    return {
        **as_dict(a, ["id", "host", "first_at", "scan_wanted", *FACTS]),
        "apps": [as_dict(x, ["name", "version", "publisher", "package", "latest"]) for x in apps],
        "updates": [as_dict(j, JOB) for j in jobs],
    }


@router.get("/apps")
def apps(who: Viewer, db: DB) -> dict:
    """Every app in the company once, with how many computers have it and which ones are behind."""
    _hidden(db, who)
    key = func.coalesce(AgentApp.package, func.lower(AgentApp.name))
    q = (
        select(
            func.min(AgentApp.name).label("name"),
            func.max(AgentApp.publisher).label("publisher"),
            func.max(AgentApp.package).label("package"),
            func.count(AgentApp.agent_id.distinct()).label("on"),
            func.count(AgentApp.version.distinct()).label("versions"),
        )
        .group_by(key)
        .order_by(func.lower(func.min(AgentApp.name)))
    )
    late: dict[str, dict[int, dict]] = {}
    for r in db.execute(
        select(AgentApp.package, AgentApp.agent_id, AgentApp.version, AgentApp.latest).where(AgentApp.latest.is_not(None)).order_by(AgentApp.id)
    ):
        late.setdefault(r.package, {})[r.agent_id] = {"agent_id": r.agent_id, "version": r.version, "latest": r.latest}
    can = list(db.scalars(select(Agent.id).where(Agent.can_update)))
    jobs = db.scalars(select(AppUpdate).order_by(AppUpdate.state.in_(OPEN).desc(), AppUpdate.id.desc()).limit(300))
    return {
        "apps": [{**r._mapping, "behind": list(late.get(r.package, {}).values())} for r in db.execute(q)],
        "can_update": can,
        "updates": [as_dict(j, JOB) for j in jobs],
    }


@router.get("/apps/where")
def where(who: Viewer, db: DB, name: str = Query(max_length=200), package: str | None = Query(default=None, max_length=160)) -> list[dict]:
    _hidden(db, who)
    same = AgentApp.package == package if package else (func.lower(AgentApp.name) == name.lower()) & AgentApp.package.is_(None)
    q = select(AgentApp.agent_id, Agent.host, AgentApp.version, AgentApp.latest).join(Agent).where(same).order_by(func.lower(Agent.host), AgentApp.id)
    return [dict(r._mapping) for r in db.execute(q)]


class One(In):
    agent_id: int = Field(gt=0, lt=2**31)
    package: str = Field(max_length=160)


class Ask(In):
    items: list[One] = Field(min_length=1, max_length=5000)


@router.post("/updates", status_code=201)
def ask(body: Ask, who: Editor, db: DB) -> dict:
    """Only what a computer said it has, and only to the version it said is newest."""
    want = {(i.agent_id, i.package) for i in body.items}
    q = select(AgentApp, Agent.host).join(Agent).where(Agent.can_update, AgentApp.latest.is_not(None), AgentApp.agent_id.in_({a for a, _ in want}))
    rows, hosts = {}, {}
    for x, host in db.execute(q.order_by(AgentApp.id)):
        if (x.agent_id, x.package) in want:
            rows[(x.agent_id, x.package)] = {
                "agent_id": x.agent_id, "package": x.package, "name": x.name, "from_version": x.version, "to_version": x.latest, "asked_by": who.name,
            }  # fmt: skip
            hosts[(x.agent_id, x.package)] = host
    if not rows:
        raise conflict("Nothing left to update here. Someone may have done it already.", "nothing")
    # One that is already on its way is left alone.
    made = db.execute(insert(AppUpdate).on_conflict_do_nothing().returning(AppUpdate.agent_id, AppUpdate.package), list(rows.values())).all()
    by_app: dict[str, list[str]] = {}
    for m in made:
        r = rows[(m.agent_id, m.package)]
        by_app.setdefault(f"{r['name']} to {r['to_version']}", []).append(hosts[(m.agent_id, m.package)])
    for app, on in by_app.items():
        note(db, who, f"Asked to update {app} on {on[0] if len(on) == 1 else f'{len(on)} computers'}")
    db.commit()
    return {"asked": len(made)}


@router.delete("/updates/{uid}", status_code=204)
def cancel(uid: int, who: Editor, db: DB) -> Response:
    u = fetch(db, AppUpdate, uid, "That update")
    db.refresh(u, with_for_update=True)
    if u.state != "waiting":
        raise conflict("Too late, that update has started already.", "started")
    u.state, u.ended_at, u.message = "cancelled", datetime.now(UTC), f"Cancelled by {who.name}."
    db.commit()
    return Response(status_code=204)


@router.post("/agents/{aid}/scan")
def scan(aid: int, _: Editor, db: DB) -> dict:
    a = fetch(db, Agent, aid, "That computer")
    a.scan_wanted = True
    db.commit()
    return {"id": a.id}


@router.delete("/agents/{aid}", status_code=204)
def forget(aid: int, who: Admin, db: DB) -> Response:
    a = fetch(db, Agent, aid, "That computer")
    note(db, who, f"Stopped listening to the agent on {a.host}")
    db.delete(a)
    db.commit()
    return Response(status_code=204)


@router.post("/agents/key", status_code=201)
def make_key(who: Admin, db: DB) -> dict:
    """A new setup command. The one before stops working; computers that joined with it stay."""
    org, key = db.get(Org, 1), new_token()
    org.agent_key_hash, org.agent_key_until = hash_token(key), datetime.now(UTC) + KEY_LASTS
    note(db, who, "Made a setup command for the agent")
    db.commit()
    return {"key": key, "until": org.agent_key_until, "server": get_settings().base_url.rstrip("/")}
