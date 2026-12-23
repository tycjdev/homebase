// Decides where everything stands. x runs down-right on screen, y runs down-left.
export const CELL = 2.25;
export const BLOCK = 1.15;
const PAD = 0.55, NAME = 0.75, GAP = 1.6;
const ORDER = { network: 0, firewall: 1, service: 2, server: 3, vm: 3, database: 4, storage: 5, other: 6, computer: 7 };

const screen = (r) => ({ l: r.x - r.y - r.d, r: r.x + r.w - r.y, t: r.x + r.y, b: r.x + r.w + r.y + r.d });
const touches = (a, b, gap = GAP) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.d + gap && b.y < a.y + a.d + gap;

function fill(place, systems, groups) {
  const sorted = [...systems].sort((a, b) => (ORDER[a.kind] ?? 6) - (ORDER[b.kind] ?? 6) || a.name.localeCompare(b.name) || a.id - b.id);
  const n = systems.length + groups.length;
  let cols = Math.max(2, Math.ceil(Math.sqrt(n * 1.15)));
  let rows = Math.max(1, Math.ceil(n / cols));
  const spot = new Map(), taken = new Set(), key = (c, r) => c + ',' + r;
  for (const s of sorted) {
    if (s.col == null || s.row == null || taken.has(key(s.col, s.row))) continue;
    taken.add(key(s.col, s.row)); spot.set(s.id, [s.col, s.row]);
    cols = Math.max(cols, s.col + 1); rows = Math.max(rows, s.row + 1);
  }
  let c = 0, r = 0;
  const free = () => {
    for (;;) {
      if (c >= cols) { c = 0; r++; }
      const k = key(c, r);
      if (!taken.has(k)) { taken.add(k); rows = Math.max(rows, r + 1); return [c++, r]; }
      c++;
    }
  };
  for (const s of sorted) if (!spot.has(s.id)) spot.set(s.id, free());
  const crowd = new Map(groups.map((g) => [g.id, free()]));
  return { place, cols, rows, spot, crowd, w: cols * CELL + PAD * 2 - (CELL - BLOCK), d: rows * CELL + PAD * 2 - (CELL - BLOCK) + NAME };
}

