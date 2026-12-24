"""Loads a made-up company: `python -m homebase.demo` or, for a big one, `python -m homebase.demo --size 300`.

Phone numbers are 555 numbers and outside addresses come from the ranges reserved for examples.
"""

import argparse
import random
import sys
import zlib
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import func, select

from homebase import demo_agents, demo_desk, demo_office
from homebase.config import get_settings
from homebase.db import session_factory
from homebase.models import (
    AzureVm,
    Change,
    Check,
    Checker,
    Group,
    Incident,
    Need,
    Org,
    Place,
    Supplier,
    System,
    Use,
    UseGroup,
    UseNeed,
    User,
)  # fmt: skip
from homebase.security import hash_password
from homebase.services import probe
from homebase.services.probe import Result

PASSWORD = "Homebase-demo-1"  # noqa: S105  (made-up company, printed in the README)
DOWN = "10.2.0.10"  # the till that never answers
STOPPED = "[stopped for the demo] "  # put in front of what a check expects, by the button in the sample company


def answer(kind: str, target: str, expect_text: str | None = None, slow_ms: int | None = None) -> Result:
    """Stands in for the network, but only for the made-up machines. Any other address gets a real check."""
    host = target.split("//")[-1].split("/")[0].split(":")[0]
    if host.startswith(("10.", "203.0.113.")) or host.endswith(".example"):
        if host == DOWN or (expect_text or "").startswith(STOPPED):
            return Result("down", "It didn't answer the ping")
        if host.startswith(("10.0.1.", "10.0.2.")) and not demo_office.is_on(host):
            return Result("down", "It didn't answer the ping")
        return Result("up", None, None if kind == "cert" else 4 + zlib.crc32(f"{target}{datetime.now(UTC).minute}".encode()) % 60)
    return probe.run(kind, target, expect_text, slow_ms)


def _in(days: int) -> date:
    return date.today() + timedelta(days=days)


