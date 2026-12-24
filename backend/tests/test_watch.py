import http.server
import json
import socket
import threading
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import select

from homebase.config import get_settings
from homebase.models import AzureVm, Check, Checker, Email, Gap, Incident, System
from homebase.services import alerts, azure, checks, probe
from homebase.services.probe import BadTarget, Result, clean_target

T0 = datetime(2027, 1, 5, 9, 0, tzinfo=UTC)


class World:
    """A pretend network: addresses in `dead` don't answer."""

    def __init__(self, db):
        self.db, self.dead, self.slow, self.at = db, set(), set(), T0
        for c in db.scalars(select(Check)):
            c.next_run_at, c.created_at = T0, T0 - timedelta(days=1)
        db.commit()

    def run(self, kind, target, *_):
        if target in self.dead:
            return Result("down", "No answer in 10 seconds")
        return Result("warn", "Slow: took 5.0 seconds", 5000) if target in self.slow else Result("up", None, 5)

    def go(self, minutes, step=10):
        for _ in range(int(minutes * 60 / step)):
            self.at += timedelta(seconds=step)
            checks.run_due(self.db, self.run, self.at)
            alerts.review(self.db, self.at)
            alerts.send_queued(self.db, self.at)
        self.db.expire_all()

    def mails(self):
        return [m.subject for m in self.db.scalars(select(Email).order_by(Email.id))]


@pytest.fixture
def world(admin, small, db):
    for n in ("switch", "files", "wifi"):
        admin.ok("POST", f"/systems/{small[n]}/checks", json={"kind": "ping", "target": f"{n}.example"})
    other = admin.ok("POST", "/systems", json={"name": "site", "place_id": small["place"], "kind": "service"})["id"]
    admin.ok("POST", f"/systems/{other}/checks", json={"kind": "http", "target": "https://site.example/"})
    w = World(db)
    w.ids = {**small, "site": other}
    w.go(2)
    return w


def test_one_missed_check_is_not_a_problem(world):
    world.dead = {"files.example"}
    world.go(0.5)
    world.dead = set()
    world.go(5)
    assert world.mails() == [] and not list(world.db.scalars(select(Incident)))


def test_one_problem_one_email_then_fixed(world):
    world.dead = {"files.example"}
    world.go(10)
    assert world.mails() == ["files is down: 10 people (Staff) affected"]
    body = world.db.scalar(select(Email)).body
    assert "Not working because of it: Shared files." in body and "/#/map/" in body
    world.dead = set()
    world.go(5)
    assert world.mails()[1:] == ["files works again"]
    i = world.db.scalar(select(Incident))
    assert i.ended_at and i.affected["people"] == 10


def test_the_cause_gets_the_email_not_everything_behind_it(world):
    world.dead = {"switch.example", "files.example", "wifi.example"}
    world.go(10)
    assert len(world.mails()) == 1 and world.mails()[0].startswith("switch is down")
    assert "files" in world.db.scalar(select(Email)).body
    assert {i.caused_by for i in world.db.scalars(select(Incident)) if not i.alerted_at} == {"switch"}
    # The switch returns but the file server doesn't: now that is its own problem.
    world.dead = {"files.example"}
    world.go(10)
    assert world.mails()[1:] == ["switch works again", "files is down: 10 people (Staff) affected"]


def test_losing_our_own_connection_is_not_everyone_down(world):
    world.dead = {"switch.example", "files.example", "wifi.example", "https://site.example/"}
    world.go(10)
    assert world.mails() == []
    row = world.db.get(Checker, 1)
    gap = world.db.scalar(select(Gap))
    assert row.blind and gap.reason == "offline" and gap.ended_at is None
    assert {c.state for c in world.db.scalars(select(Check))} == {"up"}
    world.dead = set()
    world.go(2)
    assert not row.blind and gap.ended_at


def test_the_anchor_decides_when_set(world, admin):
    admin.ok("PATCH", "/settings", json={"anchor": "gateway.example"})
    world.dead = {"switch.example", "files.example", "wifi.example", "https://site.example/"}
    world.go(10)  # the anchor answers, so this is real
    assert len(world.mails()) == 2 and not world.db.get(Checker, 1).blind


def test_checker_that_was_off_leaves_a_gap(world, admin):
    world.at += timedelta(hours=2)
    world.go(1)
    g = world.db.scalar(select(Gap))
    assert g.reason == "off" and 7000 < (g.ended_at - g.started_at).total_seconds() < 7300


def test_slow_is_a_softer_message(world):
    world.slow = {"https://site.example/"}
    world.go(10)
    assert world.mails() == ["site needs a look"]
    s = checks.system_states(world.db)[world.ids["site"]]
    assert s["state"] == "warn" and s["strong"]


