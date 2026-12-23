// Plan a change on a copy of the map and see what it costs and what it protects. The real map never moves.
import { del, get, patch, post } from '../api.js';
import { $, h, icon, listed, money, plural, toast, when } from '../dom.js';
import { needsForm } from '../forms.js';
import { standing } from '../layout.js';
import { createMap } from '../map.js';
import { downstream, effect, index, spread, totalCost, upstream, weakSpots } from '../model.js';
import { canEdit } from '../state.js';
import { confirm, flatSwitch, formDialog } from '../ui.js';
import { KIND, PLACE_KIND, fullName, useSay, who } from '../words.js';

export function open(root, rest) {
  let inner = null;
  const show = (r) => { inner?.leave?.(); root.replaceChildren(); root.className = r[0] ? 'planedit' : 'plans'; inner = r[0] ? editor(root, Number(r[0])) : listing(root); };
  show(rest); return { route: show, theme: () => inner?.theme?.(), leave: () => inner?.leave?.() };
}

const nameForm = (p, then) => formDialog({ title: p ? 'Rename this plan' : 'Plan a change', values: p || {}, save: p ? 'Save' : 'Start', intro: p ? null : 'You get a copy of today\'s map to change as you like. The real one stays as it is.', items: [{ name: 'name', label: 'What are you planning?', required: true, max: 120, placeholder: 'A second internet line' }, { name: 'note', label: 'Notes', type: 'textarea' }], submit: (v) => (p ? patch(`/plans/${p.id}`, { ...v, version: p.version }) : post('/plans', v)), done: then });

function listing(root) {
  let live = true;
  get('/plans').then((list) => {
    if (!live) return;
    const add = canEdit() && h('button.go', { type: 'button', onclick: () => nameForm(null, (r) => { location.hash = `#/plans/${r.id}`; }) }, icon('plus'), 'Plan a change');
    root.replaceChildren(h('div.phead', {}, h('div', {}, h('h1', {}, 'Plans'), h('p', {}, 'Try a change on a copy of the map: what it would cost, and what would no longer stop everyone.')), list.length > 0 && add),
      list.length ? h('div.cards', {}, list.map((p) => h('article.box', {}, h('h2', {}, h('a', { href: `#/plans/${p.id}`, style: 'color:inherit;text-decoration:none' }, p.name)), h('p.muted', {}, `${p.created_by}, last changed ${when(p.updated_at)}`), p.note && h('p.pre', {}, p.note.slice(0, 220)), h('div', { style: 'margin-top:10px;display:flex;gap:8px' }, h('a.btn', { href: `#/plans/${p.id}` }, 'Open'), canEdit() && h('button.risk', { type: 'button', onclick: () => confirm(`Remove "${p.name}"?`, "The plan is deleted for everyone. This can't be undone. The real map doesn't change.", 'Remove plan', async () => { await del(`/plans/${p.id}`); toast('Plan removed'); listing(root); }) }, 'Remove'))))) : h('div.empty', {}, h('h2', {}, 'No plans yet'), h('p', {}, 'Thinking about a second internet line, a new server or closing an office? Try it here first.'), add));
  }).catch((e) => root.replaceChildren(h('p.note.down', {}, e.message)));
  return { leave: () => { live = false; } };
}

