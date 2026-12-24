"""Tickets, the page for staff, and the tickets the map opens by itself."""

from datetime import UTC, datetime, timedelta

import pytest

from homebase.models import Checker, Email, Incident, Org, Ticket
from homebase.services import alerts, helpdesk
from tests.conftest import PASSWORD, Browser

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 40


@pytest.fixture
def office(admin, small, app):
    """Grace sits at a desk on the switch. Omar works at another place."""
    fid = admin.ok("POST", "/floors", json={"place_id": small["place"], "name": "Floor 1", "w": 20, "d": 12})["id"]
    a = admin.ok(
        "POST",
        f"/floors/{fid}/items",
        json={"items": [{"kind": "desk", "x": 2, "y": 2, "label": "A-1", "person": "Grace Hartley", "device": "PC-1", "switch_id": small["switch"]}]},
    )["ids"][0]
    other = admin.ok("POST", "/places", json={"name": "Store"})["id"]
    who = {}
    grace = next(p for p in admin.ok("GET", "/people") if p["name"] == "Grace Hartley")["id"]
    admin.ok("PATCH", f"/users/{grace}", json={"email": "grace@acme.example", "password": PASSWORD})
    omar = admin.ok("POST", "/users", json={"name": "Omar", "email": "omar@acme.example", "password": PASSWORD})["id"]
    admin.ok("PATCH", f"/people/{omar}", json={"place_id": other})
    for name in ("grace", "omar"):
        who[name] = Browser(app)
        who[name].ok("POST", "/login", json={"email": f"{name}@acme.example", "password": PASSWORD})
    return {**small, **who, "floor": fid, "desk": a, "grace_id": grace, "omar_id": omar, "store": other}


def stop(admin, db, sid, minutes=5):
    now = datetime.now(UTC)
    if db.get(Checker, 1) is None:
        db.add(Checker(id=1, last_pass_at=now))
    cid = admin.ok("POST", f"/systems/{sid}/checks", json={"kind": "ping", "target": "10.0.0.2"})["id"]
    i = Incident(
        check_id=cid, system_id=sid, system_name="switch, Office", state="down", reason="It didn't answer the ping", started_at=now - timedelta(minutes=minutes)
    )
    db.add(i)
    db.commit()
    alerts.review(db, now)
    return i


def test_staff_see_only_their_own_page(admin, office):
    g = office["grace"]
    for url in (
        "/map",
        "/floors",
        "/status",
        "/tickets",
        "/people",
        "/licences",
        "/work",
        "/guides",
        "/history",
        "/changes",
        "/users",
        "/settings",
        "/export.csv",
    ):
        g.no(403, "GET", url)
    t = g.ok("POST", "/my/tickets", json={"title": "Mouse is broken"})["id"]
    g.no(403, "PATCH", f"/tickets/{t}", json={"status": "solved"})
    g.no(403, "POST", f"/tickets/{t}/notes", json={"text": "x"})
    office["omar"].no(404, "GET", f"/my/tickets/{t}")
    office["omar"].no(404, "POST", f"/my/tickets/{t}/notes", json={"text": "hi"})
    got = admin.ok("GET", f"/tickets/{t}")
    assert got["requester"] == "Grace Hartley" and got["item_id"] == office["desk"] and got["due_at"]


def test_private_notes_stay_private(admin, office):
    g = office["grace"]
    t = g.ok("POST", "/my/tickets", json={"title": "Excel closes", "body": "Every time"})["id"]
    admin.ok("POST", f"/tickets/{t}/notes", json={"text": "Probably the add-in", "private": True})
    admin.ok("POST", f"/tickets/{t}/notes", json={"text": "Please restart it"})
    mine = g.ok("GET", f"/my/tickets/{t}")
    assert [n["body"] for n in mine["notes"] if n["kind"] != "event"] == ["Please restart it"]
    assert mine["status"] == "doing" and "affected" not in mine and "joined" not in mine


def test_waiting_stops_the_clock_and_an_answer_starts_it(admin, office, db):
    g = office["grace"]
    t = g.ok("POST", "/my/tickets", json={"title": "Slow"})["id"]
    admin.ok("POST", f"/tickets/{t}/notes", json={"text": "Which program?", "status": "waiting"})
    row = db.get(Ticket, t)
    due = row.due_at
    org = db.get(Org, 1)
    org.open_from, org.open_to, org.open_days = 0, 24, [1, 2, 3, 4, 5, 6, 7]
    row.waiting_since = datetime.now(UTC) - timedelta(hours=3)
    db.commit()
    g.ok("POST", f"/my/tickets/{t}/notes", json={"text": "All of them"})
    db.refresh(row)
    assert row.status == "doing" and timedelta(hours=2, minutes=59) < row.due_at - due < timedelta(hours=3, minutes=1)