def test_editing_a_check_starts_clean(world, admin):
    world.dead = {"files.example"}
    world.go(10)
    cid = admin.ok("GET", f"/systems/{world.ids['files']}/checks")[0]["id"]
    admin.ok("PUT", f"/checks/{cid}", json={"kind": "ping", "target": "files2.example"})
    world.db.expire_all()
    assert world.db.get(Check, cid).state == "none"
    world.db.get(Check, cid).next_run_at = world.at
    world.db.commit()
    world.go(5)
    assert world.mails() == ["files is down: 10 people (Staff) affected"]


def test_status_and_uptime(world, admin):
    row = world.db.get(Checker, 1)
    for minutes, stale in ((1, False), (10, True)):
        row.last_pass_at = datetime.now(UTC) - timedelta(minutes=minutes)
        world.db.commit()
        s = admin.ok("GET", "/status")
        assert s["checker"]["stale"] is stale
    assert s["systems"][str(world.ids["files"])]["state"] == "up"
    admin.ok("GET", f"/systems/{world.ids['files']}/uptime")
    assert admin.ok("GET", "/history")["gaps"] == []


def test_uptime_maths(admin, small, db):
    admin.ok("POST", f"/systems/{small['files']}/checks", json={"kind": "ping", "target": "a.example"})
    now = datetime.now(UTC)
    c = db.scalar(select(Check))
    c.created_at = now - timedelta(hours=10)
    row = {"check_id": None, "system_id": small["files"], "system_name": "files", "state": "down"}
    db.add(Incident(**row, started_at=now - timedelta(hours=5), ended_at=now - timedelta(hours=4)))
    db.add(Incident(**row, started_at=now - timedelta(hours=4.5), ended_at=now - timedelta(hours=4)))  # overlaps the first
    db.add(Gap(started_at=now - timedelta(hours=2), ended_at=now, reason="off"))
    db.commit()
    u = admin.ok("GET", f"/systems/{small['files']}/uptime")
    assert u["percent"] == 87.5 and u["problems"] == 1  # one hour lost out of eight watched


# ---- the real network, on this machine only


@pytest.fixture
def site():
    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == "/loop":
                self.send_response(302)
                self.send_header("location", "/loop")
                self.end_headers()
                return
            if self.path == "/inside":
                self.send_response(302)
                self.send_header("location", "http://169.254.169.254/metadata")
                self.end_headers()
                return
            self.send_response(500 if self.path == "/broken" else 200)
            self.end_headers()
            self.wfile.write(b"Welcome to the Shop")

        def log_message(self, *_):
            pass

    s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    yield f"127.0.0.1:{s.server_port}"
    s.shutdown()
    s.server_close()


def test_real_checks(site):
    assert probe.run("http", f"http://{site}/").state == "up"
    assert probe.run("http", f"http://{site}/", "welcome to").state == "up"
    assert "expected words" in probe.run("http", f"http://{site}/", "goodbye").reason
    assert probe.run("http", f"http://{site}/broken").reason == "The page answered with error 500"
    assert probe.run("http", f"http://{site}/loop").reason == "It keeps redirecting"
    assert probe.run("tcp", site).state == "up"
    assert probe.run("ping", "127.0.0.1").state == "up"
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        free = s.getsockname()[1]
    assert probe.run("tcp", f"127.0.0.1:{free}").state == "down"
    assert probe.run("http", "http://nothing.invalid/").reason == "The name couldn't be found"


def test_the_cloud_key_service_is_off_limits(site):
    for kind, target in (
        ("http", "http://169.254.169.254/x"),
        ("tcp", "169.254.169.254:80"),
        ("ping", "169.254.169.254"),
        ("http", f"http://{site}/inside"),
    ):
        assert probe.run(kind, target).reason == "That address isn't allowed."


@pytest.mark.parametrize("kind,target", [
    ("ping", "-t"), ("ping", "a b"), ("ping", "a;rm"), ("ping", "10.0.0.1:80"), ("tcp", "10.0.0.1"), ("tcp", "a:0"), ("tcp", "a:99999"),
    ("http", "ftp://a"), ("http", "file:///etc/passwd"), ("http", "https://u:p@a.example"), ("http", "https://"), ("http", "http://a:x/"),
])  # fmt: skip
def test_bad_addresses(kind, target):
    with pytest.raises(BadTarget):
        clean_target(kind, target)


def test_good_addresses():
    assert clean_target("http", "shop.example") == "https://shop.example"
    assert clean_target("cert", "https://shop.example/x") == "shop.example"
    assert clean_target("tcp", "[fd00::1]:443") == "[fd00::1]:443"


# ---- Azure, from saved answers in the shapes Microsoft documents