function editor(root, id) {
  let plan = null, ix = null, base = null, sel = null, map = null, saving = null, dirty = false, undo = [], live = true; const edit = canEdit();
  const head = h('div.headline'), stage = h('div.canvas'), panel = h('aside.panel', { 'aria-label': 'Plan details', tabIndex: -1 });
  const dims = flatSwitch((v) => { dims.keep(v); map?.setFlat(v); });
  root.append(head, h('section.stage', { 'aria-label': 'Map of the plan' }, stage, dims, h('div.tools', {}, h('button.icon', { type: 'button', 'aria-label': 'Zoom in', onclick: () => map.zoomBy(1.35) }, icon('plus')), h('button.icon', { type: 'button', 'aria-label': 'Zoom out', onclick: () => map.zoomBy(1 / 1.35) }, icon('minus')), h('button', { type: 'button', onclick: () => map.fit() }, 'Show all'))), panel);
  get(`/plans/${id}`).then((p) => {
    if (!live) return;
    for (const a of standing(index(p.doc))) Object.assign(p.doc.places.find((q) => q.id === a.id), { x: a.x, y: a.y });
    plan = p; ix = index(p.doc); base = index(p.base);
    map = createMap(stage, { onSelect: (i) => { sel = i; draw(); if (matchMedia('(max-width:860px)').matches) panel.scrollIntoView({ block: 'start' }); }, onClear: () => { sel = null; draw(); }, onMoveSystem: (i, place_id, col, row, swap) => change((d) => { const s = d.systems.find((x) => x.id === i), spot = map.layout().by.get(place_id).spot; for (const x of d.systems) if (x.place_id === place_id && spot.has(x.id)) [x.col, x.row] = spot.get(x.id); if (swap != null) { const o = d.systems.find((x) => x.id === swap); if (s.place_id === place_id) [o.col, o.row] = [s.col, s.row]; else o.col = o.row = null; } Object.assign(s, { place_id, col, row }); }), onMovePlace: (pid, x, y, all) => { if (pid == null) return toast(`That would stand on top of ${x}.`, true); change((d) => all.forEach((a) => Object.assign(d.places.find((q) => q.id === a.id), { x: a.x, y: a.y }))); } });
    map.setDoc(ix); if (edit) map.setArrange(true); draw(); map.fit(false);
  }).catch((e) => { root.className = 'plans'; root.replaceChildren(h('p.note.down', {}, e.message), h('a.btn', { href: '#/plans' }, 'All plans')); });

  const nextId = () => Math.min(0, ...plan.doc.systems.map((s) => s.id), ...plan.doc.places.map((s) => s.id)) - 1;
  function change(fn) { undo.push(JSON.stringify(plan.doc)); if (undo.length > 40) undo.shift(); fn(plan.doc); after(); }
  function after() { ix = index(plan.doc); if (!ix.systems.has(sel)) sel = null; map.setDoc(ix, true); draw(); dirty = true; clearTimeout(saving); saving = setTimeout(save, 700); }
  async function save() {
    if (!dirty) return; dirty = false; clearTimeout(saving); status('Saving…');
    const doc = { places: plan.doc.places, systems: plan.doc.systems, needs: plan.doc.needs, groups: plan.doc.groups, uses: plan.doc.uses };
    try { plan.version = (await patch(`/plans/${id}`, { version: plan.version, doc })).version; status('Saved'); if (dirty) save(); } catch (e) { dirty = e.status !== 409; status('Not saved'); toast(e.message, true); }
  }
  const status = (t) => { const s = $('.saved', head); if (s) s.textContent = t; };
  const warnLeave = (e) => { if (dirty) { save(); e.preventDefault(); } }; addEventListener('beforeunload', warnLeave);

  function sysForm(s) {
    formDialog({ title: s ? `Change ${s.name}` : 'Add a system to the plan', values: s || { kind: 'server', place_id: plan.doc.places[0]?.id }, save: s ? 'Save' : 'Add', items: [{ name: 'name', label: 'Name', required: true, max: 80 }, { name: 'kind', label: 'Type', type: 'select', half: true, options: Object.entries(KIND) }, { name: 'place_id', label: 'Place', type: 'select', id: true, half: true, options: plan.doc.places.map((p) => [p.id, p.name]) }, { name: 'monthly_cost', label: 'Cost a month', type: 'number', third: true }, { name: 'cores', label: 'Cores', type: 'number', third: true }, { name: 'ram_gb', label: 'RAM', type: 'number', unit: 'GB', third: true }],
      submit: async (v) => { const f = {}; if (v.monthly_cost < 0) f.monthly_cost = 'Use 0 or more.'; if (v.cores != null && (v.cores < 1 || v.cores % 1)) f.cores = 'Use a whole number.'; if (v.ram_gb != null && v.ram_gb <= 0) f.ram_gb = 'Use more than 0.'; if (Object.keys(f).length) throw Object.assign(new Error('x'), { fields: f }); change((d) => { if (s) { const o = d.systems.find((x) => x.id === s.id); if (o.place_id !== v.place_id) o.col = o.row = null; Object.assign(o, v); } else { sel = nextId(); d.systems.push({ id: sel, col: null, row: null, ...v }); } }); if (!s) draw(); } });
  }
  const addPlace = () => formDialog({ title: 'Add a place to the plan', values: { kind: 'office' }, save: 'Add', items: [{ name: 'name', label: 'Name', required: true, max: 60 }, { name: 'kind', label: 'What kind of place', type: 'select', options: Object.entries(PLACE_KIND) }], submit: async (v) => change((d) => d.places.push({ id: nextId(), x: null, y: null, ...v })) });
  const setNeeds = (s) => needsForm(ix, s, async (needs) => change((d) => { d.needs = [...d.needs.filter((n) => n.system_id !== s.id), ...needs.map((n) => ({ system_id: s.id, ...n }))]; }));
  // Two of the same: whatever needed the first now needs either one.
  const backup = (s) => change((d) => {
    const nid = nextId(); d.systems.push({ ...s, id: nid, name: `${s.name.slice(0, 70)} (backup)`, col: null, row: null });
    for (const n of [...d.needs]) { if (n.system_id === s.id) d.needs.push({ ...n, system_id: nid }); if (n.needs_id === s.id) { if (n.either == null) n.either = 1 + Math.max(0, ...d.needs.filter((x) => x.system_id === n.system_id).map((x) => x.either || 0)); d.needs.push({ ...n, needs_id: nid }); } }
    sel = nid;
  });
  const drop = (s) => change((d) => { d.systems = d.systems.filter((x) => x.id !== s.id); const mates = d.needs.filter((n) => n.needs_id === s.id && n.either != null); d.needs = d.needs.filter((n) => n.system_id !== s.id && n.needs_id !== s.id); for (const m of mates) { const l = d.needs.filter((n) => n.system_id === m.system_id && n.either === m.either); if (l.length === 1) l[0].either = null; } for (const u of d.uses) { u.needs = u.needs.filter((i) => i !== s.id); u.groups.forEach((g) => { g.path = g.path.filter((i) => i !== s.id); }); } sel = null; });

  function delta() {
    const out = [], needKey = (x, sid) => x.needs.get(sid).map((n) => `${n.needs_id}:${n.either == null ? '' : 'b'}`).sort().join();
    for (const s of ix.doc.systems) if (!base.systems.has(s.id)) out.push(['add', 'New', s, s.monthly_cost ? `${money(s.monthly_cost)} a month` : '']);
    for (const s of base.doc.systems) if (!ix.systems.has(s.id)) out.push(['gone', 'Removed', s, s.monthly_cost ? `saves ${money(s.monthly_cost)} a month` : '']);
    for (const s of ix.doc.systems) { const o = base.systems.get(s.id); if (!o) continue; const w = []; if (o.name !== s.name) w.push(`was ${o.name}`); if (o.place_id !== s.place_id) w.push(`moves to ${ix.places.get(s.place_id).name}`); if ((o.monthly_cost || 0) !== (s.monthly_cost || 0)) w.push(`${money(o.monthly_cost)} → ${money(s.monthly_cost)}`); if (o.cores !== s.cores || o.ram_gb !== s.ram_gb) w.push(`${s.cores || '?'} cores, ${s.ram_gb || '?'} GB RAM`); if (o.kind !== s.kind) w.push(KIND[s.kind].toLowerCase()); if (needKey(base, s.id) !== needKey(ix, s.id)) w.push('needs different things'); if (w.length) out.push(['', 'Changed', s, w.join(', ')]); }
    return out;
  }
  function draw() {
    const c0 = totalCost(base.doc), c1 = totalCost(plan.doc), w0 = weakSpots(base).filter((w) => w.people || w.customers), w1 = weakSpots(ix).filter((w) => w.people || w.customers), list = delta(), fresh = new Set(list.filter((x) => x[0] !== 'gone').map((x) => x[2].id));
    const lit = sel != null ? new Set([...upstream(ix, [sel]), ...downstream(ix, sel)]) : null, stop = sel != null ? spread(ix, [sel]) : null;
    map.paint({ sel, lit, top: 26, bottom: 62, litPlaces: new Set(plan.doc.needs.filter((n) => lit?.has(n.system_id) && lit.has(n.needs_id)).map((n) => `${ix.systems.get(n.system_id).place_id}:${ix.systems.get(n.needs_id).place_id}`)), of: (i) => ({ cls: !base.systems.has(i) ? 'good' : fresh.has(i) ? 'blue' : '', dim: lit ? !lit.has(i) : false, sub: !base.systems.has(i) ? 'New' : fresh.has(i) ? 'Changed' : '' }), placeSub: (p) => ({ text: plural(plan.doc.systems.filter((s) => s.place_id === p).length, 'system') }) });
    head.replaceChildren(h('div', { style: 'min-width:0' }, h('h1', {}, plan.name), h('p', {}, h('a', { href: '#/plans' }, 'All plans'), ' · A copy, the real map stays as it is', edit && [' · ', h('span.saved', { role: 'status' }, dirty ? 'Saving…' : 'Saved')])), h('div.acts', {}, edit && [h('button', { type: 'button', disabled: !undo.length, onclick: () => { plan.doc = JSON.parse(undo.pop()); after(); } }, icon('undo'), 'Undo'), h('button', { type: 'button', onclick: async () => { await save(); nameForm(plan, (r, v) => { Object.assign(plan, v, r); draw(); }); } }, 'Rename'), h('button', { type: 'button', onclick: addPlace }, 'Add a place'), h('button.go', { type: 'button', onclick: () => (plan.doc.places.length ? sysForm(null) : addPlace()) }, icon('plus'), 'Add a system')], h('button', { type: 'button', onclick: () => { sel = null; draw(); print(); } }, icon('print'), 'Print')));
    const s = ix.systems.get(sel);
    if (s) {
      const e = effect(ix, stop);
      panel.replaceChildren(...[h('button.back.link', { type: 'button', onclick: () => { sel = null; draw(); } }, icon('left'), 'What this plan does'), h('div.title', {}, h('div', {}, h('h2.big', {}, s.name), h('p.muted', {}, `${KIND[s.kind]} at ${ix.places.get(s.place_id).name}${s.monthly_cost ? `, ${money(s.monthly_cost)} a month` : ''}`)), edit && h('button', { type: 'button', onclick: () => sysForm(s) }, icon('edit'), 'Edit')),
        h('h3', {}, 'If it stops'), h('p', {}, e.uses.length ? [h('b', {}, listed(e.uses.map((u) => useSay(ix, u)), 5)), ` would stop. ${who(e) ? who(e)[0].toUpperCase() + who(e).slice(1) + ' would notice.' : ''}`] : 'Nothing people use would stop.'),
        h('h3', {}, h('span', {}, 'It needs'), edit && h('button.small', { type: 'button', onclick: () => setNeeds(s) }, 'Change')), h('p', {}, listed(ix.needs.get(s.id).map((n) => fullName(ix, n.needs_id) + (n.either != null ? ' (has a backup)' : '')), 9) || 'Nothing.'),
        edit && h('div.stack', {}, h('button', { type: 'button', onclick: () => backup(s) }, icon('copy'), 'Add a backup of it'), h('button.risk', { type: 'button', onclick: () => drop(s) }, 'Take it out of the plan'))].filter(Boolean));
      return;
    }
    const gone = w0.filter((w) => !w1.some((x) => x.id === w.id) && ix.systems.has(w.id));
    panel.replaceChildren(...[h('h2.big', {}, 'What this plan does'), plan.note && h('p.pre.muted', {}, plan.note),
      h('div.compare', {}, h('div', { class: c1 < c0 ? 'better' : c1 > c0 ? 'worse' : null }, h('span', {}, 'Cost a month'), h('b', {}, money(c1)), h('small', {}, c1 === c0 ? 'Same as now' : `${money(Math.abs(c1 - c0))} ${c1 > c0 ? 'more' : 'less'} than now`)), h('div', { class: w1.length < w0.length ? 'better' : w1.length > w0.length ? 'worse' : null }, h('span', {}, 'Weak spots'), h('b', {}, w1.length), h('small', {}, w1.length === w0.length ? 'Same as now' : `Now ${w0.length}`))),
      h('p.muted.small', {}, 'A weak spot is one system that stops people working all by itself.'),
      gone.length > 0 && h('p', { style: 'margin-top:10px' }, h('b', {}, listed(gone.map((w) => fullName(ix, w.id)), 5)), gone.length === 1 ? ' would no longer stop everyone on its own.' : ' would no longer stop people on their own.'),
      h('h3', {}, 'Changes'), list.length ? h('div.list.delta', {}, list.map(([c, t, x, why]) => h('div.item', {}, h('span', {}, h('b', { class: c || null }, t), ` ${x.name}`, h('small', {}, why))))) : h('p.muted', {}, edit ? 'None yet. Click a system on the map and choose "Add a backup of it" to see how this works, or add something new.' : 'None yet.'),
      w1.length > 0 && [h('h3', {}, 'Weak spots left'), h('div.list', {}, w1.slice(0, 6).map((w) => h('div.item', {}, h('span', {}, h('b', {}, fullName(ix, w.id)), h('small', {}, `${who(w)[0].toUpperCase() + who(w).slice(1)} would notice.`)))))]].flat(3).filter(Boolean));
  }
  return { theme: () => map?.theme(), leave: () => { live = false; removeEventListener('beforeunload', warnLeave); if (dirty) save(); map?.destroy(); } };
}
