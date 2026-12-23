"""The big sentence at the top must never hide that the news is old. Runs the page's own code through node."""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

JS = Path(__file__).resolve().parents[2] / "web" / "js"
SCRIPT = """
import { index, evaluate } from %s; import { headline } from %s;
const ix = index({ places: [{ id: 1, name: 'HQ', kind: 'office' }], groups: [], uses: [], needs: [], suppliers: [],
  systems: [{ id: 1, name: 'Web server', kind: 'server', place_id: 1 }] });
const say = (state, checker, lost) => headline(ix, evaluate(ix, new Map([[1, { state, checks: 1 }]]), new Set(),
  !!(lost || checker.stale || checker.blind)), { lost, checker, status: {} });
const seen = '2026-01-01T00:00:00Z', fine = { stale: false, blind: false, last_pass_at: seen };
console.log(JSON.stringify({
  fine: say('up', fine), down: say('down', fine), old: say('up', { ...fine, stale: true }),
  oldDown: say('down', { ...fine, stale: true }), blindDown: say('down', { ...fine, blind: true }),
  lostDown: say('down', fine, true) }));
"""


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node")
def test_old_news_is_said_first(tmp_path):
    f = tmp_path / "say.mjs"
    f.write_text(SCRIPT % tuple(json.dumps((JS / n).as_uri()) for n in ("model.js", "words.js")), encoding="utf-8")
    r = subprocess.run(["node", str(f)], capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stderr
    out = json.loads(r.stdout)
    assert (out["fine"][0], out["down"][0]) == ("ok", "down")
    assert out["old"][0] == "grey"
    for k in ("oldDown", "blindDown", "lostDown"):
        tone, head, detail = out[k]
        assert tone == "grey", (k, head)
        assert "Web server wasn't answering" in detail
