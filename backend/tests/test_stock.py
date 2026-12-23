"""People, laptops and licences."""

from tests.conftest import PASSWORD


def _desk(admin, small, **kw):
    fid = admin.ok("POST", "/floors", json={"place_id": small["place"], "name": "Floor 1", "w": 20, "d": 12})["id"]
    ids = admin.ok(
        "POST",
        f"/floors/{fid}/items",
        json={"items": [{"kind": "desk", "x": 2, "y": 2, "label": "A-1", **kw}, {"kind": "desk", "x": 5, "y": 2, "label": "A-2"}]},
    )["ids"]
    return fid, ids


def _items(admin):
    return {i["label"]: i for f in admin.ok("GET", "/floors")["floors"] for i in f["items"]}


def test_the_seating_list_fills_the_list_of_people(admin, small):
    fid, (a, b) = _desk(admin, small, person="Grace  Hartley", team="Sales")
    admin.ok("PATCH", f"/floors/{fid}/items", json={"items": [{"id": b, "person": "grace hartley"}]})
    people = [p for p in admin.ok("GET", "/people") if p["name"] == "Grace Hartley"]
    assert len(people) == 1 and people[0]["team"] == "Sales" and not people[0]["can_sign_in"]
    # A new team on the person moves their desk along.
    admin.ok("PATCH", f"/people/{people[0]['id']}", json={"team": "Support"})
    assert _items(admin)["A-1"]["team"] == "Support"
    # Twins: the second desk belongs to the one without a seat.
    twin = admin.ok("POST", "/people", json={"name": "Grace Hartley"})["id"]
    admin.ok("PATCH", f"/floors/{fid}/items", json={"items": [{"id": b, "person": None}]})
    admin.ok("PATCH", f"/floors/{fid}/items", json={"items": [{"id": b, "person": "Grace Hartley"}]})
    assert _items(admin)["A-2"]["person_id"] == twin


def test_a_spare_goes_on_a_desk_and_the_old_one_comes_back(admin, small):
    fid, (a, b) = _desk(admin, small, person="Grace", device="PC-1", serial="S1")
    c = admin.ok("POST", "/computers", json={"label": "Spare 1", "device": "PC-9", "serial": "S9"})["id"]
    assert admin.ok("POST", f"/computers/{c}/desk", json={"desk_id": a})["spare"] == "PC-1"
    got = _items(admin)
    assert got["A-1"]["device"] == "PC-9" and got["A-1"]["serial"] == "S9" and got["A-1"]["person"] == "Grace"
    [loose] = admin.ok("GET", "/floors")["loose"]
    assert loose["label"] == "PC-1" and loose["serial"] == "S1" and loose["person"] is None
    admin.ok("POST", f"/computers/{c}/desk", json={"desk_id": b})
    assert admin.ok("GET", "/floors")["loose"] == []
    s = admin.ok("POST", f"/desks/{a}/unplug")["id"]
    admin.no(409, "POST", f"/desks/{a}/unplug")
    admin.no(409, "PUT", f"/computers/{a}", json={"label": "x"})
    admin.ok("DELETE", f"/computers/{s}")
    admin.no(422, "POST", f"/floors/{fid}/items", json={"items": [{"kind": "computer", "x": 1, "y": 1, "label": "x"}]})


def test_someone_leaves(admin, small, make):
    fid, (a, _) = _desk(admin, small, person="Grace", device="PC-1")
    ed = make("editor")
    people = {p["name"]: p["id"] for p in admin.ok("GET", "/people")}
    lic = ed.ok("POST", "/licences", json={"name": "Office", "seats": 1, "people": [people["Grace"]]})["id"]
    ed.no(403, "POST", f"/people/{people['Ana']}/left")
    admin.no(409, "POST", f"/people/{people['Ana']}/left")
    got = ed.ok("POST", f"/people/{people['Grace']}/left")
    assert got == {"desks": ["A-1"], "computers": ["PC-1"], "licences": 1}
    desk = _items(admin)["A-1"]
    assert desk["person"] is None and desk["device"] == "PC-1"
    assert ed.ok("GET", "/licences")[0]["used"] == 0
    ed.no(422, "PUT", f"/licences/{lic}", json={"name": "Office", "seats": 5, "people": [people["Grace"]]})


def test_leaving_ends_the_sign_in(admin, make):
    v = make("viewer")
    vid = next(p["id"] for p in admin.ok("GET", "/people") if p["name"] == "Viewer")
    admin.ok("POST", f"/people/{vid}/left")
    v.no(401, "GET", "/map")
    v.no(401, "POST", "/login", json={"email": "viewer@acme.example", "password": PASSWORD})


def test_licences_never_hold_more_people_than_seats(admin, small):
    ids = [admin.ok("POST", "/people", json={"name": n})["id"] for n in ("A", "B")]
    admin.no(422, "POST", "/licences", json={"name": "CAD", "seats": 1, "people": ids})
    x = admin.ok("POST", "/licences", json={"name": "CAD", "seats": 2, "people": ids, "monthly_cost": 40.5, "renews_on": "2027-03-01"})["id"]
    admin.no(409, "POST", "/licences", json={"name": "CAD", "seats": 2})
    admin.no(422, "PUT", f"/licences/{x}", json={"name": "CAD", "seats": 1, "people": ids})
    assert admin.ok("GET", "/licences")[0]["used"] == 2


def test_editors_cannot_reach_sign_ins(admin, make):
    ed = make("editor")
    ana = next(p["id"] for p in ed.ok("GET", "/people") if p["name"] == "Ana")
    ed.no(422, "PATCH", f"/people/{ana}", json={"email": "evil@acme.example"})
    ed.no(422, "POST", "/people", json={"name": "X", "role": "admin"})
    ed.no(403, "PATCH", f"/users/{ana}", json={"password": PASSWORD})


def test_a_camera_keeps_its_view(admin, small):
    fid = admin.ok("POST", "/floors", json={"place_id": small["place"], "name": "Floor 1", "w": 20, "d": 12})["id"]
    c = admin.ok("POST", f"/floors/{fid}/items", json={"items": [{"kind": "camera", "x": 2, "y": 2, "label": "Cam"}]})["ids"][0]
    got = _items(admin)["Cam"]
    assert (got["view"], got["angle"], got["aim"], got["reach"]) == ("cone", 90, 180, 10)
    admin.ok("PATCH", f"/floors/{fid}/items", json={"items": [{"id": c, "view": "round", "reach": 6}]})
    assert _items(admin)["Cam"]["view"] == "round"
    admin.no(422, "PATCH", f"/floors/{fid}/items", json={"items": [{"id": c, "aim": 360}]})
