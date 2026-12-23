// What a camera can see: walls stop the view, glass doesn't, and doors count as closed.
// Measures are metres. Directions are degrees, clockwise from the top of the plan.
const half = (n) => Math.round(n * 2) / 2, RAD = Math.PI / 180;

// Two rooms side by side share one wall, so walls are collected in half-metre pieces first and doors cut out after.
export function wallPieces(F, closed = false) {
  const bits = new Map(), put = (dir, at, from, to, kind) => { for (let i = Math.round(from * 2); i < Math.round(to * 2); i++) { const k = `${dir}:${half(at)}:${i}`, was = bits.get(k); if (!was || kind === 'outer' || (was === 'glass' && kind === 'low')) bits.set(k, kind); } };
  for (const r of F.rooms) {
    const kind = r.kind === 'meeting' ? 'glass' : 'low';
    if (r.kind === 'open' && r.w * r.d > 0.9 * F.w * F.d) continue;
    put('h', r.y, r.x, r.x + r.w, kind); put('h', r.y + r.d, r.x, r.x + r.w, kind); put('v', r.x, r.y, r.y + r.d, kind); put('v', r.x + r.w, r.y, r.y + r.d, kind);
  }
  put('h', 0, 0, F.w, 'outer'); put('h', F.d, 0, F.w, 'outer'); put('v', 0, 0, F.d, 'outer'); put('v', F.w, 0, F.d, 'outer');
  if (!closed) for (const r of F.rooms) if (r.door) { const { h, start, wall } = doorOf(r); for (let i = 0; i < 2; i++) bits.delete(`${h ? 'h' : 'v'}:${wall}:${Math.round(start * 2) + i}`); }
  const out = [], done = new Set();
  for (const [k, kind] of [...bits].sort((a, b) => a[0].split(':')[2] - b[0].split(':')[2])) {
    if (done.has(k)) continue;
    const [dir, a, i] = k.split(':'), next = `${dir}:${a}:${+i + 1}`, two = bits.get(next) === kind; done.add(k); if (two) done.add(next);
    out.push({ dir, a: +a, from: i / 2, len: two ? 1 : 0.5, kind });
  }
  return out;
}
export function doorOf(r) {
  const h = 'ns'.includes(r.door), len = h ? r.w : r.d, start = (h ? r.x : r.y) + Math.min(Math.max(r.door_at * len - 0.5, 0.5), Math.max(0, len - 1.5)), wall = half({ n: r.y, s: r.y + r.d, w: r.x, e: r.x + r.w }[r.door]);
  return { h, start, wall, at: h ? [start + 0.5, wall] : [wall, start + 0.5] };
}

const solid = new WeakMap(), views = new WeakMap();
const blocks = (F) => { if (!solid.has(F)) solid.set(F, wallPieces(F, true).filter((p) => p.kind !== 'glass').map((p) => ({ h: p.dir === 'h', a: p.a, from: p.from - 1e-6, to: p.from + p.len + 1e-6 }))); return solid.get(F); };
export const isRound = (c) => c.view === 'round';
export const pose = (c) => ({ view: c.view || 'cone', angle: c.angle ?? 90, aim: c.aim ?? 180, reach: c.reach ?? 10 });
export const toward = (aim) => [Math.sin(aim * RAD), -Math.cos(aim * RAD)];
export const bearing = (dx, dy) => (Math.round(Math.atan2(dx, -dy) / RAD) + 360) % 360;
export const apart = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

// How far you get in one direction before a wall.
function reachOf(list, ox, oy, dx, dy, max) {
  let best = max;
  for (const s of list) {
    const d = s.h ? dy : dx; if (Math.abs(d) < 1e-9) continue;
    const t = (s.a - (s.h ? oy : ox)) / d; if (t <= 1e-6 || t >= best) continue;
    const at = s.h ? ox + t * dx : oy + t * dy; if (at >= s.from && at <= s.to) best = t;
  }
  return best;
}