SUB = "11111111-1111-1111-1111-111111111111"
RG = f"/subscriptions/{SUB}/resourceGroups/Shop/providers"
VM = f"{RG}/Microsoft.Compute/virtualMachines"


class Azure:
    def __init__(self):
        self.calls, self.busy, self.fail, self.vms = [], 1, None, ["web", "reports"]

    def __call__(self, req: httpx.Request) -> httpx.Response:
        url = str(req.url)
        self.calls.append((req.method, req.url.path))
        if "login.microsoftonline.com" in url:
            assert b"client_secret=top-secret" in req.content
            return httpx.Response(200, json={"access_token": "tok"})
        assert req.headers["authorization"] == "Bearer tok"
        if self.fail and self.fail[0] in url:
            return httpx.Response(self.fail[1], json={"error": {"code": "x", "message": "secret details"}})
        if url.endswith("/evil"):
            raise AssertionError("must not follow")
        if "statusOnly=true" in url:
            return httpx.Response(
                200,
                json={
                    "value": [
                        {
                            "id": f"{VM}/{n}".upper(),
                            "name": n,
                            "properties": {
                                "instanceView": {
                                    "statuses": [
                                        {"code": "ProvisioningState/succeeded"},
                                        {"code": "PowerState/running" if n == "web" else "PowerState/deallocated"},
                                    ]
                                }
                            },
                        }
                        for n in self.vms
                    ]
                },
            )
        if "virtualMachines" in url:

            def vm(n):
                return {
                    "id": f"{VM}/{n}",
                    "name": n,
                    "location": "eastus",
                    "properties": {
                        "hardwareProfile": {"vmSize": "Standard_D4s_v5"},
                        "storageProfile": {
                            "imageReference": {"offer": "ubuntu-24_04-lts", "sku": "server"},
                            "osDisk": {"osType": "Linux", "diskSizeGB": 30, "managedDisk": {"id": f"{RG}/Microsoft.Compute/disks/{n}-os"}},
                            "dataDisks": [{"diskSizeGB": 98}],
                        },
                    },
                }

            if "page=2" in url:
                return httpx.Response(200, json={"value": [vm(n) for n in self.vms[1:]]})
            return httpx.Response(200, json={"value": [vm(n) for n in self.vms[:1]], "nextLink": "https://management.azure.com" + req.url.path + "?page=2"})
        if "publicIPAddresses" in url:
            return httpx.Response(
                200,
                json={"value": [{"id": f"{RG}/Microsoft.Network/publicIPAddresses/web-ip", "properties": {"ipAddress": "203.0.113.7"}}]},
            )
        if "networkInterfaces" in url:
            return httpx.Response(
                200,
                json={
                    "value": [
                        {
                            "properties": {
                                "virtualMachine": {"id": f"{VM}/WEB"},
                                "ipConfigurations": [
                                    {
                                        "properties": {
                                            "privateIPAddress": "10.20.1.4",
                                            "publicIPAddress": {"id": f"{RG}/Microsoft.Network/publicIPAddresses/web-ip"},
                                        }
                                    }
                                ],
                            }
                        },
                        {"properties": {}},
                    ]
                },
            )
        if "/skus" in url:
            return httpx.Response(
                200,
                json={
                    "value": [
                        {"resourceType": "disks", "name": "x"},
                        {
                            "resourceType": "virtualMachines",
                            "name": "Standard_D4s_v5",
                            "capabilities": [{"name": "vCPUs", "value": "4"}, {"name": "MemoryGB", "value": "16"}],
                        },
                    ]
                },
            )
        if "CostManagement" in url:
            if self.busy:
                self.busy -= 1
                return httpx.Response(429, headers={"x-ms-ratelimit-microsoft.costmanagement-entity-retry-after": "7"})
            now = json.loads(req.content)["timePeriod"]["from"].startswith("2027-01")
            m = 1 if now else 2
            return httpx.Response(
                200,
                json={
                    "properties": {
                        "columns": [{"name": "Cost"}, {"name": "ResourceId"}, {"name": "Currency"}],
                        "rows": [
                            [50.0 * m, f"{VM}/web".lower(), "USD"],
                            [3.004 * m, f"{RG}/Microsoft.Compute/disks/web-os", "USD"],
                            [2.0 * m, f"{RG}/Microsoft.Network/publicIPAddresses/web-ip", "USD"],
                            [99, f"{RG}/Microsoft.Sql/servers/x", "USD"],
                        ],
                    }
                },
            )
        raise AssertionError(url)


@pytest.fixture
def cloud(monkeypatch, admin):
    s = get_settings()
    for k, v in {"azure_tenant_id": "t", "azure_client_id": "c", "azure_client_secret": "top-secret", "azure_subscriptions": SUB}.items():
        monkeypatch.setattr(s, k, v)
    a = Azure()
    a.waits = []
    a.client = lambda: azure.Client(httpx.MockTransport(a), a.waits.append)
    return a


