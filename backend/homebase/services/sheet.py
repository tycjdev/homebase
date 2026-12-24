"""Spreadsheets in and out. A file is always shown as a preview before anything is saved."""

from __future__ import annotations

import csv
import io
import re
import zipfile
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from homebase.errors import Problem
from homebase.models import Need, Place, Supplier, System, User
from homebase.services.company import apply, note, plain, touch

MAX_ROWS, MAX_COLS, MAX_UNPACKED = 3000, 80, 60 * 1024 * 1024
COLUMNS: list[tuple[str, str, list[str]]] = [
    ("name", "Name", ["system", "system name", "hostname", "host", "machine", "device", "server", "computer name"]),
    ("place", "Place", ["site", "office", "location", "branch"]),
    ("kind", "Type", ["kind", "category", "system type", "device type"]),
    ("ip", "IP address", ["ip", "address", "ipv4"]),
    ("os", "Runs", ["os", "operating system", "software"]),
    ("cores", "Cores", ["cpu", "cpus", "vcpu", "vcpus", "core count", "cpu cores"]),
    ("ram_gb", "RAM (GB)", ["ram", "memory", "memory (gb)", "ram gb", "memory gb"]),
    ("disk_gb", "Disk (GB)", ["disk", "disk size", "storage", "storage (gb)", "disk gb", "disk size (gb)"]),
    ("disk_used_gb", "Disk used (GB)", ["disk used", "used", "used (gb)", "storage used"]),
    ("maker", "Maker", ["manufacturer", "make", "brand", "vendor"]),
    ("model", "Model", ["model number"]),
    ("serial", "Serial number", ["serial", "serial no", "s/n", "service tag"]),
    ("supplier", "Supplier", ["bought from", "reseller"]),
    ("support_phone", "Support number", ["support", "support phone", "support number", "phone"]),
    ("support_until", "Support ends", ["warranty", "warranty end", "warranty ends", "support until", "support end", "warranty expiry"]),
    ("owner", "Looked after by", ["owner", "contact", "responsible"]),
    ("location", "Exact spot", ["where", "where it is", "rack", "room"]),
    ("monthly_cost", "Cost a month", ["cost", "monthly cost", "monthly", "price per month"]),
    ("needs", "Needs", ["depends on", "dependencies", "requires"]),
    ("notes", "Notes", ["note", "comments", "comment", "description"]),
]
KINDS = {
    "server": "server", "physical server": "server", "vm": "vm", "virtual machine": "vm", "virtual server": "vm",
    "cloud server": "vm", "database": "database", "db": "database", "storage": "storage", "nas": "storage", "san": "storage",
    "backup": "storage", "network": "network", "switch": "network", "router": "network", "wi-fi": "network", "wifi": "network",
    "access point": "network", "firewall": "firewall", "computer": "computer", "pc": "computer", "laptop": "computer",
    "desktop": "computer", "workstation": "computer", "till": "computer", "service": "service", "online service": "service",
    "cloud service": "service", "saas": "service", "app": "service", "application": "service", "website": "service",
    "other": "other", "printer": "other", "camera": "other", "ups": "other",
}  # fmt: skip
KIND_NAMES = {
    "server": "Server", "vm": "Virtual machine", "database": "Database", "storage": "Storage", "network": "Network",
    "firewall": "Firewall", "computer": "Computer", "service": "Online service", "other": "Other",
}  # fmt: skip
LIMITS = {
    "name": 80, "place": 60, "ip": 80, "os": 80, "maker": 80, "model": 120, "serial": 80, "supplier": 120,
    "support_phone": 40, "owner": 80, "location": 120, "notes": 4000,
}  # fmt: skip
NUMBERS = {"cores": 4096, "ram_gb": 1e6, "disk_gb": 1e8, "disk_used_gb": 1e8, "monthly_cost": 1e9}


def _bad(msg: str) -> Problem:
    return Problem(422, msg, code="bad_file")


def read(filename: str, data: bytes) -> list[list[Any]]:
    if not data.strip():
        raise _bad("That file is empty.")
    if data[:4] == b"PK\x03\x04":
        return _xlsx(data)
    if data[:8] == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1":
        raise _bad("That is an older Excel file. In Excel choose Save As, then Excel Workbook (.xlsx) or CSV.")
    for enc in ("utf-8-sig", "utf-16", "cp1252") if data[:2] in (b"\xff\xfe", b"\xfe\xff") else ("utf-8-sig", "cp1252"):
        try:
            text = data.decode(enc)
            break
        except UnicodeError:
            continue
    else:
        raise _bad("That file can't be read. Save it as CSV and try again.")
    if "\x00" in text:
        raise _bad("That doesn't look like a spreadsheet. Use .xlsx or .csv.")
    first = text.splitlines()[0] if text.splitlines() else ""
    delim = max(",;\t", key=first.count)
    try:
        return [r for r in _some(csv.reader(io.StringIO(text), delimiter=delim))]
    except csv.Error:
        raise _bad("That file can't be read as a spreadsheet.") from None


