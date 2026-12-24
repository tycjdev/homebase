"""First start, signing in, and people."""

import time
from collections import defaultdict, deque
from datetime import UTC, datetime
from threading import Lock
from typing import Annotated, Literal
from zoneinfo import available_timezones

from fastapi import APIRouter, Depends, Request, Response
from pydantic import Field
from sqlalchemy import delete, func, select, text

from homebase import __version__
from homebase.api.common import Email, In, Name, Text, commit, fetch, field_error
from homebase.auth import CSRF_COOKIE, DB, SESSION_COOKIE, Admin, Anyone, current_session, optional_user, start_session
from homebase.config import get_settings
from homebase.errors import Problem, conflict
from homebase.models import Org, User, UserSession
from homebase.security import hash_password, password_problem, verify_password
from homebase.services.company import apply, note, touch

router = APIRouter()
WINDOW, PER_PAIR, PER_ACCOUNT, PER_ADDRESS = 15 * 60, 10, 50, 100
_tries: dict[str, deque[float]] = defaultdict(deque)
_lock = Lock()


def reset_limits() -> None:
    with _lock:
        _tries.clear()


def _limited(key: str, most: int) -> bool:
    now = time.monotonic()
    with _lock:
        q = _tries.get(key)
        while q and now - q[0] > WINDOW:
            q.popleft()
        return bool(q) and len(q) >= most


def _failed(*keys: str) -> None:
    now = time.monotonic()
    with _lock:
        if len(_tries) > 10_000:
            for k in [k for k, q in _tries.items() if not q or now - q[-1] > WINDOW]:
                del _tries[k]
        for k in keys:
            _tries[k].append(now)


def person(u: User) -> dict:
    return {
        "id": u.id, "name": u.name, "email": u.email, "role": u.role, "alerts": u.alerts,
        "is_active": u.is_active, "team": u.team, "can_sign_in": bool(u.password_hash and u.is_active), "last_login_at": u.last_login_at,
    }  # fmt: skip


@router.get("/session")
def session(user: Annotated[User | None, Depends(optional_user)], db: DB) -> dict:
    """What the page needs before anything else: is this set up, and who is here."""
    org = db.get(Org, 1)
    s = get_settings()
    return {
        "ready": org is not None,
        "user": person(user) if user else None,
        "company": org.name if org and user else None,
        "demo": s.demo_mode,
        "version": __version__,
    }


class SetupIn(In):
    company: Name(80)
    name: Name(120)
    email: Email
    password: str = Field(max_length=500)
    timezone: Text(60) = None


@router.post("/setup", status_code=201)
def setup(body: SetupIn, response: Response, db: DB) -> dict:
    db.execute(text("select pg_advisory_xact_lock(7204512)"))  # two people can't both be first
    if db.get(Org, 1) or db.scalar(select(func.count()).select_from(User)):
        raise conflict("This is already set up. Sign in instead.", "ready")
    if msg := password_problem(body.password):
        raise field_error("password", msg)
    db.add(Org(id=1, name=body.company, timezone=body.timezone if body.timezone in available_timezones() else "UTC"))
    user = User(name=body.name, email=body.email, role="admin", alerts=True, password_hash=hash_password(body.password))
    db.add(user)
    db.flush()
    start_session(db, user, response)
    note(db, user, f"Set up the map for {body.company}")
    db.commit()
    return person(user)


class LoginIn(In):
    email: Email
    password: str = Field(min_length=1, max_length=500)


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response, db: DB) -> dict:
    addr = request.client.host if request.client else "-"
    pair, acct, src = f"p|{body.email}|{addr}", f"a|{body.email}", f"s|{addr}"
    if _limited(pair, PER_PAIR) or _limited(acct, PER_ACCOUNT) or _limited(src, PER_ADDRESS):
        raise Problem(429, "Too many failed sign-ins. Wait 15 minutes and try again.", code="rate_limited")
    user = db.scalar(select(User).where(func.lower(User.email) == body.email))
    good = verify_password(body.password, user.password_hash if user else None)
    if not user or not good or not user.is_active:
        _failed(pair, acct, src)
        raise Problem(401, "That email and password don't match.", code="bad_login")
    with _lock:
        _tries.pop(pair, None)
        _tries.pop(acct, None)
    user.last_login_at = datetime.now(UTC)
    start_session(db, user, response)
    db.commit()
    return person(user)