def test_working_hours():
    org = Org(id=1, name="x", timezone="America/New_York", open_from=8, open_to=17, open_days=[1, 2, 3, 4, 5], goals={})
    friday = datetime(2026, 12, 18, 21, 0, tzinfo=UTC)  # 16:00 in New York
    assert helpdesk.add_hours(org, friday, timedelta(hours=4)) == datetime(2026, 12, 21, 16, 0, tzinfo=UTC)
    assert helpdesk.worked(org, friday, datetime(2026, 12, 21, 16, 0, tzinfo=UTC)) == timedelta(hours=4)
    day = Org(id=1, name="x", timezone="UTC", open_from=0, open_to=24, open_days=[1, 2, 3, 4, 5, 6, 7], goals={})
    assert helpdesk.worked(day, friday, friday + timedelta(days=9, hours=1)) == timedelta(days=9, hours=1)


def test_an_outage_opens_one_ticket_and_people_join_it(admin, office, db):
    i = stop(admin, db, office["switch"])
    [t] = admin.ok("GET", "/tickets")["tickets"]
    assert t["outage"] and t["priority"] == "urgent" and t["system_id"] == office["switch"]
    full = admin.ok("GET", f"/tickets/{t['id']}")
    assert full["affected"] == [office["grace_id"]]  # not Omar, who works somewhere else
    assert "1 person lost the network" in full["body"]
    alerts.review(db, datetime.now(UTC))
    assert len(admin.ok("GET", "/tickets")["tickets"]) == 1

    g, o = office["grace"], office["omar"]
    [known] = g.ok("GET", "/my")["known"]
    assert known["say"] == "The network is down" and not known["joined"]
    assert o.ok("GET", "/my")["known"] == []
    o.no(409, "POST", "/my/tickets", json={"title": "Me too", "same_as": t["id"]})
    mine = g.ok("POST", "/my/tickets", json={"title": "No internet", "same_as": t["id"]})["id"]
    g.no(409, "POST", "/my/tickets", json={"title": "Still no internet", "same_as": t["id"]})
    assert [k["id"] for k in admin.ok("GET", f"/tickets/{t['id']}")["joined"]] == [mine]
    # An answer on the outage reaches everyone who joined.
    admin.ok("POST", f"/tickets/{t['id']}/notes", json={"text": "New switch on its way"})
    assert "New switch on its way" in [n["body"] for n in g.ok("GET", f"/my/tickets/{mine}")["notes"]]

    i.ended_at = datetime.now(UTC)
    db.commit()
    alerts.review(db, datetime.now(UTC))
    full = admin.ok("GET", f"/tickets/{t['id']}")
    assert full["back_at"] and full["status"] == "doing"  # someone picked it up, so they close it
    admin.ok("PATCH", f"/tickets/{t['id']}", json={"status": "solved"})
    assert g.ok("GET", f"/my/tickets/{mine}")["status"] == "solved"
    # Saying it isn't fixed opens only their own ticket again.
    g.ok("POST", f"/my/tickets/{mine}/notes", json={"text": "Mine still doesn't work"})
    got = admin.ok("GET", f"/tickets/{mine}")
    assert got["status"] != "solved" and got["parent"] is None
    assert admin.ok("GET", f"/tickets/{t['id']}")["status"] == "solved"


def test_a_short_blip_closes_itself_and_comes_back_on_the_same_ticket(admin, office, db):
    i = stop(admin, db, office["switch"])
    i.ended_at = datetime.now(UTC)
    db.commit()
    alerts.review(db, datetime.now(UTC))
    t = db.query(Ticket).one()
    assert t.status == "solved"
    db.add(Incident(check_id=i.check_id, system_id=i.system_id, system_name="switch", state="down", reason="Again", started_at=datetime.now(UTC)))
    db.commit()
    alerts.review(db, datetime.now(UTC) + timedelta(minutes=3))
    db.expire_all()
    t = db.query(Ticket).one()
    assert t.status == "new" and t.back_at is None


