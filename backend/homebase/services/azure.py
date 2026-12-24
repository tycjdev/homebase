"""Reads virtual machines and costs from Azure. Every call only reads; there is no code here that can change anything.

The key needs two roles on the subscription: Reader and Cost Management Reader.
"""

from __future__ import annotations

import logging
import time
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from urllib.parse import urlsplit

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from homebase.config import get_settings
from homebase.models import AzureVm
from homebase.services.checks import checker
from homebase.services.company import note, touch

log = logging.getLogger("homebase.azure")
API = "https://management.azure.com"
COMPUTE, SKUS, NETWORK, COST = "2025-04-01", "2021-07-01", "2024-05-01", "2025-03-01"
VMS_EVERY = timedelta(minutes=10)
COSTS_EVERY = timedelta(hours=24)  # Microsoft recommends asking at most once a day
RETRY_AFTER = timedelta(minutes=15)


class AzureError(Exception):
    """The message is safe to show: it never holds a key or a token."""


@dataclass
class Vm:
    azure_id: str
    name: str
    subscription: str
    region: str | None = None
    size: str | None = None
    os: str | None = None
    cores: int | None = None
    ram_gb: float | None = None
    disk_gb: float | None = None
    ip: str | None = None
    public_ip: str | None = None
    power: str | None = None
    related: list[str] = field(default_factory=list)