def load(db, size: int = 0) -> None:
    now = datetime.now(UTC)
    db.add(Org(id=1, name="TYCJdev", timezone=get_settings().demo_timezone))
    pw = hash_password(PASSWORD)
    for name, email, role, alerts in (
        ("Andrea Cole", "andrea@tycjdev.example", "admin", True),
        ("Marcus Webb", "marcus@tycjdev.example", "editor", True),
        ("Priya Nair", "priya@tycjdev.example", "viewer", False),
    ):
        db.add(User(name=name, email=email, role=role, alerts=alerts, team="IT", password_hash=pw))
    sup = {
        k: Supplier(name=n, phone=p, website=w, account=a)
        for k, n, p, w, a in (
            ("north", "Northgate Supply", "555-0117", "https://northgate.example", "NG-20418"),
            ("safe", "Safeline IT", "555-0188", "https://safeline.example", "SL-3307"),
            ("fibre", "Metro Fibre", "555-0142", "https://metrofibre.example", "88-1042"),
            ("pay", "PayBright", "555-0163", "https://paybright.example", "PB-771"),
        )
    }
    place = {
        k: Place(name=n, kind=kind)
        for k, n, kind in (
            ("out", "Outside services", "outside"),
            ("hq", "Head office", "office"),
            ("az", "Azure cloud", "cloud"),
            ("s1", "Downtown store", "branch"),
            ("s2", "Riverside store", "branch"),
        )
    }
    db.add_all([*sup.values(), *place.values()])
    db.flush()
    S: dict[str, System] = {}

    def add(key, name, where, kind, supplier=None, **kw):
        S[key] = System(name=name, place_id=place[where].id, kind=kind, supplier_id=sup[supplier].id if supplier else None,
                        confirmed_at=now - timedelta(days=20), **kw)  # fmt: skip
        db.add(S[key])

    IT, WEB = "IT team", "Web team"
    add(
        "fibre",
        "Internet line",
        "out",
        "service",
        "fibre",
        ip="203.0.113.10",
        maker="Metro Fibre",
        model="Business 1 Gbps",
        support_until=_in(250),
        owner=IT,
        monthly_cost=180,
        notes="Quote the account number when you call.",
    )
    add(
        "m365",
        "Email (Microsoft 365)",
        "out",
        "service",
        "north",
        maker="Microsoft",
        model="Business Standard",
        support_until=_in(142),
        owner=IT,
    )
    add(
        "pay",
        "Payroll service",
        "out",
        "service",
        "pay",
        maker="PayBright",
        model="Team plan",
        support_until=_in(40),
        owner="Finance",
        monthly_cost=240,
    )
    add(
        "sw",
        "Main switch",
        "hq",
        "network",
        "north",
        ip="10.0.0.2",
        maker="Cisco",
        model="Catalyst 1300, 48 ports",
        serial="SMP-1300-0447",
        support_until=_in(800),
        owner=IT,
        location="Server room, rack A",
        monthly_cost=0,
    )
    for key, name, ip, model, serial, spot in (
        ("eng", "Engineering switch", "10.0.0.3", "Catalyst 1300, 48 ports", "SMP-1300-0448", "Server room, rack A"),
        ("sw2", "Floor 2 switch", "10.0.0.4", "Catalyst 1300, 24 ports", "SMP-1300-0512", "Floor 2 cabinet"),
    ):
        add(
            key,
            name,
            "hq",
            "network",
            "north",
            ip=ip,
            maker="Cisco",
            model=model,
            serial=serial,
            support_until=_in(800),
            owner=IT,
            location=spot,
            monthly_cost=0,
        )
    add(
        "files",
        "File server",
        "hq",
        "server",
        "north",
        ip="10.0.0.20",
        os="Windows Server 2025",
        cores=16,
        ram_gb=64,
        disk_gb=8000,
        disk_used_gb=7280,
        maker="Dell",
        model="PowerEdge R760xs",
        serial="SMP-R760-2210",
        support_until=_in(545),
        owner=IT,
        location="Server room, rack A",
        monthly_cost=65,
    )
    add(
        "bak",
        "Backup box",
        "hq",
        "storage",
        "north",
        ip="10.0.0.30",
        os="DSM 7",
        cores=4,
        ram_gb=16,
        disk_gb=24000,
        disk_used_gb=11300,
        maker="Synology",
        model="DS923+",
        serial="SMP-0923-0081",
        support_until=_in(320),
        owner=IT,
        location="Server room, rack B",
        monthly_cost=25,
    )
    add(
        "fw",
        "Firewall",
        "hq",
        "firewall",
        "safe",
        ip="10.0.0.1",
        os="FortiOS",
        cores=8,
        ram_gb=4,
        maker="Fortinet",
        model="FortiGate 70F",
        serial="SMP-070F-3391",
        support_until=_in(27),
        owner=IT,
        location="Server room, rack A",
        monthly_cost=90,
    )
    add(
        "wifi",
        "Office Wi-Fi",
        "hq",
        "network",
        "north",
        ip="10.0.0.5",
        maker="Ubiquiti",
        model="U7 Pro, 6 units",
        support_until=_in(388),
        owner=IT,
        location="Ceilings, floors 1 and 2",
        monthly_cost=0,
    )
    add(
        "web",
        "Web server",
        "az",
        "vm",
        "north",
        ip="10.20.1.4",
        os="Ubuntu 24.04",
        cores=4,
        ram_gb=16,
        disk_gb=128,
        disk_used_gb=51,
        maker="Microsoft Azure",
        model="Standard_D4s_v5",
        owner=WEB,
        location="eastus",
        monthly_cost=140,
    )
    add(
        "app",
        "Till system server",
        "az",
        "vm",
        "north",
        ip="10.20.1.5",
        os="Ubuntu 24.04",
        cores=8,
        ram_gb=32,
        disk_gb=256,
        disk_used_gb=98,
        maker="Microsoft Azure",
        model="Standard_D8s_v5",
        owner=IT,
        location="eastus",
        monthly_cost=280,
    )
    add(
        "db",
        "Main database",
        "az",
        "database",
        "north",
        ip="10.20.2.4",
        os="PostgreSQL 17",
        cores=8,
        ram_gb=64,
        disk_gb=512,
        disk_used_gb=233,
        maker="Microsoft Azure",
        model="Database for PostgreSQL",
        owner=IT,
        location="eastus",
        monthly_cost=410,
    )
    add(
        "stor",
        "Photo storage",
        "az",
        "storage",
        "north",
        disk_gb=2000,
        disk_used_gb=640,
        maker="Microsoft Azure",
        model="Blob storage",
        owner=WEB,
        location="eastus",
        monthly_cost=38,
    )
    add(
        "r1",
        "Store router",
        "s1",
        "network",
        "safe",
        ip="10.1.0.1",
        maker="Cisco",
        model="C1111",
        serial="SMP-1111-0702",
        support_until=_in(645),
        owner=IT,
        location="Back office",
        monthly_cost=75,
    )
    add(
        "t1",
        "Till computer",
        "s1",
        "computer",
        "safe",
        ip="10.1.0.10",
        os="Windows 11 IoT",
        cores=6,
        ram_gb=16,
        disk_gb=512,
        disk_used_gb=140,
        maker="HP",
        model="Engage One",
        serial="SMP-ENG1-1180",
        support_until=_in(292),
        owner="Store manager",
        location="Counter 1",
        monthly_cost=0,
    )
    add(
        "r2",
        "Store router",
        "s2",
        "network",
        None,
        ip="10.2.0.1",
        maker="Cisco",
        model="C1111",
        support_until=_in(645),
        owner=IT,
        location="Back office",
        monthly_cost=75,
    )
    add(
        "t2",
        "Till computer",
        "s2",
        "computer",
        "safe",
        ip="10.2.0.10",
        os="Windows 11 IoT",
        cores=6,
        ram_gb=16,
        disk_gb=512,
        disk_used_gb=166,
        maker="HP",
        model="Engage One",
        serial="SMP-ENG1-1181",
        support_until=_in(292),
        owner="Store manager",
        location="Counter 1",
        monthly_cost=0,
    )
    db.flush()
    for a, bs in {
        "fw": "fibre sw",
        "wifi": "sw",
        "eng": "sw",
        "sw2": "sw",
        "files": "sw",
        "bak": "sw",
        "web": "db stor",
        "app": "db",
        "t1": "r1 app",
        "t2": "r2 app",
    }.items():
        db.add_all(Need(system_id=S[a].id, needs_id=S[b].id) for b in bs.split())
    g = {
        k: Group(name=n, people=c, place_id=place[k].id)
        for k, n, c in (("hq", "Head office staff", 54), ("s1", "Downtown staff", 11), ("s2", "Riverside staff", 9))
    }
    db.add_all(g.values())
    db.flush()
    hq_out = ["wifi", "fw"]
    for i, (name, customers, needs, groups) in enumerate((
        ("Online shop", True, ["web"], {}),
        ("Downtown tills", True, ["t1"], {"s1": []}),
        ("Riverside tills", True, ["t2"], {"s2": []}),
        ("Email", False, ["m365"], {"hq": hq_out, "s1": ["r1"], "s2": ["r2"]}),
        ("Shared files", False, ["files"], {"hq": ["wifi"]}),
        ("Payroll", False, ["pay"], {"hq": hq_out}),
    )):  # fmt: skip
        u = Use(name=name, customers=customers, position=i)
        db.add(u)
        db.flush()
        db.add_all(UseNeed(use_id=u.id, system_id=S[k].id) for k in needs)
        db.add_all(UseGroup(use_id=u.id, group_id=g[k].id, path=[S[x].id for x in p]) for k, p in groups.items())
    staff = demo_office.load(db, place["hq"], sup, S, now)
    checks: dict[str, Check] = {}
    began = now - timedelta(days=45)
    for k, kind, target in (
        ("fibre", "ping", "203.0.113.10"), ("m365", "http", "https://mail.tycjdev.example/"), ("sw", "ping", "10.0.0.2"), ("eng", "ping", "10.0.0.3"), ("sw2", "ping", "10.0.0.4"),
        ("files", "tcp", "10.0.0.20:445"), ("bak", "tcp", "10.0.0.30:5001"), ("fw", "ping", "10.0.0.1"), ("wifi", "ping", "10.0.0.5"),
        ("web", "http", "https://shop.tycjdev.example/"), ("app", "tcp", "10.20.1.5:443"), ("db", "tcp", "10.20.2.4:5432"),
        ("stor", "http", "https://photos.tycjdev.example/ok"), ("r1", "ping", "10.1.0.1"), ("t1", "ping", "10.1.0.10"),
        ("r2", "ping", "10.2.0.1"), ("t2", "ping", DOWN),
    ):  # fmt: skip
        checks[k] = Check(
            system_id=S[k].id,
            kind=kind,
            target=target,
            state="up",
            since=began,
            last_run_at=now,
            last_ok_at=now,
            latency_ms=12,
            interval_s=60,
            created_at=began,
        )
        db.add(checks[k])
    db.add(
        Check(
            system_id=S["web"].id,
            kind="cert",
            target="shop.tycjdev.example",
            state="up",
            since=began,
            last_run_at=now,
            last_ok_at=now,
            interval_s=21600,
            created_at=began,
        )
    )
    t2 = checks["t2"]
    t2.state, t2.reason, t2.since, t2.latency_ms = "down", "It didn't answer the ping", now - timedelta(minutes=28), None
    db.flush()

    def past(k, state, reason, hours_ago, minutes, people=0, uses=(), systems=()):
        start = now - timedelta(hours=hours_ago)
        s = S[k]
        where = next(p.name for p in place.values() if p.id == s.place_id)
        db.add(Incident(check_id=checks[k].id, system_id=s.id, system_name=f"{s.name}, {where}", state=state, reason=reason, started_at=start,
                        ended_at=start + timedelta(minutes=minutes) if minutes else None, alerted_at=start + timedelta(minutes=2),
                        affected={"uses": list(uses), "people": people, "groups": [], "customers": False, "systems": list(systems)}))  # fmt: skip

    past("t2", "down", "It didn't answer the ping", 28 / 60, 0, 9, ["Riverside tills"])
    past("web", "warn", "Slow: took 4.2 seconds", 3.1, 26)
    past("files", "down", "It refused the connection", 7.2, 19, 54, ["Shared files"])
    past("r1", "down", "It didn't answer the ping", 24 * 5 + 3, 41, 11, ["Downtown tills", "Email"], ["Till computer"])
    past("fibre", "down", "It didn't answer the ping", 24 * 12 + 6, 73, 54, ["Email", "Payroll"], ["Firewall"])
    past("app", "warn", "Slow: took 3.4 seconds", 24 * 20, 35)
    # A running checker may have made its row already.
    db.merge(Checker(id=1, last_pass_at=now, azure_vms_at=now - timedelta(minutes=6), azure_costs_at=now - timedelta(hours=9)))
    sub = "00000000-0000-0000-0000-000000000000"
    for k, name, size_, power, month, last, extra in (
        ("web", "vm-web-01", "Standard_D4s_v5", "running", 103.18, 140.12, {}),
        ("app", "vm-till-01", "Standard_D8s_v5", "running", 211.46, 280.32, {}),
        (None, "vm-reports-test", "Standard_D4s_v5", "running", 98.71, 137.90, {"os": "Ubuntu 24.04", "cores": 4, "ram_gb": 16, "disk_gb": 128, "ip": "10.20.1.9"}),
        (None, "vm-old-website", "Standard_B2s", "deallocated", 7.02, 9.60, {"os": "Ubuntu 20.04", "cores": 2, "ram_gb": 4, "disk_gb": 64, "ip": "10.20.1.12"}),
    ):  # fmt: skip
        s = S.get(k)
        base = {"os": s.os, "cores": s.cores, "ram_gb": s.ram_gb, "disk_gb": s.disk_gb, "ip": s.ip} if s else extra
        db.add(AzureVm(azure_id=f"/subscriptions/{sub}/resourcegroups/tycjdev/providers/microsoft.compute/virtualmachines/{name}", name=name, subscription=sub,
                       region="eastus", size=size_, power=power, cost_month=month, cost_last=last, cost_currency="USD", seen_at=now, system_id=s.id if s else None, **base))  # fmt: skip
    for days, who, text_, key in (
        (20, "Andrea Cole", "Set up the map for TYCJdev", None),
        (6, "Marcus Webb", "Changed File server", "files"),
        (2, "Marcus Webb", "Added Till computer", "t2"),
    ):
        db.add(
            Change(
                at=now - timedelta(days=days),
                who=who,
                summary=text_,
                system_id=S[key].id if key else None,
                fields={"disk_used_gb": [6900, 7280]} if key == "files" else None,
            )
        )
    db.flush()
    demo_desk.load(db, place, sup, S, staff, pw, now)
    demo_agents.load(db, now)
    if size:
        _grow(db, size, place, sup, S, now)
    db.commit()


