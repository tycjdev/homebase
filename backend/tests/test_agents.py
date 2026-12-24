"""The agent on company computers, and the updates people ask it for."""

import re
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import select, update

from homebase.models import AppUpdate, Org

LOOK = ["/agents/1", "/apps", "/apps/where?name=x"]
WORK = [("POST", "/updates"), ("DELETE", "/updates/1"), ("POST", "/agents/1/scan")]
ADMIN = [("POST", "/agents/key"), ("DELETE", "/agents/1")]
OWN = [("POST", "/agent/join"), ("POST", "/agent/checkin"), ("POST", "/agent/report"), ("POST", "/agent/updates/1")]
CHROME = {"name": "Google Chrome", "version": "1.0", "publisher": "Google LLC", "package": "Google.Chrome", "latest": "2.0"}
APPS = [CHROME, {"name": "Ledger", "version": "11", "package": "", "latest": "12"}, {"name": "Git", "version": "2.5", "package": "Git.Git", "latest": ""}]


class Pc:
    def __init__(self, anon, key, host="PC-1", **kw):
        self.anon, self.host = anon, host
        self.token = anon.ok("POST", "/agent/join", json={"key": key, "machine": f"guid-1234/{host}", "host": host})["token"]

    def call(self, path, json, status=200):
        r = self.anon.post(f"/api/agent/{path}", json=json, headers={"authorization": f"Bearer {self.token}"})
        assert r.status_code == status, r.text
        return r.json() if r.content else None

    def hello(self, can_update=True):
        return self.call("checkin", {"version": "1.0", "can_update": can_update, "needs_restart": False})

    def report(self, apps=APPS, **kw):
        self.call("report", {"os": "Windows 11 Pro", "maker": "Dell", "serial": "S-1", "ram_gb": 16, "apps": apps, **kw}, 204)


@pytest.fixture
def key(admin):
    return admin.ok("POST", "/agents/key")["key"]


@pytest.fixture
def pc(app, key):
    from tests.conftest import Browser

    p = Pc(Browser(app), key)
    p.hello()
    p.report()
    return p


def _ask(who, *pairs):
    return who.ok("POST", "/updates", json={"items": [{"agent_id": a, "package": p} for a, p in pairs]})


def test_who_may_do_what(app, anon, admin, make):
    from homebase.api import agents

    real = {(m, re.sub(r"{\w+}", "1", r.path)) for r in agents.router.routes for m in r.methods}
    assert real == {("GET", p.split("?")[0]) for p in LOOK} | set(WORK) | set(ADMIN) | set(OWN)
    viewer, editor, staff = make("viewer"), make("editor"), make("staff")
    for p in LOOK:
        anon.no(401, "GET", p)
        staff.no(403, "GET", p)
        assert viewer.get("/api" + p).status_code in (200, 404)
    for m, p in WORK + ADMIN:
        anon.no(401, m, p)
        viewer.no(403, m, p)
    for m, p in ADMIN:
        editor.no(403, m, p)
    # Being signed in as a person doesn't make anyone a computer.
    for path, body in (("checkin", {}), ("report", {"apps": []}), ("updates/1", {"state": "done"})):
        admin.no(401, "POST", f"/agent/{path}", json=body)


def test_joining_needs_a_fresh_key(anon, admin, db):
    body = {"key": "", "machine": "guid-1234/PC-1", "host": "PC-1"}
    anon.no(403, "POST", "/agent/join", json=body)
    old, new = admin.ok("POST", "/agents/key")["key"], admin.ok("POST", "/agents/key")["key"]
    anon.no(403, "POST", "/agent/join", json={**body, "key": old})
    first = anon.ok("POST", "/agent/join", json={**body, "key": new})["token"]
    second = anon.ok("POST", "/agent/join", json={**body, "key": new})["token"]  # set up again: still one computer
    assert first != second and len(admin.ok("GET", "/status")["agents"]) == 1
    assert anon.post("/api/agent/checkin", json={}, headers={"authorization": f"Bearer {first}"}).status_code == 401
    db.execute(update(Org).values(agent_key_until=datetime.now(UTC) - timedelta(minutes=1)))
    db.commit()
    anon.no(403, "POST", "/agent/join", json={**body, "key": new})


def test_what_is_installed(admin, pc, small):
    a = admin.ok("GET", "/agents/1")
    assert a["host"] == "PC-1" and a["maker"] == "Dell" and [x["name"] for x in a["apps"]] == ["Git", "Google Chrome", "Ledger"]
    # Without a package nobody can tell what is newest, so nothing is claimed.
    assert [x["name"] for x in a["apps"] if x["latest"]] == ["Google Chrome"]
    apps = {x["name"]: x for x in admin.ok("GET", "/apps")["apps"]}
    assert apps["Google Chrome"]["behind"] == [{"agent_id": 1, "version": "1.0", "latest": "2.0"}] and apps["Git"]["on"] == 1
    assert admin.ok("GET", "/apps/where?name=ledger")[0]["version"] == "11"
    assert admin.ok("GET", "/apps/where?name=x&package=Git.Git")[0]["host"] == "PC-1"
    assert admin.ok("GET", "/status")["agents"] == [{"id": 1, "host": "PC-1", "behind": 1, "busy": 0, "scanned": True}]
    pc.report(
        [{"name": "x" * 900, "version": "\x00 "}, {"name": "x" * 900}, {"name": None}, {"name": "Odd", "version": "1", "package": "a b; rm", "latest": "2"}]
    )
    a = admin.ok("GET", "/agents/1")
    assert [(len(x["name"]), x["package"], x["latest"]) for x in a["apps"]] == [(3, None, None), (200, None, None)]