export function layout(ix) {
  const { doc } = ix;
  const slabs = doc.places.map((p) => fill(p, doc.systems.filter((s) => s.place_id === p.id), doc.groups.filter((g) => g.place_id === p.id)));
  const by = new Map(slabs.map((s) => [s.place.id, s]));
  // how strongly two places are tied, so tied places stand next to each other
  const tie = new Map(), tk = (a, b) => (a < b ? a + ':' + b : b + ':' + a);
  const bump = (a, b) => { if (a !== b) tie.set(tk(a, b), (tie.get(tk(a, b)) || 0) + 1); };
  for (const n of doc.needs) {
    const a = ix.systems.get(n.system_id), b = ix.systems.get(n.needs_id);
    if (a && b) bump(a.place_id, b.place_id);
  }
  const done = [];
  for (const s of slabs) if (s.place.x != null && s.place.y != null) {
    s.x = s.place.x; s.y = s.place.y;
    if (done.some((o) => touches(s, o, 0.6))) dodge(s, done);
    done.push(s);
  }
  const ties = (s) => [...tie].reduce((n, [k, v]) => n + (k.split(':').includes(String(s.place.id)) ? v : 0), 0);
  const rest = slabs.filter((s) => s.x == null).sort((a, b) => b.w * b.d - a.w * a.d || ties(b) - ties(a) || a.place.id - b.place.id);
  for (const s of rest) {
    if (!done.length) { s.x = 0; s.y = 0; done.push(s); continue; }
    let best = null;
    for (const o of done) {
      const alongX = [o.x, o.x + (o.w - s.w) / 2, o.x + o.w - s.w], alongY = [o.y, o.y + (o.d - s.d) / 2, o.y + o.d - s.d];
      for (const [x, y] of [...alongY.flatMap((y) => [[o.x + o.w + GAP, y], [o.x - s.w - GAP, y]]), ...alongX.flatMap((x) => [[x, o.y + o.d + GAP], [x, o.y - s.d - GAP]])]) {
        const at = { x, y, w: s.w, d: s.d };
        if (done.some((q) => touches(at, q, GAP - 0.01))) continue;
        const box = [...done, at].map(screen).reduce((a, b) => ({ l: Math.min(a.l, b.l), r: Math.max(a.r, b.r), t: Math.min(a.t, b.t), b: Math.max(a.b, b.b) }));
        // screen height is half of its units, so a wide window wants r-l well above (b-t)/2
        const W = (box.r - box.l) * 0.866, H = (box.b - box.t) * 0.5;
        let cost = Math.max(W, H * 1.35) * 4 + W + H;
        for (const q of done) {
          const v = tie.get(tk(s.place.id, q.place.id));
          if (v) cost += Math.min(4, Math.sqrt(v)) * 0.7 * (Math.abs(x + s.w / 2 - q.x - q.w / 2) + Math.abs(y + s.d / 2 - q.y - q.d / 2));
        }
        if (!best || cost < best.cost - 1e-6) best = { cost, x, y };
      }
    }
    s.x = best.x; s.y = best.y; done.push(s);
  }
  const pos = new Map(), crowd = new Map();
  for (const s of slabs) {
    for (const [id, [c, r]] of s.spot) pos.set(id, [s.x + PAD + c * CELL, s.y + PAD + r * CELL]);
    for (const [id, [c, r]] of s.crowd) crowd.set(id, [s.x + PAD + c * CELL, s.y + PAD + r * CELL]);
  }
  return { slabs, by, pos, crowd, tie, cables: cables(slabs, by, tie) };
}

// A place that grew into its neighbour: the neighbour steps aside, as little as possible.
function dodge(s, done) {
  const { x, y } = s;
  for (let r = 0.5; r < 4000; r += 0.5) for (const [dx, dy] of [[r, 0], [0, r], [-r, 0], [0, -r], [r, r], [r, -r], [-r, r], [-r, -r]]) {
    s.x = x + dx; s.y = y + dy;
    if (!done.some((o) => touches(s, o, 0.6))) return;
  }
}

// Where every place stands now, to write down before something is added. Otherwise the whole map would rearrange itself.
export const standing = (ix) => layout(ix).slabs.map((s) => ({ id: s.place.id, x: s.x, y: s.y }));

export function cellAt(L, x, y) {
  const s = L.slabs.find((q) => x >= q.x - 0.5 && x <= q.x + q.w + CELL && y >= q.y - 0.5 && y <= q.y + q.d + CELL / 2);
  if (!s) return null;
  const col = Math.max(0, Math.round((x - s.x - PAD - BLOCK / 2) / CELL)), row = Math.max(0, Math.round((y - s.y - PAD - BLOCK / 2) / CELL));
  return { slab: s, col, row };
}

