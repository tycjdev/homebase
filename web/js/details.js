// The panel beside the map: everything about one system, or what needs attention.
import { get, post } from './api.js';
import { day, daysLeft, h, icon, listed, money, plural, size, toast, when } from './dom.js';
import { checkForm, saveNeeds, systemForm } from './forms.js';
import { downstream, effect, spread, weakSpots } from './model.js';
import { ticketsAbout } from './helpdesk.js';
import { counts, cutOff, pluggedInto } from './office.js';
import { S, canEdit, poll, refresh } from './state.js';
import { copy, dot } from './ui.js';
import { CHECK_KIND, KIND, TAG, TONE, fullName, story, useSay, who } from './words.js';

const FIELD = { place_id: 'place', kind: 'type', ip: 'address', os: 'runs', cores: 'cores', ram_gb: 'RAM', disk_gb: 'disk', disk_used_gb: 'disk used', maker: 'maker', model: 'model', serial: 'serial number', supplier_id: 'supplier', support_phone: 'support number', support_until: 'support end', owner: 'owner', location: 'spot', monthly_cost: 'cost', notes: 'notes', name: 'name', interval_s: 'how often', target: 'address', expect_text: 'expected words', slow_ms: 'slow limit', enabled: 'on or off', is_active: 'account on', role: 'role', alerts: 'alerts', email: 'email', phone: 'phone', website: 'website', account: 'account number', people: 'people', currency: 'currency', anchor: 'anchor address', password: 'password', team: 'team', requester_id: 'who asked', assignee_id: 'who has it', status: 'state', priority: 'how soon', title: 'title', body: 'text', seats: 'seats', renews_on: 'renewal date', device: 'computer name', person: 'who has it', label: 'name', warranty_until: 'warranty end', timezone: 'time zone', open_from: 'opening hour', open_to: 'closing hour', open_days: 'open days', goals: 'promised hours', hide_names: 'names hidden', staff: 'for everyone' };
const say = (k, v) => {
  if (v == null || v === '') return 'nothing';
  if (k === 'supplier_id') return S.ix.suppliers.get(v)?.name || 'a removed supplier';
  if (k === 'place_id') return S.ix.places.get(v)?.name || 'a removed place';
  if (k === 'kind') return KIND[v] || CHECK_KIND[v] || v;
  if (k === 'monthly_cost') return money(v);
  if (k === 'support_until') return day(v);
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  return /_gb$/.test(k) ? size(v) : String(v).slice(0, 80);
};
export const changeLine = (c) => {
  const f = Object.entries(c.fields || {});
  return f.length ? f.map(([k, [a, b]]) => h('small', {}, k in FIELD ? (a == null || a === '' ? `Set ${FIELD[k]} to ${say(k, b)}` : `Changed ${FIELD[k]} from ${say(k, a)} to ${say(k, b)}`) : [a, b].every((x) => x != null) ? `${k}: ${a} → ${b}` : a == null ? `${k[0].toUpperCase() + k.slice(1)}: ${b}` : `${k[0].toUpperCase() + k.slice(1)}: ${a}`)) : null;
};

const row = (label, value, extra) => value != null && value !== '' && h('div.kv', {}, h('dt', {}, label), h('dd', {}, h('span', {}, value), extra));
const copyBtn = (v, what) => h('button.icon.plain', { type: 'button', 'aria-label': `Copy the ${what}`, title: 'Copy', onclick: () => copy(v) }, icon('copy'));
const head = (text, btn) => h('h3', {}, h('span', {}, text), btn);
const link = (ix, id, ev) => { const st = ev.of.get(id), t = TONE[st?.state]; return h('a.tag', { href: `#/map/${id}` }, dot(t), fullName(ix, id)); };

// Where it stands in the building, and which desks hang on it.
function onFloor(id) {
  const spot = S.office.racked.get(id), here = pluggedInto(id), desks = here.filter((i) => i.kind === 'desk'), floors = [...new Set(here.map((i) => i.floor_id))];
  return [
    here.length > 0 && [head('Connected here'), h('p', {}, h('b', {}, plural(desks.length, 'desk')), here.length > desks.length ? ` and ${plural(here.length - desks.length, 'other thing')}.` : '.'), h('div.tags', {}, floors.map((f) => h('a.tag', { href: `#/floor/${f}?switch=${id}` }, icon('cube'), `See them on ${S.office.by.get(f).name}`)))],
    spot && [head('Where it is'), h('a.tag', { href: `#/floor/${spot.floor.id}/${spot.rack.id}` }, icon('cube'), `${spot.rack.label}, slot ${spot.slot.u}, ${spot.floor.name}`)],
  ].filter(Boolean);
}

