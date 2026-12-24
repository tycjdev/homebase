// Inside a building: who sits where, on what computer, plugged into which switch.
import { del, patch, post } from '../api.js';
import { h, icon, listed, plural, toast } from '../dom.js';
import { createFloor, spin } from '../floor.js';
import { fillForm, floorForm, itemForm, rackForm, roomForm } from '../floor-forms.js';
import { itemPanel, manyPanel, overviewPanel, roomPanel, switchPanel } from '../floor-panels.js';
import { coverage, isRound, pose, sight } from '../sight.js';
import { ITEM, counts, cutBy, ev, floorLine, linked, nameOf, oldness, power, seated, setTrial, trying } from '../office.js';
import { S, canEdit, refresh } from '../state.js';
import { dot, flatSwitch, isFlat } from '../ui.js';

const LENSES = [['now', 'Who is on'], ['team', 'Teams'], ['age', 'Warranty'], ['net', 'Network'], ['ip', 'IP address'], ['see', 'Cameras']];
const TOOLS = [['desk', 'desk'], ['printer', 'print'], ['wifi', 'dot'], ['camera', 'dot'], ['screen', 'dot'], ['rack', 'dot'], ['table', 'dot'], ['plant', 'dot'], ['other', 'dot']];
const COPY = ['kind', 'x', 'y', 'turn', 'label', 'person', 'team', 'device', 'maker', 'model', 'serial', 'os', 'ip', 'warranty_until', 'supplier_id', 'outlet', 'switch_id', 'switch_port', 'system_id', 'units', 'view', 'angle', 'aim', 'reach', 'notes'];
let keepLens = 'now', keepFloor = null;

