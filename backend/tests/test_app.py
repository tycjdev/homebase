import io
from datetime import UTC, datetime

import pytest
from sqlalchemy import select

from homebase.models import Change, Need, Org, System, UseGroup
from tests.conftest import PASSWORD

READS = ["/map", "/floors", "/status", "/history", "/changes", "/azure", "/plans", "/export.csv", "/import/template.csv"]
WRITES = [
    ("POST", "/places"), ("PATCH", "/places/1"), ("DELETE", "/places/1"), ("PUT", "/layout"), ("POST", "/systems"), ("PATCH", "/systems/1"),
    ("DELETE", "/systems/1"), ("POST", "/systems/1/confirm"), ("PUT", "/systems/1/spot"), ("PUT", "/systems/1/needs"), ("POST", "/groups"),
    ("PATCH", "/groups/1"), ("DELETE", "/groups/1"), ("POST", "/uses"), ("PUT", "/uses/1"), ("DELETE", "/uses/1"), ("POST", "/suppliers"),
    ("PATCH", "/suppliers/1"), ("DELETE", "/suppliers/1"), ("POST", "/systems/1/checks"), ("PUT", "/checks/1"), ("DELETE", "/checks/1"),
    ("POST", "/checks/try"), ("POST", "/azure/1/place"), ("PATCH", "/azure/1"), ("POST", "/import"), ("POST", "/import/preview"),
    ("POST", "/plans"), ("PATCH", "/plans/1"), ("DELETE", "/plans/1"),
    ("POST", "/floors"), ("PATCH", "/floors/1"), ("DELETE", "/floors/1"), ("PUT", "/floors/1/picture"), ("DELETE", "/floors/1/picture"),
    ("POST", "/floors/1/rooms"), ("PATCH", "/rooms/1"), ("DELETE", "/rooms/1"), ("POST", "/floors/1/items"), ("PATCH", "/floors/1/items"),
    ("POST", "/floors/1/items/remove"), ("PUT", "/items/1/slots"), ("POST", "/demo/systems/1"),
]  # fmt: skip
ADMIN = [
    ("GET", "/users"),
    ("POST", "/users"),
    ("PATCH", "/users/1"),
    ("GET", "/settings"),
    ("PATCH", "/settings"),
    ("GET", "/emails"),
    ("POST", "/emails/test"),
]


def test_every_address_is_covered(app):
    """A new address has to be added to one of the lists above, so nobody forgets to protect it."""
    listed = {("GET", r) for r in READS} | set(WRITES) | set(ADMIN)
    listed = {(m, p.replace("/1", "/{}")) for m, p in listed}
    free = {("GET", "/session"), ("POST", "/setup"), ("POST", "/login"), ("POST", "/logout"), ("PATCH", "/me")}
    also_reads = {("GET", "/systems/{}/checks"), ("GET", "/systems/{}/uptime"), ("GET", "/plans/{}"), ("GET", "/floors/{}/picture")}
    import re

    from homebase.api import account, floors, map, more, watch

    real = {(m, re.sub(r"{\w+}", "{}", r.path)) for mod in (account, floors, map, more, watch) for r in mod.router.routes for m in r.methods}
    assert real == listed | free | also_reads


def test_strangers_see_nothing(anon, admin):
    for path in [*READS, "/systems/1/checks", "/systems/1/uptime", "/plans/1", "/floors/1/picture"]:
        anon.no(401, "GET", path)
    for method, path in WRITES + ADMIN:
        anon.no(401, method, path)
    s = anon.ok("GET", "/session")
    assert s["ready"] and s["user"] is None and s["company"] is None


def test_viewers_only_look(make):
    v = make("viewer")
    for path in READS:
        assert v.get("/api" + path).status_code == 200, path
    for method, path in WRITES + ADMIN:
        v.no(403, method, path)


def test_editors_are_not_admins(make):
    e = make("editor")
    for method, path in ADMIN:
        e.no(403, method, path)


def test_setup_only_once(anon, admin):
    anon.no(409, "POST", "/setup", json={"company": "X", "name": "X", "email": "x@x.example", "password": PASSWORD})


def test_changes_need_the_security_token(admin):
    r = admin.post("/api/places", json={"name": "A"}, headers={"x-csrf-token": "wrong"})
    assert r.status_code == 403
    assert not admin.ok("GET", "/map")["places"]


def test_guessing_passwords_is_slowed(anon, admin):
    for _ in range(10):
        anon.no(401, "POST", "/login", json={"email": "ana@acme.example", "password": "nope"})
    anon.no(429, "POST", "/login", json={"email": "ana@acme.example", "password": PASSWORD})


