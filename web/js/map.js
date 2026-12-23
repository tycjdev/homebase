// The map. Blocks and platforms are SVG, so they can be clicked and reached with the keyboard.
// Labels are drawn on a canvas on top at a fixed size; when there isn't room for all, problems win.
import { svg } from './dom.js';
import { isFlat } from './ui.js';
import { BLOCK, CELL, cellAt, layout } from './layout.js';

const U = 46, CX = Math.cos(Math.PI / 6) * U, CY = U / 2;
// The same drawing from above: one flat square per cell, S pixels a unit.
const S = 58; let flat = false;
const P = (x, y, z = 0) => (flat ? [x * S, y * S] : [(x - y) * CX, (x + y) * CY - z * U]);
const tile = (x, y, w, d, r) => { const [a, b] = P(x, y), W = w * S, D = d * S; return `M${a + r} ${b}h${W - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${D - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(W - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(D - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}Z`; };
// What kind it is, as a small drawing on the tile. Drawn around its middle.
const BARS = 'M-16-15h32v12h-32ZM-16 3h32v12h-32ZM-10-9h9M-10 9h9', CAN = 'M-14-11a14 5.500 0 1 0 28 0a14 5.500 0 1 0-28 0v22a14 5.500 0 0 0 28 0v-22';
const GLYPH = { server: BARS, vm: 'M-17-14h34v24h-34ZM-8 16h16M0 10v6M-7-7h14v10h-14Z', database: CAN + 'M-14 0a14 5.500 0 0 0 28 0', storage: CAN, firewall: 'M-17-14h34v28h-34ZM-17-4.500h34M-17 5h34M-5-14v9.500M7-4.500v9.500M-5 5v9', network: 'M-18-8h36v16h-36ZM-12-2v5M-6-2v5M0-2v5M6-2v5', computer: 'M-16-14h32v21h-32ZM-7 14h14M0 7v7', service: 'M-15 0a15 15 0 1 0 30 0a15 15 0 1 0-30 0h30M-6.500 0a6.500 15 0 1 0 13 0a6.500 15 0 1 0-13 0', other: 'M-13-13h26v26h-26Z' };
const poly = (...pts) => 'M' + pts.map((p) => P(...p).map((n) => n.toFixed(1)).join(' ')).join('L');
export const HEIGHT = { server: 1.05, vm: 0.95, database: 0.75, storage: 0.6, firewall: 0.62, network: 0.3, computer: 0.75, service: 0.24, other: 0.6 };
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const FONT = 'Poppins, system-ui, sans-serif';

