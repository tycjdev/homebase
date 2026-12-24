import re
from typing import Annotated, Any, TypeVar

from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from homebase.errors import Problem, conflict, not_found

T = TypeVar("T")


class In(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _tidy(v: Any) -> Any:
    if not isinstance(v, str):
        return v
    if "\x00" in v:
        raise ValueError("This holds a character that can't be saved")
    return v.strip() or None


def Text(n: int):  # noqa: N802
    """Optional text: trimmed, and empty means nothing."""
    return Annotated[Annotated[str, Field(max_length=n)] | None, BeforeValidator(_tidy)]


def _line(v: Any) -> Any:
    """Names stay on one line. A stray line break would otherwise end up in email subjects."""
    v = _tidy(v) or ""
    return " ".join(v.split()) if isinstance(v, str) else v


def Name(n: int):  # noqa: N802
    return Annotated[str, BeforeValidator(_line), Field(min_length=1, max_length=n)]


_LABEL = r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?"
_EMAIL = re.compile(rf"^[^@\s,;<>\"]{{1,64}}@{_LABEL}(?:\.{_LABEL})+$")


def _email(v: str) -> str:
    v = v.strip()
    if len(v) > 254 or not _EMAIL.match(v):
        raise ValueError("Enter a valid email address")
    return v.lower()


Email = Annotated[str, AfterValidator(_email)]


def fetch(db: Session, model: type[T], id_: int, what: str) -> T:
    row = db.get(model, id_) if 0 < id_ < 2**31 else None
    if row is None:
        raise not_found(what)
    return row


def commit(db: Session, taken: str) -> None:
    """Commits. If a name is already in use, says so instead of failing."""
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        code = getattr(exc.orig, "sqlstate", "")
        if code == "23505":
            raise conflict(taken, "taken") from None
        if code == "23503":
            raise conflict("Something this depends on was removed by someone else. Reload and try again.", "gone") from None
        raise


def field_error(field: str, message: str) -> Problem:
    return Problem(422, message, code="validation", errors=[{"field": field, "message": message}])
