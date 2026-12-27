// The panel beside the floor plan.
import { day, daysLeft, h, icon, plural, when } from './dom.js';
import { ITEM, ROOM, counts, cutBy, cutOff, ev, linked, nameOf, oldness, pluggedInto, power, roomOf, seated, trying, wayOut } from './office.js';
import { agentOf } from './agents.js';
import { ticketLine, ticketsAbout, openTickets } from './helpdesk.js';
import { swapForm, isSpare } from './pages/computers.js';
import { spread } from './model.js';
import { coverage, isRound, pose, roomsIn, seesDoor, sight } from './sight.js';
import { S, canEdit } from './state.js';
import { copy, dot } from './ui.js';
import { TAG, TONE } from './words.js';

const row = (label, value, extra) => value != null && value !== '' && h('div.kv', {}, h('dt', {}, label), h('dd', {}, h('span', {}, value), extra));
const copyBtn = (v, what) => h('button.icon.plain', { type: 'button', 'aria-label': `Copy the ${what}`, title: 'Copy', onclick: () => copy(v) }, icon('copy'));
const head = (text, btn) => h('h3', {}, h('span', {}, text), btn);
const sysTag = (id) => h('a.tag', { href: `#/map/${id}` }, dot(TONE[ev()?.of.get(id)?.state]), S.ix.systems.get(id)?.name);
const tel = (n) => `tel:${n.replace(/[^\d+]/g, '')}`;
const line = (href, tone, title, text) => h('a.item', { href }, dot(tone), h('span', {}, h('b', {}, title), text && h('small', {}, text)));
const toneOf = (i) => (cutBy(i) != null ? 'warn' : { on: 'ok', off: 'grey', unknown: 'grey', none: seated(i) || i.kind !== 'desk' ? 'grey' : 'open' }[power(i)]);
const itemLine = (i) => line(`#/floor/${i.floor_id}/${i.id}`, toneOf(i), nameOf(i), [i.person && i.label, i.kind === 'desk' && !seated(i) ? 'Free' : i.device || i.model].filter(Boolean).join(', '));
const back = (f) => h('a.back', { href: `#/floor/${f.id}` }, icon('left'), f.name);

// What one camera sees, and the few settings that decide it.
function cameraPart(i, { f, edit, onPose, onPosed, onAim }) {
  const v = sight(f, i), p = pose(i), round = isRound(i), rooms = roomsIn(f, i), doors = f.rooms.filter((r) => r.door && seesDoor(v, r)), desks = f.items.filter((x) => x.kind === 'desk' && v.sees(x.x, x.y));
  const slide = (name, label, min, max, step, unit) => { const out = h('output', {}, `${p[name]}${unit}`), e = h('input', { type: 'range', name, min, max, step, value: p[name], 'aria-label': label, oninput: () => { out.textContent = `${e.value}${unit}`; onPose({ [name]: Number(e.value) }); }, onchange: () => onPosed({ [name]: Number(e.value) }) }); return h('label.slide', {}, h('span', {}, label), out, e); };
  return [
    head('What it sees', !edit && canEdit() && h('button.small', { type: 'button', onclick: onAim }, 'Change')),
    edit ? h('div.aimbox', {}, h('div.seg', { role: 'group', 'aria-label': 'Kind of view' }, [['cone', 'One direction'], ['round', 'All around']].map(([k, t]) => h('button', { type: 'button', name: k, 'aria-pressed': String(p.view === k), onclick: () => p.view !== k && onPosed({ view: k }) }, t))),
      !round && slide('aim', 'Points to', 0, 355, 5, '°'), !round && slide('angle', 'How wide', 10, 180, 5, '°'), slide('reach', 'How far', 1, 40, 0.5, ' m'), h('p.muted.small', {}, round ? 'Drag the dot on the plan to set how far.' : 'Or drag the two dots on the plan.'))
      : h('p', {}, round ? `All around, up to ${p.reach} m.` : `One direction, ${p.angle}° wide, up to ${p.reach} m.`),
    rooms.length > 0 && h('dl', {}, rooms.map(([r, n]) => row(r.name, `${Math.max(1, n)}% in view`))),
    h('dl', {}, row('Doors it watches', doors.length ? doors.map((r) => r.name).join(', ') : 'None')),
    desks.length > 0 && h('div.state.warn', { style: 'margin-top:10px' }, h('b', {}, `${plural(desks.length, 'desk')} in view`), h('p', {}, 'The people there should know. Turn it a little if that was not the idea.')),
    h('p.muted.small', { style: 'margin-top:10px' }, 'Worked out from the walls, with doors closed. Tall furniture can hide more, so check the real picture too.'),
  ];
}
function coverPart(f) {
  const c = coverage(f), dark = f.rooms.filter((r) => !c.rooms.get(r.id)), open = c.doors.filter(([, seen]) => !seen);
  if (!c.cams) return [h('h2.big', {}, 'No cameras on this floor'), h('p.muted', {}, canEdit() ? 'Choose Edit the plan, then Camera, and click where it hangs.' : 'Nothing is watched here.')];
  return [h('h2.big', {}, `${c.all}% of this floor is in view`), h('p.muted', {}, `${plural(c.cams, 'camera')}. Click one to see what it covers.`),
    head('Cameras'), h('div.list', {}, f.items.filter((i) => i.kind === 'camera').map((i) => line(`#/floor/${f.id}/${i.id}`, toneOf(i) === 'open' ? 'grey' : toneOf(i), i.label, `${isRound(i) ? 'All around' : 'One direction'}, ${Math.round(sight(f, i).area)} m²`))),
    open.length > 0 && [head('Doors nobody watches'), h('div.list', {}, open.map(([r]) => line(`#/floor/${f.id}/room/${r.id}`, 'warn', r.name, r.kind === 'server' ? 'Worth a camera: this is the server room' : '')))],
    dark.length > 0 && [head('Rooms without a view'), h('div.list', {}, dark.map((r) => line(`#/floor/${f.id}/room/${r.id}`, 'grey', r.name, ROOM[r.kind])))]];
}

