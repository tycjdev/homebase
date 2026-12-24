"""The made-up head office of the sample company: two floors, 54 people, their desks and two server racks."""

import zlib
from datetime import date, datetime, timedelta

from homebase.models import Floor, FloorItem, RackSlot, Room, User

FIRST = [
    "Grace",
    "Owen",
    "Mei",
    "Tomas",
    "Aisha",
    "Leo",
    "Hannah",
    "Diego",
    "Ruth",
    "Kofi",
    "Ingrid",
    "Sam",
    "Yuki",
    "Peter",
    "Nadia",
    "Felix",
    "Carmen",
    "Jonas",
    "Lena",
    "Omar",
    "Tessa",
    "Victor",
    "Amara",
    "Colin",
    "Bianca",
    "Noel",
    "Farah",
    "Hugo",
    "Paula",
    "Dev",
    "Marta",
    "Ellis",
    "Joy",
    "Ravi",
    "Sofia",
    "Glenn",
    "Irene",
    "Max",
    "Dana",
    "Luis",
    "Nora",
    "Kai",
    "Vera",
    "Simon",
    "Alma",
    "Theo",
    "Wendy",
    "Ivan",
    "Elena",
    "Reid",
    "Maya",
]
LAST = [
    "Hartley",
    "Lindqvist",
    "Tan",
    "Novak",
    "Rahman",
    "Brandt",
    "Pierce",
    "Morales",
    "Adler",
    "Mensah",
    "Dahl",
    "Whitaker",
    "Sato",
    "Kovacs",
    "Haddad",
    "Winter",
    "Ortega",
    "Keller",
    "Fischer",
    "Nasser",
    "Boyd",
    "Lang",
    "Diallo",
    "Frost",
    "Rossi",
    "Bishop",
    "Aziz",
    "Moreau",
    "Klein",
    "Shah",
    "Wolska",
    "Grant",
    "Park",
    "Iyer",
    "Costa",
    "Barlow",
    "Quinn",
    "Weber",
    "Cho",
    "Vega",
    "Lund",
    "Palmer",
    "Orlova",
    "Reyes",
    "Sterling",
    "Marsh",
    "Doyle",
    "Petrov",
    "Ruiz",
    "Calder",
    "Blake",
]


def is_on(ip: str) -> bool:
    """Some people are away today."""
    return zlib.crc32(ip.encode()) % 7 != 0


