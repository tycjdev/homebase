"""Who is calling, and what their role allows."""

import secrets
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import Depends, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from homebase.config import get_settings
from homebase.db import get_db
from homebase.errors import Problem
from homebase.models import User, UserSession
from homebase.security import hash_token, new_token

SESSION_COOKIE = "homebase_session"
CSRF_COOKIE = "homebase_csrf"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
RANK = {"staff": 0, "viewer": 1, "editor": 2, "admin": 3}

DB = Annotated[Session, Depends(get_db)]


def start_session(db: Session, user: User, response: Response) -> None:
    s = get_settings()
    token, now = new_token(), datetime.now(UTC)
    db.add(UserSession(token_hash=hash_token(token), user_id=user.id, expires_at=now + timedelta(days=s.session_days)))
    kw = {"max_age": s.session_days * 86400, "samesite": "lax", "secure": s.cookie_secure, "path": "/"}
    response.set_cookie(SESSION_COOKIE, token, httponly=True, **kw)
    response.set_cookie(CSRF_COOKIE, secrets.token_urlsafe(24), httponly=False, **kw)


def current_session(request: Request, db: Session) -> UserSession | None:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        return None
    sess = db.scalar(select(UserSession).where(UserSession.token_hash == hash_token(token)))
    return sess if sess and sess.expires_at > datetime.now(UTC) else None


def optional_user(request: Request, db: DB) -> User | None:
    sess = current_session(request, db)
    user = db.get(User, sess.user_id) if sess else None
    if user is None or not user.is_active:
        return None
    if request.method not in SAFE_METHODS:
        sent, want = request.headers.get("x-csrf-token"), request.cookies.get(CSRF_COOKIE)
        if not sent or not want or not secrets.compare_digest(sent.encode(), want.encode()):
            raise Problem(403, "The security token is missing. Reload the page and try again.", code="csrf")
    return user


def _need(role: str):
    def dep(user: Annotated[User | None, Depends(optional_user)]) -> User:
        if user is None:
            raise Problem(401, "Sign in to continue.", code="unauthenticated")
        if RANK[user.role] < RANK[role]:
            raise Problem(403, "Your account isn't allowed to do this.", code="forbidden")
        return user

    return dep


Anyone = Annotated[User, Depends(_need("staff"))]
Viewer = Annotated[User, Depends(_need("viewer"))]
Editor = Annotated[User, Depends(_need("editor"))]
Admin = Annotated[User, Depends(_need("admin"))]
