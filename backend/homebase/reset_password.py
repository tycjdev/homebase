"""Sets a new password from the server, for when nobody can sign in.

docker compose exec web python -m homebase.reset_password you@example.com
"""

import getpass
import sys

from sqlalchemy import delete, func, select

from homebase.db import session_factory
from homebase.models import User, UserSession
from homebase.security import hash_password, password_problem
from homebase.services.company import note


def main() -> int:
    if len(sys.argv) != 2:
        print("Usage: python -m homebase.reset_password you@example.com", file=sys.stderr)
        return 2
    with session_factory()() as db:
        user = db.scalar(select(User).where(func.lower(User.email) == sys.argv[1].strip().lower()))
        if user is None:
            print("Nobody here uses that address.", file=sys.stderr)
            return 1
        password = getpass.getpass("New password: ")
        if msg := password_problem(password):
            print(msg, file=sys.stderr)
            return 1
        if getpass.getpass("Again: ") != password:
            print("Those two don't match. Nothing changed.", file=sys.stderr)
            return 1
        user.password_hash = hash_password(password)
        db.execute(delete(UserSession).where(UserSession.user_id == user.id))
        note(db, "The server", f"Reset the password of {user.name}")
        db.commit()
        print(f"Done. {user.name} can sign in with the new password.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