def test_people(admin, make, app):
    e = make("editor")
    uid = next(u["id"] for u in admin.ok("GET", "/users") if u["role"] == "editor")
    admin.no(409, "PATCH", "/users/1", json={"role": "viewer"})
    admin.no(409, "PATCH", "/users/1", json={"is_active": False})
    admin.ok("PATCH", f"/users/{uid}", json={"is_active": False})
    e.no(401, "GET", "/map")
    admin.no(422, "POST", "/users", json={"name": "B", "email": "b@x.example", "password": "short"})
    admin.no(409, "POST", "/users", json={"name": "B", "email": "ANA@acme.example", "password": PASSWORD})
    admin.no(422, "PATCH", "/me", json={"new_password": "Another-one-1", "current_password": "wrong"})
    admin.ok("PATCH", "/me", json={"new_password": "Another-one-1", "current_password": PASSWORD})
    admin.ok("GET", "/map")


def test_map_and_history_of_changes(admin, small, db):
    m = admin.ok("GET", "/map")
    assert [s["name"] for s in m["systems"]] == ["switch", "files", "wifi"]
    before = m["revision"]
    admin.ok(
        "PATCH",
        f"/systems/{small['files']}",
        json={"cores": 8, "ram_gb": 64, "monthly_cost": 65.5, "support_until": "2028-01-31", "ip": " 10.0.0.9 "},
    )
    m = admin.ok("GET", "/map")
    f = m["systems"][1]
    assert (f["cores"], f["ram_gb"], f["monthly_cost"], f["ip"], f["support_until"]) == (8, 64, 65.5, "10.0.0.9", "2028-01-31")
    assert m["revision"] > before
    c = admin.ok("GET", f"/changes?system_id={small['files']}")[0]
    assert c["who"] == "Ana" and c["fields"]["cores"] == [None, 8]
    admin.ok("PATCH", f"/systems/{small['files']}", json={"ip": ""})
    assert admin.ok("GET", "/map")["systems"][1]["ip"] is None


@pytest.mark.parametrize("bad", [
    {"cores": 0}, {"cores": 1.5}, {"disk_gb": 10, "disk_used_gb": 11}, {"disk_used_gb": 5}, {"monthly_cost": -1}, {"name": "x" * 81},
    {"place_id": 999}, {"supplier_id": 999}, {"kind": "spaceship"}, {"support_until": "2028-13-01"}, {"support_until": "0208-01-01"},
    {"nope": 1}, {"notes": "a\x00b"}, {"ram_gb": "NaN"},
])  # fmt: skip
def test_nonsense_is_refused_kindly(admin, small, bad):
    r = admin.no(422, "PATCH", f"/systems/{small['files']}", json=bad)
    assert r["errors"] and r["errors"][0]["field"]


def test_same_name_same_place(admin, small):
    r = admin.no(409, "POST", "/systems", json={"name": "files", "place_id": small["place"]})
    assert "already" in r["detail"]
    admin.no(409, "PATCH", f"/systems/{small['wifi']}", json={"name": "files"})
    admin.no(409, "POST", "/places", json={"name": "Office"})


def test_removing_things_leaves_no_loose_ends(admin, small, db):
    admin.no(409, "DELETE", f"/places/{small['place']}")
    admin.ok("DELETE", f"/systems/{small['wifi']}")
    assert db.scalar(select(UseGroup)).path == []
    admin.ok("DELETE", f"/systems/{small['switch']}")
    m = admin.ok("GET", "/map")
    assert m["needs"] == [] and m["uses"][0]["needs"] == [small["files"]]


def test_backup_need_becomes_ordinary_when_its_partner_goes(admin, small, db):
    b = admin.ok("POST", "/systems", json={"name": "switch 2", "place_id": small["place"]})["id"]
    admin.ok(
        "PUT",
        f"/systems/{small['files']}/needs",
        json={"needs": [{"needs_id": small["switch"], "either": 1}, {"needs_id": b, "either": 1}]},
    )
    admin.ok("DELETE", f"/systems/{b}")
    assert db.get(Need, (small["files"], small["switch"])).either is None
    admin.no(422, "PUT", f"/systems/{small['files']}/needs", json={"needs": [{"needs_id": small["files"]}]})
    admin.no(422, "PUT", f"/systems/{small['files']}/needs", json={"needs": [{"needs_id": 9999}]})


def test_moving(admin, small, db):
    p2 = admin.ok("POST", "/places", json={"name": "Shop", "kind": "branch"})["id"]
    admin.ok("PUT", f"/systems/{small['files']}/spot", json={"place_id": p2, "col": 1, "row": 2, "others": {}})
    s = db.get(System, small["files"])
    assert (s.place_id, s.col, s.row) == (p2, 1, 2)
    admin.ok("PUT", "/layout", json={"places": [{"id": p2, "x": 4, "y": -3}]})
    admin.ok("PUT", "/layout", json={"places": []})
    m = admin.ok("GET", "/map")
    assert m["places"][1]["x"] is None and m["systems"][1]["col"] is None


CSV = """Hostname;Site;Type;IP;CPU;Memory;Disk Size;Warranty End;Depends on;Vendor;Colour
web1;Cloud;VM;10.1.1.1;4;16 GB;0.5 TB;31/12/2028;db1;Microsoft;red
db1;Cloud;database;10.1.1.2;8;64;"1,024";2028-02-01;;;blue
db1;Cloud;database;;;;;;;;
;Cloud;vm;;;;;;;;
old;Office;typewriter;;many;;;03/04/2028;ghost;;
files;office;server;10.0.0.9;;;;;switch;;
"""