def test_editing_the_check_never_claims_it_works(admin, office, db):
    i = stop(admin, db, office["switch"])
    admin.ok("PUT", f"/checks/{i.check_id}", json={"kind": "ping", "target": "10.0.0.9"})
    alerts.review(db, datetime.now(UTC))
    full = admin.ok("GET", f"/tickets/{db.query(Ticket).one().id}")
    assert full["status"] == "new" and "nobody knows" in full["notes"][-1]["body"]


def test_approved_work_keeps_the_alarm_quiet_until_it_runs_over(admin, office, make, db):
    now = datetime.now(UTC)
    body = {
        "title": "Swap switch",
        "starts_at": (now - timedelta(minutes=30)).isoformat(),
        "ends_at": (now + timedelta(minutes=30)).isoformat(),
        "systems": [office["switch"]],
    }
    ed = make("editor")
    w = ed.ok("POST", "/work", json=body)["id"]
    ed.no(409, "POST", f"/work/{w}/ask")  # no way back written down
    ed.ok("PUT", f"/work/{w}", json={**body, "way_back": "Old one back in"})
    ed.ok("POST", f"/work/{w}/ask")
    ed.no(403, "POST", f"/work/{w}/decide", json={"ok": True})
    admin.no(422, "POST", f"/work/{w}/decide", json={"ok": False})
    admin.ok("POST", f"/work/{w}/decide", json={"ok": True})
    got = admin.ok("GET", "/work")[0]
    assert got["impact"]["desks"] == 1 and got["impact"]["uses"] == ["Shared files"] and got["status"] == "approved"
    stop(admin, db, office["switch"])
    assert db.query(Ticket).count() == 0 and db.query(Email).filter(Email.key.like("broke:%")).count() == 0
    assert db.query(Incident).one().planned == "Swap switch"
    alerts.review(db, now + timedelta(minutes=40))
    assert db.query(Ticket).count() == 1


def test_changing_approved_work_needs_a_new_yes(admin, small, make):
    now = datetime.now(UTC)
    body = {
        "title": "Update",
        "way_back": "Undo",
        "starts_at": (now + timedelta(days=1)).isoformat(),
        "ends_at": (now + timedelta(days=1, hours=1)).isoformat(),
        "systems": [small["files"]],
    }
    ed = make("editor")
    w = ed.ok("POST", "/work", json=body)["id"]
    ed.no(409, "POST", f"/work/{w}/finish", json={"ok": True})
    ed.ok("POST", f"/work/{w}/ask")
    admin.ok("POST", f"/work/{w}/decide", json={"ok": True})
    ed.ok("PUT", f"/work/{w}", json={**body, "systems": [small["switch"]]})
    assert admin.ok("GET", "/work")[0]["status"] == "draft"
    ed.no(422, "PUT", f"/work/{w}", json={**body, "ends_at": body["starts_at"]})
    ed.no(422, "PUT", f"/work/{w}", json={**body, "ends_at": (now + timedelta(days=60)).isoformat()})
    ed.ok("POST", f"/work/{w}/ask")
    admin.ok("POST", f"/work/{w}/decide", json={"ok": True})
    ed.ok("POST", f"/work/{w}/finish", json={"ok": True, "result": "Fine"})
    ed.no(409, "DELETE", f"/work/{w}")


def test_nobody_approves_their_own_work_unless_they_are_alone(admin, small, make):
    now = datetime.now(UTC)
    body = {
        "title": "Update",
        "way_back": "Undo",
        "starts_at": (now + timedelta(days=1)).isoformat(),
        "ends_at": (now + timedelta(days=1, hours=1)).isoformat(),
        "systems": [small["files"]],
    }
    a, b = (admin.ok("POST", "/work", json=body)["id"] for _ in range(2))
    admin.ok("POST", f"/work/{a}/ask")
    admin.ok("POST", f"/work/{a}/decide", json={"ok": True})
    second = admin.ok("POST", "/users", json={"name": "Two", "email": "two@acme.example", "role": "admin", "password": PASSWORD})
    assert second
    admin.ok("POST", f"/work/{b}/ask")
    admin.no(409, "POST", f"/work/{b}/decide", json={"ok": True})