def _grow(db, size: int, place, sup, S, now) -> None:
    """Adds branches and machines until the company has `size` systems."""
    rnd = random.Random(7)
    names = [
        "Hillcrest",
        "Market Street",
        "Airport",
        "Old Town",
        "Lakeside",
        "North Gate",
        "Harbour",
        "University",
        "Station",
        "Westfield",
        "Garden City",
        "Parkway",
    ]
    have = db.scalar(select(func.count()).select_from(System)) or 0
    n = 0

    def add(name, where, kind, need, ip):
        nonlocal have, n
        n += 1
        s = System(name=name, place_id=where.id, kind=kind, ip=ip, owner="IT team", supplier_id=rnd.choice(list(sup.values())).id, confirmed_at=now,
                   monthly_cost=rnd.choice([0, 0, 20, 45, 90, 160]) if kind != "computer" else 0, maker=rnd.choice(["Dell", "HP", "Lenovo", "Cisco"]),
                   serial=f"SMP-{n:05d}", support_until=_in(rnd.randint(60, 1400)),
                   **({"cores": rnd.choice([4, 8, 16]), "ram_gb": rnd.choice([8, 16, 32, 64]), "disk_gb": 512} if kind in ("server", "vm", "computer") else {}))  # fmt: skip
        db.add(s)
        db.flush()
        have += 1
        if need:
            db.add(Need(system_id=s.id, needs_id=need.id))
        db.add(Check(system_id=s.id, kind="ping", target=ip, state="up", since=now, last_run_at=now, last_ok_at=now, latency_ms=9, interval_s=60))
        return s

    for i, name in enumerate(names[: max(1, min(len(names), size // 25))]):
        p = Place(name=f"{name} store", kind="branch")
        db.add(p)
        db.flush()
        r = add("Store router", p, "network", None, f"10.{10 + i}.0.1")
        first = None
        for k in range(min(8, 2 + size // 50)):
            t = add(f"Till {k + 1}", p, "computer", r, f"10.{10 + i}.0.{10 + k}")
            db.add(Need(system_id=t.id, needs_id=S["app"].id))
            first = first or t
        g = Group(name=f"{name} staff", people=rnd.randint(6, 18), place_id=p.id)
        u = Use(name=f"{name} tills", customers=True, position=10 + i)
        db.add_all([g, u])
        db.flush()
        db.add_all([UseNeed(use_id=u.id, system_id=first.id), UseGroup(use_id=u.id, group_id=g.id, path=[])])
    office = [
        ("Print server", "server", "sw"),
        ("Floor switch", "network", "sw"),
        ("Camera recorder", "server", "sw"),
        ("Meeting room PC", "computer", "wifi"),
        ("Badge reader hub", "other", "sw"),
        ("Design workstation", "computer", "sw"),
    ]
    cloud = [
        ("Reports server", "vm", "db"),
        ("Orders database", "database", None),
        ("Stock sync server", "vm", "db"),
        ("Image store", "storage", None),
        ("Test server", "vm", None),
    ]
    i = 0
    while have < size:
        i += 1
        where, (name, kind, need) = ("hq", rnd.choice(office)) if rnd.random() < 0.55 else ("az", rnd.choice(cloud))
        add(f"{name} {i}", place[where], kind, S.get(need), f"10.{0 if where == 'hq' else 20}.{40 + i // 200}.{i % 200 + 5}")


def main() -> int:
    ap = argparse.ArgumentParser(prog="homebase.demo", description="Loads a made-up company into an empty map.")
    ap.add_argument("--size", type=int, default=0, help="grow the company to about this many systems")
    args = ap.parse_args()
    with session_factory()() as db:
        if db.get(Org, 1) or db.scalar(select(func.count()).select_from(User)):
            print("This map already has a company in it. The sample company needs an empty database.", file=sys.stderr)
            return 1
        load(db, max(0, min(args.size, 1500)))
        print(f"Loaded TYCJdev, a made-up company. Sign in as andrea@tycjdev.example with {PASSWORD}")
        print("Or as grace@tycjdev.example with the same password, to see what everyone outside IT sees.")
        if not get_settings().demo_mode:
            print("Set HOMEBASE_DEMO_MODE=true so its made-up machines get made-up answers.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