export function createMap(root, { onSelect, onClear, onMoveSystem, onMovePlace, onPlace, flat: start = isFlat() }) {
  const el = svg('svg', { class: 'map', role: 'group', 'aria-label': 'Map of every system. Use Tab to move between systems and Enter to open one.' }, root);
  const canvas = document.createElement('canvas'); canvas.className = 'labels'; canvas.setAttribute('aria-hidden', 'true'); root.append(canvas);
  const ctx = canvas.getContext('2d'), world = svg('g', {}, el);
  let ix = null, L = null, nodes = new Map(), crowds = new Map(), cables = [], view = { x: 0, y: 0, k: 1 }, fitK = 1;
  let look = { of: () => ({}), links: 'all' }, sel = null, arrange = false, moved = false, colors = {}, W = 1, H = 1;
  flat = start; el.classList.toggle('flat', flat);
  let gSlab, gCable, gWire, gBlock, gLift;

  // ---- building
  function setDoc(index, keepView, nextLook) {
    const refit = !L?.slabs.length || (!arrange && Math.abs(view.k - fitK) < 0.01); // was showing everything, so keep showing everything
    if (nextLook) look = nextLook; else if (index !== ix) look = { of: () => ({}) }; // the old look knows nothing about new systems
    ix = index; L = layout(ix); world.replaceChildren(); nodes = new Map(); crowds = new Map(); cables = [];
    gCable = svg('g', {}, world); gSlab = svg('g', {}, world); gWire = svg('g', {}, world); gBlock = svg('g', {}, world); gLift = svg('g', {}, world);
    for (const s of L.slabs) slab(s);
    for (const c of L.cables) {
      const g = svg('g', { class: 'cable' }, gCable), d = poly(...c.pts), w = Math.min(7, 2.2 + Math.log2(c.count) * 0.9);
      svg('path', { class: 'wire', d, 'stroke-width': w }, g); svg('path', { class: 'flow', d }, g);
      cables.push({ ...c, g });
    }
    const items = [...ix.doc.systems.map((s) => ({ s, at: L.pos.get(s.id) })), ...ix.doc.groups.map((g) => ({ g, at: L.crowd.get(g.id) }))].filter((i) => i.at);
    items.sort((a, b) => a.at[0] + a.at[1] - b.at[0] - b.at[1]);
    for (const it of items) it.s ? block(it.s, it.at) : crowd(it.g, it.at);
    if (!keepView || refit) fit(false); else { limits(); place(); }
    paint(look, true);
  }

  function slab(s) {
    const T = flat ? 0 : 0.3, { x, y, w, d } = s, g = svg('g', { class: `slab ${s.place.kind || ''}` }, gSlab);
    svg('path', { class: 'l', d: poly([x, y + d, 0], [x + w, y + d, 0], [x + w, y + d, -T], [x, y + d, -T]) + 'Z' }, g);
    svg('path', { class: 'r', d: poly([x + w, y, 0], [x + w, y + d, 0], [x + w, y + d, -T], [x + w, y, -T]) + 'Z' }, g);
    svg('path', { class: 't', d: flat ? tile(x, y, w, d, 12) : poly([x, y], [x + w, y], [x + w, y + d], [x, y + d]) + 'Z' }, g);
    let grid = '';
    for (let c = 1; c < s.cols; c++) { const X = x + 0.55 + c * CELL - (CELL - BLOCK) / 2; grid += poly([X, y + 0.2], [X, y + d - 0.95]); }
    for (let r = 1; r < s.rows; r++) { const Y = y + 0.55 + r * CELL - (CELL - BLOCK) / 2; grid += poly([x + 0.2, Y], [x + w - 0.2, Y]); }
    if (grid) svg('path', { class: 'g', d: grid }, g);
    const [tx, ty] = P(x + 0.4, y + d - 0.28), c = Math.cos(Math.PI / 6);
    const max = Math.max(4, Math.floor((w * (flat ? S : U) - 20) / 9.6)), name = s.place.name.length > max ? s.place.name.slice(0, max - 1) + '…' : s.place.name;
    const t = svg('text', { transform: flat ? `translate(${tx} ${ty})` : `matrix(${c} .5 ${-c} .5 ${tx} ${ty})`, tabindex: 0, role: 'button', 'aria-label': `Zoom to ${s.place.name}` }, g, name);
    t.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); focusPlace(s.place.id); } });
    g.addEventListener('click', () => { if (!moved && !arrange && (view.k < fitK * 1.6 || !isFocused(s))) focusPlace(s.place.id); });
    g.dataset.place = s.place.id; s.g = g;
  }

  function crowd(g, [x, y]) {
    const e = svg('g', { class: 'crowd' }, gBlock);
    svg('title', {}, e, `${g.name}: ${g.people} people`);
    for (const [dx, dy] of [[0.1, 0.1], [0.65, 0.2], [0.2, 0.65], [0.8, 0.75]].slice(0, Math.max(1, Math.min(4, g.people)))) {
      const [px, py] = P(x + dx, y + dy);
      svg('path', { d: `M${px - 7} ${py}Q${px - 7} ${py - 15} ${px} ${py - 16}Q${px + 7} ${py - 15} ${px + 7} ${py}Q${px} ${py + 5} ${px - 7} ${py}ZM${px} ${py - 27}a6 6 0 1 0 .1 0Z` }, e);
    }
    crowds.set(g.id, { e, g, at: [x, y] });
  }

  function block(s, at) {
    const g = svg('g', { class: 'node', tabindex: 0, role: 'button' }, gBlock), [x, y] = at, m = 0.16;
    g.dataset.id = s.id;
    svg('path', { class: 'ring', d: poly([x - m, y - m], [x + BLOCK + m, y - m], [x + BLOCK + m, y + BLOCK + m], [x - m, y + BLOCK + m]) + 'Z' }, g);
    const p = {};
    for (const k of ['l', 'r', 't', 'd']) p[k] = svg('path', { class: k }, g);
    p.led = svg('circle', { class: 'led', r: 3.4 }, g);
    const n = { s, at, g, p, h: HEIGHT[s.kind] ?? 0.6, to: 0 };
    nodes.set(s.id, n);
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(s.id, true); } });
    shape(n);
  }

  function shape(n) {
    const { s, p } = n, [x, y] = n.at, H0 = n.h, k = s.kind, w = BLOCK, X = x + w, Y = y + w;
    if (flat) {
      const [a, b] = P(x + w / 2, y + w / 2), q = (w * S) / 2;
      p.l.setAttribute('d', ''); p.r.setAttribute('d', ''); p.t.setAttribute('d', tile(x, y, w, w, 9)); p.d.setAttribute('d', GLYPH[k] || GLYPH.other); p.d.setAttribute('transform', `translate(${a} ${b})`);
      p.led.setAttribute('cx', a + q - 8); p.led.setAttribute('cy', b + q - 8); return;
    }
    if (k === 'database' || k === 'storage') {
      const [cx, cy] = P(x + w / 2, y + w / 2), rx = w * CX * 0.94, ry = rx / 1.732, z = H0 * U;
      p.l.setAttribute('d', `M${cx - rx} ${cy - z}V${cy}A${rx} ${ry} 0 0 0 ${cx} ${cy + ry}V${cy - z}Z`);
      p.r.setAttribute('d', `M${cx + rx} ${cy - z}V${cy}A${rx} ${ry} 0 0 1 ${cx} ${cy + ry}V${cy - z}Z`);
      p.t.setAttribute('d', `M${cx - rx} ${cy - z}a${rx} ${ry} 0 1 0 ${rx * 2} 0a${rx} ${ry} 0 1 0 ${-rx * 2} 0Z`);
      p.d.setAttribute('d', H0 > 0.4 ? (k === 'database' ? [0.36, 0.7] : [0.5]).map((f) => `M${cx - rx} ${cy - z * f}A${rx} ${ry} 0 0 0 ${cx + rx} ${cy - z * f}`).join('') : '');
      p.led.setAttribute('cx', cx - rx * 0.5); p.led.setAttribute('cy', cy + ry * 0.86 - z * 0.18);
      return;
    }
    p.l.setAttribute('d', poly([x, Y, 0], [X, Y, 0], [X, Y, H0], [x, Y, H0]) + 'Z');
    p.r.setAttribute('d', poly([X, y, 0], [X, Y, 0], [X, Y, H0], [X, y, H0]) + 'Z');
    p.t.setAttribute('d', poly([x, y, H0], [X, y, H0], [X, Y, H0], [x, Y, H0]) + 'Z');
    let d = '';
    if (k === 'server' || k === 'vm') for (let z = 0.3; z < H0 - 0.1; z += 0.24) d += poly([x + 0.18, Y, z], [X - 0.4, Y, z]);
    if (k === 'vm') d += poly([x + 0.3, y + 0.3, H0], [x + 0.85, y + 0.3, H0], [x + 0.85, y + 0.85, H0], [x + 0.3, y + 0.85, H0]) + 'Z';
    if (k === 'firewall') {
      for (let z = 0.2; z < H0 - 0.08; z += 0.2) d += poly([x, Y, z], [X, Y, z]) + poly([X, y, z], [X, Y, z]);
      for (let z = 0, i = 0; z < H0 - 0.12; z += 0.2, i++) for (let q = i % 2 ? 0.2 : 0.4; q < 1.1; q += 0.4) d += poly([x + q, Y, z], [x + q, Y, z + 0.2]) + poly([X, y + q, z], [X, y + q, z + 0.2]);
    }
    if (k === 'network') for (let q = 0.2; q < 0.85; q += 0.16) d += poly([x + q, Y, H0 * 0.35], [x + q, Y, H0 * 0.7]);
    if (k === 'computer' && H0 > 0.35) d = poly([x + 0.16, Y, 0.18], [X - 0.16, Y, 0.18], [X - 0.16, Y, H0 - 0.12], [x + 0.16, Y, H0 - 0.12]) + 'Z';
    if (k === 'service') { const [a, b] = P(x + w / 2, y + w / 2, H0); d = `M${a - 20} ${b}a20 11.5 0 1 0 40 0a20 11.5 0 1 0 -40 0M${a - 20} ${b}h40M${a - 9} ${b}a9 11.5 0 1 0 18 0a9 11.5 0 1 0 -18 0`; }
    p.d.setAttribute('d', d);
    const [lx, ly] = P(X - 0.16, Y, k === 'computer' ? 0.09 : Math.max(0.1, H0 * 0.5));
    p.led.setAttribute('cx', lx); p.led.setAttribute('cy', ly);
  }

  // ---- painting: `look.of(id)` gives {cls, sub, height, dim, bad, label}
  let growing = 0;
  function paint(next, still) {
    look = next; sel = next.sel ?? null;
    for (const [id, n] of nodes) {
      const v = n.v = look.of(id);
      n.g.setAttribute('class', `node ${v.cls || ''}${sel === id ? ' sel' : ''}${v.dim ? ' dim' : ''}`);
      n.g.setAttribute('aria-label', `${n.s.name}, ${v.sub || v.say || ''}`);
      n.to = v.height ?? HEIGHT[n.s.kind] ?? 0.6;
    }
    for (const [id, c] of crowds) c.e.setAttribute('class', `crowd${look.crowdHit?.has(id) ? ' hit' : ''}${look.crowdDim?.(id) ? ' dim' : ''}`);
    const bad = look.badPlaces || new Set();
    for (const c of cables) {
      const tied = look.lit ? look.litPlaces?.has(c.a + ':' + c.b) || look.litPlaces?.has(c.b + ':' + c.a) : null;
      c.g.setAttribute('class', `cable${bad.has(c.a + ':' + c.b) || bad.has(c.b + ':' + c.a) ? ' off' : ''}${tied === false ? ' dim' : tied ? ' on' : ''}`);
    }
    wires();
    cancelAnimationFrame(growing);
    const change = [...nodes.values()].filter((n) => Math.abs(n.to - n.h) > 0.005).map((n) => [n, n.h]);
    if (!change.length) return draw();
    if (still || calm.matches || document.hidden) { for (const [n] of change) { n.h = n.to; shape(n); } return draw(); }
    const start = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - start) / 300), e = 1 - (1 - k) ** 3;
      for (const [n, h0] of change) { n.h = h0 + (n.to - h0) * e; shape(n); }
      draw();
      if (k < 1) growing = requestAnimationFrame(step);
    };
    growing = requestAnimationFrame(step);
  }

  // Inside a place every line shows. Between places a system's own lines show only when it matters.
  function wires() {
    gWire.replaceChildren(); gLift.replaceChildren();
    const few = ix.doc.systems.length <= 60;
    for (const n of ix.doc.needs) {
      const a = nodes.get(n.system_id), b = nodes.get(n.needs_id);
      if (!a || !b) continue;
      const same = a.s.place_id === b.s.place_id, on = look.lit && look.lit.has(n.system_id) && look.lit.has(n.needs_id);
      if (!same && !on) continue;
      const off = look.stopped?.has(n.needs_id), h2 = BLOCK / 2;
      const from = [a.at[0] + h2, a.at[1] + h2], to = [b.at[0] + h2, b.at[1] + h2];
      let mid = [[from[0], to[1]]];
      if (!same) {
        const c = L.cables.find((q) => (q.a === a.s.place_id && q.b === b.s.place_id) || (q.b === a.s.place_id && q.a === b.s.place_id));
        if (c) {
          const pts = c.a === a.s.place_id ? c.pts : [...c.pts].reverse(), one = pts[1] || pts[0], last = pts[pts.length - 2] || pts[0];
          mid = pts.length > 3 ? [...lead(from, pts[0], one), ...pts.slice(1, -1), ...lead(to, pts[pts.length - 1], last).reverse()] : [[from[0], to[1]]];
        }
      }
      const g = svg('g', { class: `link${off ? ' off' : ''}${on ? ' on' : look.lit ? ' dim' : ''}${n.either != null ? ' spare' : ''}` }, same ? gWire : gLift), d = poly(from, ...mid, to);
      svg('path', { class: 'wire', d }, g);
      if (on || (few && !look.lit)) svg('path', { class: 'flow', d }, g);
    }
  }
  // leave the block sideways until it meets the cable's first straight stretch
  const lead = (at, start, next) => (start[0] === next[0] ? [[start[0], at[1]]] : [[at[0], start[1]]]);

  // ---- labels
  const split = (t) => { const at = [...t].map((c, i) => (c === ' ' ? i : -1)).filter((i) => i > 0); return at.sort((a, b) => Math.abs(a - t.length / 2) - Math.abs(b - t.length / 2))[0] || 0; };
  const widths = new Map();
  const width = (text, font) => { const k = font + text; if (!widths.has(k)) { ctx.font = font; widths.set(k, ctx.measureText(text).width); } return widths.get(k); };
  function readColors() {
    const c = getComputedStyle(root), g = (v) => c.getPropertyValue(v).trim();
    colors = { bg: g('--lab'), line: g('--line'), ink: g('--ink'), ink2: g('--ink2'), red: g('--red'), redBg: g('--red-bg'), amb: g('--amb'), ambBg: g('--amb-bg'), acc: g('--accent'), panel: g('--panel') };
  }
  let queued = 0;
  const draw = () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; labels(); }); if (document.hidden) { cancelAnimationFrame(queued); queued = 0; labels(); } };
  function labels() {
    if (!L) return;
    const dpr = Math.min(3, devicePixelRatio || 1);
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H); ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    const k = view.k, far = k < (nodes.size < 60 ? 0.5 : 0.62), to = (x, y, z) => { const [a, b] = P(x, y, z); return [a * k + view.x, b * k + view.y]; };
    el.classList.toggle('far', k < 0.42); el.classList.toggle('noname', far);
    const half = flat ? (BLOCK * S) / 2 : BLOCK * CY;
    const boxes = [], hits = (r, gap) => boxes.some((q) => r.x < q.x + q.w + gap && q.x < r.x + r.w + gap && r.y < q.y + q.h + gap && q.y < r.y + r.h + gap);
    const F1 = `600 12px ${FONT}`, F2 = `500 11.5px ${FONT}`, F3 = `600 13px ${FONT}`;
    const roof = (look.top ?? 0) - 14, floor = H - (look.bottom ?? 0) + 14;
    if (far) { // the places' own signs, first so nothing hides them; trouble goes before calm, big before small
      const signs = L.slabs.map((s) => ({ s, info: look.placeSub?.(s.place.id) })).sort((a, b) => !!b.info?.tone - !!a.info?.tone || b.s.w * b.s.d - a.s.w * a.s.d);
      for (const { s, info } of signs) {
        const [cx, cy] = to(s.x, s.y, 0), [, foot] = to(s.x + s.w, s.y + s.d, 0), sub = info && (info.tone || k > 0.3) ? info : null, w = Math.max(width(s.place.name, F3), sub ? width(sub.text, F2) : 0) + 22, hh = sub ? 40 : 25;
        const r = { x: cx - w / 2, y: cy - hh - 6, w, h: hh };
        if (r.x > W || r.x + r.w < 0 || foot < roof || r.y > H) continue;
        r.x = Math.max(4, Math.min(W - w - 4, r.x));
        const home = Math.max(roof + 2, r.y); let ok = false;
        for (let i = 0; !ok && i < 16; i++) for (const y of i ? [home - i * 7, home + i * 7] : [home]) { r.y = y; if (y > roof && y + hh < floor && !hits(r, 3)) { ok = true; break; } }
        if (!ok) { if (!info?.tone) continue; r.y = home; }
        boxes.push(r); box(r, info?.tone === 'down' ? 'down' : info?.tone === 'warn' ? 'warn' : 'place');
        ctx.fillStyle = colors.ink; ctx.font = F3; ctx.fillText(s.place.name, r.x + w / 2, r.y + 17);
        if (sub) { ctx.fillStyle = sub.tone === 'down' ? colors.red : sub.tone === 'warn' ? colors.amb : colors.ink2; ctx.font = F2; ctx.fillText(sub.text, r.x + w / 2, r.y + 33); }
      }
    }
    const list = [];
    for (const [id, n] of nodes) {
      const v = n.v || {}, rank = sel === id ? 0 : v.tone === 'down' ? 1 : v.tone === 'warn' ? 2 : v.dim ? 9 : look.lit?.has(id) ? 3 : 5;
      if (k < 0.5 && (rank > 3 || rank === 2)) continue;
      if (rank === 9 || !n.s.name) continue;
      const [cx, cy] = to(n.at[0] + BLOCK / 2, n.at[1] + BLOCK / 2, n.h), top = cy - half * k;
      if (cx < -80 || cx > W + 80 || top < -20 || top > H + 50) continue;
      list.push({ n, v, rank, cx, cy, top });
    }
    list.sort((a, b) => a.rank - b.rank || b.top - a.top);
    const room = (flat ? CELL * S : CELL * CX * 2) * k;
    for (const { n, v, rank, cx, cy, top } of list) {
      let name = n.s.name;
      const cap = rank <= 3 ? 230 : Math.max(76, room * 1.15);
      const sub = v.sub && (rank <= 3 || k > 0.75) ? v.sub : '', cut = flat && !sub && width(name, F1) + 16 > cap ? split(name) : 0, second = cut ? name.slice(cut + 1) : ''; // from above there is room for a second line
      if (cut) name = name.slice(0, cut);
      if (rank > 3 && k < (flat ? 0.6 : 0.85) && width(name, F1) + 16 > cap) continue;
      if (width(name, F1) + 16 > cap) { while (name.length > 3 && width(name + '…', F1) + 16 > cap) name = name.slice(0, -1); name = name.trimEnd() + '…'; }
      const w = Math.max(width(name, F1), width(second, F1), sub ? width(sub, F2) : 0) + 16, hh = sub || second ? 36 : 21, r = { x: cx - w / 2, y: top - hh - 3, w, h: hh };
      const start = r.y, fits = () => (r.y > roof || start <= roof) && !hits(r, 2);
      let ok = fits();
      for (let i = 1; !ok && i < (rank <= 3 ? 9 : nodes.size < 60 ? 7 : 3); i++) { r.y -= 11; ok = fits(); }
      if (!ok && rank <= 3) { r.y = cy + (half + (flat ? 0 : n.h * 0.8)) * k + 4; for (let i = 0; !ok && i < 9; i++) { ok = !hits(r, 2); if (!ok) r.y += 11; } }
      if (!ok) continue;
      boxes.push(r); box(r, v.tone === 'down' ? 'down' : v.tone === 'warn' ? 'warn' : sel === n.s.id ? 'sel' : '');
      ctx.fillStyle = colors.ink; ctx.font = F1; ctx.fillText(name, r.x + w / 2, r.y + 15); if (second) ctx.fillText(second, r.x + w / 2, r.y + 29);
      if (sub) { ctx.fillStyle = v.tone === 'down' ? colors.red : v.tone === 'warn' ? colors.amb : colors.ink2; ctx.font = F2; ctx.fillText(sub, r.x + w / 2, r.y + 30); }
    }
    if (!far) for (const c of crowds.values()) {
      const [cx, cy] = to(c.at[0] + 0.45, c.at[1] + 0.45, 0), text = `${c.g.people} people`, w = width(text, F2) + 14, r = { x: cx - w / 2, y: cy + (flat ? 30 : 14) * k, w, h: 19 };
      if (hits(r, 0)) continue;
      ctx.fillStyle = look.crowdHit?.has(c.g.id) ? colors.amb : colors.ink2; ctx.font = F2; ctx.fillText(text, cx, r.y + 14);
    }
  }
  function box(r, tone) {
    ctx.fillStyle = tone === 'down' ? colors.redBg : tone === 'warn' ? colors.ambBg : tone === 'place' ? colors.panel : colors.bg;
    ctx.strokeStyle = tone === 'down' ? colors.red : tone === 'warn' ? colors.amb : tone === 'sel' ? colors.acc : colors.line; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(Math.round(r.x) + 0.5, Math.round(r.y) + 0.5, Math.round(r.w), Math.round(r.h), 6); ctx.fill(); ctx.stroke();
  }

  // ---- moving around
  const place = () => { world.setAttribute('transform', `translate(${view.x.toFixed(2)} ${view.y.toFixed(2)}) scale(${view.k.toFixed(4)})`); draw(); };
  const boxOf = (slabs) => {
    const lines = flat && slabs === L.slabs ? L.cables.flatMap((c) => c.pts.map((p) => P(...p))) : []; // from above, the cables stay in the picture too
    const pts = [...lines, ...slabs.flatMap(({ x, y, w, d }) => [P(x, y, 1.7), P(x + w, y), P(x, y + d), P(x + w, y + d, -0.35)])], xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  const inset = () => ({ l: 26, r: 26, t: look.top ?? 70, b: look.bottom ?? 66 });
  function goal(slabs, max = 1.7) {
    const [a, b, c, d] = boxOf(slabs), i = inset(), k = Math.min(max, (W - i.l - i.r) / (c - a), Math.max(60, H - i.t - i.b) / (d - b));
    return { k, x: i.l + (W - i.l - i.r) / 2 - ((a + c) / 2) * k, y: i.t + (H - i.t - i.b) / 2 - ((b + d) / 2) * k };
  }
  let gliding = 0;
  function glide(to) {
    cancelAnimationFrame(gliding);
    if (calm.matches || document.hidden) { view = to; return place(); }
    const from = view, start = performance.now();
    const step = (now) => { const t = Math.min(1, (now - start) / 360), e = 1 - (1 - t) ** 3; view = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, k: from.k + (to.k - from.k) * e }; place(); if (t < 1) gliding = requestAnimationFrame(step); };
    gliding = requestAnimationFrame(step);
  }
  const limits = () => { fitK = L?.slabs.length ? goal(L.slabs, 1.2).k : 1; };
  function fit(smooth = true) { limits(); if (!L?.slabs.length) return; const g = goal(L.slabs, 1.2); if (smooth) glide(g); else { view = g; place(); } }
  const isFocused = (s) => { const g = goal([s]); return Math.abs(g.k - view.k) < 0.02 && Math.hypot(g.x - view.x, g.y - view.y) < 40; };
  function focusPlace(id) { const s = L?.by.get(id); if (s) { glide(goal([s])); onPlace?.(id); } }
  function focusSystem(id) {
    const n = nodes.get(id); if (!n) return;
    const [x, y] = P(n.at[0] + 0.6, n.at[1] + 0.6, 0.5), k = Math.max(view.k, 0.95), i = inset();
    glide({ k, x: i.l + (W - i.l - i.r) / 2 - x * k, y: i.t + (H - i.t - i.b) / 2 - y * k });
  }
  function zoom(f, cx = W / 2, cy = H / 2, smooth) {
    const k = Math.min(2.6, Math.max(fitK * 0.7, view.k * f)), r = k / view.k, to = { k, x: cx - (cx - view.x) * r, y: cy - (cy - view.y) * r };
    if (smooth) glide(to); else { view = to; place(); }
  }
  const local = (e) => { const b = el.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const ground = (px, py) => { if (flat) return [(px - view.x) / view.k / S, (py - view.y) / view.k / S]; const a = (px - view.x) / view.k / CX, b = (py - view.y) / view.k / CY; return [(a + b) / 2, (b - a) / 2]; };
  root.addEventListener('wheel', (e) => { e.preventDefault(); cancelAnimationFrame(gliding); zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * (e.ctrlKey ? 0.012 : 0.0028)), ...local(e)); }, { passive: false });

  const fingers = new Map(); let pinch = 0, held = null;
  el.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    cancelAnimationFrame(gliding); fingers.set(e.pointerId, e); if (fingers.size === 1) moved = false; pinch = 0;
    held = null;
    if (arrange && fingers.size === 1) {
      const nd = e.target.closest('.node'), sl = e.target.closest('.slab'), at = ground(...local(e));
      if (nd) { const n = nodes.get(Number(nd.dataset.id)); held = { n, dx: at[0] - n.at[0], dy: at[1] - n.at[1], g: n.g }; }
      else if (sl) { const s = L.by.get(Number(sl.dataset.place)); held = { s, dx: at[0] - s.x, dy: at[1] - s.y, g: sl }; }
    }
  });
  const move = (e) => {
    const was = fingers.get(e.pointerId); if (!was) return;
    if (fingers.size === 2) {
      fingers.set(e.pointerId, e); moved = true; held = null;
      const [a, b] = [...fingers.values()], gap = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (pinch && gap) zoom(gap / pinch, ...local({ clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 }));
      pinch = gap; return;
    }
    const dx = e.clientX - was.clientX, dy = e.clientY - was.clientY;
    if (!moved && Math.hypot(dx, dy) < 5) return;
    moved = true; el.classList.add('drag');
    if (held) {
      const at = ground(...local(e)), x = at[0] - held.dx, y = at[1] - held.dy, o = held.n ? held.n.at : [held.s.x, held.s.y], [px, py] = P(x - o[0], y - o[1]);
      const all = held.s ? [held.g, ...[...nodes.values()].filter((n) => n.s.place_id === held.s.place.id).map((n) => n.g), ...[...crowds.values()].filter((c) => c.g.place_id === held.s.place.id).map((c) => c.e)] : [held.g];
      all.forEach((g) => g.setAttribute('transform', `translate(${px} ${py})`)); held.x = x; held.y = y;
      if (!gWire.classList.contains('away')) { gWire.classList.add('away'); gCable.classList.add('away'); }
      return;
    }
    view = { ...view, x: view.x + dx, y: view.y + dy }; fingers.set(e.pointerId, e); place();
  };
  const lift = (e) => {
    if (!fingers.delete(e.pointerId)) return;
    pinch = 0; el.classList.remove('drag');
    if (held && moved && held.x != null) {
      const { n, s, x, y } = held; held = null;
      if (n) {
        const c = cellAt(L, x + BLOCK / 2, y + BLOCK / 2);
        if (c) onMoveSystem(n.s.id, c.slab.place.id, c.col, c.row, [...c.slab.spot].find(([id, [a, b]]) => id !== n.s.id && a === c.col && b === c.row)?.[0] ?? null); else setDoc(ix, true);
      } else {
        const at = { x: Math.round(x * 2) / 2, y: Math.round(y * 2) / 2, w: s.w, d: s.d };
        const clash = L.slabs.find((q) => q !== s && at.x < q.x + q.w + 0.6 && q.x < at.x + at.w + 0.6 && at.y < q.y + q.d + 0.6 && q.y < at.y + at.d + 0.6);
        if (clash) { setDoc(ix, true); onMovePlace(null, clash.place.name); } else onMovePlace(s.place.id, at.x, at.y, L.slabs.map((q) => ({ id: q.place.id, x: q === s ? at.x : q.x, y: q === s ? at.y : q.y })));
      }
    }
    held = null;
  };
  addEventListener('pointermove', move); addEventListener('pointerup', lift); addEventListener('pointercancel', lift);
  el.addEventListener('click', (e) => {
    if (moved) return;
    const nd = e.target.closest('.node');
    if (nd) return onSelect(Number(nd.dataset.id));
    if (!e.target.closest('.slab')) onClear();
  });
  const watch = new ResizeObserver(() => {
    const b = root.getBoundingClientRect(); if (!b.width || !b.height) return;
    const wide = Math.abs(b.width - W) > 1 || Math.abs(b.height - H) > 1, first = W === 1, atFit = Math.abs(view.k - fitK) < 0.01;
    W = b.width; H = b.height;
    if (L && wide) { if (first || atFit) fit(false); else { limits(); place(); } }
  });
  watch.observe(root);
  { const b = root.getBoundingClientRect(); if (b.width) { W = b.width; H = b.height; } }
  readColors(); document.fonts?.ready.then(() => { widths.clear(); draw(); });
  document.fonts?.load(`600 12px Poppins`).then(() => { widths.clear(); draw(); });

  return {
    setDoc, paint, fit, focusPlace, focusSystem, zoomBy: (f) => zoom(f, W / 2, H / 2, true),
    theme: () => { readColors(); draw(); },
    setArrange(on) { arrange = on; el.classList.toggle('arrange', on); },
    setFlat(v) { flat = v; el.classList.toggle('flat', v); if (ix) { setDoc(ix, false, look); fit(false); } },
    layout: () => L, scale: () => view.k,
    destroy() { watch.disconnect(); removeEventListener('pointermove', move); removeEventListener('pointerup', lift); removeEventListener('pointercancel', lift); cancelAnimationFrame(gliding); cancelAnimationFrame(growing); root.replaceChildren(); },
  };
}