def test_pictures(admin, office, anon):
    g = office["grace"]
    t = g.ok("POST", "/my/tickets", json={"title": "See picture"})["id"]
    f = g.ok("POST", f"/tickets/{t}/files", content=PNG)["id"]
    g.no(422, "POST", f"/tickets/{t}/files", content=b"<svg onload=alert(1)>")
    office["omar"].no(404, "POST", f"/tickets/{t}/files", content=PNG)
    office["omar"].no(404, "GET", f"/files/{f}")
    anon.no(401, "GET", f"/files/{f}")
    r = admin.get(f"/api/files/{f}")
    assert r.headers["content-type"] == "image/png" and r.content == PNG


def test_hidden_names_hide_tickets_too(admin, office, make):
    v = make("viewer")
    office["grace"].ok("POST", "/my/tickets", json={"title": "Grace needs help"})
    assert v.ok("GET", "/tickets")["tickets"] and v.ok("GET", "/status")["tickets"] and v.ok("GET", "/people")
    admin.ok("PATCH", "/settings", json={"hide_names": True})
    v.no(403, "GET", "/tickets")
    assert v.ok("GET", "/status")["tickets"] == [] and v.ok("GET", "/people") == []
    assert v.ok("POST", "/my/tickets", json={"title": "Viewers can ask too"})


def test_joining_and_search(admin, office):
    g = office["grace"]
    a, b = (g.ok("POST", "/my/tickets", json={"title": x})["id"] for x in ("Printer 100%", "Printer stripes"))
    admin.no(422, "PATCH", f"/tickets/{a}", json={"parent_id": a})
    admin.ok("PATCH", f"/tickets/{a}", json={"parent_id": b})
    admin.no(422, "PATCH", f"/tickets/{b}", json={"parent_id": a})
    admin.no(422, "PATCH", f"/tickets/{b}", json={"assignee_id": office["grace_id"]})
    found = lambda q: {t["id"] for t in admin.ok("GET", "/tickets", params={"q": q})["tickets"]}  # noqa: E731
    assert found("100%") == {a} and found("grace") == {a, b} and found(f"#{b}") == {b} and found("nothing") == set()
    admin.ok("PATCH", f"/tickets/{a}", json={"parent_id": None})
    assert admin.ok("GET", f"/tickets/{b}")["joined"] == []


def test_settings_for_the_help_desk(admin):
    admin.no(422, "PATCH", "/settings", json={"timezone": "Mars/Base"})
    admin.no(422, "PATCH", "/settings", json={"open_from": 18})
    admin.no(422, "PATCH", "/settings", json={"open_days": []})
    admin.ok("PATCH", "/settings", json={"timezone": "Europe/London", "open_from": 9, "open_to": 18, "goals": {"urgent": 2, "normal": 8, "low": 30}})
    assert admin.ok("GET", "/settings")["goals"]["urgent"] == 2


def test_guides(admin, office, make):
    admin.ok("POST", "/guides", json={"title": "Wi-Fi", "body": "Do this"})
    admin.ok("POST", "/guides", json={"title": "Servers", "body": "Secret steps", "staff": False})
    admin.no(409, "POST", "/guides", json={"title": "Wi-Fi", "body": "Again"})
    assert [x["title"] for x in office["grace"].ok("GET", "/my")["guides"]] == ["Wi-Fi"]
    assert len(make("viewer").ok("GET", "/guides")) == 2


def test_the_demo_button_only_works_in_the_sample_company(admin, small, monkeypatch):
    from homebase.config import get_settings
    from homebase.demo import answer

    ids = [small["switch"], small["files"]]
    admin.ok("POST", f"/systems/{ids[0]}/checks", json={"kind": "ping", "target": "10.0.0.1"})
    admin.ok("POST", f"/systems/{ids[1]}/checks", json={"kind": "http", "target": "https://files.example", "expect_text": "Welcome"})

    def checks():
        return [c for i in ids for c in admin.ok("GET", f"/systems/{i}/checks")]

    def works():
        return [answer(c["kind"], c["target"], c["expect_text"]).state for c in checks()]

    admin.no(409, "POST", f"/demo/systems/{ids[0]}", json={"stopped": True})
    monkeypatch.setattr(get_settings(), "demo_mode", True)
    assert works() == ["up", "up"]
    admin.ok("POST", f"/demo/systems/{ids[0]}", json={"stopped": True})
    assert works() == ["down", "down"]  # what needs it stops too
    admin.ok("POST", f"/demo/systems/{ids[0]}", json={"stopped": False})
    assert works() == ["up", "up"] and [c["expect_text"] for c in checks()] == [None, "Welcome"]
