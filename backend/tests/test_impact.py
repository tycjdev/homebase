import json
import random
import shutil
import subprocess
from pathlib import Path

import pytest

from homebase.services.impact import effect, spread

MODEL = Path(__file__).resolve().parents[2] / "web" / "js" / "model.js"


def doc(needs, n=6, uses=()):
    return {
        "places": [], "suppliers": [],
        "systems": [{"id": i, "place_id": 1} for i in range(1, n + 1)],
        "needs": [{"system_id": a, "needs_id": b, "either": e} for a, b, e in needs],
        "groups": [{"id": 1, "name": "All", "people": 10, "place_id": 1}, {"id": 2, "name": "Shop", "people": 3, "place_id": 1}],
        "uses": list(uses),
    }  # fmt: skip


def test_chain():
    assert spread(doc([(2, 1, None), (3, 2, None)]), [1]) == {1: 1, 2: 1, 3: 1}


def test_backup_line_keeps_it_working():
    d = doc([(3, 1, 1), (3, 2, 1)])
    assert 3 not in spread(d, [1])
    assert spread(d, [1, 2])[3] == 1


def test_circle_does_not_hang():
    assert set(spread(doc([(1, 2, None), (2, 1, None), (3, 1, None)]), [2])) == {1, 2, 3}


def test_a_page_that_opens_beats_the_map():
    assert spread(doc([(2, 1, None), (3, 2, None)]), [1], proven=[2]) == {1: 1}


def test_people():
    uses = [
        {"id": 1, "name": "Mail", "customers": False, "needs": [1], "groups": [{"group_id": 1, "path": [2]}, {"group_id": 2, "path": []}]},
        {"id": 2, "name": "Shop", "customers": True, "needs": [3], "groups": []},
    ]
    d = doc([], uses=uses)
    assert effect(d, {2: 2}) == {"uses": ["Mail"], "groups": ["All"], "people": 10, "customers": False}
    assert effect(d, {1: 1})["people"] == 13
    assert effect(d, {3: 3}) == {"uses": ["Shop"], "groups": [], "people": 0, "customers": True}


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node")
def test_the_page_and_the_server_agree(tmp_path):
    """The map and the emails must never tell different stories."""
    rnd, cases = random.Random(3), []
    for _ in range(300):
        n = rnd.randint(2, 14)
        pairs = {(rnd.randint(1, n), rnd.randint(1, n)) for _ in range(rnd.randint(0, 24))}
        needs = [(a, b, rnd.choice([None, None, 1, 2])) for a, b in sorted(pairs) if a != b]
        uses = [
            {"id": i, "name": f"U{i}", "customers": rnd.random() < 0.3, "needs": [rnd.randint(1, n)],
             "groups": [{"group_id": g, "path": rnd.sample(range(1, n + 1), rnd.randint(0, 2))} for g in (1, 2) if rnd.random() < 0.6]}
            for i in range(1, 4)
        ]  # fmt: skip
        ids = list(range(1, n + 1))
        cases.append({"doc": doc(needs, n, uses), "down": rnd.sample(ids, rnd.randint(1, 2)), "proven": rnd.sample(ids, rnd.randint(0, 1))})
    f = tmp_path / "cases.json"
    f.write_text(json.dumps(cases))
    script = tmp_path / "run.mjs"
    script.write_text(
        f"import {{ index, spread, effect }} from {json.dumps(MODEL.as_uri())}; import fs from 'node:fs';"
        "const out = JSON.parse(fs.readFileSync(process.argv[2])).map((c) => { const ix = index(c.doc), s = spread(ix, c.down, new Set(c.proven)), e = effect(ix, s);"
        "return { stopped: [...s.keys()].sort((a, b) => a - b), people: e.people, customers: e.customers, uses: e.uses.map((u) => u.use.name) }; });"
        "console.log(JSON.stringify(out));"
    )
    js = json.loads(subprocess.run(["node", str(script), str(f)], capture_output=True, text=True, check=True).stdout)
    for c, j in zip(cases, js, strict=True):
        s = spread(c["doc"], c["down"], c["proven"])
        e = effect(c["doc"], s)
        assert j == {"stopped": sorted(s), "people": e["people"], "customers": e["customers"], "uses": e["uses"]}, c