def _some(rows):
    for i, r in enumerate(rows):
        if i > MAX_ROWS + 20:
            raise _bad(f"That is a lot. Import up to {MAX_ROWS} rows at a time.")
        yield list(r[:MAX_COLS])


def _xlsx(data: bytes) -> list[list[Any]]:
    from openpyxl import load_workbook

    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            if sum(i.file_size for i in z.infolist()) > MAX_UNPACKED:
                raise _bad("That workbook is too big. Save only the sheet you need.")
        book = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        sheet = book.worksheets[0]
        return list(_some(sheet.iter_rows(values_only=True, max_col=MAX_COLS)))
    except Problem:
        raise
    except Exception:
        raise _bad("That workbook can't be read. Save it again as .xlsx or CSV.") from None


def _head(v: Any) -> str:
    return re.sub(r"\s+", " ", str(v or "").strip().lower().replace("_", " "))


def _columns(row: list[Any]) -> dict[str, int]:
    heads = [_head(c) for c in row]
    found: dict[str, int] = {}
    for key, title, _ in COLUMNS:  # exact titles first, so "Location" can't steal a real "Place" column
        if title.lower() in heads:
            found[key] = heads.index(title.lower())
    for key, _, others in COLUMNS:
        for i, h in enumerate(heads):
            if key not in found and h in others and i not in found.values():
                found[key] = i
    return found


def _text(v: Any) -> str:
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    if isinstance(v, datetime):
        v = v.date().isoformat()
    s = str(v).replace("\x00", "").strip()
    return s[1:] if len(s) > 1 and s[0] == "'" and s[1] in "=+-@" else s


def _number(s: str) -> float:
    s = re.sub(r"\s", "", s)
    m = re.fullmatch(r"[$€£]?(-?[\d,]*\.?\d+)(tb|gb|mb|cores?)?", s, re.I)
    if not m:
        raise ValueError
    n = float(m.group(1).replace(",", ""))
    return n * {"tb": 1000, "mb": 0.001}.get((m.group(2) or "").lower(), 1)


def _date(v: Any, s: str) -> date:
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    for f in ("%Y-%m-%d", "%Y/%m/%d", "%d %b %Y", "%d %B %Y", "%b %d, %Y", "%B %d, %Y", "%b %d %Y"):
        try:
            return datetime.strptime(s, f).date()
        except ValueError:
            continue
    m = re.fullmatch(r"(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})", s)
    if m:
        a, b, y = map(int, m.groups())
        if a > 12:
            return date(y, b, a)
        if b > 12 or a == b:
            return date(y, a, b)
    raise ValueError