def test_it_fills_blanks_and_never_overwrites(admin, key, app, small):
    from tests.conftest import Browser

    cid = admin.ok("POST", "/computers", json={"label": "pc-1", "maker": "Written by hand"})["id"]
    p = Pc(Browser(app), key)
    p.hello()
    p.report()
    i = next(i for i in admin.ok("GET", "/floors")["loose"] if i["id"] == cid)
    assert (i["maker"], i["serial"], i["os"]) == ("Written by hand", "S-1", "Windows 11 Pro")
    assert admin.ok("GET", "/status")["desks"][str(cid)]["on"] is True


def test_an_update_from_start_to_end(admin, make, pc):
    editor = make("editor")
    assert _ask(editor, (1, "Google.Chrome")) == {"asked": 1}
    assert _ask(editor, (1, "Google.Chrome")) == {"asked": 0}  # already on its way
    job = pc.hello()["updates"]
    assert job == [{"id": job[0]["id"], "package": "Google.Chrome", "to_version": "2.0"}]
    uid = job[0]["id"]
    assert pc.call(f"updates/{uid}", {"state": "running"}) == {"go": True}
    assert pc.call(f"updates/{uid}", {"state": "running"}) == {"go": False}
    editor.no(409, "DELETE", f"/updates/{uid}")
    pc.call(f"updates/{uid}", {"state": "done", "code": 0})
    pc.call(f"updates/{uid}", {"state": "done", "code": 5})  # said twice: the first answer counts
    u = admin.ok("GET", "/agents/1")["updates"][0]
    assert u["state"] == "done" and u["asked_by"] == "Editor" and u["message"] is None
    said = [c["summary"] for c in admin.ok("GET", "/changes")]
    assert "Asked to update Google Chrome to 2.0 on PC-1" in said and "Updated Google Chrome on PC-1 to 2.0" in said
    assert pc.hello() == {"scan": True, "updates": []}


def test_only_known_updates_are_possible(admin, pc, app, key):
    from tests.conftest import Browser

    for a, p in ((1, "Git.Git"), (1, "Evil.App"), (2, "Google.Chrome"), (99999999999, "Google.Chrome")):
        r = admin.post("/api/updates", json={"items": [{"agent_id": a, "package": p}]})
        assert r.status_code in (409, 422), r.text
    other = Pc(Browser(app), key, "PC-2")
    other.hello(can_update=False)
    other.report()
    admin.no(409, "POST", "/updates", json={"items": [{"agent_id": 2, "package": "Google.Chrome"}]})  # set to only look
    _ask(admin, (1, "Google.Chrome"))
    assert other.hello()["updates"] == []
    other.call("updates/1", {"state": "running"}, 404)  # not its own
    assert pc.hello(can_update=False)["updates"] == []


@pytest.mark.parametrize(
    ("code", "state", "says"),
    [
        (3010, "done", "Restart"),
        (-1978334967, "done", "Restart"),
        (-1978334975, "failed", "was open"),
        (1, "failed", "code 0x1"),
        (0x8A15002B, "failed", "doesn't fit"),
    ],
)
def test_how_it_went_in_plain_words(admin, pc, code, state, says):
    _ask(admin, (1, "Google.Chrome"))
    pc.call("updates/1", {"state": "running"})
    pc.call("updates/1", {"state": "done", "code": code})
    u = admin.ok("GET", "/agents/1")["updates"][0]
    assert u["state"] == state and says in u["message"]


def test_cancelled_cut_off_and_too_old(admin, pc, db):
    _ask(admin, (1, "Google.Chrome"))
    admin.ok("DELETE", "/updates/1")
    assert pc.hello()["updates"] == [] and pc.call("updates/1", {"state": "running"}) == {"go": False}
    _ask(admin, (1, "Google.Chrome"))
    pc.call("updates/2", {"state": "running"})
    pc.hello()  # a new round while one was running: it was cut off
    _ask(admin, (1, "Google.Chrome"))
    db.execute(update(AppUpdate).where(AppUpdate.id == 3).values(asked_at=datetime.now(UTC) - timedelta(days=8)))
    db.commit()
    assert pc.hello()["updates"] == []
    assert list(db.scalars(select(AppUpdate.state).order_by(AppUpdate.id))) == ["cancelled", "failed", "cancelled"]


def test_forgetting_a_computer(admin, pc):
    admin.ok("DELETE", "/agents/1")
    pc.call("checkin", {}, 401)
    assert admin.ok("GET", "/apps")["apps"] == []


def test_hidden_names_hide_this_too(admin, make, pc):
    v = make("viewer")
    admin.ok("PATCH", "/settings", json={"hide_names": True})
    for p in LOOK:
        v.no(403, "GET", p)
    assert v.ok("GET", "/status")["agents"] == []


def test_the_script_is_handed_out(anon):
    r = anon.get("/agent.ps1")
    text = (Path(__file__).parents[2] / "agent" / "homebase-agent.ps1").read_text("utf-8")
    assert r.status_code == 200 and r.text.replace("\r\n", "\n") == text.replace("\r\n", "\n") and text.isascii()


def test_a_computer_that_just_called_is_on_even_if_it_ignores_pings(admin, pc, small, db):
    from homebase.services import desks
    from homebase.services.probe import Result

    cid = admin.ok("POST", "/computers", json={"label": "PC-1", "ip": "10.9.9.9"})["id"]
    desks.look(db, lambda *_: Result("down", "no answer"))
    assert admin.ok("GET", "/status")["desks"][str(cid)]["on"] is True