const uptimes = new Map(); // small memory, so the panel doesn't flicker on every refresh
// Only in the sample company: really stop a made-up machine and watch what happens.
const demoStop = (s, st) => { const off = st.state === 'down'; return h('div.demo', {}, h('p', {}, h('b', {}, 'Sample company: '), off ? 'this made-up machine is stopped.' : 'see what happens when this really stops.'), h('button.small', { type: 'button', onclick: async (e) => { e.target.disabled = true; try { await post(`/demo/systems/${s.id}`, { stopped: !off }); toast(off ? 'Coming back in a few seconds' : 'Stopping it. Watch the map'); [2500, 5000, 9000].forEach((ms) => setTimeout(() => poll().catch(() => {}), ms)); } catch (x) { toast(x.message, true); e.target.disabled = false; } } }, off ? 'Bring it back' : 'Make it stop')); };
export function systemPanel({ ix, ev, id, past, practice, onPractice, live }) {
  const s = ix.systems.get(id), st = ev.of.get(id), place = ix.places.get(s.place_id), sup = ix.suppliers.get(s.supplier_id), az = S.azure[id], edit = canEdit() && !past;
  const [title, how] = story(ix, id, st, { past, practice: practice.size > 0, checker: S.status?.checker.blind ? 'The checker has lost its connection, so this is the last known state: fine.' : null });
  const stopped = spread(ix, [id]), e = effect(ix, stopped), others = [...stopped.keys()].filter((x) => x !== id), needs = ix.needs.get(id), phone = s.support_phone || sup?.phone;
  const own = new Set([...downstream(ix, id)].filter((x) => x !== id && !stopped.has(x)));
  const pct = s.disk_gb && s.disk_used_gb != null ? Math.round((s.disk_used_gb / s.disk_gb) * 100) : null, left = s.support_until ? daysLeft(s.support_until) : null;
  const sets = {}; needs.forEach((n) => { if (n.either != null) (sets[n.either] ||= []).push(n.needs_id); });

  const checks = h('div.checks'), up = h('p.muted.small'), log = h('details.group.log', { ontoggle: () => log.open && !log.dataset.got && loadLog() }, h('summary', {}, 'Changes'), h('div'));
  async function loadChecks() {
    const list = await get(`/systems/${id}/checks`);
    if (!live()) return;
    checks.replaceChildren(...(list.length ? list.map((c) => {
      const tone = !c.enabled ? 'grey' : { up: 'ok', warn: 'warn', down: 'down', none: 'grey' }[c.state];
      const inner = [dot(tone), h('span', {}, h('b', {}, c.target.replace(/^https?:\/\//, '')), h('small', {}, `${CHECK_KIND[c.kind]}${!c.enabled ? ', switched off' : c.state === 'none' ? ', waiting for the first result' : c.reason ? `: ${c.reason}` : ', works'}`))];
      return edit ? h('button.item', { type: 'button', onclick: () => checkForm(s, c, loadChecks) }, inner) : h('div.item', {}, inner);
    }) : [h('p.muted', {}, 'Nothing checks this system, so the map can only show what it connects to.')]));
  }
  async function loadUp() {
    const u = await get(`/systems/${id}/uptime?days=30`);
    const text = u.percent == null ? '' : `Worked ${u.percent === 100 ? '100' : u.percent.toFixed(u.percent > 99 ? 2 : 1)}% of the ${(Date.now() - new Date(u.since)) / 864e5 < 29 ? `time since ${day(u.since)}` : 'last 30 days'}${u.problems ? `, down ${u.problems === 1 ? 'once' : u.problems + ' times'}` : ''}.`;
    uptimes.set(id, text); if (live()) up.textContent = text;
  }
  async function loadLog() {
    log.dataset.got = 1; const list = await get(`/changes?system_id=${id}&limit=30`);
    log.lastElementChild.replaceChildren(...(list.length ? list.map((c) => h('div.change', {}, h('b', {}, c.summary), changeLine(c), h('small', {}, `${c.who}, ${when(c.at)}`))) : [h('p.muted', {}, 'Nothing yet.')]));
  }
  up.textContent = uptimes.get(id) || '';
  loadChecks().catch(() => {}); if (st.checks) loadUp().catch(() => {});

  return [
    h('a.back', { href: '#/map' }, icon('left'), 'Overview'),
    h('div.title', {}, h('div', {}, h('h2.big', {}, s.name), h('p.muted', {}, `${KIND[s.kind]} at ${place.name}`)), edit && h('button', { type: 'button', onclick: () => systemForm(s) }, icon('edit'), 'Edit')),
    h('div.state.' + TONE[st.state], {}, h('b', {}, title), how && h('p', {}, how), st.cause != null && st.cause !== id && h('a', { href: `#/map/${st.cause}` }, `Go to ${fullName(ix, st.cause)}`)),
    phone && ['down', 'stopped', 'warn'].includes(st.state) && st.cause !== null && st.cause === id && h('a.btn.go.call', { href: `tel:${phone.replace(/[^\d+]/g, '')}` }, icon('phone'), `Call ${sup?.name || 'support'}, ${phone}`),

    S.demo && edit && st.checks > 0 && demoStop(s, st),
    ...(past ? [] : ticketsAbout((t) => t.system_id === id && !t.parent_id, { system_id: id }, fullName(ix, id))),

    head('If it stops', !past && h('button.small', { type: 'button', 'aria-pressed': String(practice.has(id)), onclick: () => onPractice(id) }, practice.has(id) ? 'Undo' : 'Try it on the map')),
    h('p', {}, e.uses.length ? [h('b', {}, `${listed(e.uses.map((u) => useSay(ix, u)), 5)}`), ` would stop. ${who(e) ? `${who(e)[0].toUpperCase() + who(e).slice(1)} would notice.` : ''}`] : cutOff(stopped) ? '' : 'Nothing people use would stop, as far as the map knows.', cutOff(stopped) > 0 && [h('b', {}, `${e.uses.length ? ' ' : ''}${plural(cutOff(stopped), 'person', 'people')}`), ' would lose the network at their desk.']),
    others.length > 0 && h('div.tags', {}, others.slice(0, 8).map((x) => link(ix, x, ev)), others.length > 8 && h('span.muted', {}, `and ${others.length - 8} more`)),
    own.size > 0 && h('p.muted.small', {}, `${listed([...own].map((x) => fullName(ix, x)), 3)} ${own.size === 1 ? 'uses' : 'use'} it too but ${own.size === 1 ? 'has' : 'have'} a backup.`),

    ...onFloor(id),

    head('It needs', edit && h('button.small', { type: 'button', onclick: () => saveNeeds(s) }, 'Change')),
    needs.length ? h('div.tags', {}, needs.filter((n) => n.either == null).map((n) => link(ix, n.needs_id, ev)), Object.values(sets).map((ids) => h('div.either', {}, h('small', {}, 'Any one of these is enough'), ids.map((x) => link(ix, x, ev))))) : h('p.muted', {}, 'Nothing. It works on its own.'),

    head('Checks', edit && h('button.small', { type: 'button', onclick: () => checkForm(s, null, loadChecks) }, 'Add')), checks, up,

    (s.cores || s.ram_gb || s.disk_gb) && [head('Size'), h('div.specs', {}, s.cores && h('div', {}, h('b', {}, s.cores), h('span', {}, s.cores === 1 ? 'core' : 'cores')), s.ram_gb && h('div', {}, h('b', {}, size(s.ram_gb)), h('span', {}, 'RAM')), s.disk_gb && h('div', {}, h('b', {}, size(s.disk_gb)), h('span', {}, 'disk')))],
    pct != null && h('div.disk' + (pct >= 85 ? '.full' : ''), {}, `${size(s.disk_used_gb)} of ${size(s.disk_gb)} used, ${pct}%${pct >= 85 ? '. Getting full' : ''}`, h('i', { style: `--w:${pct}%` })),

    head('Details'),
    h('dl', {}, row('Address', s.ip, copyBtn(s.ip, 'address')), row('Runs', s.os), row('Maker', s.maker), row('Model', s.model), row('Serial number', s.serial, s.serial && copyBtn(s.serial, 'serial number')),
      row('Supplier', sup && h('a', { href: `#/suppliers?id=${sup.id}` }, sup.name)), row('Support number', phone && h('a', { href: `tel:${phone.replace(/[^\d+]/g, '')}` }, phone), phone && copyBtn(phone, 'number')),
      row('Support ends', left != null && h('span', { class: left < 0 ? 'bad' : left < 60 ? 'warnt' : null }, `${day(s.support_until)}${left < 0 ? ', ended' : left < 60 ? `, ${plural(left, 'day')} left` : ''}`)),
      row('Looked after by', s.owner), row('Exact spot', s.location), row('Cost a month', s.monthly_cost != null && money(s.monthly_cost)), row('Notes', s.notes && h('span.pre', {}, s.notes))),
    edit && missing(s).length > 0 && h('p.muted.small', {}, `Still missing: ${listed(missing(s).map((k) => MISSING[k]), 9)}. `, h('button.link', { type: 'button', onclick: () => systemForm(s, { focus: missing(s)[0] }) }, 'Fill it in')),

    az && [head('In Azure'), h('dl', {}, row('State', az.gone ? h('span.warnt', {}, 'No longer in Azure') : { running: 'Running', deallocated: 'Switched off, no compute cost' }[az.power] || az.power || 'Unknown'), row('Size', az.size), row('Region', az.region), row('Public address', az.public_ip), row('This month so far', az.cost_month != null && money(az.cost_month, true)), row('Last month', az.cost_last != null && money(az.cost_last, true))), S.status?.azure.costs_at && h('p.muted.small', {}, `Costs as of ${when(S.status.azure.costs_at)}.`)],

    log,
    h('p.muted.small.confirmed', {}, s.confirmed_at ? `Details last confirmed ${day(s.confirmed_at)}. ` : 'Nobody has confirmed these details yet. ', edit && h('button.link', { type: 'button', onclick: async () => { try { await post(`/systems/${id}/confirm`); await refresh(); toast('Marked as still right'); } catch (x) { toast(x.message, true); } } }, 'Still right')),
  ];
}

export const MISSING = { ip: 'address', supplier_id: 'supplier', support_until: 'support end date', owner: 'who looks after it', monthly_cost: 'cost' };
export const missing = (s) => Object.keys(MISSING).filter((k) => (s[k] == null || s[k] === '') && !(k === 'ip' && s.kind === 'service'));

// ---- nothing selected: what needs a person
export function attention(ix, ev) {
  const out = [], live = S.status;
  for (const [id, c] of ev.cause) {
    if (id !== c) continue;
    const st = ev.of.get(id), cut = cutOff(new Set([...ev.cause].filter(([, c]) => c === id).map(([x]) => x))), hit = ev.uses.filter((u) => u.cause === id), more = [...ev.cause.values()].filter((x) => x === id).length - 1;
    out.push({ rank: 0, tone: 'down', href: `#/map/${id}`, title: `${fullName(ix, id)} isn't answering`, text: [hit.length ? `Stops ${listed(hit.map((u) => useSay(ix, u)), 3)}.` : cut ? `${plural(cut, 'person', 'people')} lost the network.` : more ? `${plural(more, 'other system')} affected.` : 'Nobody is affected.', st.since && `Since ${when(st.since)}.`].filter(Boolean).join(' ') });
  }
  for (const [id, st] of ev.of) if (st.state === 'warn') out.push({ rank: 1, tone: 'warn', href: `#/map/${id}`, title: `${fullName(ix, id)} needs a look`, text: `${st.reason || 'Something is off'}.` });
  for (const o of ev.odd) out.push({ rank: 2, tone: 'warn', href: `#/map/${o.id}`, title: 'The map may be wrong here', text: `${fullName(ix, o.id)} still works although ${fullName(ix, o.needs)}, which it should need, is down.` });
  for (const s of ix.doc.systems) {
    if (s.support_until) { const d = daysLeft(s.support_until); if (d < 60) out.push({ rank: 3 + Math.max(0, d) / 100, tone: 'warn', href: `#/map/${s.id}`, title: d < 0 ? `Support for ${fullName(ix, s.id)} has ended` : `Support for ${fullName(ix, s.id)} ends in ${plural(d, 'day')}`, text: `${day(s.support_until)}${ix.suppliers.get(s.supplier_id) ? `. Talk to ${ix.suppliers.get(s.supplier_id).name}` : ''}.` }); }
    if (s.disk_gb && s.disk_used_gb / s.disk_gb >= 0.85) out.push({ rank: 4, tone: 'warn', href: `#/map/${s.id}`, title: `${fullName(ix, s.id)} is ${Math.round((s.disk_used_gb / s.disk_gb) * 100)}% full`, text: `${size(s.disk_gb - s.disk_used_gb)} left of ${size(s.disk_gb)}.` });
    if (S.azure[s.id]?.gone) out.push({ rank: 5, tone: 'warn', href: `#/map/${s.id}`, title: `${fullName(ix, s.id)} is gone from Azure`, text: 'If that was on purpose, take it off the map.' });
  }
  const late = (live?.tickets || []).filter((t) => t.late && !t.parent_id && !t.outage);
  if (late.length) out.push({ rank: 1.5, tone: 'warn', href: late.length === 1 ? `#/tickets/${late[0].id}` : '#/tickets', title: late.length === 1 ? 'A ticket is late' : `${late.length} tickets are late`, text: listed(late.map((t) => t.title), 2) + '.' });
  if (live?.azure.waiting) out.push({ rank: 6, tone: 'warn', href: '#/azure', title: `${plural(live.azure.waiting, 'Azure machine')} not on the map`, text: 'See what they cost and where they belong.' });
  if (live?.azure.error) out.push({ rank: 5, tone: 'warn', href: '#/azure', title: "Azure couldn't be read", text: live.azure.error });
  return out.sort((a, b) => a.rank - b.rank);
}

const item = (i) => h('a.item', { href: i.href }, dot(i.tone), h('span', {}, h('b', {}, i.title), h('small', {}, i.text)));
let allShown = false;
export function overviewPanel({ ix, ev, past, redraw }) {
  if (!ix.doc.systems.length) return [h('h2.big', {}, 'Start here'), h('p', {}, 'Your map is ready for its first system.'), canEdit() ? h('div.stack', {}, h('button.go', { type: 'button', onclick: () => systemForm(null) }, icon('plus'), 'Add a system'), h('a.btn', { href: '#/import' }, icon('up'), 'Bring in a spreadsheet')) : h('p.muted', {}, 'Ask someone who can edit to add systems.')];
  const list = past ? attention(ix, ev).filter((i) => i.rank < 2) : attention(ix, ev), weak = weakSpots(ix).filter((w) => w.people || w.customers).slice(0, 5), short = !allShown && list.length > 7;
  return [
    h('h2.big', {}, list.length ? 'Needs attention' : 'Nothing needs attention'), !list.length && h('p.muted', {}, past ? 'No problems were seen at this moment.' : 'No problems, no support running out, no full disks.'),
    h('div.list', {}, (short ? list.slice(0, 6) : list).map(item)), short && h('button.small', { type: 'button', onclick: () => { allShown = true; redraw(); } }, `Show ${list.length - 6} more`),
    !past && weak.length > 0 && [head('What the most people depend on'), h('div.list', {}, weak.map((w) => item({ tone: TONE[ev.of.get(w.id).state], href: `#/map/${w.id}`, title: fullName(ix, w.id), text: `If it stops, ${who(w)} notice${w.people === 1 && !w.customers ? 's' : ''}.` })))],
  ];
}

export function placePanel({ ix, ev, id, onEdit }) {
  const p = ix.places.get(id), list = ix.doc.systems.filter((s) => s.place_id === id), cost = list.reduce((n, s) => n + (s.monthly_cost || 0), 0), people = ix.doc.groups.filter((g) => g.place_id === id);
  const order = ['down', 'stopped', 'warn', 'unsure', 'none', 'ok'];
  list.sort((a, b) => order.indexOf(ev.of.get(a.id).state) - order.indexOf(ev.of.get(b.id).state) || a.name.localeCompare(b.name));
  return [
    h('a.back', { href: '#/map' }, icon('left'), 'Overview'),
    h('div.title', {}, h('div', {}, h('h2.big', {}, p.name), h('p.muted', {}, [plural(list.length, 'system'), cost ? `${money(cost)} a month` : '', people.length ? `${people.reduce((n, g) => n + g.people, 0)} people` : ''].filter(Boolean).join(', '))), canEdit() && h('button', { type: 'button', onclick: () => onEdit(p) }, icon('edit'), 'Edit')),
    h('div.stack', {}, S.office.floors.filter((f) => f.place_id === id).map((f) => { const c = counts(f.items); return h('a.btn.inside', { href: `#/floor/${f.id}` }, icon('cube'), h('span', {}, `Go inside: ${f.name}`, h('small', {}, `${plural(c.people, 'person', 'people')}, ${plural(c.desks.length, 'desk')}`))); }),
      canEdit() && !S.office.floors.some((f) => f.place_id === id) && ['office', 'branch', 'other'].includes(p.kind) && h('a.btn', { href: `#/floor/new?place=${id}` }, icon('cube'), 'Draw its floor plan')),
    canEdit() && h('button.small', { type: 'button', style: 'margin-top:12px', onclick: () => systemForm(null, { place_id: id }) }, icon('plus'), 'Add a system here'),
    h('div.list', {}, list.map((s) => { const st = ev.of.get(s.id); return item({ tone: TONE[st.state], href: `#/map/${s.id}`, title: s.name, text: [TAG[st.state], s.ip].filter(Boolean).join(', ') }); })), !list.length && h('p.muted', {}, 'Nothing stands here yet.'),
  ];
}
