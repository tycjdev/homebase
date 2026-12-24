from datetime import UTC, datetime, timedelta

import pytest

from homebase.models import Checker, Incident
from homebase.services import desks
from homebase.services.probe import Result

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 40


@pytest.fixture
def floor(admin, small):
    fid = admin.ok("POST", "/floors", json={"place_id": small["place"], "name": "Floor 1", "w": 20, "d": 10})["id"]
    ids = admin.ok("POST", f"/floors/{fid}/items", json={"items": [
        {"kind": "desk", "x": 2, "y": 2, "label": "A-1", "person": "Grace Hartley", "device": "PC-GRACE", "ip": "10.0.1.5", "switch_id": small["switch"], "notes": "Grace likes mornings"},
        {"kind": "desk", "x": 4, "y": 2, "label": "A-2"},
        {"kind": "rack", "x": 8, "y": 2, "label": "Rack A", "slots": [{"u": 40, "system_id": small["switch"]}, {"u": 1, "h": 3, "name": "UPS"}]},
    ]})["ids"]  # fmt: skip
    return {**small, "floor": fid, "a1": ids[0], "a2": ids[1], "rack": ids[2]}


def items(c, n=0):
    return {i["label"]: i for i in c.ok("GET", "/floors")["floors"][n]["items"]}


def test_a_floor_comes_back_as_drawn(admin, floor):
    r = admin.ok("POST", f"/floors/{floor['floor']}/rooms", json={"name": "Admin", "x": 15, "y": 0, "w": 9, "d": 4, "door": "s"})["id"]
    f = admin.ok("GET", "/floors")["floors"][0]
    assert f["rooms"][0] == {"id": r, "name": "Admin", "kind": "office", "x": 11, "y": 0, "w": 9, "d": 4, "door": "s", "door_at": 0.5}
    got = items(admin)
    assert got["A-1"]["person"] == "Grace Hartley" and got["A-2"]["person"] is None
    assert [(s["u"], s["h"], s["name"]) for s in got["Rack A"]["slots"]] == [(40, 1, None), (1, 3, "UPS")]


def test_many_things_move_at_once_and_stay_inside(admin, floor):
    before = len(admin.ok("GET", "/changes"))
    admin.ok("PATCH", f"/floors/{floor['floor']}/items", json={"items": [{"id": floor["a1"], "x": 99, "y": 3}, {"id": floor["a2"], "turn": 2}]})
    got = items(admin)
    assert (got["A-1"]["x"], got["A-1"]["y"], got["A-2"]["turn"], got["A-1"]["person"]) == (20, 3, 2, "Grace Hartley")
    assert len(admin.ok("GET", "/changes")) == before  # moving a desk isn't news
    admin.no(409, "PATCH", f"/floors/{floor['floor']}/items", json={"items": [{"id": floor["a1"], "x": 1}, {"id": 999, "x": 1}]})
    assert items(admin)["A-1"]["x"] == 20
    admin.ok("PATCH", f"/floors/{floor['floor']}", json={"w": 5})
    assert items(admin)["A-1"]["x"] == 5


def test_names_can_be_hidden_from_viewers(admin, make, floor):
    v, e = make("viewer"), make("editor")
    assert "Grace" in v.get("/api/floors").text
    admin.ok(
        "PATCH",
        f"/floors/{floor['floor']}/items",
        json={"items": [{"id": floor["a1"], "person": "Grace H", "device": "GRACE-2", "team": "Admin"}]},
    )
    admin.ok("PATCH", "/settings", json={"hide_names": True})
    for path in ("/floors", "/changes", "/map", "/status"):
        assert "grace" not in v.get("/api" + path).text.lower(), path
    assert v.ok("GET", "/floors")["names_hidden"] and items(v)["A-1"]["taken"] and not items(v)["A-2"]["taken"]
    assert items(e)["A-1"]["person"] == "Grace H"


