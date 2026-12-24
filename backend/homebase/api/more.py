"""Spreadsheets and change plans."""

import copy
from typing import Any, Literal

from fastapi import APIRouter, Request, Response
from pydantic import Field, model_validator
from sqlalchemy import select, text

from homebase.api.common import In, Name, Text, fetch
from homebase.auth import DB, Editor, Viewer
from homebase.errors import Problem, conflict
from homebase.models import Draft
from homebase.services import sheet
from homebase.services.company import document, note

router = APIRouter()
MAX_FILE = 5 * 1024 * 1024


async def _body(request: Request) -> bytes:
    data = b""
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_FILE:
            raise Problem(413, "That file is over 5 MB. Split it or save only the columns you need.", code="too_big", title="Too big")
    return data


@router.post("/import/preview")
async def import_preview(request: Request, _: Editor, db: DB) -> dict:
    return sheet.preview(sheet.plan(db, "", await _body(request)))


@router.post("/import")
async def import_now(request: Request, who: Editor, db: DB) -> dict:
    data = await _body(request)
    db.execute(text("select pg_advisory_xact_lock(7204513)"))  # one import at a time
    return sheet.commit(db, sheet.plan(db, "", data), who)


def _csv(body: str, name: str) -> Response:
    return Response(body, media_type="text/csv; charset=utf-8", headers={"content-disposition": f'attachment; filename="{name}"'})


@router.get("/export.csv")
def export(_: Viewer, db: DB) -> Response:
    return _csv(sheet.export(db), "it-map.csv")


@router.get("/import/template.csv")
def template(_: Viewer) -> Response:
    return _csv(sheet.template(), "it-map-empty.csv")


# ---- plans: a copy of the map to try a change on

KIND = Literal["server", "vm", "database", "storage", "network", "firewall", "computer", "service", "other"]
Id = int  # new things in a plan use negative ids


class DPlace(In):
    id: Id
    name: Name(60)
    kind: Literal["office", "branch", "cloud", "outside", "other"]
    x: float | None = Field(default=None, ge=-2000, le=2000, allow_inf_nan=False)
    y: float | None = Field(default=None, ge=-2000, le=2000, allow_inf_nan=False)


class DSystem(In):
    id: Id
    place_id: Id
    name: Name(80)
    kind: KIND
    monthly_cost: float | None = Field(default=None, ge=0, le=1e9, allow_inf_nan=False)
    cores: int | None = Field(default=None, ge=1, le=4096)
    ram_gb: float | None = Field(default=None, gt=0, le=1e6, allow_inf_nan=False)
    col: int | None = Field(default=None, ge=0, le=60)
    row: int | None = Field(default=None, ge=0, le=60)


class DNeed(In):
    system_id: Id
    needs_id: Id
    either: int | None = Field(default=None, ge=1, le=1000)


class DGroup(In):
    id: Id
    name: Name(80)
    people: int = Field(ge=1, le=1_000_000)
    place_id: Id


class DUsePeople(In):
    group_id: Id
    path: list[Id] = Field(max_length=50)


class DUse(In):
    id: Id
    name: Name(80)
    customers: bool
    needs: list[Id] = Field(max_length=50)
    groups: list[DUsePeople] = Field(max_length=500)


class DDoc(In):
    places: list[DPlace] = Field(max_length=500)
    systems: list[DSystem] = Field(max_length=2500)
    needs: list[DNeed] = Field(max_length=20_000)
    groups: list[DGroup] = Field(max_length=500)
    uses: list[DUse] = Field(max_length=300)

    @model_validator(mode="after")
    def _whole(self):
        p, s, g = {x.id for x in self.places}, {x.id for x in self.systems}, {x.id for x in self.groups}
        ok = (
            len(p) == len(self.places) and len(s) == len(self.systems) and len(g) == len(self.groups)
            and all(x.place_id in p for x in self.systems) and all(x.place_id in p for x in self.groups)
            and all(n.system_id in s and n.needs_id in s and n.system_id != n.needs_id for n in self.needs)
            and all(i in s for u in self.uses for i in u.needs)
            and all(x.group_id in g and all(i in s for i in x.path) for u in self.uses for x in u.groups)
        )  # fmt: skip
        if not ok:
            raise ValueError("The plan points at something that isn't in it")
        return self


def _slim(doc: dict[str, Any]) -> dict[str, Any]:
    """A plan keeps only what it needs. Addresses and serial numbers stay on the real map."""
    d = {k: copy.deepcopy(doc[k]) for k in ("places", "needs", "groups", "uses")}
    d["systems"] = [{k: s[k] for k in DSystem.model_fields} for s in doc["systems"]]
    return d


class DraftIn(In):
    name: Name(120)
    note: Text(4000) = None


class DraftEdit(In):
    version: int
    name: Name(120) | None = None
    note: Text(4000) = None
    doc: DDoc | None = None


def _head(d: Draft) -> dict:
    return {
        "id": d.id, "name": d.name, "note": d.note, "created_by": d.created_by,
        "created_at": d.created_at, "updated_at": d.updated_at, "version": d.version,
    }  # fmt: skip


@router.get("/plans")
def plans(_: Viewer, db: DB) -> list[dict]:
    return [_head(d) for d in db.scalars(select(Draft).order_by(Draft.updated_at.desc()))]


@router.post("/plans", status_code=201)
def add_plan(body: DraftIn, who: Editor, db: DB) -> dict:
    if len(list(db.scalars(select(Draft.id)))) >= 50:
        raise conflict("There are already 50 plans. Remove one you don't need.", "full")
    doc = _slim(document(db))
    d = Draft(name=body.name, note=body.note, created_by=who.name, base=doc, doc=doc)
    db.add(d)
    note(db, who, f"Started the plan {d.name}")
    db.commit()
    return {"id": d.id}


@router.get("/plans/{did}")
def plan(did: int, _: Viewer, db: DB) -> dict:
    d = fetch(db, Draft, did, "That plan")
    return {**_head(d), "base": d.base, "doc": d.doc}


@router.patch("/plans/{did}")
def edit_plan(did: int, body: DraftEdit, who: Editor, db: DB) -> dict:
    d = db.scalar(select(Draft).where(Draft.id == did).with_for_update())
    if d is None:
        raise Problem(404, "That plan was removed.", code="not_found")
    if d.version != body.version:
        raise conflict("Someone else changed this plan. Reload to see their version.", "stale")
    if body.name is not None:
        d.name = body.name
    if "note" in body.model_fields_set:
        d.note = body.note
    if body.doc is not None:
        d.doc = body.doc.model_dump()
    d.version += 1
    db.commit()
    return {"version": d.version}


@router.delete("/plans/{did}", status_code=204)
def remove_plan(did: int, who: Editor, db: DB) -> Response:
    d = fetch(db, Draft, did, "That plan")
    db.delete(d)
    note(db, who, f"Removed the plan {d.name}")
    db.commit()
    return Response(status_code=204)
