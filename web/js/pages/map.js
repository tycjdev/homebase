// The main screen.
import { get, put } from '../api.js';
import { daysLeft, h, icon, listed, money, plural, size, toast, when } from '../dom.js';
import { overviewPanel, placePanel, systemPanel } from '../details.js';
import { placeForm, systemForm, useForm } from '../forms.js';
import { createMap } from '../map.js';
import { downstream, evaluate, spread, totalCost, upstream } from '../model.js';
import { cutOff } from '../office.js';
import { S, canEdit, refresh, stale } from '../state.js';
import { confirm, dot, flatSwitch, menu } from '../ui.js';
import { TAG, headline, useState } from '../words.js';

const LENSES = [['health', 'Health'], ['cost', 'Cost'], ['ip', 'IP address'], ['size', 'Cores and RAM'], ['support', 'Support']];
const RANGES = [[1, '24 hours'], [7, '7 days'], [30, '30 days']];

export function open(root, rest, params) {
  let sel = null, place = null, use = null, lens = 'health', practice = new Set(), arrange = false, days = 1, at = null, hist = null, ev = S.now, timer = 0, panelKey = '';
  const now = h('div.now', { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' }), side = h('aside.uses', { 'aria-label': 'What people use' }), panel = h('aside.panel', { 'aria-label': 'Details', tabIndex: -1 });
  const stage = h('div.canvas'), lensBar = h('div.lens', { role: 'group', 'aria-label': 'What the map shows' }), key = h('div.key'), strip = h('div.strip', { hidden: true }), time = h('footer.time');
  const addMenu = canEdit() && menu(h('button.go', { type: 'button' }, icon('plus'), 'Add'), () => [
    { label: 'A system', fn: () => systemForm(null, { place_id: place ?? undefined, then: (r) => { location.hash = `#/map/${r.id}`; } }) }, { label: 'A place', fn: () => placeForm(null) }, { label: 'Something people use', fn: () => useForm(null) }, { label: 'Many, from a spreadsheet', href: '#/import' }]);
  const move = canEdit() && h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => { arrange = !arrange; if (arrange && at != null) goNow(); map.setArrange(arrange); draw(); } }, icon('move'), 'Arrange');
  const tools = h('div.tools', {}, h('button.icon', { type: 'button', 'aria-label': 'Zoom in', onclick: () => map.zoomBy(1.35) }, icon('plus')), h('button.icon', { type: 'button', 'aria-label': 'Zoom out', onclick: () => map.zoomBy(1 / 1.35) }, icon('minus')), h('button', { type: 'button', onclick: () => map.fit() }, 'Show all'), move);
  const dims = flatSwitch((v) => { dims.keep(v); map.setFlat(v); draw(); });
  root.append(h('div.headline', {}, now, addMenu), side, h('section.stage', { 'aria-label': 'Map' }, stage, lensBar, dims, key, strip, tools), panel, time);

  stage.addEventListener('dblclick', (e) => { const id = Number(e.target.closest?.('.slab')?.dataset.place), f = S.office.floors.find((x) => x.place_id === id); if (f && !arrange) location.hash = `#/floor/${f.id}`; });
  const map = createMap(stage, {
    onSelect: (id, keyboard) => { if (sel === id) { if (keyboard) panel.focus(); return; } location.hash = `#/map/${id}`; if (keyboard) setTimeout(() => panel.focus(), 60); },
    onClear: () => { if (sel != null || place != null || use != null) location.hash = '#/map'; },
    onPlace: (id) => { if (sel == null || S.ix.systems.get(sel)?.place_id !== id) location.hash = `#/map/place/${id}`; },
    onMoveSystem: moveSystem, onMovePlace: movePlace,
  });

  async function moveSystem(id, place_id, col, row, swap) {
    const L = map.layout(), spot = L.by.get(place_id).spot, others = {};
    for (const [k, v] of spot) if (k !== id) others[k] = v;
    const from = S.ix.systems.get(id);
    if (swap != null) { if (from.place_id === place_id) others[swap] = spot.get(id); else { const r = L.by.get(place_id).rows; others[swap] = [col, r]; } }
    try { await put(`/systems/${id}/spot`, { place_id, col, row, others }); await refresh(); if (from.place_id !== place_id) toast(`Moved to ${S.ix.places.get(place_id)?.name}`); } catch (e) { toast(e.message, true); map.setDoc(S.ix, true); }
  }
  async function movePlace(id, x, y, all) {
    if (id == null) return toast(`That would stand on top of ${x}.`, true);
    try { await put('/layout', { places: all }); await refresh(); } catch (e) { toast(e.message, true); map.setDoc(S.ix, true); }
  }

  // ---- looking back in time
  const hasPast = () => at != null;
  function think() {
    if (hasPast()) {
      const states = new Map(), gap = hist.gaps.some((g) => new Date(g.started_at) <= at && (!g.ended_at || new Date(g.ended_at) > at)) || (hist.first && at < new Date(hist.first));
      for (const [id, s] of Object.entries(S.status.systems)) states.set(Number(id), { ...s, state: s.state === 'none' ? 'none' : 'up', reason: null, since: null, ms: null });
      for (const i of [...hist.incidents].reverse()) if (new Date(i.started_at) <= at && (!i.ended_at || new Date(i.ended_at) > at) && S.ix.systems.has(i.system_id)) {
        const old = states.get(i.system_id); if (old?.state === 'down') continue;
        states.set(i.system_id, { checks: 1, ...old, state: i.state, reason: i.reason, since: i.started_at, strong: i.state === 'warn' && old?.strong });
      }
      ev = evaluate(S.ix, states, practice, gap); ev.gap = gap;
    } else if (practice.size) ev = evaluate(S.ix, new Map(Object.entries(S.status.systems).map(([id, s]) => [Number(id), s])), practice, stale());
    else ev = S.now;
  }
  const goNow = () => { at = null; think(); draw(); };
  async function loadHistory() { try { hist = await get(`/history?days=${days}`); drawTime(); if (hasPast()) { think(); draw(); } } catch { /* the next refresh tries again */ } }

  // ---- painting
  function look() {
    const { ix } = S, { doc } = ix;
    let lit = null;
    if (sel != null) lit = new Set([...upstream(ix, [sel]), ...downstream(ix, sel)]);
    else if (use != null) { const u = doc.uses.find((x) => x.id === use); lit = upstream(ix, [...u.needs, ...u.groups.flatMap((g) => g.path)]); }
    const litPlaces = new Set(), badPlaces = new Set();
    for (const n of doc.needs) {
      const a = ix.systems.get(n.system_id).place_id, b = ix.systems.get(n.needs_id).place_id; if (a === b) continue;
      if (lit?.has(n.system_id) && lit.has(n.needs_id)) litPlaces.add(`${a}:${b}`);
      if (lens === 'health' && ev.cause.has(n.needs_id)) badPlaces.add(`${a}:${b}`);
    }
    const most = Math.max(1, ...doc.systems.map((s) => Number(s.monthly_cost) || 0)), cores = Math.max(1, ...doc.systems.map((s) => s.cores || 0));
    const show = {
      health: (s) => { const st = ev.of.get(s.id).state; return { cls: { practice: 'down', down: 'down', stopped: 'hit', warn: 'hit', unsure: 'grey', none: 'none' }[st] || '', tone: { practice: 'down', down: 'down', stopped: 'warn', warn: 'warn' }[st], sub: ['ok', 'none'].includes(st) ? '' : TAG[st], say: TAG[st] }; },
      cost: (s) => ({ cls: s.monthly_cost ? 'blue' : 'grey', height: s.monthly_cost ? 0.2 + 2.2 * Math.sqrt(s.monthly_cost / most) : 0.14, sub: s.monthly_cost == null ? 'Not filled in' : s.monthly_cost ? money(s.monthly_cost) : 'Free' }),
      ip: (s) => ({ cls: s.ip ? 'blue' : 'grey', sub: s.ip || 'Not filled in' }),
      size: (s) => ({ cls: s.cores || s.ram_gb ? 'blue' : 'grey', height: s.cores ? 0.25 + 1.7 * Math.sqrt(s.cores / cores) : 0.16, sub: s.cores || s.ram_gb ? [s.cores && plural(s.cores, 'core'), s.ram_gb && size(s.ram_gb)].filter(Boolean).join(', ') : 'Not filled in' }),
      support: (s) => { const d = s.support_until ? daysLeft(s.support_until) : null; return { cls: d == null ? 'grey' : d < 0 ? 'down' : d < 60 ? 'hit' : 'good', tone: d == null ? '' : d < 0 ? 'down' : d < 60 ? 'warn' : '', sub: d == null ? 'Not filled in' : d < 0 ? 'Ended' : d < 60 ? `${plural(d, 'day')} left` : `Until ${new Date(s.support_until + 'T12:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}` }; },
    }[lens];
    return {
      sel, lit, litPlaces, badPlaces, stopped: lens === 'health' ? ev.cause : null, crowdHit: lens === 'health' ? ev.groups : null, crowdDim: (id) => (use != null ? !doc.uses.find((u) => u.id === use).groups.some((g) => g.group_id === id) : false),
      top: 66, bottom: strip.hidden ? 62 : 118,
      of: (id) => ({ ...show(ix.systems.get(id)), dim: lit ? !lit.has(id) : place != null && ix.systems.get(id).place_id !== place }),
      placeSub: (id) => {
        const list = doc.systems.filter((s) => s.place_id === id), n = plural(list.length, 'system');
        if (lens === 'cost') return { text: `${money(list.reduce((t, s) => t + (s.monthly_cost || 0), 0))} a month` };
        if (lens !== 'health') { const v = list.map((s) => show(s)), blank = v.filter((x) => x.cls === 'grey').length, bad = v.filter((x) => x.tone).length; return bad ? { text: `${bad} to look at`, tone: 'warn' } : { text: blank ? `${blank} of ${list.length} not filled in` : n }; }
        const st = list.map((s) => ev.of.get(s.id).state), down = st.filter((x) => ['down', 'practice', 'stopped'].includes(x)).length, warn = st.filter((x) => x === 'warn').length;
        return down ? { text: `${down} of ${list.length} affected`, tone: st.some((x) => x === 'down' || x === 'practice') ? 'down' : 'warn' } : warn ? { text: `${warn} to look at`, tone: 'warn' } : { text: n };
      },
    };
  }

  let shownNow = '';
  function drawNow() {
    const [tone, a, b] = headline(S.ix, ev, { practice, lost: !hasPast() && S.lost, checker: hasPast() ? null : S.status?.checker, status: S.status, cutOff }), t = hasPast() && ev.gap && tone !== 'down' ? ['grey', "We can't tell for this moment", hist.first && at < new Date(hist.first) ? 'Nothing was being checked yet.' : "The checker wasn't running or had no connection."] : [tone, a, b];
    if (hasPast()) t[1] = t[1].replace(' is working', ' was working').replace("isn't working", "wasn't working").replace("aren't working", "weren't working").replace("isn't answering", "wasn't answering").replace("aren't answering", "weren't answering").replace(/works, (.*) needs?/, 'worked, $1 needed');
    if (hasPast()) t[2] = t[2].replace(/isn't answering/, "wasn't answering").replace(/aren't answering/, "weren't answering");
    const k = t.join('|'); if (k === shownNow) return; shownNow = k; // screen readers hear it only when it changes
    now.className = `now ${t[0]}`; now.replaceChildren(h('i', { 'aria-hidden': 'true' }), h('div', {}, h('h1', {}, t[1]), h('p', {}, t[2])));
  }
  function drawSide() {
    const { ix } = S, total = totalCost(ix.doc), by = ix.doc.places.map((p) => [p, ix.doc.systems.filter((s) => s.place_id === p.id).reduce((n, s) => n + (s.monthly_cost || 0), 0)]).filter((x) => x[1]).sort((a, b) => b[1] - a[1]), blank = ix.doc.systems.filter((s) => s.monthly_cost == null).length;
    const uses = ix.doc.uses.map((u) => ({ u, s: useState(ix, ev, u) }));
    const rank = { down: 0, warn: 1, grey: 2, ok: 2 };
    if (uses.length > 10) uses.sort((a, b) => rank[a.s.tone] - rank[b.s.tone]);
    side.replaceChildren(...[
      h('h3', {}, 'What people use'),
      ...uses.map(({ u, s }) => h('a.use', { href: use === u.id ? '#/map' : `#/map?use=${u.id}`, 'aria-current': use === u.id ? 'true' : null }, dot(s.tone), h('span', {}, h('b', {}, u.name), h('small', {}, s.say)))),
      !uses.length && h('p.muted', {}, 'Add email, payroll or your shop, and the map can say who is affected when something stops.'),
      canEdit() && h('a.manage', { href: '#/uses' }, uses.length ? 'Change these' : 'Add the first one'),
      total > 0 && h('div.spend', {}, h('h3', {}, 'Every month'), h('strong', {}, money(total)), by.slice(0, 5).map(([p, n]) => h('div.bar', {}, h('span', {}, p.name), h('span', {}, money(n)), h('i', { style: `--w:${(n / by[0][1]) * 100}%` }))), blank > 0 && h('p.muted.small', {}, `${plural(blank, 'system')} without a cost yet.`)),
    ].filter(Boolean));
  }
  function drawPanel(force) {
    const { ix } = S;
    const k = [sel, place, use, at, [...practice].join(), S.doc.revision, sel != null ? JSON.stringify(ev.of.get(sel)).replace(/"(at|ms)":[^,}]*/g, '') : [...ev.of].map(([i, s]) => i + s.state).join() + S.status?.azure.waiting].join('|');
    if (k === panelKey && !force) return; // don't rebuild under someone's cursor when nothing changed
    const sameThing = panel.dataset.for === `${sel}/${place}`, top = panel.scrollTop, had = panel.contains(document.activeElement); panelKey = k; panel.dataset.for = `${sel}/${place}`;
    const mark = `${sel}|${at}`, kids = sel != null ? systemPanel({ ix, ev, id: sel, past: hasPast(), practice, onPractice: tryOut, live: () => mark === `${sel}|${at}` }) : place != null ? placePanel({ ix, ev, id: place, onEdit: placeForm }) : overviewPanel({ ix, ev, past: hasPast(), redraw: () => drawPanel(true) });
    panel.replaceChildren(...kids.flat(9).filter(Boolean)); panel.scrollTop = sameThing ? top : 0; if (had) panel.focus({ preventScroll: true });
  }
  function drawStage() {
    const { ix } = S;
    lensBar.replaceChildren(...LENSES.map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(lens === k), onclick: () => { lens = k; draw(); } }, t)));
    const legend = { health: [['ok', 'Working'], ['down', 'Not answering'], ['warn', 'Affected or needs a look'], ['open', 'Not checked']], cost: [['blue', 'Taller means more expensive']], ip: [], size: [['blue', 'Taller means more cores']], support: [['ok', 'Covered'], ['warn', 'Under 60 days left'], ['down', 'Ended']] }[lens];
    key.replaceChildren(...legend.map(([t, s]) => h('span', {}, dot(t), s))); key.hidden = !legend.length;
    const msg = practice.size ? [h('span', {}, h('b', {}, 'Trying it out'), ` ${listed([...practice].map((i) => ix.systems.get(i)?.name), 3)} stopped. Nothing real is touched.`), h('button.small', { type: 'button', onclick: () => { practice.clear(); think(); draw(); } }, 'End')] : arrange ? [h('span', {}, h('b', {}, 'Arrange'), ' Drag a system or a whole place.'), h('button.small', { type: 'button', onclick: () => confirm('Let the map arrange itself?', 'Everything you moved by hand goes back to an automatic spot. Connections and details stay the same.', 'Arrange by itself', async () => { await put('/layout', { places: [] }); await refresh(); map.fit(); }) }, 'Arrange for me'), h('button.small.go', { type: 'button', onclick: () => move.click() }, 'Done')] : null;
    root.classList.toggle('blank', !ix.doc.systems.length && !ix.doc.places.length);
    strip.hidden = !msg; strip.className = `strip${practice.size ? ' try' : ''}`; strip.replaceChildren(...(msg || []));
    if (move) move.setAttribute('aria-pressed', String(arrange));
  }
  function drawTime() {
    const end = Date.now(), start = end - days * 864e5, pos = (d) => Math.max(0, Math.min(100, ((new Date(d) - start) / (end - start)) * 100)), v = at ?? end;
    const range = h('input', { type: 'range', min: 0, max: 2000, step: 1, value: at == null ? 2000 : Math.round(((at - start) / (end - start)) * 2000), 'aria-label': 'Look back in time', 'aria-valuetext': at == null ? 'Now' : when(v), oninput: () => {
      const n = Number(range.value); at = n >= 1995 ? null : start + (n / 2000) * (end - start); if (arrange && at != null) { arrange = false; map.setArrange(false); }
      think(); draw(true); label();
    } });
    const label = () => { big.textContent = at == null ? 'Now' : when(at); range.setAttribute('aria-valuetext', big.textContent); back.hidden = at == null; time.classList.toggle('past', at != null); };
    const big = h('b'), back = h('button.small', { type: 'button', onclick: () => { goNow(); drawTime(); } }, 'Back to now');
    const marks = !hist ? [] : [...hist.gaps.map((g) => ['gap', g.started_at, g.ended_at || end, 'Nobody was looking']), ...hist.incidents.filter((i) => !i.caused_by).map((i) => [i.state === 'down' ? 'down' : 'warn', i.started_at, i.ended_at || end, `${i.system_name}: ${i.reason || ''}`])];
    const ticks = days === 1 ? [24, 18, 12, 6].map((n) => [end - n * 36e5, new Date(end - n * 36e5).toLocaleTimeString('en-US', { hour: 'numeric' })]) : Array.from({ length: days === 7 ? 7 : 6 }, (_, i) => { const d = end - (days - (i * days) / (days === 7 ? 7 : 6)) * 864e5; return [d, new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })]; });
    const sel_ = h('select', { 'aria-label': 'How far back', onchange: () => { days = Number(sel_.value); at = null; think(); draw(); loadHistory(); } }, RANGES.map(([n, t]) => h('option', { value: n }, `Last ${t}`))); sel_.value = days;
    time.replaceChildren(h('div.clock', {}, big, sel_), h('div.track', {}, h('div.marks', { 'aria-hidden': 'true' }, marks.map(([t, a, b, title]) => h(`i.${t}`, { title, style: `left:${pos(a)}%;width:${Math.max(0, pos(b) - pos(a))}%` }))), range, h('div.hours', { 'aria-hidden': 'true' }, ticks.map(([d, t]) => h('span', { style: `left:${pos(d)}%` }, t)))), back);
    label();
  }
  function draw(fromSlider) { drawNow(); drawSide(); drawStage(); map.paint(look()); drawPanel(); if (!fromSlider) drawTime(); }
  function tryOut(id) { practice.has(id) ? practice.delete(id) : practice.add(id); if (practice.size) lens = 'health'; think(); draw(); }

  function route(r, p, first) {
    const { ix } = S, was = sel, wasPlace = place; sel = place = use = null;
    if (r[0] === 'place' && ix.places.has(Number(r[1]))) place = Number(r[1]);
    else if (r[0] && ix.systems.has(Number(r[0]))) sel = Number(r[0]);
    else if (r[0]) { history.replaceState(null, '', '#/map'); toast('That is no longer on the map.', true); }
    if (p.try) { practice = new Set(p.try.split(',').map(Number).filter((i) => ix.systems.has(i))); lens = 'health'; think(); }
    if (p.use && ix.doc.uses.some((u) => u.id === Number(p.use))) use = Number(p.use);
    draw();
    if (sel != null && sel !== was) { // bring it into view only when it's hidden or tiny
      const n = stage.querySelector(`[data-id="${sel}"]`)?.getBoundingClientRect(), b = stage.getBoundingClientRect();
      if (map.scale() < 0.55 || !n || n.left < b.left + 40 || n.right > b.right - 40 || n.top < b.top + 60 || n.bottom > b.bottom - 60) map.focusSystem(sel);
      if (!first && matchMedia('(max-width:860px)').matches) panel.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    } else if (place != null && place !== wasPlace && first) map.focusPlace(place);
  }
  think(); map.setDoc(S.ix, false, look()); map.fit(false); route(rest, params, true); loadHistory(); timer = setInterval(loadHistory, 60000);
  return {
    route: (r, p) => route(r, p),
    update(what) {
      if (sel != null && !S.ix.systems.has(sel)) { sel = null; history.replaceState(null, '', '#/map'); }
      if (place != null && !S.ix.places.has(place)) place = null;
      if (use != null && !S.ix.doc.uses.some((u) => u.id === use)) use = null;
      practice.forEach((i) => { if (!S.ix.systems.has(i)) practice.delete(i); });
      think(); if (what === 'map') map.setDoc(S.ix, true, look());
      draw(document.activeElement?.type === 'range');
    },
    theme: () => map.theme(),
    leave: () => { clearInterval(timer); map.destroy(); },
  };
}
