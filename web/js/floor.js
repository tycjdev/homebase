// One floor of a building, drawn to scale. Walls are cut low so nothing hides behind them.
// Seen at an angle for looking, or straight from above for drawing. Measures are metres.
import { svg } from './dom.js';
import { apart, bearing, isRound, pose, sight, toward, wallPieces } from './sight.js';

const U = 40, C = Math.cos(Math.PI / 6), calm = matchMedia('(prefers-reduced-motion: reduce)');
const FONT = 'Poppins, system-ui, sans-serif';
export const SIZE = { desk: [1.6, 0.8], printer: [0.7, 0.6], wifi: [0.5, 0.5], camera: [0.4, 0.4], screen: [1.7, 0.14], table: [2.8, 1.2], rack: [0.8, 1], plant: [0.5, 0.5], other: [0.7, 0.7] };
const WALL = 0.14, TALL = 1.5, LOW = 0.55, GLASS = 0.95;
const half = (n) => Math.round(n * 2) / 2;
// Where a point beside the middle ends up after quarter turns. Turn 0 means the person sits on the south side.
export const spin = (x, y, t) => [[x, y], [-y, x], [-x, -y], [y, -x]][t & 3];

export function createFloor(root, on) {
  const el = svg('svg', { class: 'map plan', role: 'group', 'aria-label': 'Floor plan. Use Tab to move between desks and Enter to open one.' }, root);
  const canvas = document.createElement('canvas'); canvas.className = 'labels'; canvas.setAttribute('aria-hidden', 'true'); root.append(canvas);
  const ctx = canvas.getContext('2d'), world = svg('g', {}, el);
  let F = null, flat = false, view = { x: 0, y: 0, k: 1 }, fitK = 1, W = 1, H = 1, look = {}, nodes = new Map(), rooms = new Map(), hover = null, colors = {};
  let edit = false, tool = null, ghost = [], at = null, gFloor, gView, gWire, gThings, gTop, box = null;

  const P = (x, y, z = 0) => (flat ? [x * U * 1.25, y * U * 1.25] : [(x - y) * C * U, ((x + y) / 2 - z * 0.92) * U]);
  const poly = (...pts) => 'M' + pts.map((p) => P(...p).map((n) => n.toFixed(1)).join(' ')).join('L') + 'Z';
  const line = (...pts) => 'M' + pts.map((p) => P(...p).map((n) => n.toFixed(1)).join(' ')).join('L');
  const rect = (x, y, w, d, z = 0) => poly([x, y, z], [x + w, y, z], [x + w, y + d, z], [x, y + d, z]);

  // A box standing at x,y (its corner). Only the three sides we can see.
  function cube(g, x, y, w, d, z, h, c = '') {
    if (!flat) {
      svg('path', { class: `l ${c}`, d: poly([x, y + d, z], [x + w, y + d, z], [x + w, y + d, z + h], [x, y + d, z + h]) }, g);
      svg('path', { class: `r ${c}`, d: poly([x + w, y, z], [x + w, y + d, z], [x + w, y + d, z + h], [x + w, y, z + h]) }, g);
    }
    return svg('path', { class: `t ${c}`, d: rect(x, y, w, d, z + h) }, g);
  }

  // ---- the shell of the building
  function shell() {
    const { w, d } = F, T = 0.35, g = svg('g', { class: 'slab' }, gFloor);
    if (!flat) {
      svg('path', { class: 'l', d: poly([0, d, 0], [w, d, 0], [w, d, -T], [0, d, -T]) }, g);
      svg('path', { class: 'r', d: poly([w, 0, 0], [w, d, 0], [w, d, -T], [w, 0, -T]) }, g);
    }
    svg('path', { class: 't', d: rect(0, 0, w, d) }, g);
    if (edit && F.picture) {
      const m = flat ? [1.25, 0, 0, 1.25] : [C, 0.5, -C, 0.5];
      svg('image', { href: `/api/floors/${F.id}/picture?v=${F.picture}`, width: w * U, height: d * U, preserveAspectRatio: 'none', transform: `matrix(${m.join(' ')} 0 0)`, class: 'trace' }, g);
    }
    for (const r of F.rooms) {
      const e = svg('g', { class: `room ${r.kind}` }, gFloor); e.dataset.room = r.id;
      svg('path', { class: 'rf', d: rect(r.x, r.y, r.w, r.d) }, e);
      if (r.kind === 'server') {
        let t = ''; for (let i = 0.6; i < r.w; i += 0.6) t += line([r.x + i, r.y], [r.x + i, r.y + r.d]); for (let i = 0.6; i < r.d; i += 0.6) t += line([r.x, r.y + i], [r.x + r.w, r.y + i]);
        svg('path', { class: 'tiles', d: t }, e);
      }
      rooms.set(r.id, { r, e });
    }
    if (edit) { let t = ''; for (let i = 1; i < w; i++) t += line([i, 0], [i, d]); for (let i = 1; i < d; i++) t += line([0, i], [w, i]); svg('path', { class: 'metres', d: t }, gFloor); }
  }

  function wall({ dir, a, from, len, kind }) {
    const far = kind === 'outer' && a === 0, h = flat ? 0.1 : far ? TALL : kind === 'outer' ? 0.22 : kind === 'glass' ? GLASS : LOW, g = svg('g', { class: `wall ${kind} ${dir}` }, gThings), t = WALL / 2;
    const over = kind === 'glass' ? 0 : t;
    if (dir === 'h') cube(g, from - over, a - t, len + over * 2, WALL, 0, h); else cube(g, a - t, from - over, WALL, len + over * 2, 0, h);
    if (far && !flat && len === 1 && Math.floor(from) % 4 !== 3) {
      const z0 = 0.55, z1 = 1.25, e = a + t;
      svg('path', { class: 'window', d: dir === 'h' ? poly([from, e, z0], [from + 1, e, z0], [from + 1, e, z1], [from, e, z1]) : poly([e, from, z0], [e, from + 1, z0], [e, from + 1, z1], [e, from, z1]) }, g);
    }
  }

  // ---- things
  function draw1(i, g) {
    const { x, y, turn: t = 0, kind } = i;
    const part = (lx, ly, w, d, z, h, c) => { const [ox, oy] = spin(lx, ly, t), [pw, pd] = t & 1 ? [d, w] : [w, d]; return { k: ox + oy + z * 0.02, f: () => cube(g, x + ox - pw / 2, y + oy - pd / 2, pw, pd, z, h, c) }; };
    // the glowing side of a screen, when it faces us
    const face = (lx, ly, w, z, h, c) => { const [ox, oy] = spin(lx, ly, t), X = x + ox, Y = y + oy; return { k: ox + oy + 0.06, f: () => { if (flat || t === 1 || t === 2) return; svg('path', { class: c, d: t === 0 ? poly([X - w / 2, Y, z], [X + w / 2, Y, z], [X + w / 2, Y, z + h], [X - w / 2, Y, z + h]) : poly([X, Y - w / 2, z], [X, Y + w / 2, z], [X, Y + w / 2, z + h], [X, Y - w / 2, z + h]) }, g); } }; };
    const person = (lx, ly) => { const [ox, oy] = spin(lx, ly, t); return { k: ox + oy + 0.03, f: () => pawn(g, x + ox, y + oy) }; };
    const parts = [];
    if (kind === 'desk') {
      const small = /think|book|laptop|surface|latitude|elitebook/i.test(`${i.model || ''}`);
      parts.push(part(-0.75, 0, 0.05, 0.7, 0, 0.68, 'leg'), part(0.75, 0, 0.05, 0.7, 0, 0.68, 'leg'), { ...part(0, 0, 1.6, 0.8, 0.68, 0.06, 'top'), k: 0.001 });
      if (i.device) parts.push(...(small ? [part(0, 0.05, 0.4, 0.28, 0.74, 0.02, 'kit'), part(0, -0.1, 0.4, 0.03, 0.76, 0.26, 'kit'), face(0, -0.08, 0.36, 0.78, 0.22, 'scr')] : [part(0, -0.18, 0.12, 0.1, 0.74, 0.1, 'kit'), part(0, -0.18, 0.72, 0.05, 0.84, 0.4, 'kit'), face(0, -0.15, 0.66, 0.87, 0.34, 'scr'), part(0, 0.18, 0.44, 0.14, 0.74, 0.02, 'kit')]).map((p) => ({ ...p, k: p.k + 0.01, up: 1 })));
      const who = i.person || i.taken; parts.push(part(0, 0.72, 0.44, 0.44, 0.36, 0.09, 'seat'), { ...part(0, 0.93, 0.44, 0.06, 0.45, 0.42, 'seat') }); if (who) parts.push(person(0, 0.7));
    } else if (kind === 'table') {
      parts.push(part(0, 0, 0.9, 0.3, 0, 0.66, 'leg'), { ...part(0, 0, 2.8, 1.2, 0.66, 0.07, 'top'), k: 0.001 });
      for (const a of [-0.9, 0, 0.9]) for (const b of [-0.92, 0.92]) parts.push(part(a, b, 0.42, 0.42, 0.34, 0.09, 'seat'));
    } else if (kind === 'printer') parts.push(part(0, 0, 0.68, 0.58, 0, 0.62), { ...part(0, 0, 0.6, 0.5, 0.62, 0.3, 'top'), k: 1 }, { ...part(0, 0.1, 0.4, 0.22, 0.92, 0.03, 'paper'), k: 2 });
    else if (kind === 'screen') parts.push(part(0, 0, 1.7, 0.08, 0.65, 0.95, 'kit'), face(0, 0.045, 1.6, 0.7, 0.85, 'scr tv'));
    else if (kind === 'rack') {
      parts.push(part(0, 0, 0.8, 1, 0, Math.min(2.05, 0.35 + (i.units || 42) * 0.041), 'case'));
      const top = Math.min(2.05, 0.35 + (i.units || 42) * 0.041), z = (u) => 0.1 + ((u - 1) / (i.units || 42)) * (top - 0.18);
      for (const s of i.slots || []) parts.push({ ...face(0, 0.505, 0.68, z(s.u), Math.max(0.03, z(s.u + s.h) - z(s.u) - 0.008), `slot${s.system_id ? ' live' : ''}`), k: 5 });
    } else if (kind === 'plant') parts.push(part(0, 0, 0.34, 0.34, 0, 0.32, 'pot'), { k: 1, f: () => { for (const [dx, dy, r] of [[-7, 4, 9], [7, 4, 9], [0, -6, 11]]) { const [px, py] = P(x, y, 0.62); svg('circle', { class: 'leaf', cx: px + dx, cy: py + dy, r }, g); } } });
    else if (kind === 'wifi' || kind === 'camera') parts.push({ k: 1, f: () => {
      const [a, b] = P(x, y, 2), [c, d] = P(x, y); svg('path', { class: 'pole', d: `M${a} ${b}L${c} ${d}` }, g); svg('ellipse', { class: 'spot', cx: c, cy: d, rx: 5, ry: 3 }, g);
      if (kind === 'wifi') { svg('ellipse', { class: 't', cx: a, cy: b, rx: 12, ry: flat ? 12 : 7 }, g); svg('path', { class: 'waves', d: `M${a - 15} ${b - 9}Q${a} ${b - 20} ${a + 15} ${b - 9}M${a - 21} ${b - 15}Q${a} ${b - 31} ${a + 21} ${b - 15}` }, g); }
      else {
        const [dx, dy] = isRound(i) ? [0, 0] : toward(pose(i).aim), [p, q] = P(x + dx * 0.42, y + dy * 0.42, 1.95);
        if (isRound(i)) { svg('ellipse', { class: 't', cx: a, cy: b, rx: 11, ry: flat ? 11 : 7 }, g); svg('ellipse', { class: 'eye', cx: a, cy: b + (flat ? 0 : 4), rx: 6, ry: flat ? 6 : 5 }, g); }
        else { svg('path', { class: 'tube', d: `M${a} ${b}L${p} ${q}` }, g); svg('circle', { class: 'eye', cx: p, cy: q, r: 4.5 }, g); }
      }
    } });
    else parts.push(part(0, 0, 0.7, 0.7, 0, 0.6));
    // the desk top must be painted after its legs and before what stands on it
    const under = parts.filter((p) => !p.up && p.k < 0.001), mid = parts.filter((p) => !p.up && p.k >= 0.001), up = parts.filter((p) => p.up);
    under.sort((a, b) => a.k - b.k); mid.sort((a, b) => a.k - b.k); up.sort((a, b) => a.k - b.k);
    const [front, rest] = [mid.filter((p) => p.k > 0.2), mid.filter((p) => p.k <= 0.2)];
    for (const p of [...under, ...rest, ...up, ...front]) p.f();
    if (kind === 'desk' && i.device) { const [lx, ly] = P(...((o) => [x + o[0], y + o[1]])(spin(0.62, 0.22, t)), 0.74); svg('circle', { class: 'led', cx: lx, cy: ly, r: 4 }, g); }
  }
  function pawn(g, x, y) {
    const [a, b] = P(x, y, flat ? 0 : 0.45);
    svg('path', { class: 'who', d: flat ? `M${a - 9} ${b}a9 9 0 1 0 18 0a9 9 0 1 0 -18 0` : `M${a - 8} ${b + 2}Q${a - 9} ${b - 17} ${a} ${b - 18}Q${a + 9} ${b - 17} ${a + 8} ${b + 2}Q${a} ${b + 7} ${a - 8} ${b + 2}ZM${a} ${b - 31}a6.6 6.6 0 1 0 .1 0Z` }, g);
  }
  const foot = (i, m = 0.12) => { let [w, d] = SIZE[i.kind]; if (i.turn & 1) [w, d] = [d, w]; return [i.x - w / 2 - m, i.y - d / 2 - m, w + m * 2, d + m * 2]; };
  function thing(i) {
    const quiet = ['plant', 'table'].includes(i.kind), g = svg('g', { class: 'node', ...(quiet && !edit ? {} : { tabindex: 0, role: 'button' }) }, gThings);
    g.dataset.id = i.id; svg('path', { class: 'ring', d: rect(...foot(i)) }, g); if (quiet) g.dataset.quiet = 1;
    draw1(i, g); nodes.set(i.id, { i, g });
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); on.select(i.id, e.shiftKey, true); } });
  }

  function setFloor(f, keep, next = look) {
    F = f; world.replaceChildren(); nodes = new Map(); rooms = new Map(); hover = null; el.classList.toggle('flat', flat); el.classList.toggle('edit', edit);
    gFloor = svg('g', {}, world); gView = svg('g', { class: 'views' }, world); gWire = svg('g', {}, world); gThings = svg('g', {}, world); gTop = svg('g', { class: 'over' }, world);
    shell();
    const all = [...wallPieces(F).map((w) => ({ w, k: w.dir === 'h' ? w.a + w.from + w.len / 2 : w.a + w.from + w.len / 2 })), ...f.items.map((i) => ({ i, k: i.x + i.y + (i.kind === 'wifi' || i.kind === 'camera' ? 0.4 : 0) }))];
    all.sort((a, b) => a.k - b.k); for (const o of all) o.w ? wall(o.w) : thing(o.i);
    limits(); if (keep) place(); else fit(false);
    paint(next); ghosts();
  }

  // look.of(item) gives {cls, color, on, sub, tone, dim}; look.wires is [[item, hub {x,y}, color, off]]
  function paint(next) {
    look = next; const chosen = next.chosen || new Set();
    for (const [id, n] of nodes) {
      const v = n.v = next.of?.(n.i) || {};
      n.g.setAttribute('class', `node ${n.i.kind} ${v.cls || ''}${v.color ? ' team' : ''}${chosen.has(id) ? ' sel' : ''}${v.dim ? ' dim' : ''}${v.on === true ? ' lit' : v.on === false ? ' unlit' : ''}`);
      if (v.color) n.g.style.setProperty('--c', v.color); else n.g.style.removeProperty('--c');
      if (n.g.hasAttribute('role')) n.g.setAttribute('aria-label', [v.name || n.i.label, v.sub || v.say].filter(Boolean).join(', '));
    }
    for (const [id, r] of rooms) r.e.setAttribute('class', `room ${r.r.kind}${next.room === id ? ' sel' : ''}`);
    views(next);
    gWire.replaceChildren();
    for (const [i, hub, color, off] of next.wires || []) {
      const d = line([i.x, i.y], [i.x, hub.y + 0.8], [hub.x, hub.y + 0.8], [hub.x, hub.y]), g = svg('g', { class: `link on${off ? ' off' : ''}`, style: color ? `--c:${color}` : '' }, gWire);
      svg('path', { class: 'wire', d }, g); if (!off && next.wires.length < 80) svg('path', { class: 'flow', d }, g);
    }
    handles(); draw();
  }

  // What the cameras see, as light on the floor. With `dark`, everything no camera sees goes dim.
  function beam(i, parent, cls, id) {
    const v = sight(F, i), { reach } = pose(i), m = flat ? [U * 1.25, 0, 0, U * 1.25] : [C * U, U / 2, -C * U, U / 2];
    const g = svg('radialGradient', { id, gradientUnits: 'userSpaceOnUse', cx: v.from[0], cy: v.from[1], r: reach, gradientTransform: `matrix(${m.join(' ')} 0 0)` }, parent);
    svg('stop', { offset: 0, class: 'near' }, g); svg('stop', { offset: 1, class: 'farend' }, g);
    svg('path', { class: `beam ${cls}`, d: poly(...v.pts), style: `fill:url(#${id})` }, parent);
  }
  function views({ views: list = [], dark }) {
    gView.replaceChildren(); if (!list.length && !dark) return;
    if (dark) {
      const m = svg('mask', { id: 'unseen' }, gView); svg('path', { d: rect(-1, -1, F.w + 2, F.d + 2), fill: '#fff' }, m); for (const { i } of list) svg('path', { d: poly(...sight(F, i).pts), fill: '#000' }, m);
      svg('path', { class: 'blind', d: rect(0, 0, F.w, F.d), mask: 'url(#unseen)' }, gView);
    }
    for (const { i, on: lit } of list) beam(i, gView, lit ? 'on' : '', `beam${i.id}`);
  }

  // ---- words on top, at a size people can read at any zoom
  const widths = new Map(), width = (t, f) => { const k = f + t; if (!widths.has(k)) { ctx.font = f; widths.set(k, ctx.measureText(t).width); } return widths.get(k); };
  function readColors() { const c = getComputedStyle(root), g = (v) => c.getPropertyValue(v).trim(); colors = { bg: g('--lab'), line: g('--line'), ink: g('--ink'), ink2: g('--ink2'), red: g('--red'), redBg: g('--red-bg'), amb: g('--amb'), ambBg: g('--amb-bg'), acc: g('--accent'), panel: g('--panel') }; }
  let queued = 0;
  const draw = () => { if (document.hidden) return labels(); if (!queued) queued = requestAnimationFrame(() => { queued = 0; labels(); }); };
  function pill(r, tone) {
    ctx.fillStyle = tone === 'down' ? colors.redBg : tone === 'warn' ? colors.ambBg : tone === 'room' ? colors.panel : colors.bg; ctx.strokeStyle = tone === 'down' ? colors.red : tone === 'warn' ? colors.amb : tone === 'sel' ? colors.acc : colors.line; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(Math.round(r.x) + 0.5, Math.round(r.y) + 0.5, Math.round(r.w), Math.round(r.h), 6); ctx.fill(); ctx.stroke();
  }
  function labels() {
    if (!F) return;
    const dpr = Math.min(3, devicePixelRatio || 1), k = view.k, to = (x, y, z) => { const [a, b] = P(x, y, z); return [a * k + view.x, b * k + view.y]; };
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H); ctx.textAlign = 'center';
    el.classList.toggle('far', k < 0.34);
    const F1 = `600 12px ${FONT}`, F2 = `500 11.5px ${FONT}`, F3 = `600 13px ${FONT}`, used = [], hit = (r, g = 2) => used.some((q) => r.x < q.x + q.w + g && q.x < r.x + r.w + g && r.y < q.y + q.h + g && q.y < r.y + r.h + g);
    const write = (r, name, f, sub, tone) => { used.push(r); pill(r, tone); ctx.fillStyle = colors.ink; ctx.font = f; ctx.fillText(name, r.x + r.w / 2, r.y + 16); if (sub) { ctx.fillStyle = tone === 'down' ? colors.red : tone === 'warn' ? colors.amb : colors.ink2; ctx.font = F2; ctx.fillText(sub, r.x + r.w / 2, r.y + 31); } };
    const list = [];
    for (const [id, n] of nodes) {
      const v = n.v || {}, sel = look.chosen?.has(id) && look.chosen.size < 9, rank = id === hover ? 0 : sel ? 1 : v.tone ? 2 : v.dim ? 9 : 4;
      if (rank === 9 || (n.g.dataset.quiet && (rank > 1 || !edit)) || (rank === 2 && k < 0.6) || (rank > 2 && k < 0.95)) continue;
      const z = { desk: 1.25, rack: 2.1, wifi: 2.25, camera: 2.2, screen: 1.7, printer: 1, other: 0.7, table: 0.8, plant: 0.9 }[n.i.kind], [cx, cy] = to(n.i.x, n.i.y, z);
      if (cx < -60 || cx > W + 60 || cy < 0 || cy > H + 40) continue;
      list.push({ n, v, rank, cx, cy });
    }
    list.sort((a, b) => a.rank - b.rank || b.cy - a.cy);
    const say = ({ n, v, rank, cx, cy }) => {
      const name = v.name || n.i.label, sub = rank < 3 || k > 1.25 ? v.sub || '' : '', w = Math.max(width(name, F1), sub ? width(sub, F2) : 0) + 16, h = sub ? 37 : 22, r = { x: Math.max(4, Math.min(W - w - 4, cx - w / 2)), y: cy - h - 2, w, h };
      let ok = !hit(r); for (let j = 1; !ok && j < (rank < 3 ? 12 : 4); j++) { r.y -= 9; ok = !hit(r); }
      if (ok || rank < 2) write(r, name, F1, sub, v.tone || (rank === 1 ? 'sel' : ''));
    };
    list.filter((o) => o.rank < 2).forEach(say);
    for (const { r } of rooms.values()) {
      const info = look.roomSub?.(r), sub = k < 0.95 || edit ? info?.text : '', w = Math.max(width(r.name, F3), sub ? width(sub, F2) : 0) + 20, h = sub ? 38 : 23, [cx, cy] = flat ? to(r.x + r.w / 2, r.y + Math.min(0.2, r.d / 2)) : to(r.x + r.w / 2, r.y, 1), q = { x: cx - w / 2, y: cy - h / 2, w, h };
      if (q.x > W || q.x + w < 0 || q.y > H || q.y + h < 0) continue;
      let ok = !hit(q); for (let j = 1; !ok && j < 9; j++) { q.y += (j % 2 ? 1 : -1) * j * 8; ok = !hit(q); }
      if (ok) write(q, r.name, F3, sub, info?.tone || 'room');
    }
    list.filter((o) => o.rank > 1).forEach(say);
  }

  // ---- moving around
  const place = () => { world.setAttribute('transform', `translate(${view.x.toFixed(2)} ${view.y.toFixed(2)}) scale(${view.k.toFixed(4)})`); draw(); };
  function goal(x, y, w, d, max) {
    const pts = [P(x, y, 1.5), P(x + w, y, 1), P(x, y + d, 0.5), P(x + w, y + d, -0.3)], xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), a = Math.min(...xs), c = Math.max(...xs), b = Math.min(...ys), e = Math.max(...ys), T = 64, B = 60, S = 26, L = edit ? 200 : S;
    const k = Math.min(max, (W - S - L) / (c - a), Math.max(80, H - T - B) / (e - b)); return { k, x: L + (W - S - L) / 2 - ((a + c) / 2) * k, y: T + (H - T - B) / 2 - ((b + e) / 2) * k };
  }
  let gliding = 0;
  function glide(to) {
    cancelAnimationFrame(gliding); if (calm.matches || document.hidden) { view = to; return place(); }
    const from = view, start = performance.now(), step = (now) => { const t = Math.min(1, (now - start) / 380), e = 1 - (1 - t) ** 3; view = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, k: from.k + (to.k - from.k) * e }; place(); if (t < 1) gliding = requestAnimationFrame(step); };
    gliding = requestAnimationFrame(step);
  }
  const limits = () => { fitK = goal(0, 0, F.w, F.d, 1.6).k; };
  function fit(smooth = true) { limits(); const g = goal(0, 0, F.w, F.d, 1.6); if (smooth) glide(g); else { view = g; place(); } }
  function focusRoom(id) { const r = rooms.get(id)?.r; if (r) glide(goal(r.x, r.y, r.w, r.d, 1.7)); }
  function focusItem(id) { const n = nodes.get(id); if (!n) return; const [x, y] = P(n.i.x, n.i.y, 0.7), k = Math.max(view.k, 1.15); glide({ k, x: W / 2 - x * k, y: H / 2 - y * k }); }
  const sees = (id) => { const n = nodes.get(id); if (!n || view.k < 0.75) return false; const [x, y] = P(n.i.x, n.i.y), a = x * view.k + view.x, b = y * view.k + view.y; return a > 60 && a < W - 60 && b > 80 && b < H - 70; };
  function zoom(f, cx = W / 2, cy = H / 2, smooth) { const k = Math.min(3, Math.max(fitK * 0.6, view.k * f)), r = k / view.k, to = { k, x: cx - (cx - view.x) * r, y: cy - (cy - view.y) * r }; if (smooth) glide(to); else { view = to; place(); } }
  const local = (e) => { const b = el.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const ground = (e) => { const [px, py] = local(e), a = (px - view.x) / view.k / U, b = (py - view.y) / view.k / U; return flat ? [a / 1.25, b / 1.25] : [b + a / C / 2, b - a / C / 2]; };
  root.addEventListener('wheel', (e) => { e.preventDefault(); cancelAnimationFrame(gliding); zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * (e.ctrlKey ? 0.012 : 0.0028)), ...local(e)); }, { passive: false });

  // ---- drawing tools: tool is null (pick and move), {room: true} or {make: () => items around 0,0}
  const inside = (x, y) => [Math.max(0, Math.min(F.w, x)), Math.max(0, Math.min(F.d, y))], snap = (n, s = 0.25) => Math.round(n / s) * s;
  // Desks like to line up: when something close shares the same line, stick to it.
  function line_up(x, y, not) {
    let bx = snap(x), by = snap(y), dx = 0.18, dy = 0.18;
    for (const { i } of nodes.values()) { if (not.has(i.id) || Math.hypot(i.x - x, i.y - y) > 9) continue; if (Math.abs(i.x - x) < dx) { dx = Math.abs(i.x - x); bx = i.x; } if (Math.abs(i.y - y) < dy) { dy = Math.abs(i.y - y); by = i.y; } }
    return inside(bx, by);
  }
  function ghosts() {
    gTop?.querySelectorAll('.ghost').forEach((g) => g.remove()); ghost = [];
    if (!tool?.make || !at) return;
    const [x, y] = line_up(...at, new Set()), g = svg('g', { class: 'ghost' }, gTop);
    ghost = tool.make().map((i) => ({ ...i, x: +(i.x + x).toFixed(2), y: +(i.y + y).toFixed(2) })).sort((a, b) => a.x + a.y - b.x - b.y);
    const out = ghost.some((i) => i.x < 0 || i.y < 0 || i.x > F.w || i.y > F.d); g.classList.toggle('no', out);
    for (const i of ghost) { const n = svg('g', { class: `node ${i.kind}` }, g); if (i.kind === 'camera' && !out) beam(i, g, 'on', 'beamnew'); svg('path', { class: 'ring', d: rect(...foot(i, 0.04)) }, n); draw1(i, n); }
    if (out) ghost = [];
  }
  function handles() {
    gTop?.querySelectorAll('.grip').forEach((g) => g.remove());
    const cam = edit && !tool && look.chosen?.size === 1 && (look.views || []).find((v) => v.on)?.i;
    if (cam) {
      const p = pose(cam), spots = isRound(cam) ? [['aim', 90, p.reach]] : [['aim', p.aim, p.reach], ['wide', p.aim + p.angle / 2, p.reach * 0.75]];
      for (const [h, a, far] of spots) { const [dx, dy] = toward(a), [x, y] = P(cam.x + dx * far, cam.y + dy * far), c = svg('circle', { class: `grip ${h}`, cx: x, cy: y, r: 9 / view.k }, gTop); c.dataset.grip = h; svg('title', {}, c, h === 'aim' ? 'Drag to aim it and set how far it sees' : 'Drag to make the view wider or narrower'); }
      return;
    }
    const r = edit && !tool && rooms.get(look.room)?.r; if (!r) return;
    for (const [h, x, y] of [['nw', r.x, r.y], ['ne', r.x + r.w, r.y], ['sw', r.x, r.y + r.d], ['se', r.x + r.w, r.y + r.d]]) { const [a, b] = P(x, y), c = svg('circle', { class: 'grip', cx: a, cy: b, r: 8 / view.k }, gTop); c.dataset.grip = h; }
  }
  function outline(x, y, w, d, text) {
    if (!box) { box = svg('g', { class: 'draft' }, gTop); svg('path', {}, box); svg('text', {}, box); }
    box.firstChild.setAttribute('d', rect(x, y, w, d)); const [a, b] = P(x + w / 2, y + d / 2); box.lastChild.setAttribute('x', a); box.lastChild.setAttribute('y', b); box.lastChild.setAttribute('font-size', 15 / view.k); box.lastChild.textContent = text;
  }
  const measure = (w, d) => `${+w.toFixed(1)} × ${+d.toFixed(1)} m`;

  let down = null, held = null, moved = false;
  el.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    cancelAnimationFrame(gliding); down = e; moved = false; held = null;
    if (!edit) return;
    const start = ground(e), grip = e.target.dataset?.grip, nd = e.target.closest?.('.node'), rm = e.target.closest?.('.room');
    if (tool?.room) held = { room: inside(...start.map(half)) };
    else if (tool) held = null;
    else if (grip === 'aim' || grip === 'wide') held = { cam: look.views.find((v) => v.on).i, grip };
    else if (grip) { const r = rooms.get(look.room).r; held = { size: r, grip }; }
    else if (nd) { const id = Number(nd.dataset.id); held = { ids: look.chosen?.has(id) ? [...look.chosen] : [id], lead: nodes.get(id).i, start, fresh: !look.chosen?.has(id) }; }
    else if (e.shiftKey) held = { marquee: start };
    else if (rm && look.room === Number(rm.dataset.room)) { const r = rooms.get(look.room).r; held = { shift: r, start, ids: F.items.filter((i) => i.x >= r.x && i.x <= r.x + r.w && i.y >= r.y && i.y <= r.y + r.d).map((i) => i.id) }; }
  });
  function slide(ids, dx, dy) { const [a, b] = P(dx, dy); for (const id of ids) nodes.get(id)?.g.setAttribute('transform', `translate(${a} ${b})`); }
  const sized = (r, grip, [x, y]) => { let x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.d; [x, y] = inside(half(x), half(y)); if (grip.includes('w')) x0 = Math.min(x, x1 - 1); else x1 = Math.max(x, x0 + 1); if (grip.includes('n')) y0 = Math.min(y, y1 - 1); else y1 = Math.max(y, y0 + 1); return { x: x0, y: y0, w: x1 - x0, d: y1 - y0 }; };
  const between = ([a, b], [c, d]) => ({ x: Math.min(a, c), y: Math.min(b, d), w: Math.abs(a - c), d: Math.abs(b - d) });
  const move = (e) => {
    if (tool?.make && el.contains(e.target)) { at = ground(e); if (!down) return ghosts(); ghosts(); }
    if (!down) {
      const id = Number(e.target.closest?.('.plan .node')?.dataset.id) || null; if (id !== hover && root.contains(e.target)) { hover = id; draw(); }
      return;
    }
    const dx = e.clientX - down.clientX, dy = e.clientY - down.clientY;
    if (!moved && Math.hypot(dx, dy) < 5) return;
    moved = true;
    if (!held) { if (hover) hover = null; el.classList.add('drag'); view = { ...view, x: view.x + dx, y: view.y + dy }; down = e; return place(); }
    const p = ground(e);
    if (held.room) { held.now = between(held.room, inside(...p.map(half))); outline(held.now.x, held.now.y, held.now.w, held.now.d, measure(held.now.w, held.now.d)); }
    else if (held.cam) {
      const c = held.cam, was = pose(c), dx = p[0] - c.x, dy = p[1] - c.y, a = Math.round(bearing(dx, dy) / 5) * 5 % 360, far = Math.max(1, Math.min(60, half(Math.hypot(dx, dy))));
      held.now = held.grip === 'wide' ? { angle: Math.max(10, Math.min(180, Math.round(apart(a, was.aim) / 2.5) * 5)) } : isRound(c) ? { reach: far } : { aim: a, reach: far };
      on.pose(c.id, held.now);
    }
    else if (held.marquee) { held.now = between(held.marquee, p); outline(held.now.x, held.now.y, held.now.w, held.now.d, ''); }
    else if (held.size) { held.now = sized(held.size, held.grip, p); outline(held.now.x, held.now.y, held.now.w, held.now.d, measure(held.now.w, held.now.d)); }
    else if (held.shift) {
      const r = held.shift, x = Math.max(0, Math.min(F.w - r.w, half(r.x + p[0] - held.start[0]))), y = Math.max(0, Math.min(F.d - r.d, half(r.y + p[1] - held.start[1])));
      held.by = [x - r.x, y - r.y]; slide(held.ids, ...held.by); outline(x, y, r.w, r.d, '');
    } else {
      const [x, y] = e.altKey ? inside(held.lead.x + p[0] - held.start[0], held.lead.y + p[1] - held.start[1]) : line_up(held.lead.x + p[0] - held.start[0], held.lead.y + p[1] - held.start[1], new Set(held.ids));
      held.by = [x - held.lead.x, y - held.lead.y]; slide(held.ids, ...held.by);
    }
  };
  const drop = () => { box?.remove(); box = null; };
  const lift = (e) => {
    if (!down) return; down = null; el.classList.remove('drag'); const h = held; held = null; drop();
    if (!h || !moved || e.type === 'pointercancel') { if (h && moved) setFloor(F, true); return; }
    if (h.room) { if (h.now?.w >= 1 && h.now.d >= 1) on.drawRoom(h.now); }
    else if (h.cam) on.posed(h.cam.id, h.now);
    else if (h.marquee) on.choose(F.items.filter((i) => i.x >= h.now.x && i.x <= h.now.x + h.now.w && i.y >= h.now.y && i.y <= h.now.y + h.now.d).map((i) => i.id));
    else if (h.size) on.sizeRoom(h.size, h.now);
    else if (h.by && (h.by[0] || h.by[1])) h.shift ? on.moveRoom(h.shift, h.by, h.ids) : on.moveItems(h.ids, h.by);
    else slide(h.ids || [], 0, 0);
  };
  addEventListener('pointermove', move); addEventListener('pointerup', lift); addEventListener('pointercancel', lift);
  el.addEventListener('pointerleave', () => { at = null; ghosts(); if (hover) { hover = null; draw(); } });
  el.addEventListener('click', (e) => {
    if (moved) return;
    if (tool?.make) { if (ghost.length) on.put(ghost.map((i) => ({ ...i }))); else on.no?.(); return; }
    if (tool) return;
    const nd = e.target.closest('.node'), rm = e.target.closest('.room');
    if (nd && (edit || !nd.dataset.quiet)) return on.select(Number(nd.dataset.id), e.shiftKey || e.ctrlKey || e.metaKey);
    if (rm) return on.room(Number(rm.dataset.room));
    on.clear();
  });
  el.addEventListener('dblclick', (e) => { const nd = e.target.closest('.node'); if (nd && !tool) on.open?.(Number(nd.dataset.id)); });

  const watch = new ResizeObserver(() => { const b = root.getBoundingClientRect(); if (!b.width || !b.height) return; const first = W === 1, was = Math.abs(view.k - fitK) < 0.01; W = b.width; H = b.height; if (F) { if (first || was) fit(false); else { limits(); place(); } } });
  watch.observe(root); { const b = root.getBoundingClientRect(); if (b.width) { W = b.width; H = b.height; } }
  readColors(); document.fonts?.ready.then(() => { widths.clear(); draw(); });
  return {
    setFloor, paint, fit, focusRoom, focusItem, sees, zoomBy: (f) => zoom(f, W / 2, H / 2, true), theme: () => { readColors(); draw(); },
    setEdit(v) { edit = v; tool = null; if (F) setFloor(F, false); },
    setTool(t) { tool = t; el.classList.toggle('placing', Boolean(t)); ghosts(); handles(); },
    setFlat(v) { if (flat === v) return; flat = v; if (F) setFloor(F, false); }, flat: () => flat, ghost: ghosts,
    destroy() { watch.disconnect(); removeEventListener('pointermove', move); removeEventListener('pointerup', lift); removeEventListener('pointercancel', lift); cancelAnimationFrame(gliding); root.replaceChildren(); },
  };
}