class Client:
    def __init__(self, transport: httpx.BaseTransport | None = None, sleep=time.sleep):
        self.http = httpx.Client(timeout=60, transport=transport, follow_redirects=False, trust_env=True)
        self.sleep = sleep
        self.token: str | None = None

    def close(self) -> None:
        self.http.close()

    def _sign_in(self) -> str:
        s = get_settings()
        r = self.http.post(
            f"https://login.microsoftonline.com/{s.azure_tenant_id}/oauth2/v2.0/token",
            data={
                "grant_type": "client_credentials",
                "client_id": s.azure_client_id,
                "client_secret": s.azure_client_secret,
                "scope": f"{API}/.default",
            },
        )
        if r.status_code != 200:
            raise AzureError("Azure didn't accept the key. Check the tenant, client id and secret, and whether the secret expired.")
        return r.json()["access_token"]

    def call(self, method: str, url: str, **kw: Any) -> dict:
        if urlsplit(url).netloc != urlsplit(API).netloc:  # never hand the token to another address
            raise AzureError("Azure sent an address we don't trust.")
        self.token = self.token or self._sign_in()
        for attempt in range(4):
            r = self.http.request(method, url, headers={"authorization": f"Bearer {self.token}"}, **kw)
            if r.status_code in (429, 503) and attempt < 3:
                waits = [v for k, v in r.headers.items() if k.lower().endswith("retry-after") and v.isdigit()]
                self.sleep(min(120, max([int(v) for v in waits] or [20])))
                continue
            break
        if r.status_code == 204:
            return {}
        if r.status_code == 401:
            raise AzureError("Azure didn't accept the key.")
        if r.status_code == 403:
            what = "costs (role: Cost Management Reader)" if "CostManagement" in url else "machines (role: Reader)"
            raise AzureError(f"The key isn't allowed to read {what} in this subscription.")
        if r.status_code >= 400:
            raise AzureError(f"Azure answered with error {r.status_code}.")
        return r.json()

    def pages(self, path: str, **params: str) -> Iterator[dict]:
        url = str(httpx.URL(API + path, params=params))
        for _ in range(200):
            data = self.call("GET", url)
            yield from data.get("value", [])
            url = data.get("nextLink") or ""
            if not url:
                return

    def machines(self, sub: str) -> list[Vm]:
        base = f"/subscriptions/{sub}/providers"
        raw = list(self.pages(f"{base}/Microsoft.Compute/virtualMachines", **{"api-version": COMPUTE}))
        if not raw:
            return []
        power = {}
        for v in self.pages(f"{base}/Microsoft.Compute/virtualMachines", **{"api-version": COMPUTE, "statusOnly": "true"}):
            view = (v.get("properties") or {}).get("instanceView") or {}
            for st in view.get("statuses") or []:
                if str(st.get("code", "")).lower().startswith("powerstate/"):
                    power[v["id"].lower()] = st["code"].split("/", 1)[1].lower()
        public = {
            p["id"].lower(): (p.get("properties") or {}).get("ipAddress")
            for p in self.pages(f"{base}/Microsoft.Network/publicIPAddresses", **{"api-version": NETWORK})
        }
        nics: dict[str, list[dict]] = {}
        for n in self.pages(f"{base}/Microsoft.Network/networkInterfaces", **{"api-version": NETWORK}):
            owner = ((n.get("properties") or {}).get("virtualMachine") or {}).get("id")
            if owner:
                nics.setdefault(owner.lower(), []).append(n)
        sizes: dict[tuple[str, str], tuple[int | None, float | None]] = {}
        for region in {v.get("location") for v in raw if v.get("location")}:
            for k in self.pages(f"{base}/Microsoft.Compute/skus", **{"api-version": SKUS, "$filter": f"location eq '{region}'"}):
                if k.get("resourceType") == "virtualMachines":
                    cap = {c["name"]: c["value"] for c in k.get("capabilities") or []}
                    cores = cap.get("vCPUsAvailable") or cap.get("vCPUs")
                    sizes[(region, k["name"].lower())] = (
                        int(cores) if cores else None,
                        float(cap["MemoryGB"]) if cap.get("MemoryGB") else None,
                    )
        return [self._vm(v, sub, power, public, nics, sizes) for v in raw]

    @staticmethod
    def _vm(v: dict, sub: str, power: dict, public: dict, nics: dict, sizes: dict) -> Vm:
        p, vid = v.get("properties") or {}, v["id"].lower()
        size = (p.get("hardwareProfile") or {}).get("vmSize")
        storage = p.get("storageProfile") or {}
        disks = [d for d in [storage.get("osDisk"), *(storage.get("dataDisks") or [])] if d]
        image = storage.get("imageReference") or {}
        cores, ram = sizes.get((v.get("location"), (size or "").lower()), (None, None))
        vm = Vm(vid, v["name"], sub, v.get("location"), size, None, cores, ram, power=power.get(vid))
        words = [image.get("offer"), image.get("sku")]
        vm.os = " ".join(w for w in words if w)[:120] or (storage.get("osDisk") or {}).get("osType")
        known = [d["diskSizeGB"] for d in disks if d.get("diskSizeGB")]
        vm.disk_gb = float(sum(known)) if known else None
        vm.related = [d["managedDisk"]["id"].lower() for d in disks if (d.get("managedDisk") or {}).get("id")]
        for n in nics.get(vid, []):
            for c in (n.get("properties") or {}).get("ipConfigurations") or []:
                cp = c.get("properties") or {}
                vm.ip = vm.ip or cp.get("privateIPAddress")
                pub = (cp.get("publicIPAddress") or {}).get("id")
                if pub:
                    vm.related.append(pub.lower())
                    vm.public_ip = vm.public_ip or public.get(pub.lower())
        return vm

    def costs(self, sub: str, start: datetime, end: datetime) -> tuple[dict[str, Decimal], str | None]:
        """Cost per resource id between two moments."""
        url = f"{API}/subscriptions/{sub}/providers/Microsoft.CostManagement/query?api-version={COST}"
        body = {
            "type": "ActualCost",
            "timeframe": "Custom",
            "timePeriod": {"from": start.strftime("%Y-%m-%dT%H:%M:%SZ"), "to": end.strftime("%Y-%m-%dT%H:%M:%SZ")},
            "dataset": {
                "granularity": "None",
                "aggregation": {"totalCost": {"name": "Cost", "function": "Sum"}},
                "grouping": [{"type": "Dimension", "name": "ResourceId"}],
            },
        }
        out: dict[str, Decimal] = {}
        currency = None
        for _ in range(100):
            p = self.call("POST", url, json=body).get("properties") or {}
            cols = [c["name"].lower() for c in p.get("columns") or []]
            for row in p.get("rows") or []:
                r = dict(zip(cols, row, strict=False))
                amount = next((r[k] for k in ("cost", "totalcost", "pretaxcost") if k in r), None)
                rid = str(r.get("resourceid") or "").lower()
                if amount is not None and rid:
                    out[rid] = out.get(rid, Decimal(0)) + Decimal(str(amount))
                    currency = r.get("currency") or currency
            url = p.get("nextLink") or ""
            if not url:
                break
        return out, currency