def test_racks_hold_each_thing_once(admin, floor):
    rack = floor["rack"]
    for slots, why in (
        ([{"u": 42, "h": 2, "name": "Tall"}], "above the top"), ([{"u": 1, "h": 2, "name": "A"}, {"u": 2, "name": "B"}], "share slot 2"),
        ([{"u": 1}], "name"), ([{"u": 1, "system_id": 999}], "Pick each"), ([{"u": i, "system_id": floor["files"]} for i in (1, 2)], "Pick each"),
    ):  # fmt: skip
        assert why in admin.no(422, "PUT", f"/items/{rack}/slots", json={"slots": slots})["detail"]
    assert len(items(admin)["Rack A"]["slots"]) == 2  # a refused change changes nothing
    admin.no(409, "PUT", f"/items/{floor['a1']}/slots", json={"slots": [{"u": 1, "name": "x"}]})
    r = admin.no(
        422,
        "POST",
        f"/floors/{floor['floor']}/items",
        json={"items": [{"kind": "rack", "x": 1, "y": 1, "label": "B", "slots": [{"u": 1, "system_id": floor["switch"]}]}]},
    )
    assert "another rack" in r["detail"] and "B" not in items(admin)
    assert "slot 40" in admin.no(422, "PATCH", f"/floors/{floor['floor']}/items", json={"items": [{"id": rack, "units": 12}]})["detail"]


def test_removing_a_system_leaves_the_desks(admin, floor):
    admin.ok("DELETE", f"/systems/{floor['switch']}")
    got = items(admin)
    assert got["A-1"]["switch_id"] is None and [s["name"] for s in got["Rack A"]["slots"]] == ["UPS"]


def test_a_place_with_a_plan_stays(admin, floor):
    p = admin.ok("POST", "/places", json={"name": "Annex"})["id"]
    f = admin.ok("POST", "/floors", json={"place_id": p, "name": "Ground", "w": 10, "d": 10})["id"]
    admin.no(409, "POST", "/floors", json={"place_id": p, "name": "Ground", "w": 10, "d": 10})
    assert "floor plan" in admin.no(409, "DELETE", f"/places/{p}")["detail"]
    admin.ok("DELETE", f"/floors/{f}")
    admin.ok("DELETE", f"/places/{p}")


def test_only_real_pictures(admin, anon, floor):
    url = f"/floors/{floor['floor']}/picture"
    admin.no(404, "GET", url)
    for bad in (b"<svg onload=alert(1)>", b"<html>", b""):
        admin.no(422, "PUT", url, content=bad, headers={"content-type": "image/png"})
    admin.no(413, "PUT", url, content=PNG + b"0" * (6 * 1024 * 1024))
    admin.ok("PUT", url, content=PNG)
    r = admin.get("/api" + url)
    assert r.content == PNG and r.headers["content-type"] == "image/png" and r.headers["x-content-type-options"] == "nosniff"
    assert admin.ok("GET", "/floors")["floors"][0]["picture"] == 1
    admin.ok("DELETE", url)
    assert admin.ok("GET", "/floors")["floors"][0]["picture"] is None


def test_a_computer_that_is_off_never_raises_an_alarm(admin, db, floor):
    now = datetime.now(UTC)
    on, off = (lambda *_: Result("up")), (lambda *_: Result("down", "silent"))
    seen = lambda t: desks.states(db, t)[floor["a1"]]["on"]  # noqa: E731
    assert seen(now) is None
    assert desks.look(db, on, now) == 1 and seen(now) is True
    assert desks.look(db, off, now + timedelta(minutes=1)) == 0  # not again so soon
    later = now + timedelta(minutes=6)
    assert desks.look(db, off, later) == 1 and seen(later) is False
    assert db.query(Incident).count() == 0 and admin.ok("GET", "/emails") == []
    assert seen(later + timedelta(minutes=20)) is None  # old news isn't news
    db.add(Checker(id=1, blind=True))
    db.commit()
    assert desks.look(db, off, later + timedelta(minutes=30)) == 0
    admin.ok("PATCH", f"/floors/{floor['floor']}/items", json={"items": [{"id": floor["a1"], "ip": "10.0.1.6"}]})
    db.expire_all()
    assert desks.states(db)[floor["a1"]] == {"on": None, "seen": None}
