"""What a camera sees. Runs the page's own code through node."""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

JS = Path(__file__).resolve().parents[2] / "web" / "js" / "sight.js"
SCRIPT = """
import { sight, seesDoor, coverage } from %s;
const room = (id, x, kind) => ({ id, name: 'R' + id, kind, x, y: 0, w: 5, d: 10, door: 'e', door_at: 0.5 });
const F = (kind, cam) => ({ w: 20, d: 10, rooms: [room(1, 0, kind)], items: [{ id: 9, kind: 'camera', x: 2, y: 5, view: 'cone', angle: 90, aim: 90, reach: 15, ...cam }] });
const at = (f, x, y) => sight(f, f.items[0]).sees(x, y), solid = F('office'), glass = F('meeting'), hall = F('office', { x: 19 });
const round = F('office', { view: 'round', reach: 3 }), onWall = F('office', { x: 5, aim: 270 }), empty = { ...F('office'), rooms: [] };
console.log(JSON.stringify({
  inside: at(solid, 4, 5), behind: at(solid, 1, 5), wall: at(solid, 8, 5), glass: at(glass, 8, 5), far: at(glass, 17.5, 5), side: at(solid, 2.5, 9),
  closedDoor: at(solid, 5.5, 5), doorIn: seesDoor(sight(solid, solid.items[0]), solid.rooms[0]), hall: at({ ...hall, items: [{ ...hall.items[0], aim: 270 }] }, 2, 5),
  hallDoor: seesDoor(sight(hall, { ...hall.items[0], aim: 270 }), hall.rooms[0]),
  back: at(round, 1, 5), roundFar: at(round, 2, 9), onWallIn: at(onWall, 3, 5), onWallOut: at(onWall, 7, 5),
  area: sight(empty, { ...empty.items[0], x: 10, view: 'round', reach: 4 }).area, cover: coverage(solid).all, none: coverage({ ...solid, items: [] }).all }));
"""


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node")
def test_walls_stop_the_view_and_glass_does_not(tmp_path):
    f = tmp_path / "see.mjs"
    f.write_text(SCRIPT % json.dumps(JS.as_uri()), encoding="utf-8")
    r = subprocess.run(["node", str(f)], capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stderr
    o = json.loads(r.stdout)
    assert o["inside"] and not o["behind"] and not o["wall"] and not o["side"]
    assert o["glass"] and not o["far"]
    assert not o["closedDoor"] and o["doorIn"] and not o["hall"] and o["hallDoor"]
    assert o["back"] and not o["roundFar"]
    assert o["onWallIn"] and not o["onWallOut"]
    assert abs(o["area"] - 50.2) < 0.3  # a full circle of 4 m
    assert o["cover"] in (3, 4, 5)  # about 8 of 200 square metres
    assert o["none"] == 0