def plan(db: Session, filename: str, data: bytes) -> dict[str, Any]:
    """Works out what the file would do. Saves nothing."""
    rows = read(filename, data)
    start, cols = 0, {}
    for i, r in enumerate(rows[:20]):
        cols = _columns(r)
        if "name" in cols:
            start = i
            break
    if "name" not in cols:
        raise _bad("The first row needs column names, and one of them must be Name. Download the empty sheet to see how.")
    used = set(cols.values())
    ignored = [str(h).strip()[:60] for i, h in enumerate(rows[start]) if i not in used and str(h or "").strip()]
    places = {p.name.lower(): p.name for p in db.scalars(select(Place))}
    systems = {(s.name.lower(), p.lower()): s for s, p in db.execute(select(System, Place.name).join(Place, Place.id == System.place_id))}
    names: dict[str, int] = {}
    for n, _p in systems:
        names[n] = names.get(n, 0) + 1
    out, seen, only_place = [], {}, next(iter(places.values())) if len(places) == 1 else None
    for i, r in enumerate(rows[start + 1 :], start + 2):
        cells = {k: (r[c] if c < len(r) else None) for k, c in cols.items()}
        texts = {k: _text(v) if k == "notes" else " ".join(_text(v).split()) for k, v in cells.items()}
        if not any(texts.values()):
            continue
        problems: list[str] = []
        v: dict[str, Any] = {}
        for k, s in texts.items():
            if not s:
                continue
            if k in LIMITS:
                if len(s) > LIMITS[k]:
                    problems.append(f"{_title(k)} is too long (up to {LIMITS[k]} letters)")
                else:
                    v[k] = s
            elif k in NUMBERS:
                try:
                    n = _number(s)
                    if not 0 <= n <= NUMBERS[k] or (n == 0 and k in ("cores", "ram_gb", "disk_gb")):
                        raise ValueError
                    v[k] = int(n) if k == "cores" else n
                    if k == "cores" and n != int(n):
                        raise ValueError
                except ValueError:
                    problems.append(f'{_title(k)} should be a number, not "{s[:30]}"')
                    v.pop(k, None)
            elif k == "kind":
                if s.lower() in KINDS:
                    v[k] = KINDS[s.lower()]
                else:
                    v[k] = "other"
                    problems.append(f'Type "{s[:30]}" isn\'t one we know, so it becomes Other')
            elif k == "support_until":
                try:
                    v[k] = _date(cells[k], s)
                    if not 1990 <= v[k].year <= 2200:
                        raise ValueError
                except ValueError:
                    v.pop(k, None)
                    problems.append(f'Support ends "{s[:30]}" isn\'t clear. Write it like 2027-08-31')
            elif k == "needs":
                v[k] = [x.strip() for x in re.split(r"[;\n|]" if re.search(r"[;\n|]", s) else ",", s) if x.strip()][:100]
        place = v.pop("place", None) or only_place
        name = v.get("name")
        skip = None
        if not name:
            skip = "No name, or the name can't be used"
        elif not place:
            skip = "No place. Add a Place column that says where it is"
        else:
            place = places.setdefault(place.lower(), place)
            key = (name.lower(), place.lower())
            if key in seen:
                skip = f"The same name and place as row {seen[key]}"
            else:
                seen[key] = i
        old = systems.get((name.lower(), place.lower())) if name and place else None
        size, used_gb = v.get("disk_gb", old.disk_gb if old else None), v.get("disk_used_gb", old.disk_used_gb if old else None)
        if used_gb is not None and used_gb > (size or 0):
            problems.append("Disk used is more than the disk size, so it was left out")
            v.pop("disk_used_gb", None)
            if old and old.disk_used_gb is not None and size is not None and old.disk_used_gb > size:
                v["disk_used_gb"] = None
        out.append({"row": i, "place": place, "values": v, "skip": skip, "problems": problems, "old": old})
    if not out:
        raise _bad("There are column names but no rows under them.")
    have = {n for n, _ in systems} | {x["values"]["name"].lower() for x in out if not x["skip"]}
    for x in out:
        missing = [n for n in x["values"].get("needs", []) if _split(n)[0].lower() not in have]
        if missing:
            x["problems"].append(f"Needs {', '.join(missing[:3])}, which isn't on the map or in this file")
    known = {p.name for p in db.scalars(select(Place))}
    return {"rows": out, "ignored": ignored, "new_places": sorted({x["place"] for x in out if not x["skip"]} - known)}


def _split(n: str) -> tuple[str, str | None]:
    """'Main switch @ Head office' names one exactly when two places have the same one."""
    a, _, b = n.partition("@")
    return a.strip(), b.strip() or None


def _title(k: str) -> str:
    return next(t for key, t, _ in COLUMNS if key == k)


def preview(p: dict[str, Any]) -> dict[str, Any]:
    rows = [
        {
            "row": x["row"], "name": x["values"].get("name"), "place": x["place"], "kind": x["values"].get("kind"),
            "ip": x["values"].get("ip"), "what": "skip" if x["skip"] else "update" if x["old"] else "add",
            "skip": x["skip"], "problems": x["problems"],
        }
        for x in p["rows"]
    ]  # fmt: skip
    return {"rows": rows, "ignored": p["ignored"], "new_places": p["new_places"]}


def _guess_kind(name: str) -> str:
    n = name.lower()
    for words, kind in (
        (("cloud", "azure", "aws"), "cloud"), (("store", "shop", "branch"), "branch"), (("outside", "service", "provider"), "outside"),
    ):  # fmt: skip
        if any(w in n for w in words):
            return kind
    return "office"


