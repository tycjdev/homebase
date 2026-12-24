"""The made-up company's help desk: tickets, planned changes, licences, guides and laptops."""

from datetime import date, datetime, timedelta

from sqlalchemy import select

from homebase.models import FloorItem, Guide, Incident, Licence, LicenceSeat, Org, Ticket, TicketNote, User, Work, WorkSystem
from homebase.services import helpdesk
from homebase.services.company import document
from homebase.services.impact import spread

GUIDES = (
    ("Connect to the office Wi-Fi", True, "1. Open the Wi-Fi list on your laptop and pick **TYCJdev**.\n2. Sign in with your work email and password.\n3. Turn on *Connect automatically*.\n\nVisitors use **TYCJdev Guest**. Reception has today's code."),
    ("Reset your email password", True, "1. Go to the sign-in page and choose *Can't access your account*.\n2. Type your work email.\n3. Approve the message on your phone.\n4. Pick a new password of at least 12 letters.\n\nNo phone with you? Send a request and we'll check who you are in person."),
    ("Print from your computer", True, "1. Press Ctrl+P.\n2. Pick **Printer, corridor** on floor 1 or **Printer, Support** on floor 2.\n3. Paper jam? Open the front door of the printer, pull the paper toward you, and close it again."),
    ("Set up a second screen", True, "1. Plug the cable into the screen first, then into the computer.\n2. Press Windows key + P and pick *Extend*.\n3. Drag the numbered boxes in Display settings so they match your desk."),
    ("Replace a network switch", False, "1. Take a photo of every cable before you touch anything.\n2. Label both ends of each cable.\n3. Copy the settings from the old switch to the new one.\n4. Swap the power last.\n5. Check the floor plan: every desk on it should come back within five minutes.\n\n**Way back:** put the old switch back in the same slot and plug the cables in by number."),
)  # fmt: skip