export function overviewPanel({ f, edit, lens, onFill }) {
  if (lens === 'see' && !edit) return coverPart(f);
  const c = counts(f.items), hubs = [...new Set(f.items.map((i) => i.switch_id).filter(Boolean))], old = f.items.filter((i) => oldness(i) === 'ended'), soon = f.items.filter((i) => oldness(i) === 'soon'), loose = f.items.filter((i) => i.device && i.switch_id == null);
  if (edit) return [h('h2.big', {}, 'Edit the plan'), h('div.how', {}, ...[['Room', 'pick it on the left, then drag from corner to corner. Click a room to pull its corners.'], ['Desks', 'set how many, then click where they go. They number themselves.'], ['Move', 'drag anything. Hold Shift and drag on the floor to pick many at once.'], ['Keys', 'R turns, Delete removes, arrows nudge, Ctrl+Z takes it back.']].map(([a, b]) => h('p', {}, h('b', {}, a), ' ', b))), h('div.stack', {}, h('button', { type: 'button', onclick: onFill, disabled: !c.desks.length }, icon('up'), 'Fill desks from a spreadsheet')), h('p.muted.small', { style: 'margin-top:12px' }, 'Everything is saved as you go.')];
  const ids = new Set(f.items.map((i) => i.id)), folk = new Set(f.items.map((i) => i.person_id).filter(Boolean)), nets = new Set(hubs), tix = openTickets((t) => !t.parent_id && (ids.has(t.item_id) || nets.has(t.system_id) || (!t.system_id && folk.has(t.requester_id))));
  const teams = Object.entries(c.desks.filter((i) => i.team && seated(i)).reduce((o, i) => ({ ...o, [i.team]: (o[i.team] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
  return [
    h('h2.big', {}, f.name), c.desks.length > 0 && h('div.specs', { style: 'margin-top:12px' }, [[c.people, c.people === 1 ? 'person' : 'people'], [c.known ? c.on : '?', 'computers on'], [c.free, c.free === 1 ? 'free desk' : 'free desks']].map(([a, b]) => h('div', {}, h('b', {}, a), h('span', {}, b)))),
    old.length + soon.length + loose.length > 0 && [head('Needs attention'), h('div.list', {}, old.length > 0 && fold('down', `${plural(old.length, 'computer')} out of warranty`, old), soon.length > 0 && fold('warn', `${plural(soon.length, 'warranty', 'warranties')} ending within 60 days`, soon), loose.length > 0 && fold('grey', `${plural(loose.length, 'computer')} with no switch filled in`, loose))],
    tix.length > 0 && [head(tix.length === 1 ? '1 open ticket here' : `${tix.length} open tickets here`), h('div.list', {}, tix.slice(0, 6).map(ticketLine))],
    hubs.length > 0 && [head('Connected through'), h('div.list', {}, hubs.map((id) => { const d = f.items.filter((i) => i.switch_id === id), n = d.filter((i) => i.kind === 'desk').length; return line(`#/floor/${f.id}?switch=${id}`, TONE[ev()?.of.get(id)?.state], S.ix.systems.get(id)?.name, `${plural(n, 'desk')}${d.length > n ? ` and ${plural(d.length - n, 'other thing')}` : ''} on this floor`); }))],
    f.rooms.length > 0 && [head('Rooms'), h('div.list', {}, f.rooms.map((r) => { const k = counts(inRoom(f, r)); return line(`#/floor/${f.id}/room/${r.id}`, k.desks.some((i) => cutBy(i) != null) ? 'warn' : k.known ? 'ok' : 'grey', r.name, k.desks.length ? `${plural(k.people, 'person', 'people')}, ${plural(k.desks.length, 'desk')}` : ROOM[r.kind] === r.name ? '' : ROOM[r.kind]); }))],
    teams.length > 0 && [head('Teams'), h('dl', {}, teams.map(([t, n]) => row(t, n)))],
    S.office.names_hidden && h('p.muted.small', { style: 'margin-top:14px' }, 'Names are hidden for people who can only look.'),
  ];
}
const inRoom = (f, r) => f.items.filter((i) => roomOf(f, i) === r);
const fold = (tone, text, items) => h('details.fold', {}, h('summary.item', {}, dot(tone), h('b', {}, text)), items.map(itemLine));

export function roomPanel(r, { f, edit, onRoom, onRemove }) {
  const list = inRoom(f, r).filter((i) => !['plant', 'table'].includes(i.kind)), c = counts(list), rest = list.filter((i) => i.kind !== 'desk');
  return [
    !edit && back(f), h('div.title', {}, h('div', {}, h('h2.big', {}, r.name), h('p.muted', {}, [ROOM[r.kind], `${r.w} × ${r.d} m`, c.desks.length ? `${c.people} of ${plural(c.desks.length, 'desk')} taken` : ''].filter(Boolean).join(', '))), canEdit() && h('button', { type: 'button', onclick: () => onRoom(r) }, icon('edit'), 'Edit')),
    edit && h('button.small', { type: 'button', onclick: onRemove }, icon('trash'), 'Remove room'),
    c.desks.length > 0 && [head('Desks'), h('div.list', {}, c.desks.sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true })).map(itemLine))], rest.length > 0 && [head('Equipment'), h('div.list', {}, rest.map(itemLine))], !list.length && h('p.muted', {}, 'Nothing stands here yet.'),
  ];
}

export function switchPanel(id, { f, onTry }) {
  const n = cutOff(spread(S.ix, [id])), s = S.ix.systems.get(id), here = pluggedInto(id), used = here.map((i) => Number(i.switch_port)).filter(Boolean), size = Number(/(\d+)[ -]port/i.exec(s.model || '')?.[1]) || 0, st = ev()?.of.get(id);
  return [
    back(f), h('div.title', {}, h('div', {}, h('h2.big', {}, s.name), h('p.muted', {}, [s.model, s.ip].filter(Boolean).join(', '))), h('a.btn', { href: `#/map/${id}` }, 'On the map')),
    h('div.state.' + TONE[st?.state], {}, h('b', {}, TAG[st?.state] || "Can't tell"), h('p', {}, n ? `If it stops, ${plural(n, 'person loses', 'people lose')} the network.` : 'No desks hang on it.')),
    h('div.stack', {}, h('button', { type: 'button', 'aria-pressed': String(trying().has(id)), onclick: () => onTry(id) }, trying().has(id) ? 'Stop pretending' : 'Pretend it stopped')),
    size > 0 && used.length > 0 && [head(`Ports, ${size - new Set(used).size} of ${size} look free`), h('div.ports', {}, Array.from({ length: size }, (_, n) => { const i = here.find((x) => Number(x.switch_port) === n + 1); return i ? h('a', { href: `#/floor/${i.floor_id}/${i.id}`, title: `Port ${n + 1}: ${nameOf(i)}`, 'aria-label': `Port ${n + 1}: ${nameOf(i)}` }, n + 1) : h('span', { title: `Port ${n + 1}: nothing filled in` }, n + 1); })), h('p.muted.small', {}, 'From what people filled in. Links between switches may not be listed.')],
    head('Connected'), h('div.list', {}, here.sort((a, b) => (Number(a.switch_port) || 999) - (Number(b.switch_port) || 999) || a.label.localeCompare(b.label)).map((i) => line(`#/floor/${i.floor_id}/${i.id}`, toneOf(i), nameOf(i), [i.switch_port && `Port ${i.switch_port}`, i.person && i.label, i.floor_id !== f.id && S.office.by.get(i.floor_id).name].filter(Boolean).join(', ')))),
  ];
}

export function manyPanel(list, { onTurn, onRemove, onMany }) {
  const c = counts(list), nets = S.ix.doc.systems.filter((s) => s.kind === 'network'), team = h('input', { type: 'text', maxLength: 60, placeholder: 'Engineering', 'aria-label': 'Team' }), hub = h('select', { 'aria-label': 'Switch' }, h('option', { value: '' }, 'Pick a switch'), nets.map((s) => h('option', { value: s.id }, s.name)));
  return [
    h('h2.big', {}, `${plural(list.length, 'thing')} chosen`), h('p.muted', {}, c.desks.length ? plural(c.desks.length, 'desk') : ''),
    h('div.tags', {}, h('button', { type: 'button', onclick: onTurn }, icon('turn'), 'Turn'), h('button', { type: 'button', onclick: onRemove }, icon('trash'), 'Remove')),
    head('Same team for all'), h('form.inline', { onsubmit: (e) => { e.preventDefault(); if (team.value.trim()) onMany({ team: team.value.trim() }); } }, team, h('button', { type: 'submit' }, 'Set')),
    nets.length > 0 && [head('Same switch for all'), h('form.inline', { onsubmit: (e) => { e.preventDefault(); if (hub.value) onMany({ switch_id: Number(hub.value) }); } }, hub, h('button', { type: 'submit' }, 'Set'))],
  ];
}

const POWER = { on: ['ok', 'The computer is on', ''], off: ['grey', 'The computer is off', 'Or its firewall ignores our question. Either way, no alarm is raised.'], unknown: ['grey', "We can't tell if it's on", 'The first look is on its way, or the checker is quiet.'] };
export function itemPanel(i, x) {
  const { f, edit, onEdit, onRack, onRemove, onTurn, onFind } = x;
  const r = roomOf(f, i), sup = S.ix.suppliers.get(i.supplier_id), cut = cutBy(i), p = power(i), seen = S.status?.desks?.[i.id]?.seen, link = linked(i), old = oldness(i), left = i.warranty_until ? daysLeft(i.warranty_until) : null, way = wayOut(i), agent = i.kind === 'desk' && agentOf(i), person = i.kind === 'desk' && i.person_id && S.people.find((p) => p.id === i.person_id);
  const st = cut != null ? ['warn', trying().size ? 'It would lose the network' : 'It lost the network', trying().size ? 'This is only a try-out.' : `${S.ix.systems.get(cut)?.name} isn't answering.`] : link ? [TONE[link.state], TAG[link.state], ''] : i.kind === 'desk' ? (i.device ? POWER[p] || ['grey', 'Nobody can tell if it is on', 'Fill in its IP address to see that here.'] : seated(i) ? ['grey', 'No computer filled in', ''] : ['ok', 'This desk is free', i.outlet ? `Wall socket ${i.outlet} is ready${way.length ? ', and it is already connected' : ''}.` : '']) : p === 'on' ? ['ok', 'It answers', ''] : p === 'off' ? ['warn', "It isn't answering", 'It may be switched off or asleep.'] : null;
  return [
    edit ? null : back(f),
    h('div.title', {}, h('div', {}, h('h2.big', {}, i.taken ? 'Taken' : nameOf(i)), h('p.muted', {}, [i.person || i.taken ? `Desk ${i.label}` : ITEM[i.kind], i.team && i.team !== r?.name && i.team, r?.name].filter(Boolean).join(', '))), canEdit() && h('button', { type: 'button', onclick: () => onEdit(i) }, icon('edit'), 'Edit')),
    edit && h('div.tags', { style: 'margin-bottom:12px' }, h('button.small', { type: 'button', onclick: onTurn }, icon('turn'), 'Turn'), h('button.small', { type: 'button', onclick: onRemove }, icon('trash'), 'Remove')),
    st && h('div.state.' + st[0], {}, h('b', {}, st[1]), (st[2] || (p === 'off' && seen)) && h('p', {}, p === 'off' && seen && cut == null ? `Last seen ${when(seen)}. ${st[2]}` : st[2])),
    person && !edit && h('dl', { style: 'margin-top:12px' }, row('Phone', person.phone && h('a', { href: tel(person.phone) }, person.phone)), row('Person', h('a', { href: `#/people/${person.id}` }, 'Licences, tickets and more'))),
    !edit && !['plant', 'table'].includes(i.kind) && ticketsAbout((t) => t.item_id === i.id || (person && t.requester_id === person.id && !t.system_id), { item_id: i.id, requester_id: person?.id }, i.person ? `${i.person}'s desk` : i.label),
    i.kind === 'camera' && cameraPart(i, x),
    i.kind === 'rack' && rackDrawing(i, onRack),
    (i.switch_id || i.outlet) && [head('Its way to the network'), h('ol.way', {}, h('li', {}, h('b', {}, i.device || i.label)), i.outlet && h('li', {}, `Wall socket ${i.outlet}`), way.map((id, n) => h('li', {}, sysTag(id), n === 0 && i.switch_port && h('span', {}, `port ${i.switch_port}`))), !way.length && h('li.muted', {}, 'Not connected to a switch yet')),
      i.switch_id && h('a.manage', { href: `#/floor/${f.id}?switch=${i.switch_id}` }, `Everyone on ${S.ix.systems.get(i.switch_id)?.name}`)],
    [i.device, i.maker, i.model, i.serial, i.os, i.ip, i.warranty_until, i.supplier_id].some(Boolean) && [head(i.kind === 'desk' ? 'Computer' : 'Details'), h('dl', {}, row('Name', S.office.names_hidden ? '' : i.device), row('Maker', i.maker), row('Model', i.model), row('Runs', i.os), row('Address', i.ip, copyBtn(i.ip, 'address')), row('Serial number', i.serial, i.serial && copyBtn(i.serial, 'serial number')),
      row('Warranty', left != null && h('span', { class: { ended: 'bad', soon: 'warnt' }[old] }, `${day(i.warranty_until)}${left < 0 ? ', ended' : left < 60 ? `, ${plural(left, 'day')} left` : ''}`)), row('Supplier', sup && h('a', { href: `#/suppliers?id=${sup.id}` }, sup.name)), row('Call', sup?.phone && h('a', { href: tel(sup.phone) }, sup.phone), sup?.phone && copyBtn(sup.phone, 'number')))],
    agent && h('div.list', {}, line(`#/apps/${agent.id}`, agent.behind ? 'warn' : 'ok', 'Installed apps', !agent.scanned ? 'The first list is on its way' : agent.behind ? `${plural(agent.behind, 'app')} to update` : 'Nothing to update')),
    i.notes && [head('Notes'), h('p.pre', {}, i.notes)],
    i.system_id && h('div.stack', {}, h('a.btn', { href: `#/map/${i.system_id}` }, `${S.ix.systems.get(i.system_id)?.name} on the map`)),
    !edit && h('div.stack', {}, canEdit() && i.kind === 'desk' && S.office.loose.some(isSpare) && h('button', { type: 'button', onclick: () => swapForm({ desk: i }) }, i.device ? 'Swap the computer for a spare' : 'Put a spare computer here'), h('button', { type: 'button', onclick: onFind }, 'Show it up close')),
  ];
}

// The rack from the front, one row per slot, top slot first.
function rackDrawing(i, onRack) {
  const n = i.units || 42, slots = i.slots || [], used = slots.reduce((t, s) => t + s.h, 0), at = new Map(slots.map((s) => [s.u + s.h - 1, s])), rows = [];
  for (let u = n; u >= 1;) {
    const s = at.get(u);
    if (s) { const st = s.system_id && ev()?.of.get(s.system_id)?.state, name = s.system_id ? S.ix.systems.get(s.system_id)?.name : s.name; rows.push(h(s.system_id ? 'a.gear' : 'div.gear.plain', { ...(s.system_id ? { href: `#/map/${s.system_id}` } : {}), class: `gear ${s.system_id ? TONE[st] || '' : 'dull'}`, style: `height:${Math.max(24, s.h * 15)}px` }, h('span', {}, s.h > 1 ? `${u} to ${s.u}` : u), h('b', {}, name), s.system_id && dot(TONE[st]))); u -= s.h; } else { let k = 0; while (u >= 1 && !at.has(u)) { k++; u--; } rows.push(h('div.gap', { style: `height:${Math.min(54, 12 + k * 4)}px` }, `${plural(k, 'free slot')}`)); }
  }
  return [head(`Inside, ${n - used} of ${n} slots free`, canEdit() && h('button.small', { type: 'button', onclick: () => onRack(i) }, 'Change')), h('div.cabinet', {}, rows)];
}