export function open(root, rest, params) {
  let f = null, chosen = new Set(), room = null, sw = null, lens = keepLens, edit = false, tool = null, desk = { n: 6, two: true, turn: 0, name: 'Desk ', view: 'cone', aim: 180 }, posing = null, undo = [], panelKey = '', shown = null;
  const now = h('div.now', { role: 'status' }), tabs = h('div.lens.floors', { role: 'group', 'aria-label': 'Floor' }), acts = h('div.acts'), panel = h('aside.panel', { 'aria-label': 'Details', tabIndex: -1 });
  const stage = h('div.canvas'), lensBar = h('div.lens', { role: 'group', 'aria-label': 'What the plan shows' }), key = h('div.key'), strip = h('div.strip', { hidden: true }), kit = h('div.kit', { role: 'toolbar', 'aria-label': 'Drawing tools', hidden: true });
  const view = flatSwitch((v) => { plan.setFlat(v); if (!edit) view.keep(v); });
  const tools = h('div.tools', {}, h('button.icon', { type: 'button', 'aria-label': 'Zoom in', onclick: () => plan.zoomBy(1.35) }, icon('plus')), h('button.icon', { type: 'button', 'aria-label': 'Zoom out', onclick: () => plan.zoomBy(1 / 1.35) }, icon('minus')), h('button', { type: 'button', onclick: () => plan.fit() }, 'Show all'));
  root.append(h('div.headline', {}, now, tabs, acts), h('section.stage', { 'aria-label': 'Floor plan' }, stage, lensBar, view, key, strip, kit, tools), panel);

  const go = (tail = '', q = '') => { location.hash = `#/floor/${f.id}${tail}${q}`; };
  const plan = createFloor(stage, {
    select: (id, more, keyboard) => { if (edit) { if (more) { chosen.has(id) ? chosen.delete(id) : chosen.add(id); room = null; return draw(); } chosen = new Set([id]); room = null; return draw(); } go(`/${id}`); if (keyboard) setTimeout(() => panel.focus(), 60); },
    open: (id) => { if (edit) itemForm(f, byId(id)); }, room: (id) => { if (edit) { chosen.clear(); room = id; return draw(); } go(`/room/${id}`); if (room === id) plan.focusRoom(id); },
    clear: () => { if (edit) { chosen.clear(); room = null; return draw(); } if (chosen.size || room || sw) go(); }, choose: (ids) => { chosen = new Set(ids); room = null; draw(); },
    pose: (id, v) => { posing = { id, v }; plan.paint(look()); }, posed: (id, v) => setPose(id, v), moveItems: (ids, [dx, dy]) => shift(ids, dx, dy), moveRoom, sizeRoom: (r, to) => change(r, to), no: () => toast("That doesn't fit inside the walls.", true),
    drawRoom: (r) => { roomForm(f, null, r, async (made) => { pushUndo(() => del(`/rooms/${real(made.id)}`)); await refresh(); room = made.id; chosen.clear(); draw(); }); }, put: place,
  });
  plan.setFlat(isFlat());
  const byId = (id) => S.office.items.get(id), all = () => [...chosen].map(byId).filter(Boolean);

  // ---- changing things. Everything drawn can be taken back.
  const pushUndo = (fn) => { undo.push(fn); if (undo.length > 40) undo.shift(); };
  // One change at a time, in the order they were made, so quick key presses never get lost.
  let line = Promise.resolve();
  const queue = (fn) => (line = line.then(fn, fn));
  const save = (fn, back) => queue(async () => { try { const r = await fn(); if (r === undefined) return false; if (back) pushUndo(() => back(r)); await refresh(); return r ?? true; } catch (e) { toast(e.message, true); if (f) plan.setFloor(f, true); return false; } });
  // Something removed and brought back gets a new number; older undo steps still know it by the old one.
  const alias = new Map(), real = (id) => { while (alias.has(id)) id = alias.get(id); return id; };
  const clamp = (n, max) => +Math.max(0, Math.min(max, n)).toFixed(2), alive = (ids) => ids.map(byId).filter(Boolean);
  const was = (ids) => ({ items: alive(ids).map((i) => ({ id: i.id, x: i.x, y: i.y, turn: i.turn, ...(i.kind === 'camera' ? { aim: i.aim } : {}) })) }), moved = (ids, dx, dy) => ({ items: alive(ids).map((i) => ({ id: i.id, x: clamp(i.x + dx, f.w), y: clamp(i.y + dy, f.d) })) });
  const send = async (body) => { const items = body.items.map((i) => ({ ...i, id: real(i.id) })); return items.length ? (await patch(`/floors/${f.id}/items`, { items })) ?? null : null; };
  const room_ = async (id, body) => (await patch(`/rooms/${real(id)}`, body)) ?? null;
  function shift(ids, dx, dy) { let old; return save(() => { old = was(ids); return send(moved(ids, dx, dy)); }, () => send(old)); }
  function moveRoom(r, [dx, dy], ids) { const old = { x: r.x, y: r.y }; let mates; return save(async () => { mates = was(ids); await room_(r.id, { x: r.x + dx, y: r.y + dy }); return send(moved(ids, dx, dy)); }, async () => { await room_(r.id, old); return send(mates); }); }
  function change(r, to) { const old = { x: r.x, y: r.y, w: r.w, d: r.d }; if (to) return save(() => room_(r.id, to), () => room_(r.id, old)); }
  function turnAll() {
    const ids = [...chosen]; if (!ids.length) return; let old;
    return save(() => {
      const list = alive(ids), cx = list.reduce((n, i) => n + i.x, 0) / list.length, cy = list.reduce((n, i) => n + i.y, 0) / list.length; old = was(ids);
      return send({ items: list.map((i) => { const [x, y] = spin(i.x - cx, i.y - cy, 1); return { id: i.id, x: clamp(cx + x, f.w), y: clamp(cy + y, f.d), turn: (i.turn + 1) % 4, ...(i.kind === 'camera' ? { aim: ((i.aim ?? 180) + 90) % 360 } : {}) }; }) });
    }, () => send(old));
  }
  // Which way a camera looks. Shown while dragging, saved when let go.
  function setPose(id, v) { const i = byId(id); if (!i || !v) return; const p = pose(i), old = Object.fromEntries(Object.keys(v).map((k) => [k, p[k]])); return save(() => send({ items: [{ id, ...v }] }), () => send({ items: [{ id, ...old }] })).then(() => { posing = null; draw(); }); }
  const bare = (i) => Object.fromEntries([...COPY.map((k) => [k, i[k]]), ...(i.slots?.length ? [['slots', i.slots.map(({ u, h: tall, name, system_id }) => ({ u, h: tall, name, system_id }))]] : [])]);
  async function remove() {
    const list = all(); if (!list.length) { const r = f.rooms.find((x) => x.id === room); if (!r) return; const { id, ...copy } = r; room = null; if (await save(async () => (await del(`/rooms/${real(id)}`)) ?? null, async () => { const made = await post(`/floors/${f.id}/rooms`, copy); alias.set(real(id), made.id); })) toast(`${r.name} removed. Ctrl+Z brings it back.`); return; }
    const ids = list.map((i) => i.id), copies = list.map(bare); chosen.clear();
    if (await save(async () => (await post(`/floors/${f.id}/items/remove`, { ids })) ?? null, async () => { const made = await post(`/floors/${f.id}/items`, { items: copies }); ids.forEach((id, n) => alias.set(real(id), made.ids[n])); })) toast(`${plural(ids.length, 'thing')} removed. Ctrl+Z brings ${ids.length === 1 ? 'it' : 'them'} back.`);
  }
  const back = () => queue(async () => { const fn = undo.pop(); if (!fn) return toast('Nothing to undo.'); try { await fn(); await refresh(); toast('Undone'); } catch (e) { toast(e.message, true); } });
  // The next free number for a name such as "E-" or "Desk ".
  function nextNames(stem, n) { const used = new Set(f.items.map((i) => i.label.toLowerCase())), out = []; for (let k = 1; out.length < n; k++) if (!used.has(`${stem}${k}`.toLowerCase())) out.push(`${stem}${k}`); return out; }
  function make() {
    const quarter = desk.turn; if (tool === 'camera') return [{ kind: 'camera', x: 0, y: 0, turn: 0, label: '', view: desk.view, angle: 90, aim: desk.aim, reach: 10 }];
    if (tool !== 'desk') return [{ kind: tool, x: 0, y: 0, turn: quarter, label: '', units: tool === 'rack' ? 42 : undefined }];
    const out = [], n = Math.max(1, Math.min(30, desk.n)), half = desk.two && n > 1 ? Math.ceil(n / 2) : n;
    for (let k = 0; k < n; k++) { const second = k >= half, c = second ? k - half : k, x = (c - (half - 1) / 2) * 1.8, y = desk.two && n > 1 ? (second ? 0.42 : -0.42) : 0, [a, b] = spin(x, y, quarter); out.push({ kind: 'desk', x: a, y: b, turn: ((desk.two && n > 1 ? (second ? 0 : 2) : 0) + quarter) % 4, label: '' }); }
    return out;
  }
  async function place(list) {
    const stem = tool === 'desk' ? desk.name : `${ITEM[tool]} `, names = nextNames(stem, list.length); // number them the way people read: row by row
    list.sort((a, b) => a.y - b.y || a.x - b.x);
    const r = await save(() => post(`/floors/${f.id}/items`, { items: list.map((i, n) => ({ kind: i.kind, x: i.x, y: i.y, turn: i.turn, label: names[n], ...(i.units ? { units: i.units } : {}), ...(i.view ? { view: i.view, angle: i.angle, aim: i.aim, reach: i.reach } : {}) })) }), (x) => post(`/floors/${f.id}/items/remove`, { ids: x.ids.map(real) }));
    if (r?.ids && tool !== 'desk' && !['plant', 'table'].includes(tool)) { chosen = new Set(r.ids); draw(); }
  }

  // ---- painting
  function look() {
    const o = S.office, on = lens === 'net' && !edit;
    const show = (i) => {
      const cut = cutBy(i), link = linked(i), name = nameOf(i), p = power(i), base = { name, on: p === 'on' ? true : p === 'off' ? false : undefined };
      if (edit) return { ...base, name: i.label, sub: i.person || '' };
      if (link && ['down', 'stopped', 'practice'].includes(link.state)) return { ...base, cls: link.state === 'down' ? 'down' : 'hit', tone: link.state === 'down' ? 'down' : 'warn', sub: { down: 'Not answering', practice: 'Pretend stopped' }[link.state] || 'Affected' };
      if (['plant', 'table'].includes(i.kind)) return { name };
      if (lens === 'see') return i.kind === 'camera' ? { ...base, on: undefined, cls: 'blue', sub: isRound(i) ? 'All around' : 'One direction' } : { ...base, on: undefined, dim: i.kind !== 'desk', sub: cams.some((c) => sight(f, c).sees(i.x, i.y)) ? 'In view' : '' };
      if (lens === 'now') return cut != null ? { ...base, cls: 'hit', tone: many ? '' : 'warn', sub: trying().size ? 'Would lose the network' : 'Lost the network' } : { ...base, cls: i.kind === 'desk' && !seated(i) ? 'free' : i.kind === 'rack' ? rackCls(i) : '', sub: i.kind === 'desk' ? (!seated(i) ? 'Free' : { on: 'On', off: 'Off', unknown: "Can't tell", none: i.device ? 'No address' : 'No computer' }[p]) : { on: 'On', off: 'Not answering' }[p] || '' };
      if (lens === 'team') return { ...base, cls: i.team ? '' : 'grey', color: o.hue(o.teams, i.team), sub: i.team || (i.kind === 'desk' ? 'No team' : ''), dim: i.kind !== 'desk' };
      if (lens === 'age') { const a = oldness(i); return { ...base, cls: a ? { ended: 'down', soon: 'hit', fine: 'good' }[a] : 'grey', tone: { ended: 'down', soon: 'warn' }[a] || '', sub: a ? { ended: 'Warranty ended', soon: 'Ends soon', fine: `Until ${new Date(i.warranty_until + 'T12:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}` }[a] : i.device || i.model ? 'Not filled in' : '' }; }
      if (lens === 'ip') return { ...base, cls: i.ip ? 'blue' : 'grey', sub: i.ip || '' };
      return { ...base, cls: i.switch_id ? '' : i.kind === 'rack' ? '' : 'grey', color: i.kind === 'rack' ? null : o.hue(o.hubs, i.switch_id), sub: i.switch_id ? `${S.ix.systems.get(i.switch_id)?.name}${i.switch_port ? `, port ${i.switch_port}` : ''}` : i.kind === 'rack' ? '' : 'Not connected' };
    };
    const many = f.items.filter((i) => cutBy(i) != null).length > 4, wires = [], hubOf = (id) => { const r = o.racked.get(id); return r?.floor.id === f.id ? r.rack : null; }, lit = sw != null ? new Set(f.items.filter((i) => i.switch_id === sw).map((i) => i.id)) : null, one = !edit && chosen.size === 1 ? byId([...chosen][0]) : null;
    const cams = f.items.filter((i) => i.kind === 'camera').map((i) => (posing?.id === i.id ? { ...i, ...posing.v } : i)), one_ = chosen.size === 1 ? [...chosen][0] : null;
    if (sw != null && hubOf(sw)) lit.add(hubOf(sw).id);
    for (const i of f.items) if (i.switch_id && hubOf(i.switch_id) && (lit?.has(i.id) || (on && sw == null && !one) || i === one)) wires.push([i, hubOf(i.switch_id), o.hue(o.hubs, i.switch_id), cutBy(i) != null]);
    return {
      chosen, room, wires, dark: lens === 'see' && !edit, views: cams.filter((c) => (lens === 'see' && !edit) || c.id === one_).map((i) => ({ i, on: i.id === one_ })), of: (i) => { const v = show(i); return lit ? { ...v, dim: !lit.has(i.id) } : v; },
      roomSub: (r) => {
        const list = f.items.filter((i) => i.x >= r.x && i.x <= r.x + r.w && i.y >= r.y && i.y <= r.y + r.d), c = counts(list), cut = list.filter((i) => cutBy(i) != null && (i.kind !== 'desk' || i.person || i.taken || i.device)).length;
        if (edit) return { text: `${r.w} × ${r.d} m` };
        if (lens === 'see') { const p = coverage(f).rooms.get(r.id); return { text: p ? `${p}% in view` : 'Not in view', tone: !p && r.kind === 'server' ? 'warn' : '' }; }
        if (cut && lens === 'now') return { text: `${cut} ${trying().size ? 'would lose' : 'lost'} the network`, tone: 'warn' };
        if (lens === 'age') { const bad = list.filter((i) => ['ended', 'soon'].includes(oldness(i))).length; return bad ? { text: `${bad} to replace`, tone: 'warn' } : { text: c.pcs.length ? 'All covered' : '' }; }
        if (!c.desks.length) return { text: '' };
        return { text: lens === 'now' && c.known ? `${c.on} of ${c.pcs.length} on${c.free ? `, ${c.free} free` : ''}` : plural(c.desks.length, 'desk') };
      },
    };
  }
  const rackCls = (i) => { const st = (i.slots || []).map((s) => ev()?.of.get(s.system_id)?.state); return st.includes('down') || st.includes('practice') ? 'down' : st.includes('stopped') || st.includes('warn') ? 'hit' : ''; };

  function drawTop() {
    const place = S.ix.places.get(f.place_id), [tone, title, sub] = floorLine(f), sibs = S.office.floors.filter((x) => x.place_id === f.place_id), others = S.office.floors.filter((x, n, a) => x.place_id !== f.place_id && a.findIndex((y) => y.place_id === x.place_id) === n);
    now.className = `now ${tone}`; now.replaceChildren(h('i', { 'aria-hidden': 'true' }), h('div', {}, h('h1', {}, title || place.name), h('p', {}, title ? `${place.name}, ${f.name}. ${sub}` : sub)));
    tabs.replaceChildren(...sibs.map((x) => h('button', { type: 'button', 'aria-pressed': String(x.id === f.id), onclick: () => { location.hash = `#/floor/${x.id}`; } }, x.name))); tabs.hidden = sibs.length < 2;
    const pick = others.length && h('select', { 'aria-label': 'Another building', onchange: () => { location.hash = `#/floor/${pick.value}`; } }, h('option', { value: f.id }, place.name), others.map((x) => h('option', { value: x.id }, S.ix.places.get(x.place_id).name)));
    acts.replaceChildren(...[pick, edit && h('button', { type: 'button', onclick: () => floorForm(null, f.place_id, (r) => { location.hash = `#/floor/${r.id}`; }) }, icon('plus'), 'Add a floor'), edit && h('button', { type: 'button', onclick: () => floorForm(f, f.place_id) }, 'Size and picture'),
      canEdit() && h('button' + (edit ? '.go' : ''), { type: 'button', onclick: () => setEdit(!edit) }, icon(edit ? 'check' : 'edit'), edit ? 'Done' : 'Edit the plan')].filter(Boolean));
  }
  function setEdit(v) { edit = v; tool = null; sw = null; undo = []; setTrial(new Set()); alias.clear(); if (!v) { chosen.clear(); room = null; } plan.setEdit(v); plan.setFlat(v || isFlat()); view.show(plan.flat()); root.classList.toggle('editing', v); draw(); }
  function pickTool(t) { tool = tool === t ? null : t; chosen.clear(); room = null; plan.setTool(tool === 'room' ? { room: true } : tool ? { make } : null); draw(); }

  function spinTool() { if (tool === 'camera') desk.aim = (desk.aim + 45) % 360; else desk.turn = (desk.turn + 1) % 4; plan.ghost(); }
  function drawStage() {
    lensBar.hidden = edit; lensBar.replaceChildren(...LENSES.map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(lens === k), onclick: () => { keepLens = lens = k; draw(); } }, t)));
    const o = S.office, here = (list, field) => list.filter((v) => f.items.some((i) => i[field] === v)), sw_ = (v) => S.ix.systems.get(v)?.name;
    const legend = edit ? [] : { now: [[dot('ok'), 'On'], [dot('grey'), 'Off'], [dot('open'), 'Free desk'], [dot('warn'), 'Lost the network']], age: [[dot('ok'), 'Covered'], [dot('warn'), 'Under 60 days left'], [dot('down'), 'Ended'], [dot('grey'), 'Not filled in']], team: here(o.teams, 'team').map((t) => [swatch(o.hue(o.teams, t)), t]), net: here(o.hubs, 'switch_id').map((t) => [swatch(o.hue(o.hubs, t)), sw_(t)]), ip: [], see: [[h('i.dot.seen'), 'In view'], [h('i.dot.dark'), 'Nobody sees this']] }[lens];
    key.replaceChildren(...legend.map((x) => h('span', {}, ...x))); key.hidden = !legend.length;
    kit.hidden = !edit;
    if (edit) kit.replaceChildren(btn(null, 'arrow', 'Pick and move'), btn('room', 'room', 'Room'), h('hr'), ...TOOLS.map(([k, i]) => btn(k, i, ITEM[k])), h('hr'), h('button', { type: 'button', onclick: back }, icon('undo'), 'Undo'));
    const num = h('input', { type: 'number', min: 1, max: 30, value: desk.n, 'aria-label': 'How many desks', oninput: () => { desk.n = Number(num.value) || 1; plan.ghost(); } }), stem = h('input', { type: 'text', value: desk.name, maxLength: 20, 'aria-label': 'Desk names start with', oninput: () => { desk.name = stem.value; } });
    const turn = h('button.small', { type: 'button', onclick: spinTool }, icon('turn'), 'Turn (R)'), stop = h('button.small', { type: 'button', onclick: () => pickTool(tool) }, 'Stop (Esc)');
    const msg = !edit ? (trying().size ? [h('span', {}, h('b', {}, 'Trying it out'), ` ${listed([...trying()].map(sw_), 3)} stopped. Nothing real is touched.`), h('button.small', { type: 'button', onclick: () => { setTrial(new Set()); panelKey = ''; draw(); } }, 'Back to live')] : sw != null ? [h('span', {}, h('b', {}, sw_(sw)), ` ${plural(f.items.filter((i) => i.switch_id === sw).length, 'thing')} on this floor connected.`), h('button.small', { type: 'button', onclick: () => go() }, 'Show all')] : null)
      : tool === 'room' ? [h('span', {}, 'Drag from one corner of the room to the other.'), stop]
        : tool === 'desk' ? [h('label', {}, 'Desks', num), h('label.tickline', {}, h('input', { type: 'checkbox', checked: desk.two, onchange: (e) => { desk.two = e.target.checked; plan.ghost(); } }), 'Facing each other'), h('label', {}, 'Named', stem), turn, stop]
          : tool === 'camera' ? [h('b', {}, 'It sees'), h('div.seg', { role: 'group', 'aria-label': 'What the camera sees' }, [['cone', 'One direction'], ['round', 'All around']].map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(desk.view === k), onclick: (e) => { desk.view = k; e.target.parentNode.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.target))); plan.ghost(); } }, t))), turn, stop]
          : tool ? [h('span', {}, `Click where the ${ITEM[tool].toLowerCase()} goes.`), turn, stop] : null;
    const k = `${tool}|${edit}|${sw}|${f.id}|${[...trying()]}`; strip.className = `strip${trying().size ? ' try' : ''}`; if (strip.dataset.k !== k) { strip.dataset.k = k; strip.hidden = !msg; strip.replaceChildren(...(msg || [])); }
  }
  const swatch = (c) => h('i.dot', { style: `background:${c}` });
  const btn = (t, i, text) => h('button', { type: 'button', 'aria-pressed': String(tool === t), onclick: () => (t === null ? tool && pickTool(tool) : pickTool(t)) }, i === 'dot' ? h('i.shape.' + t) : icon(i), text);
  function drawPanel() {
    const live = [...chosen, ...f.items.map((i) => power(i) + (cutBy(i) ?? ''))].join(), k = [f.id, room, sw, edit, lens === 'see', [...trying()], S.doc.revision, live].join('|'); if (k === panelKey) return; panelKey = k;
    const held = panel.contains(document.activeElement) && document.activeElement.name, same = panel.dataset.for === `${[...chosen]}/${room}/${sw}`, top = panel.scrollTop; panel.dataset.for = `${[...chosen]}/${room}/${sw}`;
    const list = all(), x = { f, edit, lens, onPose: (v) => { posing = { id: list[0].id, v }; plan.paint(look()); }, onPosed: (v) => setPose(list[0].id, v), onAim: () => setEdit(true), onTry: tryOut, onRemove: remove, onTurn: turnAll, onFind: () => plan.focusItem(list[0].id), onFill: () => fillForm(f), onEdit: (i) => itemForm(f, i), onRack: (i) => rackForm(i), onRoom: (r) => roomForm(f, r), onMany: (v) => { const old = { items: list.map((i) => ({ id: i.id, ...Object.fromEntries(Object.keys(v).map((q) => [q, i[q]])) })) }; return save(() => send({ items: list.map((i) => ({ id: i.id, ...v })) }), () => send(old)); } };
    const kids = list.length > 1 ? manyPanel(list, x) : list.length ? itemPanel(list[0], x) : room != null ? roomPanel(f.rooms.find((r) => r.id === room), x) : sw != null ? switchPanel(sw, x) : overviewPanel(x);
    panel.replaceChildren(...kids.flat(9).filter(Boolean)); panel.scrollTop = same ? top : 0; if (same && held) panel.querySelector(`[name="${held}"]`)?.focus({ preventScroll: true });
  }
  function tryOut(id) { setTrial(new Set(trying().has(id) ? [] : [id])); if (trying().size) keepLens = lens = 'now'; panelKey = ''; draw(); }
  function draw() { if (!f) return; setTrial(new Set([...trying()].filter((i) => S.ix.systems.has(i)))); drawTop(); drawStage(); plan.paint(look()); drawPanel(); }

  const empty = h('div.blankfloor', { hidden: true }); root.append(empty);
  function noFloors() {
    f = null; empty.hidden = false; root.classList.add('none');
    const places = S.ix.doc.places.filter((p) => !['cloud', 'outside'].includes(p.kind)), start = (id) => floorForm(null, id, (r) => { location.hash = `#/floor/${r.id}`; });
    empty.replaceChildren(h('h1', {}, 'Draw your office'), h('p', {}, 'Show where every computer, printer and rack stands, who sits there and what it is plugged into. Start from a picture of your floor plan, or an empty floor.'), canEdit() ? (places.length ? h('button.go', { type: 'button', onclick: () => start(places[0].id) }, icon('plus'), 'Add the first floor') : h('p', {}, 'Add your office as a place on the map first.')) : h('p', {}, 'Ask someone who can edit to draw it.'));
  }
  function route(r, p) {
    const o = S.office;
    if (r[0] === 'new') { const id = Number(p.place); history.replaceState(null, '', '#/floor'); if (canEdit() && S.ix.places.has(id)) floorForm(null, id, (x) => { location.hash = `#/floor/${x.id}`; }); r = []; }
    const next = o.by.get(Number(r[0])) || o.by.get(keepFloor) || o.floors[0]; if (!next) return noFloors();
    if (r[0] && !o.by.has(Number(r[0]))) { history.replaceState(null, '', `#/floor/${next.id}`); toast('That floor is gone.', true); }
    empty.hidden = true; root.classList.remove('none'); if (edit && next.id !== f?.id) { undo = []; alias.clear(); tool = null; plan.setTool(null); }
    f = next; keepFloor = f.id; const was = [...chosen][0]; chosen = new Set(); room = null; sw = null;
    if (r[1] === 'room' && f.rooms.some((x) => x.id === Number(r[2]))) room = Number(r[2]);
    else if (r[1] && f.items.some((i) => i.id === Number(r[1]))) chosen.add(Number(r[1]));
    if (LENSES.some(([k]) => k === p.show)) keepLens = lens = p.show;
    if (p.try) { setTrial(new Set(p.try.split(',').map(Number).filter((i) => S.ix.systems.has(i)))); keepLens = lens = 'now'; panelKey = ''; }
    if (p.switch && S.ix.systems.has(Number(p.switch))) sw = Number(p.switch);
    if (shown !== f) { const first = shown?.id !== f.id; shown = f; plan.setFloor(f, !first, look()); }
    draw(); const id = [...chosen][0]; if (id && id !== was && !plan.sees(id)) plan.focusItem(id); if (room != null) plan.focusRoom(room);
  }
  const keys = (e) => {
    if (!f || !edit || document.querySelector('dialog[open]') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) { if (e.key === 'Escape' && tool) { document.activeElement?.blur(); pickTool(tool); } return; }
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], by = e.shiftKey ? 1 : 0.1;
    if (e.key === 'Escape') { if (tool) pickTool(tool); else { chosen.clear(); room = null; draw(); } } else if (e.key === 'r' || e.key === 'R') { if (e.ctrlKey || e.metaKey) return; if (tool) spinTool(); else turnAll(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(); } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); back(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); chosen = new Set(f.items.map((i) => i.id)); room = null; draw(); }
    else if (step && chosen.size) { e.preventDefault(); shift([...chosen], step[0] * by, step[1] * by); }
  };
  addEventListener('keydown', keys); route(rest, params);
  return {
    route,
    update(what) {
      if (what === 'map') { const next = S.office.by.get(f?.id); if (!next) { chosen.clear(); room = null; if (S.office.floors.length) return void (location.hash = `#/floor/${S.office.floors[0].id}`); return noFloors(); } const size = next.w !== f.w || next.d !== f.d; f = shown = next; chosen = new Set([...chosen].filter((i) => f.items.some((x) => x.id === i))); if (!f.rooms.some((r) => r.id === room)) room = null; if (!S.ix.systems.has(sw)) sw = null; plan.setFloor(f, !size, look()); }
      draw();
    },
    theme: () => plan.theme(), leave: () => { setTrial(new Set()); removeEventListener('keydown', keys); plan.destroy(); },
  };
}