def test_import(admin, small, db):
    p = admin.ok("POST", "/import/preview", content=CSV.encode())
    what = {r["row"]: r["what"] for r in p["rows"]}
    assert what == {2: "add", 3: "add", 4: "skip", 5: "skip", 6: "add", 7: "update"}
    assert p["new_places"] == ["Cloud"] and p["ignored"] == ["Colour"]
    assert len(next(r for r in p["rows"] if r["row"] == 6)["problems"]) == 4  # type, cores, date, missing need
    assert len(admin.ok("GET", "/map")["systems"]) == 3  # a preview saves nothing
    assert admin.ok("POST", "/import", content=CSV.encode()) == {"added": 3, "updated": 1, "linked": 1}
    m = {s["name"]: s for s in admin.ok("GET", "/map")["systems"]}
    assert (m["web1"]["disk_gb"], m["web1"]["ram_gb"], m["web1"]["support_until"]) == (500, 16, "2028-12-31")
    assert m["db1"]["disk_gb"] == 1024 and m["old"]["support_until"] is None and m["web1"]["maker"] == "Microsoft"
    assert admin.ok("POST", "/import", content=CSV.encode()) == {"added": 0, "updated": 0, "linked": 0}  # twice is harmless


def test_export_comes_back_the_same(admin, small):
    admin.ok("PATCH", f"/systems/{small['files']}", json={"notes": '=HYPERLINK("http://x")', "cores": 4})
    out = admin.get("/api/export.csv").content
    assert b"'=HYPERLINK" in out
    assert admin.ok("POST", "/import", content=out) == {"added": 0, "updated": 0, "linked": 0}


def test_import_excel_and_rubbish(admin):
    from openpyxl import Workbook

    wb = Workbook()
    wb.active.append(["Our machines"])
    wb.active.append(["Name", "Place", "Cores", "Support ends"])
    wb.active.append(["a", "Office", 4, datetime(2028, 5, 1)])
    b = io.BytesIO()
    wb.save(b)
    assert admin.ok("POST", "/import", content=b.getvalue())["added"] == 1
    s = admin.ok("GET", "/map")["systems"][0]
    assert s["cores"] == 4 and s["support_until"] == "2028-05-01"
    for junk in (b"", b"PK\x03\x04nope", b"\x89PNG\r\n\x00\x00", b"a,b\n1,2", b"Name\n", b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        assert "detail" in admin.no(422, "POST", "/import/preview", content=junk)
    admin.no(413, "POST", "/import/preview", content=b"x" * (5 * 1024 * 1024 + 1))


def test_plans(admin, small, make):
    pid = admin.ok("POST", "/plans", json={"name": "Second switch"})["id"]
    p = admin.ok("GET", f"/plans/{pid}")
    assert "serial" not in p["doc"]["systems"][0]
    doc = p["doc"]
    doc["systems"].append({**doc["systems"][0], "id": -1, "name": "switch B", "monthly_cost": 20})
    doc["needs"] = [
        {"system_id": small["files"], "needs_id": small["switch"], "either": 1},
        {"system_id": small["files"], "needs_id": -1, "either": 1},
    ]
    assert admin.ok("PATCH", f"/plans/{pid}", json={"version": 1, "doc": doc}) == {"version": 2}
    admin.no(409, "PATCH", f"/plans/{pid}", json={"version": 1, "doc": doc})
    doc["needs"].append({"system_id": 1, "needs_id": 12345, "either": None})
    admin.no(422, "PATCH", f"/plans/{pid}", json={"version": 2, "doc": doc})
    assert len(admin.ok("GET", "/map")["systems"]) == 3  # the real map never moves
    admin.ok("DELETE", f"/plans/{pid}")


def test_settings(admin, db):
    admin.ok("PATCH", "/settings", json={"name": "Acme Two", "currency": "EUR", "anchor": "10.0.0.1:443"})
    assert db.get(Org, 1).currency == "EUR"
    admin.no(422, "PATCH", "/settings", json={"anchor": "-oops"})
    admin.no(422, "PATCH", "/settings", json={"currency": "euros"})
    assert admin.ok("POST", "/emails/test") == {"to": "ana@acme.example", "email_on": False}


def test_change_log_is_kept(admin, small, db):
    admin.ok("DELETE", f"/systems/{small['files']}")
    assert db.scalar(select(Change).where(Change.summary == "Removed files")).who == "Ana"


def test_pages_and_headers(anon):
    r = anon.get("/health")
    assert r.json()["status"] == "ok" and "script-src 'self'" in r.headers["content-security-policy"]
    assert anon.get("/api/nope").status_code == 404
    assert anon.get("/js/../../backend/pyproject.toml").status_code == 404
    assert anon.get("/js/%2e%2e/%2e%2e/backend/pyproject.toml").status_code == 404


def test_demo_loads(db):
    from homebase.demo import load

    load(db, 60)
    assert len(list(db.scalars(select(System)))) >= 60
    assert datetime.now(UTC)