export function sight(F, c) {
  const had = views.get(c); if (had?.F === F) return had;
  const { angle, aim, reach } = pose(c), round = isRound(c), list = blocks(F);
  // A camera hangs on a wall, so look from just in front of it.
  let [ox, oy] = [c.x, c.y];
  if (round) for (const s of list) { const off = (s.h ? oy : ox) - s.a, along = s.h ? ox : oy; if (Math.abs(off) < 0.12 && along >= s.from && along <= s.to) { const to = s.a + (off < 0 || s.a >= (s.h ? F.d : F.w) ? -0.15 : 0.15); if (s.h) oy = to; else ox = to; } }
  else { const [a, b] = toward(aim); ox += a * 0.15; oy += b * 0.15; }
  ox = Math.max(0.02, Math.min(F.w - 0.02, ox)); oy = Math.max(0.02, Math.min(F.d - 0.02, oy));
  const from = round ? 0 : aim - angle / 2, span = round ? 360 : angle, turns = [];
  for (let i = 0; i <= Math.ceil(span / 2); i++) turns.push(Math.min(span, i * 2));
  // Corners need a ray on either side, or shadows get ragged edges.
  for (const s of list) for (const e of [s.from + 1e-6, s.to - 1e-6]) {
    const [x, y] = s.h ? [e, s.a] : [s.a, e]; if (Math.hypot(x - ox, y - oy) > reach) continue;
    const t = (((Math.atan2(x - ox, -(y - oy)) / RAD - from) % 360) + 360) % 360; for (const d of [-0.02, 0.02]) if (t + d >= 0 && t + d <= span) turns.push(t + d);
  }
  turns.sort((a, b) => a - b);
  const pts = turns.map((t) => { const [dx, dy] = toward(from + t), r = reachOf(list, ox, oy, dx, dy, reach); return [ox + dx * r, oy + dy * r]; });
  if (!round) pts.unshift([ox, oy]);
  const sees = (x, y) => { const dx = x - ox, dy = y - oy, r = Math.hypot(dx, dy); if (r > reach) return false; if (r < 0.05) return true; if (!round && apart(Math.atan2(dx, -dy) / RAD, aim) > angle / 2) return false; return reachOf(list, ox, oy, dx / r, dy / r, r) >= r - 1e-6; };
  let area = 0; for (let i = 0; i < pts.length; i++) { const [a, b] = pts[i], [p, q] = pts[(i + 1) % pts.length]; area += a * q - p * b; }
  const out = { F, pts, sees, area: Math.abs(area) / 2, from: [ox, oy] }; views.set(c, out); return out;
}

// Can it see someone walk through this door? Either side of it counts.
const NEAR = 0.3;
export const seesDoor = (v, r) => { const d = doorOf(r), [x, y] = d.at; return d.h ? v.sees(x, y - NEAR) || v.sees(x, y + NEAR) : v.sees(x - NEAR, y) || v.sees(x + NEAR, y); };

// How much of the floor, and of every room, at least one camera sees.
const sums = new WeakMap();
export function coverage(F) {
  if (sums.has(F)) return sums.get(F);
  const cams = F.items.filter((i) => i.kind === 'camera').map((c) => sight(F, c)), step = 0.5, rooms = new Map(F.rooms.map((r) => [r.id, [0, 0]])); let all = 0, seen = 0;
  for (let x = step / 2; x < F.w; x += step) for (let y = step / 2; y < F.d; y += step) {
    const hit = cams.some((c) => c.sees(x, y)); all++; if (hit) seen++;
    for (const r of F.rooms) if (x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.d) { const n = rooms.get(r.id); n[1]++; if (hit) n[0]++; }
  }
  const share = ([a, b]) => (a ? Math.max(1, Math.floor((a / Math.max(1, b)) * 100)) : 0);
  const out = { cams: cams.length, all: share([seen, all]), rooms: new Map([...rooms].map(([id, n]) => [id, share(n)])), doors: F.rooms.filter((r) => r.door).map((r) => [r, cams.some((c) => seesDoor(c, r))]) };
  sums.set(F, out); return out;
}
export const roomsIn = (F, c) => F.rooms.map((r) => {
  const v = sight(F, c); let n = 0, hit = 0;
  for (let x = r.x + 0.25; x < r.x + r.w; x += 0.5) for (let y = r.y + 0.25; y < r.y + r.d; y += 0.5) { n++; if (v.sees(x, y)) hit++; }
  return [r, Math.round((hit / Math.max(1, n)) * 100)];
}).filter(([, p]) => p > 0).sort((a, b) => b[1] - a[1]);