def load(db, place, sup, systems, now: datetime) -> dict[str, User]:
    staff = {u.name: u for u in db.query(User)}
    names = iter([f"{a} {b}" for a, b in zip(FIRST, LAST, strict=True)])
    today = date.today()
    f1 = Floor(place_id=place.id, name="Floor 1", position=0, w=34, d=20)
    f2 = Floor(place_id=place.id, name="Floor 2", position=1, w=25, d=18)
    db.add_all([f1, f2])
    db.flush()
    for f, name, kind, x, y, w, d, door, at in (
        (f1, "Engineering", "open", 0, 0, 13, 8.5, "s", 0.8), (f1, "IT", "office", 13, 0, 5, 8.5, "s", 0.5),
        (f1, "Server room", "server", 18, 0, 5.5, 8.5, "s", 0.5), (f1, "Boardroom", "meeting", 23.5, 0, 10.5, 8.5, "s", 0.2),
        (f1, "Admin", "office", 0, 11, 9, 9, "n", 0.85), (f1, "Finance", "office", 9, 11, 9, 9, "n", 0.85),
        (f1, "Meeting room 1", "meeting", 18, 11, 5.5, 9, "n", 0.5), (f1, "Reception", "other", 23.5, 11, 10.5, 9, "n", 0.3),
        (f2, "Sales", "open", 0, 0, 10, 8, "s", 0.8), (f2, "Customer support", "open", 10, 0, 9.5, 8, "s", 0.8),
        (f2, "Network cupboard", "server", 19.5, 0, 5.5, 4, "s", 0.5), (f2, "Store room", "other", 19.5, 4, 5.5, 4, "s", 0.5),
        (f2, "Director", "office", 0, 10.5, 6.5, 7.5, "n", 0.7), (f2, "Meeting room 2", "meeting", 6.5, 10.5, 7, 7.5, "n", 0.5),
        (f2, "Kitchen", "other", 13.5, 10.5, 11.5, 7.5, "n", 0.2),
    ):  # fmt: skip
        db.add(Room(floor_id=f.id, name=name, kind=kind, x=x, y=y, w=w, d=d, door=door, door_at=at))

    ports: dict[str, int] = {"eng": 0, "sw": 6, "sw2": 0}
    count = {"n": 0}

    def put(floor, kind, x, y, label, turn=0, **kw):
        i = FloorItem(floor_id=floor.id, kind=kind, x=x, y=y, turn=turn, label=label, **kw)
        db.add(i)
        return i

    def plug(key: str) -> dict:
        ports[key] += 1
        return {"switch_id": systems[key].id, "switch_port": str(ports[key])}

    def someone(name: str, team: str) -> User:
        if name not in staff:
            staff[name] = User(name=name, email=f"{name.split()[0].lower()}@tycjdev.example", team=team, role="staff", phone=f"555-0{200 + len(staff)}")
            db.add(staff[name])
        staff[name].team = team
        return staff[name]

    def desk(floor, x, y, turn, code, team, net, spec, person: str | None = "next"):
        count["n"] += 1
        n = count["n"]
        wire = {} if net == "wifi" else plug(net)
        if wire:
            wire["outlet"] = f"{floor.name[-1]}-{n:02d}"
        if person == "next":
            person = next(names)
        if person is None:
            return put(floor, "desk", x, y, code, turn, team=team, **wire)
        if net == "wifi":
            wire = {"switch_id": systems["wifi"].id}
        maker, model, os = spec
        ip = f"10.0.{floor.position + 1}.{n + 20}"
        # Most were bought in batches; a few are old and a few are nearly out of warranty.
        days = {0: -140, 1: 35, 2: 52}.get(n % 13, 260 + (n * 97) % 760)
        return put(floor, "desk", x, y, code, turn, user=someone(person, team), team=team, device=f"TYCJ-{code}", maker=maker, model=model, os=os, ip=ip,
                   serial=f"SMP-{maker[:2].upper()}-{4100 + n * 7}", warranty_until=today + timedelta(days=days), supplier_id=sup["north"].id,
                   looked_at=now, seen_at=now if is_on(ip) else now - timedelta(hours=13 + n % 40), **wire)  # fmt: skip

    big = ("Dell", "Precision 3680", "Windows 11 Pro")
    normal = ("Dell", "OptiPlex 7020", "Windows 11 Pro")
    laptop = ("Lenovo", "ThinkPad T14", "Windows 11 Pro")
    # Engineering: two islands, people facing each other.
    k = 0
    for y0 in (2.3, 6.1):
        for y, turn in ((y0, 2), (y0 + 0.85, 0)):
            for c in range(6):
                k += 1
                desk(f1, 1.6 + c * 1.95, y, turn, f"E-{k:02d}", "Engineering", "eng", big)
    for n, (y, who) in enumerate(((1.6, "Andrea Cole"), (3.4, "Marcus Webb"), (5.2, "Priya Nair")), 1):
        desk(f1, 14, y, 1, f"IT-{n}", "IT", "eng", big, who)
    desk(f1, 16.9, 1.6, 3, "IT-4", "IT", "eng", normal, None)
    for team, letter, x0 in (("Admin", "A", 0), ("Finance", "F", 9)):
        for n in range(7):
            col, row = n % 4, n // 4
            desk(f1, x0 + 1.4 + col * 2.05, 14.2 + row * 3.6, 0, f"{letter}-{n + 1}", team, "sw", normal, None if n == 6 else "next")
    desk(f1, 28.4, 13.4, 2, "R-1", "Reception", "sw", normal)
    for n in range(8):
        desk(
            f2,
            1.5 + (n % 4) * 2,
            2.5 + (n // 4) * 0.85,
            0 if n >= 4 else 2,
            f"S-{n + 1}",
            "Sales",
            "wifi" if n < 7 else "sw2",
            laptop,
            None if n == 7 else "next",
        )
    for n in range(8):
        desk(
            f2,
            11.4 + (n % 4) * 2,
            2.5 + (n // 4) * 0.85,
            0 if n >= 4 else 2,
            f"C-{n + 1}",
            "Support",
            "sw2",
            normal,
            None if n >= 6 else "next",
        )
    desk(f2, 3.2, 13.6, 0, "D-1", "Director", "sw2", laptop)

    for n, (f, x, y) in enumerate(((f1, 8, 9.7), (f1, 26, 9.7), (f2, 11, 9.2)), 1):
        put(
            f,
            "wifi",
            x,
            y,
            f"Wi-Fi point {n}",
            system_id=systems["wifi"].id,
            maker="Ubiquiti",
            model="U7 Pro",
            **plug("sw" if f is f1 else "sw2"),
        )
    for f, x, y, turn, label, ip in ((f1, 12.2, 11.7, 0, "Printer, corridor", "10.0.0.61"), (f1, 7.9, 19.2, 2, "Printer, Admin", "10.0.0.62"), (f2, 18.8, 7.2, 3, "Printer, Support", "10.0.0.63")):  # fmt: skip
        if label == "Printer, corridor":
            x, y = 14.6, 10.5
        put(f, "printer", x, y, label, turn, maker="HP", model="LaserJet MFP M480f", ip=ip, serial=f"SMP-HP-{ip[-2:]}07", supplier_id=sup["north"].id,
            warranty_until=today + timedelta(days=410), looked_at=now, seen_at=now, outlet=f"{f.name[-1]}-P{ip[-1]}", **plug("sw" if f is f1 else "sw2"))  # fmt: skip
    for f, x, y, view, angle, aim, reach, label, model in (
        (f1, 23.1, 8.1, "cone", 90, 315, 9, "Camera, server room", "M3086-V"),
        (f1, 33.6, 11.4, "cone", 95, 225, 13, "Camera, front door", "P3265-LVE"),
        (f1, 16, 9.8, "round", 90, 180, 8, "Camera, corridor", "M4308-PLE"),
        (f2, 24.6, 9.2, "cone", 60, 270, 14, "Camera, stairs", "M3086-V"),
    ):
        put(f, "camera", x, y, label, view=view, angle=angle, aim=aim, reach=reach, maker="Axis", model=model, **plug("sw" if f is f1 else "sw2"))
    for f, x, y, turn, label in (
        (f1, 28.7, 0.4, 0, "Boardroom screen"),
        (f1, 18.4, 15.5, 3, "Meeting 1 screen"),
        (f2, 6.9, 14.2, 3, "Meeting 2 screen"),
    ):
        put(f, "screen", x, y, label, turn, maker="Samsung", model="QM75C")
    for f, x, y, turn, label in ((f1, 28.7, 4.4, 0, "Table"), (f1, 20.9, 15.5, 1, "Table"), (f2, 10.2, 14.2, 0, "Table"), (f2, 17, 14.6, 0, "Table"), (f2, 21.6, 14.6, 0, "Table"), (f1, 29, 17.6, 0, "Table")):  # fmt: skip
        put(f, "table", x, y, label, turn)
    for f, x, y in ((f1, 0.6, 10), (f1, 33.3, 9.8), (f1, 24.2, 19.3), (f1, 33.2, 19.3), (f1, 24.2, 0.7), (f1, 33.3, 0.7), (f1, 12.4, 0.6), (f2, 0.6, 9.2), (f2, 5.9, 17.4), (f2, 24.4, 17.4), (f2, 0.6, 17.4)):  # fmt: skip
        put(f, "plant", x, y, "Plant")
    a = put(f1, "rack", 19.6, 2.2, "Rack A", 0, units=42)
    b = put(f1, "rack", 21.4, 2.2, "Rack B", 0, units=42)
    c = put(f2, "rack", 22.2, 1.6, "Floor 2 cabinet", 0, units=12)
    db.flush()
    for rack, u, h, what in (
        (a, 41, 1, "Patch panel, floor 1 left"), (a, 40, 1, systems["eng"]), (a, 39, 1, "Patch panel, floor 1 right"), (a, 38, 1, systems["sw"]),
        (a, 36, 1, systems["fw"]), (a, 20, 2, systems["files"]), (a, 1, 3, "Battery backup (UPS)"),
        (b, 20, 2, systems["bak"]), (b, 1, 3, "Battery backup (UPS)"),
        (c, 11, 1, "Patch panel, floor 2"), (c, 10, 1, systems["sw2"]), (c, 1, 2, "Battery backup (UPS)"),
    ):  # fmt: skip
        named = isinstance(what, str)
        db.add(RackSlot(item_id=rack.id, u=u, h=h, name=what if named else None, system_id=None if named else what.id))
    return staff