def sync_machines(db: Session, client: Client, at: datetime) -> int:
    found: list[Vm] = []
    for sub in get_settings().subscription_ids:
        found += client.machines(sub)
    have = {v.azure_id: v for v in db.scalars(select(AzureVm))}
    fields = ("name", "subscription", "region", "size", "os", "cores", "ram_gb", "disk_gb", "ip", "public_ip", "power", "related")
    for vm in found:
        row = have.pop(vm.azure_id, None)
        if row is None:
            row = AzureVm(azure_id=vm.azure_id)
            db.add(row)
        for f in fields:
            setattr(row, f, getattr(vm, f))
        row.seen_at, row.gone_at = at, None
        if row.system:
            _follow(db, row)
    for gone in have.values():  # everything was read without an error, so these really are gone
        gone.gone_at = gone.gone_at or at
    return len(found)


def _follow(db: Session, row: AzureVm) -> None:
    """Azure is right about size and address, so the map copies them. Everything typed by a person stays."""
    s, changed = row.system, {}
    assert s
    for mine, theirs in (("ip", row.ip), ("cores", row.cores), ("ram_gb", row.ram_gb), ("disk_gb", row.disk_gb)):
        if theirs is not None and getattr(s, mine) != theirs:
            changed[mine] = [getattr(s, mine), theirs]
            setattr(s, mine, theirs)
    if changed:
        note(db, "Azure", f"Updated {s.name} from Azure", s.id, changed)
        touch(db)


def sync_costs(db: Session, client: Client, at: datetime) -> None:
    this = at.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    last = (this - timedelta(days=1)).replace(day=1)
    vms = list(db.scalars(select(AzureVm).where(AzureVm.gone_at.is_(None))))
    for sub in get_settings().subscription_ids:
        now_costs, cur = client.costs(sub, this, at)
        old_costs, cur2 = client.costs(sub, last, this - timedelta(seconds=1))
        for v in vms:
            if v.subscription != sub:
                continue
            ids = [v.azure_id, *v.related]
            v.cost_month = sum((now_costs.get(i, Decimal(0)) for i in ids), Decimal(0)).quantize(Decimal("0.01"))
            v.cost_last = sum((old_costs.get(i, Decimal(0)) for i in ids), Decimal(0)).quantize(Decimal("0.01"))
            v.cost_currency = (cur or cur2 or "USD")[:3]
    touch(db)


def sync(db: Session, at: datetime | None = None, client: Client | None = None, force: bool = False) -> bool:
    """Asks Azure when it is time to. Returns True when something was read."""
    if not get_settings().azure_on:
        return False
    at = at or datetime.now(UTC)
    row = checker(db)
    if row.azure_error and row.azure_tried_at and at - row.azure_tried_at < RETRY_AFTER and not force:
        return False
    vms_due = force or not row.azure_vms_at or at - row.azure_vms_at >= VMS_EVERY
    costs_due = not row.azure_costs_at or at - row.azure_costs_at >= COSTS_EVERY
    if not vms_due and not costs_due:
        return False
    mine = client is None
    client = client or Client()
    row.azure_tried_at = at
    db.commit()
    try:
        if vms_due:
            sync_machines(db, client, at)
            checker(db).azure_vms_at = at
            db.commit()
        if costs_due:
            sync_costs(db, client, at)
            checker(db).azure_costs_at = at
        checker(db).azure_error = None
        db.commit()
        return True
    except (AzureError, httpx.HTTPError, KeyError, ValueError, TypeError) as exc:
        db.rollback()
        text = str(exc) if isinstance(exc, AzureError) else "Azure couldn't be reached, or answered in a way we don't understand."
        log.warning("azure sync failed", extra={"error": type(exc).__name__})
        checker(db).azure_error = text[:500]
        db.commit()
        return False
    finally:
        if mine:
            client.close()
