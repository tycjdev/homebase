"""Made-up apps on the made-up computers, and a stand-in for the agent, so the updates can be tried."""

import zlib
from datetime import datetime, timedelta

from sqlalchemy import case, func, select, update

from homebase.demo_office import is_on
from homebase.models import Agent, AgentApp, AppUpdate, FloorItem

# name, publisher, winget name, newest version, older versions still around, who has it (nothing means everyone)
APPS = (
    ("Google Chrome", "Google LLC", "Google.Chrome", "143.0.7499.110", ("143.0.7499.40", "142.0.7444.176"), None),
    ("Microsoft Edge", "Microsoft Corporation", "Microsoft.Edge", "143.0.3650.80", (), None),
    ("Microsoft 365 Apps for business", "Microsoft Corporation", "Microsoft.Office", "16.0.19328.20244", (), None),
    ("Microsoft Teams", "Microsoft", "Microsoft.Teams", "25332.1210.4188.1171", (), None),
    ("7-Zip (x64)", "Igor Pavlov", "7zip.7zip", "25.01", ("23.01",), None),
    ("Adobe Acrobat Reader (64-bit)", "Adobe", "Adobe.Acrobat.Reader.64-bit", "25.001.20997", ("25.001.20937",), None),
    ("Zoom Workplace", "Zoom Communications, Inc.", "Zoom.Zoom", "6.6.11.23272", ("6.5.7.9804",), ("Sales", "Support", "Admin", "Director")),
    ("Notepad++ (64-bit x64)", "Notepad++ Team", "Notepad++.Notepad++", "8.8.9", ("8.6.4",), ("Engineering", "IT")),
    ("Git", "The Git Development Community", "Git.Git", "2.52.0", ("2.47.1",), ("Engineering", "IT")),
    ("Microsoft Visual Studio Code", "Microsoft Corporation", "Microsoft.VisualStudioCode", "1.107.1", (), ("Engineering", "IT")),
    ("PuTTY release 0.83 (64-bit)", "Simon Tatham", "PuTTY.PuTTY", "0.83.0.0", (), ("IT",)),
    ("Drawing Viewer 2026", "Northgate Supply", None, "26.1", (), ("Engineering",)),
    ("Ledger Desktop", "PayBright", None, "11.4.2", ("11.3.0",), ("Finance",)),
    ("Badge Printer Utility", "Safeline IT", None, "3.2", (), ("Reception", "Admin")),
)


def load(db, now: datetime) -> None:
    pcs = db.execute(select(FloorItem).where(FloorItem.device.is_not(None), FloorItem.kind == "desk").order_by(FloorItem.id)).scalars()
    for n, i in enumerate(pcs.unique()):
        if n % 19 == 7:  # a few have no agent yet
            continue
        a = Agent(
            machine=f"demo-{i.device}", host=i.device, token_hash=f"{n:064d}", version="1.0", os=i.os, maker=i.maker, model=i.model, serial=i.serial,
            ram_gb=64 if i.team == "Engineering" else 16, disk_gb=1000 if i.team == "Engineering" else 512, disk_free_gb=60 + n * 37 % 400, can_update=True,
            needs_restart=n % 17 == 3, scan_wanted=False, first_at=now - timedelta(days=40), seen_at=i.seen_at, scanned_at=i.seen_at,
        )  # fmt: skip
        db.add(a)
        db.flush()
        for name, publisher, package, newest, older, teams in APPS:
            if teams and i.team not in teams:
                continue
            roll = zlib.crc32(f"{i.device}{name}".encode()) % 100
            old = older[roll % len(older)] if older and roll < 24 else None
            db.add(AgentApp(agent_id=a.id, name=name, publisher=publisher, package=package, version=old or newest, latest=newest if old and package else None))
        if i.label in ("E-03", "S-2"):
            ok = i.label == "E-03"
            asked = now - timedelta(days=1, hours=2)
            db.add(
                AppUpdate(agent_id=a.id, package="Google.Chrome" if ok else "Zoom.Zoom", name="Google Chrome" if ok else "Zoom Workplace",
                          from_version="142.0.7444.176" if ok else "6.5.7.9804", to_version="143.0.7499.40" if ok else "6.6.11.23272",
                          state="done" if ok else "failed", asked_by="Marcus Webb", asked_at=asked, started_at=asked + timedelta(minutes=3),
                          ended_at=asked + timedelta(minutes=5), message=None if ok else "The app was open. Ask them to close it, then try again.")
            )  # fmt: skip


def tick(db) -> None:
    """Plays the agents: computers that are on say hello and carry out what was asked."""
    now = func.now()
    mine = Agent.machine.like("demo-%")
    on = [
        i.device
        for i in db.execute(select(FloorItem.device, FloorItem.ip).where(FloorItem.device.is_not(None), FloorItem.kind == "desk"))
        if i.ip and is_on(i.ip)
    ]
    ids = select(Agent.id).where(mine, Agent.host.in_(on)).scalar_subquery()
    db.execute(update(Agent).where(Agent.id.in_(ids)).values(seen_at=now, scanned_at=case((Agent.scan_wanted, now), else_=Agent.scanned_at), scan_wanted=False))
    for u in db.scalars(select(AppUpdate).where(AppUpdate.state == "running", AppUpdate.agent_id.in_(ids))).all():
        u.state, u.ended_at = "done", now
        db.execute(update(AgentApp).where(AgentApp.agent_id == u.agent_id, AgentApp.package == u.package).values(version=u.to_version, latest=None))
    first = select(func.min(AppUpdate.id)).where(AppUpdate.state == "waiting", AppUpdate.agent_id.in_(ids)).group_by(AppUpdate.agent_id)
    db.execute(update(AppUpdate).where(AppUpdate.id.in_(first.scalar_subquery())).values(state="running", started_at=now))
    db.commit()