def commit(db: Session, p: dict[str, Any], who: User) -> dict[str, int]:
    places = {x.name.lower(): x for x in db.scalars(select(Place))}
    suppliers = {x.name.lower(): x for x in db.scalars(select(Supplier))}
    added = updated = 0
    done: list[tuple[System, list[str], str]] = []
    now = datetime.now(UTC)
    for x in p["rows"]:
        if x["skip"]:
            continue
        v = dict(x["values"])
        needs, sup = v.pop("needs", None), v.pop("supplier", None)
        key = x["place"].lower()
        if key not in places:
            places[key] = Place(name=x["place"], kind=_guess_kind(x["place"]))
            db.add(places[key])
        if sup:
            if sup.lower() not in suppliers:
                suppliers[sup.lower()] = Supplier(name=sup, phone=v.get("support_phone"))
                db.add(suppliers[sup.lower()])
            db.flush()
            v["supplier_id"] = suppliers[sup.lower()].id
            if v.get("support_phone") == suppliers[sup.lower()].phone:
                v.pop("support_phone", None)
        db.flush()
        s = x["old"]
        if s is None:
            s = System(place_id=places[key].id, kind=v.pop("kind", "server"), confirmed_at=now, **v)
            db.add(s)
            added += 1
        else:
            v.pop("name", None)
            if changed := apply(s, v):
                updated += 1
                note(db, who, f"Changed {s.name} from a spreadsheet", s.id, changed)
            s.confirmed_at = now
        if needs is not None:
            done.append((s, needs, key))
    db.flush()
    names: dict[str, list[System]] = {}
    where = {s.id: pl.name.lower() for s, pl in db.execute(select(System, Place).join(Place, Place.id == System.place_id))}
    for s in db.scalars(select(System).order_by(System.id)):
        names.setdefault(s.name.lower(), []).append(s)
    linked = 0
    for s, wanted, here in done:
        have = set(db.scalars(select(Need.needs_id).where(Need.system_id == s.id)))
        for n in wanted:
            name, at = _split(n)
            found = [f for f in names.get(name.lower(), []) if f.id != s.id and (not at or where[f.id] == at.lower())]
            pick = next((f for f in found if where[f.id] == (at or here).lower()), found[0] if len(found) == 1 else None)
            if pick and pick.id not in have:
                have.add(pick.id)
                db.add(Need(system_id=s.id, needs_id=pick.id))
                linked += 1
    note(db, who, f"Imported a spreadsheet: {added} added, {updated} changed, {linked} connections")
    touch(db)
    db.commit()
    return {"added": added, "updated": updated, "linked": linked}


def _safe(v: Any) -> Any:
    """Stops a cell such as =HYPERLINK(...) from running when the file is opened."""
    v = plain(v)
    return "'" + v if isinstance(v, str) and v[:1] in "=+-@\t\r" and v else ("" if v is None else v)


def export(db: Session) -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow([t for _, t, _ in COLUMNS])
    places = {p.id: p.name for p in db.scalars(select(Place))}
    sups = {s.id: s for s in db.scalars(select(Supplier))}
    systems = list(db.scalars(select(System).order_by(System.place_id, System.name)))
    by = {s.id: s for s in systems}
    count: dict[str, int] = {}
    for s in systems:
        count[s.name.lower()] = count.get(s.name.lower(), 0) + 1
    needs: dict[int, list[str]] = {}
    for n in db.scalars(select(Need)):
        t = by[n.needs_id]
        needs.setdefault(n.system_id, []).append(t.name if count[t.name.lower()] == 1 else f"{t.name} @ {places[t.place_id]}")
    for s in systems:
        sup = sups.get(s.supplier_id) if s.supplier_id else None
        extra = {
            "place": places[s.place_id], "kind": KIND_NAMES[s.kind], "supplier": sup.name if sup else None,
            "support_phone": s.support_phone or (sup.phone if sup else None), "needs": "; ".join(sorted(needs.get(s.id, []))),
        }  # fmt: skip
        w.writerow([_safe(extra[k] if k in extra else getattr(s, k)) for k, _, _ in COLUMNS])
    return "\ufeff" + buf.getvalue()


def template() -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow([t for _, t, _ in COLUMNS])
    w.writerow(["Main switch", "Head office", "Network", "10.0.0.2", "", "", "", "", "", "Cisco", "Catalyst 1300", "ABC-123", "Your supplier", "555-0100", "2029-03-31", "IT team", "Server room", "0", "", "Example row, delete it"])  # fmt: skip
    w.writerow(["File server", "Head office", "Server", "10.0.0.20", "Windows Server 2025", "16", "64", "8000", "5200", "Dell", "PowerEdge T360", "DEF-456", "Your supplier", "555-0100", "2028-06-30", "IT team", "Server room", "65", "Main switch", "Example row, delete it"])  # fmt: skip
    return "\ufeff" + buf.getvalue()