@router.post("/logout", status_code=204)
def logout(user: Anyone, request: Request, db: DB) -> Response:
    sess = current_session(request, db)
    if sess:
        db.delete(sess)
        db.commit()
    r = Response(status_code=204)
    r.delete_cookie(SESSION_COOKIE, path="/")
    r.delete_cookie(CSRF_COOKIE, path="/")
    return r


class MeIn(In):
    name: Name(120) | None = None
    alerts: bool | None = None
    current_password: str | None = Field(default=None, max_length=500)
    new_password: str | None = Field(default=None, max_length=500)


@router.patch("/me")
def me(body: MeIn, user: Anyone, request: Request, db: DB) -> dict:
    if body.name is not None:
        user.name = body.name
    if body.alerts is not None:
        user.alerts = body.alerts
    if body.new_password is not None:
        key = f"pw|{user.id}"
        if _limited(key, PER_PAIR):
            raise Problem(429, "Too many tries. Wait 15 minutes and try again.", code="rate_limited")
        if not verify_password(body.current_password or "", user.password_hash):
            _failed(key)
            raise field_error("current_password", "That isn't your current password.")
        if msg := password_problem(body.new_password):
            raise field_error("new_password", msg)
        user.password_hash = hash_password(body.new_password)
        mine = current_session(request, db)
        db.execute(delete(UserSession).where(UserSession.user_id == user.id, UserSession.id != (mine.id if mine else 0)))
    db.commit()
    return person(user)


# ---- people, for admins


Role = Literal["staff", "viewer", "editor", "admin"]


class UserIn(In):
    name: Name(120)
    email: Email
    role: Role = "staff"
    alerts: bool = False
    password: str = Field(max_length=500)


class UserEdit(In):
    name: Name(120) | None = None
    email: Email | None = None
    role: Role | None = None
    alerts: bool | None = None
    is_active: bool | None = None
    password: str | None = Field(default=None, max_length=500)


@router.get("/users")
def users(_: Admin, db: DB) -> list[dict]:
    return [person(u) for u in db.scalars(select(User).order_by(User.is_active.desc(), User.name))]


@router.post("/users", status_code=201)
def add_user(body: UserIn, who: Admin, db: DB) -> dict:
    if msg := password_problem(body.password):
        raise field_error("password", msg)
    u = User(**body.model_dump(exclude={"password"}), password_hash=hash_password(body.password))
    db.add(u)
    note(db, who, f"Added {body.name} as {body.role}")
    touch(db)
    commit(db, "Someone already uses that email address.")
    return person(u)


@router.patch("/users/{uid}")
def edit_user(uid: int, body: UserEdit, who: Admin, db: DB) -> dict:
    db.execute(text("select pg_advisory_xact_lock(7204512)"))
    u = fetch(db, User, uid, "That person")
    values = {k: v for k, v in body.model_dump(exclude_unset=True, exclude={"password"}).items() if v is not None}
    changed = apply(u, values)
    if body.password is not None:
        if msg := password_problem(body.password):
            raise field_error("password", msg)
        if not u.email:
            raise field_error("email", "They need an email address to sign in with.")
        u.password_hash = hash_password(body.password)
        changed["password"] = ["hidden", "changed"]
    db.flush()
    admins = db.scalar(select(func.count()).select_from(User).where(User.role == "admin", User.is_active, User.password_hash.is_not(None)))
    if not admins:
        raise conflict("Someone has to stay an admin. Make another person an admin first.", "last_admin")
    if u.id != who.id and ("password" in changed or "is_active" in changed):
        db.execute(delete(UserSession).where(UserSession.user_id == u.id))
    if changed:
        note(db, who, f"Changed {u.name}'s account", None, changed)
        touch(db)
    commit(db, "Someone already uses that email address.")
    return person(u)
