"""Every table. One installation holds one company."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from homebase.db import Base, Timestamped

ROLES = ("staff", "viewer", "editor", "admin")  # staff only ask for help; the others see the map
PLACE_KINDS = ("office", "branch", "cloud", "outside", "other")
SYSTEM_KINDS = ("server", "vm", "database", "storage", "network", "firewall", "computer", "service", "other")
ROOM_KINDS = ("office", "open", "meeting", "server", "other")
ITEM_KINDS = ("desk", "printer", "wifi", "camera", "screen", "table", "rack", "plant", "computer", "other")
CAMERA_VIEWS = ("cone", "round")
TICKET_KINDS = ("problem", "request")
TICKET_STATES = ("new", "doing", "waiting", "solved")
PRIORITIES = ("urgent", "normal", "low")
WORK_STATES = ("draft", "asked", "approved", "refused", "done", "undone")
UPDATE_STATES = ("waiting", "running", "done", "failed", "cancelled")
GOALS = {"urgent": 4, "normal": 16, "low": 40}  # working hours
CHECK_KINDS = ("http", "tcp", "ping", "cert")
CHECK_STATES = ("none", "up", "warn", "down")


def _in(col: str, values: tuple[str, ...]) -> str:
    return f"{col} in ({', '.join(repr(v) for v in values)})"


def _when(**kw):
    return mapped_column(DateTime(timezone=True), **kw)


class Org(Base):
    __tablename__ = "org"
    __table_args__ = (CheckConstraint("id = 1", name="single"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    name: Mapped[str] = mapped_column(String(80))
    currency: Mapped[str] = mapped_column(String(3), default="USD", server_default="USD")
    # Raised by every change to the map, so open pages know when to fetch it again.
    revision: Mapped[int] = mapped_column(BigInteger, default=1, server_default="1")
    # An address that always answers when the checker's own connection works, as host:port.
    anchor: Mapped[str | None] = mapped_column(String(300))
    # People who can only look don't see who sits where.
    hide_names: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    # New computers join with this key. It only works until the time below.
    agent_key_hash: Mapped[str | None] = mapped_column(String(64))
    agent_key_until: Mapped[datetime | None] = _when()
    # When someone is there to help. Promised times only count these hours.
    timezone: Mapped[str] = mapped_column(String(60), default="UTC", server_default="UTC")
    open_from: Mapped[int] = mapped_column(Integer, default=8, server_default="8")
    open_to: Mapped[int] = mapped_column(Integer, default=17, server_default="17")
    open_days: Mapped[list[int]] = mapped_column(JSONB, default=lambda: [1, 2, 3, 4, 5], server_default="[1, 2, 3, 4, 5]")  # 1 is Monday
    goals: Mapped[dict[str, int]] = mapped_column(JSONB, default=lambda: dict(GOALS), server_default='{"urgent": 4, "normal": 16, "low": 40}')


class User(Timestamped, Base):
    """Everyone in the company. Only those with a password can sign in."""

    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint(_in("role", ROLES), name="role_valid"),
        Index("uq_users_email", func.lower(text("email")), unique=True),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    email: Mapped[str | None] = mapped_column(String(254))
    name: Mapped[str] = mapped_column(String(120))
    team: Mapped[str | None] = mapped_column(String(60))
    phone: Mapped[str | None] = mapped_column(String(40))
    place_id: Mapped[int | None] = mapped_column(ForeignKey("places.id", ondelete="SET NULL"))  # for people without a desk on a plan
    role: Mapped[str] = mapped_column(String(10), default="staff")
    password_hash: Mapped[str | None] = mapped_column(String(300))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    alerts: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    last_login_at: Mapped[datetime | None] = _when()


class UserSession(Base):
    __tablename__ = "sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    expires_at: Mapped[datetime] = _when()


class Place(Timestamped, Base):
    __tablename__ = "places"
    __table_args__ = (CheckConstraint(_in("kind", PLACE_KINDS), name="kind_valid"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(60), unique=True)
    kind: Mapped[str] = mapped_column(String(10), default="office")
    x: Mapped[float | None] = mapped_column(Float)
    y: Mapped[float | None] = mapped_column(Float)


class Supplier(Timestamped, Base):
    __tablename__ = "suppliers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True)
    phone: Mapped[str | None] = mapped_column(String(40))
    email: Mapped[str | None] = mapped_column(String(254))
    website: Mapped[str | None] = mapped_column(String(300))
    account: Mapped[str | None] = mapped_column(String(80))
    notes: Mapped[str | None] = mapped_column(Text)


class System(Timestamped, Base):
    """Anything on the map: a server, a router, a cloud service, a till."""

    __tablename__ = "systems"
    __table_args__ = (
        UniqueConstraint("place_id", "name", name="uq_systems_place_name"),
        CheckConstraint(_in("kind", SYSTEM_KINDS), name="kind_valid"),
        CheckConstraint("monthly_cost is null or monthly_cost >= 0", name="cost_positive"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    place_id: Mapped[int] = mapped_column(ForeignKey("places.id", ondelete="RESTRICT"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    kind: Mapped[str] = mapped_column(String(10), default="server")
    ip: Mapped[str | None] = mapped_column(String(80))
    os: Mapped[str | None] = mapped_column(String(80))
    cores: Mapped[int | None] = mapped_column(Integer)
    ram_gb: Mapped[float | None] = mapped_column(Float)
    disk_gb: Mapped[float | None] = mapped_column(Float)
    disk_used_gb: Mapped[float | None] = mapped_column(Float)
    maker: Mapped[str | None] = mapped_column(String(80))
    model: Mapped[str | None] = mapped_column(String(120))
    serial: Mapped[str | None] = mapped_column(String(80))
    supplier_id: Mapped[int | None] = mapped_column(ForeignKey("suppliers.id", ondelete="SET NULL"))
    support_phone: Mapped[str | None] = mapped_column(String(40))  # only when it differs from the supplier's
    support_until: Mapped[date | None] = mapped_column(Date)
    owner: Mapped[str | None] = mapped_column(String(80))
    location: Mapped[str | None] = mapped_column(String(120))
    monthly_cost: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    notes: Mapped[str | None] = mapped_column(Text)
    col: Mapped[int | None] = mapped_column(Integer)
    row: Mapped[int | None] = mapped_column(Integer)
    confirmed_at: Mapped[datetime | None] = _when()


class Need(Base):
    """system stops when needs stops. Rows sharing an `either` number back each other up."""

    __tablename__ = "needs"
    __table_args__ = (CheckConstraint("system_id <> needs_id", name="not_self"),)

    system_id: Mapped[int] = mapped_column(ForeignKey("systems.id", ondelete="CASCADE"), primary_key=True)
    needs_id: Mapped[int] = mapped_column(ForeignKey("systems.id", ondelete="CASCADE"), primary_key=True, index=True)
    either: Mapped[int | None] = mapped_column(Integer)


class Group(Timestamped, Base):
    __tablename__ = "groups"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)
    people: Mapped[int] = mapped_column(Integer, default=1)
    place_id: Mapped[int] = mapped_column(ForeignKey("places.id", ondelete="RESTRICT"))


class Use(Timestamped, Base):
    """Something people use, such as Email or the online shop."""

    __tablename__ = "uses"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)
    customers: Mapped[bool] = mapped_column(Boolean, default=False)
    position: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class UseNeed(Base):
    __tablename__ = "use_needs"

    use_id: Mapped[int] = mapped_column(ForeignKey("uses.id", ondelete="CASCADE"), primary_key=True)
    system_id: Mapped[int] = mapped_column(ForeignKey("systems.id", ondelete="CASCADE"), primary_key=True)


class UseGroup(Base):
    __tablename__ = "use_groups"

    use_id: Mapped[int] = mapped_column(ForeignKey("uses.id", ondelete="CASCADE"), primary_key=True)
    group_id: Mapped[int] = mapped_column(ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True)
    # The systems between these people and the thing they use, such as the office Wi-Fi.
    path: Mapped[list[int]] = mapped_column(JSONB, default=list, server_default="[]")


class Floor(Timestamped, Base):
    """One storey of a place, drawn to scale. Every measure on it is in metres."""

    __tablename__ = "floors"
    __table_args__ = (UniqueConstraint("place_id", "name", name="uq_floors_place_name"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    place_id: Mapped[int] = mapped_column(ForeignKey("places.id", ondelete="RESTRICT"), index=True)
    name: Mapped[str] = mapped_column(String(60))
    position: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    w: Mapped[float] = mapped_column(Float)
    d: Mapped[float] = mapped_column(Float)
    # A drawing or photo to trace over. The number goes up with each new one, so browsers fetch it again.
    picture: Mapped[bytes | None] = mapped_column(LargeBinary, deferred=True)
    picture_type: Mapped[str | None] = mapped_column(String(20))
    picture_no: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class Room(Timestamped, Base):
    __tablename__ = "rooms"
    __table_args__ = (CheckConstraint(_in("kind", ROOM_KINDS), name="kind_valid"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    floor_id: Mapped[int] = mapped_column(ForeignKey("floors.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(60))
    kind: Mapped[str] = mapped_column(String(10), default="office")
    x: Mapped[float] = mapped_column(Float)
    y: Mapped[float] = mapped_column(Float)
    w: Mapped[float] = mapped_column(Float)
    d: Mapped[float] = mapped_column(Float)
    door: Mapped[str | None] = mapped_column(String(1))  # n, e, s or w; nothing means no door drawn
    door_at: Mapped[float] = mapped_column(Float, default=0.5, server_default="0.5")  # 0 to 1 along that wall


class FloorItem(Timestamped, Base):
    """Something that stands on a floor: a desk with its computer, a printer, a rack.

    Laptops of people without a desk, and spares, are the kind `computer` and stand on no floor.
    """

    __tablename__ = "floor_items"
    __table_args__ = (
        CheckConstraint(_in("kind", ITEM_KINDS), name="kind_valid"),
        CheckConstraint(_in("view", CAMERA_VIEWS), name="view_valid"),
        CheckConstraint("floor_id is not null or kind = 'computer'", name="stands_somewhere"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    floor_id: Mapped[int | None] = mapped_column(ForeignKey("floors.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(10), default="desk")
    x: Mapped[float] = mapped_column(Float)  # its middle
    y: Mapped[float] = mapped_column(Float)
    turn: Mapped[int] = mapped_column(Integer, default=0, server_default="0")  # quarter turns
    label: Mapped[str] = mapped_column(String(60))
    person_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    user: Mapped[User | None] = relationship(lazy="joined")
    team: Mapped[str | None] = mapped_column(String(60))
    device: Mapped[str | None] = mapped_column(String(80))  # the computer's own name; nothing means no computer
    maker: Mapped[str | None] = mapped_column(String(80))
    model: Mapped[str | None] = mapped_column(String(120))
    serial: Mapped[str | None] = mapped_column(String(80))
    os: Mapped[str | None] = mapped_column(String(80))
    ip: Mapped[str | None] = mapped_column(String(80))
    warranty_until: Mapped[date | None] = mapped_column(Date)
    supplier_id: Mapped[int | None] = mapped_column(ForeignKey("suppliers.id", ondelete="SET NULL"))
    outlet: Mapped[str | None] = mapped_column(String(40))  # the socket in the wall
    switch_id: Mapped[int | None] = mapped_column(ForeignKey("systems.id", ondelete="SET NULL"), index=True)
    switch_port: Mapped[str | None] = mapped_column(String(20))
    system_id: Mapped[int | None] = mapped_column(ForeignKey("systems.id", ondelete="SET NULL"))  # the same thing on the map
    units: Mapped[int | None] = mapped_column(Integer)  # racks only: how many slots high
    # Cameras only: what they can see. Degrees clockwise from the top of the plan, and metres.
    view: Mapped[str | None] = mapped_column(String(5))
    angle: Mapped[int | None] = mapped_column(Integer)
    aim: Mapped[int | None] = mapped_column(Integer)
    reach: Mapped[float | None] = mapped_column(Float)
    notes: Mapped[str | None] = mapped_column(Text)
    # A desk computer that is off is not a problem, so these never raise an alarm.
    looked_at: Mapped[datetime | None] = _when(index=True)
    seen_at: Mapped[datetime | None] = _when()

    @property
    def person(self) -> str | None:
        return self.user.name if self.user else None


class RackSlot(Base):
    __tablename__ = "rack_slots"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("floor_items.id", ondelete="CASCADE"), index=True)
    u: Mapped[int] = mapped_column(Integer)  # lowest unit it fills, counted from the bottom
    h: Mapped[int] = mapped_column(Integer, default=1)
    name: Mapped[str | None] = mapped_column(String(80))  # for things that aren't on the map, such as a patch panel
    system_id: Mapped[int | None] = mapped_column(ForeignKey("systems.id", ondelete="CASCADE"), unique=True)


class Check(Timestamped, Base):
    __tablename__ = "checks"
    __table_args__ = (
        CheckConstraint(_in("kind", CHECK_KINDS), name="kind_valid"),
        CheckConstraint(_in("state", CHECK_STATES), name="state_valid"),
        CheckConstraint("interval_s between 30 and 86400", name="interval_valid"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    system_id: Mapped[int] = mapped_column(ForeignKey("systems.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(5))
    target: Mapped[str] = mapped_column(String(500))  # a web address, or host, or host:port
    expect_text: Mapped[str | None] = mapped_column(String(200))
    slow_ms: Mapped[int | None] = mapped_column(Integer)
    interval_s: Mapped[int] = mapped_column(Integer, default=60)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")

    state: Mapped[str] = mapped_column(String(5), default="none", server_default="none")
    reason: Mapped[str | None] = mapped_column(String(300))
    since: Mapped[datetime | None] = _when()
    misses: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    last_run_at: Mapped[datetime | None] = _when()
    last_ok_at: Mapped[datetime | None] = _when()
    latency_ms: Mapped[int | None] = mapped_column(Integer)
    next_run_at: Mapped[datetime] = _when(server_default=func.now(), index=True)


class Incident(Base):
    """A stretch of time when one check failed. Kept even after the system is removed."""

    __tablename__ = "incidents"
    __table_args__ = (Index("uq_incident_open", "check_id", unique=True, postgresql_where=text("ended_at is null")),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    check_id: Mapped[int | None] = mapped_column(ForeignKey("checks.id", ondelete="SET NULL"))
    system_id: Mapped[int | None] = mapped_column(ForeignKey("systems.id", ondelete="SET NULL"), index=True)
    system_name: Mapped[str] = mapped_column(String(160))
    state: Mapped[str] = mapped_column(String(5))  # down or warn
    reason: Mapped[str | None] = mapped_column(String(300))
    started_at: Mapped[datetime] = _when(index=True)
    ended_at: Mapped[datetime | None] = _when()
    alerted_at: Mapped[datetime | None] = _when()  # an email said it broke
    caused_by: Mapped[str | None] = mapped_column(String(160))  # another system explains it, so no email
    planned: Mapped[str | None] = mapped_column(String(160))  # it stopped during approved work, so nobody was alarmed
    affected: Mapped[dict[str, Any] | None] = mapped_column(JSONB)


class Gap(Base):
    """When the checker was off or had lost its own connection. Nothing is known about these stretches."""

    __tablename__ = "gaps"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    started_at: Mapped[datetime] = _when(index=True)
    ended_at: Mapped[datetime | None] = _when()
    reason: Mapped[str] = mapped_column(String(20))  # off or offline


class Checker(Base):
    __tablename__ = "checker"
    __table_args__ = (CheckConstraint("id = 1", name="single"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    last_pass_at: Mapped[datetime | None] = _when()
    blind: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    azure_vms_at: Mapped[datetime | None] = _when()
    azure_costs_at: Mapped[datetime | None] = _when()
    azure_tried_at: Mapped[datetime | None] = _when()
    azure_error: Mapped[str | None] = mapped_column(String(500))


class Email(Base):
    __tablename__ = "emails"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    key: Mapped[str] = mapped_column(String(80), unique=True)  # the same message is never queued twice
    to: Mapped[list[str]] = mapped_column(JSONB)
    subject: Mapped[str] = mapped_column(String(300))
    body: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(10), default="queued")  # queued, sent, kept, failed
    tries: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str | None] = mapped_column(String(500))
    created_at: Mapped[datetime] = _when(server_default=func.now())
    next_try_at: Mapped[datetime] = _when(server_default=func.now())
    sent_at: Mapped[datetime | None] = _when()


class AzureVm(Base):
    __tablename__ = "azure_vms"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    azure_id: Mapped[str] = mapped_column(String(600), unique=True)  # lower case
    name: Mapped[str] = mapped_column(String(120))
    subscription: Mapped[str] = mapped_column(String(40))
    region: Mapped[str | None] = mapped_column(String(60))
    size: Mapped[str | None] = mapped_column(String(80))
    os: Mapped[str | None] = mapped_column(String(120))
    cores: Mapped[int | None] = mapped_column(Integer)
    ram_gb: Mapped[float | None] = mapped_column(Float)
    disk_gb: Mapped[float | None] = mapped_column(Float)
    ip: Mapped[str | None] = mapped_column(String(80))
    public_ip: Mapped[str | None] = mapped_column(String(80))
    power: Mapped[str | None] = mapped_column(String(40))
    related: Mapped[list[str]] = mapped_column(JSONB, default=list)  # disks and addresses billed on their own
    cost_month: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))  # this month so far
    cost_last: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))  # the whole of last month
    cost_currency: Mapped[str | None] = mapped_column(String(3))
    seen_at: Mapped[datetime] = _when()
    gone_at: Mapped[datetime | None] = _when()
    hidden: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    system_id: Mapped[int | None] = mapped_column(ForeignKey("systems.id", ondelete="SET NULL"), unique=True)
    system: Mapped[System | None] = relationship(lazy="joined")


class Draft(Timestamped, Base):
    """A copy of the map to plan a change on. It never touches the real one."""

    __tablename__ = "drafts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    created_by: Mapped[str] = mapped_column(String(120))
    note: Mapped[str | None] = mapped_column(Text)
    base: Mapped[dict[str, Any]] = mapped_column(JSONB)
    doc: Mapped[dict[str, Any]] = mapped_column(JSONB)
    version: Mapped[int] = mapped_column(Integer, default=1, server_default="1")


class Change(Base):
    """Who edited what in this app. Planned changes to real systems are `Work`."""

    __tablename__ = "changes"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    at: Mapped[datetime] = _when(server_default=func.now(), index=True)
    who: Mapped[str] = mapped_column(String(120))
    summary: Mapped[str] = mapped_column(String(400))
    system_id: Mapped[int | None] = mapped_column(Integer, index=True)
    fields: Mapped[dict[str, Any] | None] = mapped_column(JSONB)  # {field: [before, after]}


# ---- help desk


class Ticket(Timestamped, Base):
    __tablename__ = "tickets"
    __table_args__ = (
        CheckConstraint(_in("kind", TICKET_KINDS), name="kind_valid"),
        CheckConstraint(_in("status", TICKET_STATES), name="status_valid"),
        CheckConstraint(_in("priority", PRIORITIES), name="priority_valid"),
        CheckConstraint("parent_id <> id", name="not_self"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String(10), default="problem")
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(10), default="new", server_default="new", index=True)
    priority: Mapped[str] = mapped_column(String(10), default="normal", server_default="normal")
    requester_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    assignee_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    system_id: Mapped[int | None] = mapped_column(ForeignKey("systems.id", ondelete="SET NULL"), index=True)
    item_id: Mapped[int | None] = mapped_column(ForeignKey("floor_items.id", ondelete="SET NULL"), index=True)
    # The same trouble as another ticket. Solving that one solves this one.
    parent_id: Mapped[int | None] = mapped_column(ForeignKey("tickets.id", ondelete="SET NULL"), index=True)
    due_at: Mapped[datetime | None] = _when()
    waiting_since: Mapped[datetime | None] = _when()
    solved_at: Mapped[datetime | None] = _when(index=True)
    # Opened by the map itself, because a system stopped.
    outage: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    incident_id: Mapped[int | None] = mapped_column(ForeignKey("incidents.id", ondelete="SET NULL"), index=True)
    back_at: Mapped[datetime | None] = _when()  # when the system answered again
    affected: Mapped[list[int]] = mapped_column(JSONB, default=list, server_default="[]")  # who it touches, as user ids


class TicketNote(Base):
    """Everything that happened on a ticket, in order."""

    __tablename__ = "ticket_notes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    ticket_id: Mapped[int] = mapped_column(ForeignKey("tickets.id", ondelete="CASCADE"), index=True)
    at: Mapped[datetime] = _when(server_default=func.now())
    who_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    who: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(10), default="reply")  # reply, private or event
    body: Mapped[str] = mapped_column(Text)


class TicketFile(Base):
    """Pictures people attach, such as a photo of an error."""

    __tablename__ = "ticket_files"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    ticket_id: Mapped[int] = mapped_column(ForeignKey("tickets.id", ondelete="CASCADE"), index=True)
    at: Mapped[datetime] = _when(server_default=func.now())
    who: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(20))
    data: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)


class Guide(Timestamped, Base):
    """A short how-to. Staff see the ones meant for them while they type a question."""

    __tablename__ = "guides"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    title: Mapped[str] = mapped_column(String(160), unique=True)
    body: Mapped[str] = mapped_column(Text)
    staff: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    updated_by: Mapped[str] = mapped_column(String(120))


class Licence(Timestamped, Base):
    __tablename__ = "licences"
    __table_args__ = (CheckConstraint("seats >= 0", name="seats_positive"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True)
    supplier_id: Mapped[int | None] = mapped_column(ForeignKey("suppliers.id", ondelete="SET NULL"))
    seats: Mapped[int] = mapped_column(Integer)
    monthly_cost: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    renews_on: Mapped[date | None] = mapped_column(Date)
    notes: Mapped[str | None] = mapped_column(Text)


class LicenceSeat(Base):
    __tablename__ = "licence_seats"

    licence_id: Mapped[int] = mapped_column(ForeignKey("licences.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True, index=True)


class Work(Timestamped, Base):
    """A planned change to a real system: what, when, what it could stop, and who said yes."""

    __tablename__ = "work"
    __table_args__ = (
        CheckConstraint(_in("status", WORK_STATES), name="status_valid"),
        CheckConstraint("ends_at > starts_at", name="ends_later"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    title: Mapped[str] = mapped_column(String(160))
    why: Mapped[str | None] = mapped_column(Text)
    steps: Mapped[str | None] = mapped_column(Text)
    way_back: Mapped[str | None] = mapped_column(Text)
    starts_at: Mapped[datetime] = _when(index=True)
    ends_at: Mapped[datetime] = _when()
    status: Mapped[str] = mapped_column(String(10), default="draft", server_default="draft")
    owner_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    decided_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    decided_at: Mapped[datetime | None] = _when()
    answer: Mapped[str | None] = mapped_column(Text)  # what the approver said
    result: Mapped[str | None] = mapped_column(Text)  # how it went
    ticket_id: Mapped[int | None] = mapped_column(ForeignKey("tickets.id", ondelete="SET NULL"), index=True)
    impact: Mapped[dict[str, Any] | None] = mapped_column(JSONB)  # what the map said when approval was asked


class WorkSystem(Base):
    __tablename__ = "work_systems"

    work_id: Mapped[int] = mapped_column(ForeignKey("work.id", ondelete="CASCADE"), primary_key=True)
    system_id: Mapped[int] = mapped_column(ForeignKey("systems.id", ondelete="CASCADE"), primary_key=True, index=True)


class Agent(Base):
    """The small program on a company computer that says what is installed there.

    It is tied to a computer on the list by its name only, so swapping computers between desks needs nothing extra.
    """

    __tablename__ = "agents"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    machine: Mapped[str] = mapped_column(String(160), unique=True)  # the same after a reinstall of the agent
    host: Mapped[str] = mapped_column(String(80))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    version: Mapped[str | None] = mapped_column(String(20))
    os: Mapped[str | None] = mapped_column(String(80))
    maker: Mapped[str | None] = mapped_column(String(80))
    model: Mapped[str | None] = mapped_column(String(120))
    serial: Mapped[str | None] = mapped_column(String(80))
    ram_gb: Mapped[int | None] = mapped_column(Integer)
    disk_gb: Mapped[int | None] = mapped_column(Integer)
    disk_free_gb: Mapped[int | None] = mapped_column(Integer)
    can_update: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    needs_restart: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    scan_wanted: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    first_at: Mapped[datetime] = _when(server_default=func.now())
    seen_at: Mapped[datetime | None] = _when()
    scanned_at: Mapped[datetime | None] = _when()


class AgentApp(Base):
    """An app on one computer. Only those with a package can be updated from here."""

    __tablename__ = "agent_apps"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    agent_id: Mapped[int] = mapped_column(ForeignKey("agents.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    version: Mapped[str | None] = mapped_column(String(80))
    publisher: Mapped[str | None] = mapped_column(String(160))
    package: Mapped[str | None] = mapped_column(String(160), index=True)
    latest: Mapped[str | None] = mapped_column(String(80))  # nothing when it is up to date


class AppUpdate(Base):
    """Someone asked for one app on one computer to be updated."""

    __tablename__ = "app_updates"
    __table_args__ = (
        CheckConstraint(_in("state", UPDATE_STATES), name="state_valid"),
        Index("uq_app_update_open", "agent_id", "package", unique=True, postgresql_where=text("state in ('waiting', 'running')")),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    agent_id: Mapped[int] = mapped_column(ForeignKey("agents.id", ondelete="CASCADE"), index=True)
    package: Mapped[str] = mapped_column(String(160))
    name: Mapped[str] = mapped_column(String(200))
    from_version: Mapped[str | None] = mapped_column(String(80))
    to_version: Mapped[str] = mapped_column(String(80))
    state: Mapped[str] = mapped_column(String(10), default="waiting", server_default="waiting")
    asked_by: Mapped[str] = mapped_column(String(120))
    asked_at: Mapped[datetime] = _when(server_default=func.now(), index=True)
    started_at: Mapped[datetime | None] = _when()
    ended_at: Mapped[datetime | None] = _when()
    message: Mapped[str | None] = mapped_column(String(300))