// One cable per pair of tied places. It runs through the gaps between places, never across a third one.
function cables(slabs, by, tie) {
  if (!tie.size) return [];
  const STEP = 0.8;
  const x0 = Math.min(...slabs.map((s) => s.x)) - 2.4, y0 = Math.min(...slabs.map((s) => s.y)) - 2.4;
  const nx = Math.ceil((Math.max(...slabs.map((s) => s.x + s.w)) + 2.4 - x0) / STEP), ny = Math.ceil((Math.max(...slabs.map((s) => s.y + s.d)) + 2.4 - y0) / STEP);
  const owner = new Int32Array(nx * ny).fill(-1);
  slabs.forEach((s, i) => {
    for (let a = Math.floor((s.x - 0.35 - x0) / STEP); a <= Math.ceil((s.x + s.w + 0.35 - x0) / STEP); a++)
      for (let b = Math.floor((s.y - 0.35 - y0) / STEP); b <= Math.ceil((s.y + s.d + 0.35 - y0) / STEP); b++)
        if (a >= 0 && b >= 0 && a < nx && b < ny) owner[b * nx + a] = i;
  });
  const used = new Uint8Array(nx * ny);
  const cell = (s) => [Math.round((s.x + s.w / 2 - x0) / STEP), Math.round((s.y + s.d / 2 - y0) / STEP)];
  const out = [];
  for (const [k, count] of [...tie].sort((a, b) => b[1] - a[1])) {
    const [ia, ib] = k.split(':').map(Number), A = by.get(ia), B = by.get(ib);
    if (!A || !B) continue;
    const a = slabs.indexOf(A), b = slabs.indexOf(B), [sx, sy] = cell(A), [tx, ty] = cell(B);
    const cost = new Float32Array(nx * ny * 4).fill(Infinity), from = new Int32Array(nx * ny * 4).fill(-1);
    const heap = new Heap();
    for (let d = 0; d < 4; d++) { const i = (sy * nx + sx) * 4 + d; cost[i] = 0; heap.push(0, i); }
    let end = -1;
    while (heap.size) {
      const [, i] = heap.pop(), c = i >> 2, d = i & 3, x = c % nx, y = (c / nx) | 0;
      if (x === tx && y === ty) { end = i; break; }
      if (heap.stale(i)) continue;
      for (let e = 0; e < 4; e++) {
        if ((e ^ d) === 1) continue; // no turning back
        const X = x + [1, -1, 0, 0][e], Y = y + [0, 0, 1, -1][e];
        if (X < 0 || Y < 0 || X >= nx || Y >= ny) continue;
        const o = owner[Y * nx + X];
        if (o !== -1 && o !== a && o !== b) continue;
        const v = cost[i] + (o === -1 ? 1 : 1.5) + (e === d ? 0 : 2.5) + (used[Y * nx + X] ? 0.5 : 0), j = (Y * nx + X) * 4 + e;
        if (v < cost[j] - 1e-4) { cost[j] = v; from[j] = i; heap.push(v + Math.abs(X - tx) + Math.abs(Y - ty), j); }
      }
    }
    const pts = [];
    if (end < 0) pts.push([sx, sy], [sx, ty], [tx, ty]);
    else for (let i = end; i !== -1; i = from[i]) { const c = i >> 2; pts.unshift([c % nx, (c / nx) | 0]); used[c] = 1; }
    const keep = pts.filter((p, i) => !i || i === pts.length - 1 || (pts[i - 1][0] - p[0]) * (p[1] - pts[i + 1][1]) !== (pts[i - 1][1] - p[1]) * (p[0] - pts[i + 1][0]));
    out.push({ a: ia, b: ib, count, pts: keep.map(([x, y]) => [x0 + x * STEP, y0 + y * STEP]) });
  }
  return out;
}

class Heap {
  constructor() { this.k = []; this.v = []; this.done = new Set(); }
  get size() { return this.k.length; }
  stale(i) { if (this.done.has(i)) return true; this.done.add(i); return false; }
  push(k, v) {
    let i = this.k.length; this.k.push(k); this.v.push(v);
    while (i) { const p = (i - 1) >> 1; if (this.k[p] <= k) break; this.k[i] = this.k[p]; this.v[i] = this.v[p]; i = p; }
    this.k[i] = k; this.v[i] = v;
  }
  pop() {
    const top = [this.k[0], this.v[0]], k = this.k.pop(), v = this.v.pop(), n = this.k.length;
    if (n) {
      let i = 0;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && this.k[c + 1] < this.k[c]) c++; if (this.k[c] >= k) break; this.k[i] = this.k[c]; this.v[i] = this.v[c]; i = c; }
      this.k[i] = k; this.v[i] = v;
    }
    return top;
  }
}