def load(db, place, sup, S, staff: dict[str, User], pw: str, now: datetime) -> None:
    org = db.get(Org, 1)
    andrea, marcus, grace = staff["Andrea Cole"], staff["Marcus Webb"], staff["Grace Hartley"]
    grace.password_hash = pw
    today = date.today()
    for name, where, team in (
        ("Rosa Delgado", "s1", "Downtown store"),
        ("Ben Archer", "s1", "Downtown store"),
        ("Tina Okafor", "s2", "Riverside store"),
        ("Milo Jansen", "s2", "Riverside store"),
    ):
        staff[name] = User(name=name, email=f"{name.split()[0].lower()}@tycjdev.example", team=team, place_id=place[where].id, role="staff")
        db.add(staff[name])
    db.flush()

    def laptop(label, person, model, days, serial, **kw):
        db.add(FloorItem(kind="computer", floor_id=None, x=0, y=0, label=label, device=label, user=staff.get(person), maker="Lenovo", model=model,
                         os="Windows 11 Pro", serial=serial, warranty_until=today + timedelta(days=days), supplier_id=sup["north"].id, **kw))  # fmt: skip

    laptop("TYCJ-L01", "Rosa Delgado", "ThinkPad T14", 410, "SMP-LE-9001")
    laptop("TYCJ-L02", "Tina Okafor", "ThinkPad T14", 410, "SMP-LE-9002")
    laptop("TYCJ-L03", None, "ThinkPad E14", 600, "SMP-LE-9003", notes="Ready to hand out. Charger in the store room.")
    laptop("TYCJ-L04", None, "ThinkPad T480", -300, "SMP-LE-4804", notes="Slow. Only for visitors.")

    people = [u for u in staff.values() if u.is_active]
    office = [u for u in people if u.place_id is None]
    for name, supplier, seats, cost, days, who in (
        ("Microsoft 365 Business Standard", "north", 80, 1000, 142, people),
        ("Adobe Creative Cloud", "north", 6, 360, 24, [u for u in office if u.team == "Admin"][:4]),
        ("AutoCAD", "north", 12, 2350, 201, [u for u in office if u.team == "Engineering"][:12]),
        ("PayBright payroll seats", "pay", 5, 45, 40, [u for u in office if u.team == "Finance"][:3]),
    ):
        x = Licence(name=name, supplier_id=sup[supplier].id, seats=seats, monthly_cost=cost, renews_on=today + timedelta(days=days))
        db.add(x)
        db.flush()
        db.add_all(LicenceSeat(licence_id=x.id, user_id=u.id) for u in who)
    db.add_all(Guide(title=t, staff=s, body=b, updated_by="Marcus Webb") for t, s, b in GUIDES)

    def desk_of(u: User | None):
        return db.scalar(select(FloorItem).where(FloorItem.person_id == u.id).limit(1)) if u else None

    def ticket(days, title, who, body, *story, kind="problem", priority="normal", status="new", to=None, system=None, solved=None):
        at = now - timedelta(days=days)
        u = staff.get(who) if who else None
        d = desk_of(u)
        t = Ticket(title=title, body=body, kind=kind, priority=priority, status=status, requester_id=u.id if u else None, assignee_id=to.id if to else None,
                   system_id=S[system].id if system else None, item_id=d.id if d and not system else None, created_at=at, updated_at=at)  # fmt: skip
        t.due_at = helpdesk.due(org, t, at)
        if status == "solved":
            t.solved_at = t.updated_at = helpdesk.add_hours(org, at, timedelta(hours=solved))
        if status == "waiting":
            t.waiting_since = now - timedelta(hours=3)
        db.add(t)
        db.flush()
        end = t.solved_at or now
        db.add(
            TicketNote(ticket_id=t.id, at=at, who=u.name if u else "Homebase", who_id=u.id if u else None, kind="event", body="Sent this in" if u else "Opened")
        )
        for n, (author, kind_, text) in enumerate(story, 1):
            a = staff.get(author)
            db.add(TicketNote(ticket_id=t.id, at=at + (end - at) * n / (len(story) + 1), who=author, who_id=a.id if a else None, kind=kind_, body=text))
        if status == "solved":
            db.add(TicketNote(ticket_id=t.id, at=t.solved_at, who=to.name if to else "Homebase", who_id=to.id if to else None, kind="event", body="Solved"))
        return t

    M, A = "Marcus Webb", "Andrea Cole"
    ticket(26, "Can't open the shared drive", "Mei Tan", "It says the path is not found.", (M, "reply", "Your computer lost the link. I put it back, please try now."), ("Mei Tan", "reply", "Works, thank you!"), status="solved", to=marcus, solved=2)  # fmt: skip
    ticket(21, "New starter on Monday: computer and email", "Ruth Adler", "Wendy starts in Finance on Monday.", (M, "event", "Took it"), (M, "reply", "Desk F-3 is ready and the account is made."), kind="request", status="solved", to=marcus, solved=9)  # fmt: skip
    ticket(17, "Screen flickers", "Leo Brandt", None, (M, "reply", "The cable was loose. Swapped it for a new one."), status="solved", to=marcus, solved=5)  # fmt: skip
    ticket(12, "Internet down at head office", None, "The internet line stopped answering.", (A, "private", "Metro Fibre says a digger cut the cable on Mill Road."), (A, "reply", "The line is back. Metro Fibre fixed the cable."), priority="urgent", status="solved", to=andrea, system="fibre", solved=2)  # fmt: skip
    ticket(6, "Adobe for the brochure", "Hannah Pierce", "I need to edit the winter brochure.", (A, "reply", "You have a seat now. Sign in with your work email."), kind="request", status="solved", to=andrea, solved=3)  # fmt: skip
    ticket(4, "Mouse stopped working", "Kofi Mensah", None, (M, "reply", "New one is on your desk."), status="solved", to=marcus, solved=1)  # fmt: skip
    ticket(5, "File server is almost full", None, "91% of the space is used. It was 86% last month.", (M, "event", "Took it"), (M, "private", "Old project folders take 1.9 TB. Asking Engineering what can go to the backup box."), status="doing", to=marcus, system="files")  # fmt: skip
    ticket(1.1, "Laptop battery is empty after an hour", "Nora Lund", "It used to last the whole day.", (M, "reply", "I can swap the battery. Which day are you in the office this week?"), status="waiting", to=marcus)  # fmt: skip
    ticket(0.9, "Second screen for my desk", "Grace Hartley", "I compare drawings all day and one screen is tight.", kind="request", priority="low")
    ticket(0.12, "Printer on floor 2 prints stripes", "Bianca Rossi", "Every page has grey stripes since this morning.")
    ticket(0.05, "Excel closes by itself", "Priya Nair", "It happens when I open the stock list.")

    # The store till that is down right now opened its own ticket.
    i = db.scalar(select(Incident).where(Incident.ended_at.is_(None)))
    doc = document(db)
    s = S["t2"]
    t = helpdesk.open_outage(db, doc, i, s, spread(doc, [s.id]),
                             "Till computer at Riverside store stopped answering.\nWhat we saw: It didn't answer the ping.\nNot working because of it: Riverside tills.\n\n"
                             "IP address: 10.2.0.10\nWhere it is: Counter 1\nSupplier: Safeline IT\nSupport number: 555-0188\nSerial number: SMP-ENG1-1181", i.alerted_at)  # fmt: skip
    t.created_at = i.alerted_at
    tina = staff["Tina Okafor"]
    k = Ticket(
        title="The till is black", body="We are writing receipts by hand.", requester_id=tina.id, created_at=now - timedelta(minutes=20), priority="urgent"
    )
    k.due_at = helpdesk.due(org, k, k.created_at)
    db.add(k)
    db.flush()
    helpdesk.say(db, k, tina, "Sent this in")
    helpdesk.join(db, k, t, None)

    def soon(days: int, hour: int) -> datetime:
        d = now.astimezone(helpdesk.zone(org.timezone)) + timedelta(days=days)
        return d.replace(hour=hour, minute=0, second=0, microsecond=0)

    for title, days, hour, hours, status, keys, why, steps, back, result in (
        ("Replace the main switch", 9, 18, 3, "asked", ["sw"], "It is the one box everything in the office hangs on, and it drops ports.",
         "1. Photo of every cable.\n2. Copy the settings to the new switch.\n3. Swap it, power last.\n4. Watch the floor plan until every desk is back.", "Put the old switch back in slot 38. It stays in the room until Friday.", None),
        ("Update the firewall", 3, 19, 1, "approved", ["fw"], "Closes a security hole the maker warned about.", "1. Save the settings.\n2. Install the update.\n3. Restart it.", "Go back to the saved version in the firewall menu.", None),
        ("Move old projects to the backup box", 5, 17, 4, "draft", ["files", "bak"], "The file server is almost full.", None, None, None),
        ("New Wi-Fi point for floor 2", -11, 18, 2, "done", ["wifi"], "Meeting room 2 had no signal.", "1. Mount it.\n2. Plug it into the floor 2 switch.\n3. Test in the meeting room.", "Take it down again.", "Went as planned. Full signal in meeting room 2."),
    ):  # fmt: skip
        a = soon(days, hour)
        w = Work(
            title=title, why=why, steps=steps, way_back=back, starts_at=a, ends_at=a + timedelta(hours=hours), status=status, owner_id=marcus.id, result=result
        )
        if status in ("approved", "done"):
            w.decided_by_id, w.decided_at, w.answer = andrea.id, min(now, a) - timedelta(days=2), "Good to go. Tell everyone the day before."
        db.add(w)
        db.flush()
        db.add_all(WorkSystem(work_id=w.id, system_id=S[x].id) for x in keys)
        db.flush()
        if status != "draft":
            from homebase.api.work import foresee

            w.impact = foresee(db, [S[x].id for x in keys])
