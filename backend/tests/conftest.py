import os

URL = os.environ.setdefault("HOMEBASE_DATABASE_URL", "postgresql+psycopg://postgres:postgres@localhost:5432/homebase_test")
os.environ.update(HOMEBASE_LOG_JSON="false", HOMEBASE_LOG_LEVEL="ERROR", HOMEBASE_DEMO_MODE="false")
if "test" not in URL.rsplit("/", 1)[-1]:
    raise SystemExit("Tests empty the database, so its name has to contain 'test'.")

import pytest  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from homebase.api.account import reset_limits  # noqa: E402
from homebase.config import get_settings  # noqa: E402
from homebase.db import Base, get_engine, session_factory  # noqa: E402
from homebase.main import create_app  # noqa: E402

PASSWORD = "Correct-horse-9"
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


@pytest.fixture(scope="session", autouse=True)
def _schema():
    cfg = Config(os.path.join(HERE, "alembic.ini"))
    cfg.attributes["url"] = get_settings().database_url
    command.upgrade(cfg, "head")


@pytest.fixture(autouse=True)
def _clean():
    names = ", ".join(f'"{t.name}"' for t in Base.metadata.sorted_tables)
    with get_engine().begin() as c:
        c.execute(text(f"truncate {names} restart identity cascade"))
    reset_limits()


@pytest.fixture
def db():
    with session_factory()() as s:
        yield s


class Browser(TestClient):
    """Sends the security token the way the page does."""

    def request(self, method, url, **kw):
        token = self.cookies.get("homebase_csrf")
        if token and method.upper() != "GET":
            kw["headers"] = {"x-csrf-token": token, **(kw.get("headers") or {})}
        return super().request(method, url, **kw)

    def ok(self, method, url, **kw):
        r = self.request(method, "/api" + url, **kw)
        assert r.status_code < 300, (method, url, r.status_code, r.text)
        return r.json() if r.content else None

    def no(self, status, method, url, **kw):
        r = self.request(method, "/api" + url, **kw)
        assert r.status_code == status, (method, url, r.status_code, r.text)
        return r.json()


@pytest.fixture(scope="session")
def app():
    return create_app()


@pytest.fixture
def anon(app):
    return Browser(app)


@pytest.fixture
def admin(app):
    c = Browser(app)
    c.ok("POST", "/setup", json={"company": "Acme", "name": "Ana", "email": "ana@acme.example", "password": PASSWORD})
    return c


@pytest.fixture
def make(app, admin):
    def _make(role):
        admin.ok("POST", "/users", json={"name": role.title(), "email": f"{role}@acme.example", "role": role, "password": PASSWORD})
        c = Browser(app)
        c.ok("POST", "/login", json={"email": f"{role}@acme.example", "password": PASSWORD})
        return c

    return _make


@pytest.fixture
def small(admin):
    """switch <- files, switch <- wifi; ten people use files through the wifi."""
    p = admin.ok("POST", "/places", json={"name": "Office"})["id"]
    ids = {
        n: admin.ok("POST", "/systems", json={"name": n, "place_id": p, "kind": k})["id"]
        for n, k in (("switch", "network"), ("files", "server"), ("wifi", "network"))
    }
    for n in ("files", "wifi"):
        admin.ok("PUT", f"/systems/{ids[n]}/needs", json={"needs": [{"needs_id": ids["switch"]}]})
    g = admin.ok("POST", "/groups", json={"name": "Staff", "people": 10, "place_id": p})["id"]
    u = admin.ok("POST", "/uses", json={"name": "Shared files", "needs": [ids["files"]], "groups": [{"group_id": g, "path": [ids["wifi"]]}]})["id"]
    return {**ids, "place": p, "group": g, "use": u}
