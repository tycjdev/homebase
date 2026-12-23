"""What stops when something is down, and who notices.

web/js/model.js holds the same rules for the screen. tests/test_impact.py keeps the two in step.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from typing import Any


def failing(needs: list[dict], stopped) -> int | None:
    """The first need that fails. Needs sharing an `either` number only fail together."""
    sets: dict[int, list[int]] = {}
    for n in needs:
        if n["either"] is None:
            if n["needs_id"] in stopped:
                return n["needs_id"]
        else:
            sets.setdefault(n["either"], []).append(n["needs_id"])
    for ids in sets.values():
        if all(i in stopped for i in ids):
            return ids[0]
    return None


def spread(doc: dict[str, Any], down: Iterable[int], proven: Iterable[int] = ()) -> dict[int, int]:
    """id -> the id that caused it. `proven` systems pass their own website check, so they do work."""
    ids = {s["id"] for s in doc["systems"]}
    needs, used_by = defaultdict(list), defaultdict(list)
    for n in doc["needs"]:
        if n["system_id"] in ids and n["needs_id"] in ids:
            needs[n["system_id"]].append(n)
            used_by[n["needs_id"]].append(n["system_id"])
    proven = set(proven)
    cause = {i: i for i in down if i in ids}
    queue = list(cause)
    while queue:
        nxt = dict.fromkeys(s for i in queue for s in used_by[i])
        queue = []
        for i in nxt:
            if i in cause or i in proven:
                continue
            by = failing(needs[i], cause)
            if by is not None:
                cause[i] = cause[by]
                queue.append(i)
    return cause


def effect(doc: dict[str, Any], stopped) -> dict[str, Any]:
    """Which things people use stop working, and for how many people."""
    groups = {g["id"]: g for g in doc["groups"]}
    hit: set[int] = set()
    uses, customers = [], False
    for u in doc["uses"]:
        if any(i in stopped for i in u["needs"]):
            uses.append(u["name"])
            hit |= {g["group_id"] for g in u["groups"]}
            customers = customers or u["customers"]
            continue
        cut = [g["group_id"] for g in u["groups"] if any(i in stopped for i in g["path"])]
        if cut:
            uses.append(u["name"])
            hit |= set(cut)
    return {
        "uses": uses,
        "groups": sorted(groups[i]["name"] for i in hit if i in groups),
        "people": sum(groups[i]["people"] for i in hit if i in groups),
        "customers": customers,
    }
