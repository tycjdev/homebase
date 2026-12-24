"""Runs the real app and checker against a real little service, and watches what they say about it.

HOMEBASE_DATABASE_URL must point at an empty, migrated database. Takes about five minutes, most of it waiting.
"""

import csv, io, os, socketserver, subprocess, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx

BACK = Path(__file__).resolve().parents[1] / "backend"
APP, SVC, SMTP = 18095, 18093, 18092
BASE = f"http://127.0.0.1:{APP}"
mails, bad = [], []


def ok(what, good):
    print(("ok   " if good else "FAIL ") + what, flush=True)
    if not good:
        bad.append(what)


class Mail(socketserver.StreamRequestHandler):
    def handle(self):
        say = lambda t: self.wfile.write((t + "\r\n").encode())
        say("220 test")
        while line := self.rfile.readline():
            cmd = line.strip().upper()
            if cmd == b"DATA":
                say("354 go")
                body = b""
                while (l := self.rfile.readline()) != b".\r\n":
                    body += l
                mails.append(body.decode())
                say("250 ok")
            elif cmd == b"QUIT":
                return say("221 bye")
            else:
                say("250 ok")


class Page(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200); self.end_headers(); self.wfile.write(b"hello")

    def log_message(self, *_):
        pass


def service():
    s = ThreadingHTTPServer(("127.0.0.1", SVC), Page)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s


def wait(fn, secs):
    end, t = time.time() + secs, time.time()
    while time.time() < end:
        if fn():
            return round(time.time() - t)
        time.sleep(1)
    return None


mail = socketserver.ThreadingTCPServer(("127.0.0.1", SMTP), Mail, bind_and_activate=True)
threading.Thread(target=mail.serve_forever, daemon=True).start()
env = {**os.environ, "HOMEBASE_BASE_URL": BASE, "HOMEBASE_SMTP_HOST": "127.0.0.1", "HOMEBASE_SMTP_PORT": str(SMTP), "HOMEBASE_SMTP_STARTTLS": "false",
       "HOMEBASE_LOG_LEVEL": "WARNING", "HOMEBASE_LOG_JSON": "false", "HOMEBASE_ALERT_AFTER_SECONDS": "15", "PYTHONDONTWRITEBYTECODE": "1"}
