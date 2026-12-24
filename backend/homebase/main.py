import logging
import time
import uuid
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text

from homebase import __version__, errors
from homebase.api import account, agents, floors, map, more, stock, tickets, watch, work
from homebase.config import get_settings
from homebase.context import request_id_var
from homebase.db import session_factory
from homebase.errors import Problem
from homebase.logging_setup import configure

log = logging.getLogger("homebase.http")
API = "/api"
CSP = (
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; "
    "connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
)


def create_app() -> FastAPI:
    s = get_settings()
    configure(s.log_level, s.log_json)
    app = FastAPI(title="Homebase", version=__version__, docs_url=None, redoc_url=None, openapi_url=None)
    errors.install(app)

    @app.middleware("http")
    async def wrap(request: Request, call_next):
        rid = uuid.uuid4().hex[:16]
        token = request_id_var.set(rid)
        start = time.perf_counter()
        try:
            r = await call_next(request)
        finally:
            request_id_var.reset(token)
        h = r.headers
        h["x-request-id"], h["x-content-type-options"], h["referrer-policy"] = rid, "nosniff", "same-origin"
        h["x-frame-options"], h["content-security-policy"] = "DENY", CSP
        h["permissions-policy"] = "camera=(), microphone=(), geolocation=()"
        if s.cookie_secure:
            h["strict-transport-security"] = "max-age=31536000"
        if request.url.path.startswith(API):
            h["cache-control"] = "no-store"
            ms = round((time.perf_counter() - start) * 1000, 1)
            log.info("request", extra={"request_id": rid, "method": request.method, "path": request.url.path, "status": r.status_code, "ms": ms})
        return r

    for m in (account, map, floors, watch, tickets, work, stock, agents, more):
        app.include_router(m.router, prefix=API)

    @app.get("/health", include_in_schema=False)
    def health() -> dict:
        with session_factory()() as db:
            db.execute(text("select 1"))
        return {"status": "ok", "version": __version__}

    @app.api_route(API + "/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"], include_in_schema=False)
    def nothing(path: str):
        raise Problem(404, "There is nothing at that address.", code="not_found")

    web = Path(s.web_dir) if s.web_dir else Path(__file__).resolve().parents[2] / "web"
    if (web / "index.html").exists():
        for part in ("js", "css", "fonts", "img"):
            if (web / part).is_dir():
                app.mount(f"/{part}", Fresh(directory=web / part), name=part)

        @app.get("/", include_in_schema=False)
        def index():
            return FileResponse(web / "index.html", headers={"cache-control": "no-cache"})

        @app.get("/agent.ps1", include_in_schema=False)
        def agent_script():
            """The program for company computers. It holds no secrets, so anyone may read it."""
            return FileResponse(web.parent / "agent" / "homebase-agent.ps1", media_type="text/plain", headers={"cache-control": "no-cache"})

        @app.get("/favicon.ico", include_in_schema=False)
        def favicon():
            return FileResponse(web / "img" / "icon.svg", media_type="image/svg+xml")

    return app


class Fresh(StaticFiles):
    """Browsers ask each time whether a file changed, so an upgrade shows up at once."""

    def file_response(self, *a, **kw):
        r = super().file_response(*a, **kw)
        r.headers["cache-control"] = "no-cache"
        return r


app = create_app()