def test_azure_reads_machines_and_costs(cloud, db, admin):
    assert azure.sync(db, T0, cloud.client())
    v = {x.name: x for x in db.scalars(select(AzureVm))}
    w = v["web"]
    assert (w.cores, w.ram_gb, w.disk_gb, w.ip, w.public_ip, w.power) == (4, 16, 128, "10.20.1.4", "203.0.113.7", "running")
    assert (float(w.cost_month), float(w.cost_last), w.cost_currency) == (55.0, 110.01, "USD")
    assert v["reports"].power == "deallocated" and float(v["reports"].cost_month) == 0
    assert cloud.waits == [7]
    assert {m for m, p in cloud.calls if "CostManagement" not in p and "oauth2" not in p} == {"GET"}
    n = len(cloud.calls)
    assert not azure.sync(db, T0 + timedelta(minutes=5), cloud.client()) and len(cloud.calls) == n
    azure.sync(db, T0 + timedelta(minutes=11), cloud.client())
    assert not any("CostManagement" in p for _, p in cloud.calls[n:])  # costs only once a day
    assert admin.ok("GET", "/status")["azure"]["waiting"] == 2


def test_azure_machine_goes_on_the_map_and_stays_right(cloud, db, admin):
    azure.sync(db, T0, cloud.client())
    p = admin.ok("POST", "/places", json={"name": "Cloud", "kind": "cloud"})["id"]
    vid = db.scalar(select(AzureVm.id).where(AzureVm.name == "web"))
    sid = admin.ok("POST", f"/azure/{vid}/place", json={"place_id": p})["id"]
    admin.no(409, "POST", f"/azure/{vid}/place", json={"place_id": p})
    m = admin.ok("GET", "/map")
    assert m["systems"][0]["ram_gb"] == 16 and m["azure"][str(sid)]["power"] == "running"
    admin.ok("PATCH", f"/systems/{sid}", json={"ram_gb": 8, "owner": "Me"})
    azure.sync(db, T0 + timedelta(hours=1), cloud.client())
    db.expire_all()
    s = db.get(System, sid)
    assert s.ram_gb == 16 and s.owner == "Me"
    cloud.vms = ["reports"]
    azure.sync(db, T0 + timedelta(hours=2), cloud.client())
    db.expire_all()
    assert db.get(AzureVm, vid).gone_at and db.get(System, sid)  # gone in Azure, but nothing is removed from the map


@pytest.mark.parametrize("where,code,says", [("virtualMachines", 403, "Reader"), ("CostManagement", 403, "Cost Management Reader"), ("skus", 500, "error 500")])
def test_azure_trouble_is_explained(cloud, db, where, code, says):
    cloud.fail = (where, code)
    assert not azure.sync(db, T0, cloud.client())
    row = db.get(Checker, 1)
    assert says in row.azure_error and "secret" not in row.azure_error
    n = len(cloud.calls)
    azure.sync(db, T0 + timedelta(minutes=1), cloud.client())
    assert len(cloud.calls) == n  # waits before trying again


def test_azure_token_never_leaves(cloud, db):
    c = cloud.client()
    with pytest.raises(azure.AzureError):
        c.call("GET", "https://elsewhere.example/evil")


def test_line_breaks_never_reach_a_subject(admin):
    pid = admin.ok("POST", "/places", json={"name": "Head\r\noffice", "kind": "office"})["id"]
    admin.ok("POST", "/systems", json={"name": "File\nserver", "kind": "server", "place_id": pid})
    assert admin.ok("GET", "/map")["systems"][0]["name"] == "File server"
    r = admin.ok("POST", "/import/preview", content=b'Name,Place\n"Print\nserver",Head office\n')
    assert r["rows"][0]["name"] == "Print server"


def test_the_email_counts_desks_that_went_dark(admin, world):
    f = admin.ok("POST", "/floors", json={"place_id": world.ids["place"], "name": "Ground", "w": 20, "d": 10})["id"]
    desk = {"kind": "desk", "y": 3, "switch_id": world.ids["wifi"]}
    items = [{**desk, "x": n + 1, "label": f"D{n}", "person": p} for n, p in enumerate(["Ann", "Bo", None])]
    admin.ok("POST", f"/floors/{f}/items", json={"items": items})
    world.dead = {"wifi.example"}
    world.go(5)
    m = world.db.scalars(select(Email).order_by(Email.id)).all()[-1]
    assert m.subject.startswith("wifi is down") and "2 people lost the network at their desk." in m.body
    assert "Nobody is affected" not in m.body