web = subprocess.Popen([sys.executable, "-m", "uvicorn", "homebase.main:app", "--port", str(APP), "--log-level", "warning"], cwd=BACK, env=env)
start_worker = lambda: subprocess.Popen([sys.executable, "-m", "homebase.worker"], cwd=BACK, env=env)
worker, svc = start_worker(), service()
try:
    c = httpx.Client(base_url=BASE + "/api", timeout=30)
    def up():
        try: return c.get("/session").status_code == 200
        except httpx.HTTPError: return False
    ok("the app starts", wait(up, 30) is not None)

    def call(method, path, body=None, raw=None, client=None):
        k = client or c
        r = k.request(method, path, json=body, content=raw, headers={"x-csrf-token": k.cookies.get("homebase_csrf") or ""})
        return r

    pw = "Accept-" + os.urandom(6).hex()
    ok("the first account can be made", call("POST", "/setup", {"company": "Accept", "name": "Ann", "email": "ann@example.com", "password": pw}).status_code == 201)
    ok("a second first account is refused", call("POST", "/setup", {"company": "X", "name": "Y", "email": "y@example.com", "password": pw}).status_code == 409)

    f = io.StringIO(); w = csv.writer(f); w.writerow(["Name", "Place", "Type", "IP address", "Cores", "RAM", "Needs"])
    w.writerow(["Main switch", "Head office", "Network", "10.9.0.2", "", "", ""])
    for i in range(1, 100):
        w.writerow([f"Server {i}", ["Head office", "Store", "Cloud"][i % 3], "Server", f"10.9.1.{i}", 4, "16 GB", "Main switch" if i % 3 == 0 else ""])
    data = f.getvalue().encode()
    p = call("POST", "/import/preview", raw=data).json()
    ok("a 100 row sheet reads with no problems", len(p["rows"]) == 100 and all(r["what"] == "add" and not r["problems"] for r in p["rows"]))
    r = call("POST", "/import", raw=data).json()
    ok(f"it saves: {r}", r["added"] == 100)
    m = c.get("/map").json()
    sw = next(s["id"] for s in m["systems"] if s["name"] == "Main switch")
    hang = {n["system_id"] for n in m["needs"] if n["needs_id"] == sw}
    ok(f"33 systems hang on the main switch: {len(hang)}", len(hang) == 33)

    place = m["places"][0]["id"]
    sid = call("POST", "/systems", {"name": "Order page", "kind": "service", "place_id": place}).json()["id"]
    call("POST", f"/systems/{sid}/checks", {"kind": "http", "target": f"http://127.0.0.1:{SVC}/"})
    g = call("POST", "/groups", {"name": "Sales", "people": 12, "place_id": place}).json()["id"]
    call("POST", "/uses", {"name": "Orders", "customers": True, "needs": [sid], "groups": [{"group_id": g, "path": []}]})
    st = lambda: c.get("/status").json()
    state = lambda: st()["systems"].get(str(sid), {}).get("state")
    t = wait(lambda: state() == "up", 40); ok(f"a working service turns green ({t} s)", t is not None)

    svc.shutdown(); svc.server_close()
    t = wait(lambda: state() == "down", 150); ok(f"a stopped service turns red ({t} s)", t is not None)
    t = wait(lambda: mails, 60); ok(f"an email goes out ({t} s later)", t is not None)
    time.sleep(35)
    ok(f"exactly one email: {len(mails)}", len(mails) == 1)
    print("     " + "\n     ".join(x for x in mails[0].split("\r\n") if x)[:900] if mails else "")
    ok("it says who is affected", bool(mails) and "Orders" in mails[0] and "12 people" in mails[0])
    mine = lambda: [t for t in c.get("/tickets").json()["tickets"] if t["outage"] and t["system_id"] == sid]
    ok("one ticket opened by itself", len(mine()) == 1)
    tid = mine()[0]["id"]
    svc = service()
    t = wait(lambda: state() == "up", 60); ok(f"started again, it clears itself ({t} s)", t is not None)
    t = wait(lambda: len(mails) == 2, 60); ok("one email says it works again", t is not None)
    left = c.get(f"/tickets/{tid}").json()
    ok("nobody had taken the ticket, so it closed itself", left["status"] == "solved" and left["back_at"] is not None)

    v = httpx.Client(base_url=BASE + "/api", timeout=30)
    ok("a viewer can be added", call("POST", "/users", {"name": "Vi", "email": "vi@example.com", "role": "viewer", "password": pw}).status_code == 201)
    v.post("/login", json={"email": "vi@example.com", "password": pw})
    ok("a viewer sees the map", v.get("/map").status_code == 200)
    ok("the server refuses a viewer's change", call("PATCH", f"/systems/{sid}", {"name": "Hacked"}, client=v).status_code == 403)
    ok("nobody sees anything signed out", httpx.get(BASE + "/api/map").status_code == 401)

    worker.kill(); worker.wait()
    ok("the app is not alarmed at once", not st()["checker"]["stale"])
    t = wait(lambda: st()["checker"]["stale"], 220); ok(f"with the checker stopped the app says its news is old ({t} s)", t is not None)
    worker = start_worker()
    t = wait(lambda: not st()["checker"]["stale"], 40); ok(f"and recovers when it is back ({t} s)", t is not None)
    h = c.get("/history?days=1").json()
    ok(f"the gap is on record: {[x['reason'] for x in h['gaps']]}", any(x["reason"] == "off" for x in h["gaps"]))
finally:
    for p in (worker, web):
        p.kill()
print("ALL GOOD" if not bad else f"{len(bad)} FAILED: {bad}")
sys.exit(bool(bad))
