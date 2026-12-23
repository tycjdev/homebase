// What stands where in the building, and what the floor plan can work out from it.
import { daysLeft, listed, plural } from './dom.js';
import { evaluate } from './model.js';
import { S, stale } from './state.js';

export const ITEM = { desk: 'Desk', printer: 'Printer', wifi: 'Wi-Fi point', camera: 'Camera', screen: 'Screen', table: 'Table', rack: 'Server rack', plant: 'Plant', other: 'Other equipment' };
export const ROOM = { office: 'Office', open: 'Open office', meeting: 'Meeting room', server: 'Server room', other: 'Other' };
const HUES = ['#4C74EE', '#1F9E94', '#A05FD6', '#C2569A', '#8A7446', '#5B7C99'];

// What the page shows: the live state, or what would happen if the chosen systems stopped.
const trial = { ids: new Set(), ev: null };
export function setTrial(ids) { trial.ids = ids; trial.ev = ids.size && S.status ? evaluate(S.ix, new Map(Object.entries(S.status.systems).map(([id, s]) => [Number(id), s])), ids, stale()) : null; }
export const trying = () => trial.ids;
export const ev = () => trial.ev || S.now;

export function indexFloors(data) {
  const floors = new Map(), items = new Map(), racked = new Map();
  for (const f of data.floors) {
    floors.set(f.id, f);
    for (const i of f.items) { items.set(i.id, i); i.floor_id = f.id; for (const s of i.slots || []) if (s.system_id) racked.set(s.system_id, { rack: i, slot: s, floor: f }); }
  }
  const all = [...items.values()], teams = [...new Set(all.map((i) => i.team).filter(Boolean))], hubs = [...new Set(all.map((i) => i.switch_id).filter(Boolean))].sort((a, b) => a - b);
  return { ...data, by: floors, items, racked, teams, hubs, hue: (list, v) => (list.indexOf(v) < 0 ? null : HUES[list.indexOf(v)] || '#7D879B') };
}
export const seated = (i) => Boolean(i.person || i.taken);
export const nameOf = (i) => i.person || i.label;
export const roomOf = (f, i) => f.rooms.filter((r) => i.x >= r.x && i.x <= r.x + r.w && i.y >= r.y && i.y <= r.y + r.d).sort((a, b) => a.w * a.d - b.w * b.d)[0];
export const pluggedInto = (id) => (S.office ? [...S.office.items.values()].filter((i) => i.switch_id === id) : []);

// People whose desk hangs on something that stopped. cause: what model.spread gives.
export const cutOff = (cause) => (S.office ? [...S.office.items.values()].filter((i) => i.kind === 'desk' && seated(i) && cause.has(i.switch_id)).length : 0);

// on, off, unknown (nobody could tell lately), none (no address to ask)
export function power(i) {
  if (!i.device && i.kind === 'desk') return 'none';
  const s = S.status?.desks?.[i.id]; if (!s) return i.ip ? 'unknown' : 'none';
  if (S.lost || S.status.checker.stale || S.status.checker.blind || s.on == null) return 'unknown';
  return s.on ? 'on' : 'off';
}
// The system whose failure cuts this one off, if any.
export const cutBy = (i) => (i.switch_id != null ? ev()?.cause.get(i.switch_id) ?? null : null);
// Its own trouble, for things that are also on the map.
export const linked = (i) => (i.kind !== 'wifi' && i.system_id != null ? ev()?.of.get(i.system_id) : null);
export const oldness = (i) => { if (!i.warranty_until) return null; const d = daysLeft(i.warranty_until); return d < 0 ? 'ended' : d < 60 ? 'soon' : 'fine'; };

// The way out, one step at a time: switch, then what the switch needs, as long as it is a single line.
export function wayOut(i) {
  const out = [], seen = new Set(); let id = i.switch_id;
  while (id != null && !seen.has(id) && S.ix.systems.has(id)) { seen.add(id); out.push(id); const n = S.ix.needs.get(id); id = n.length === 1 ? n[0].needs_id : null; }
  return out;
}
export function counts(items) {
  const desks = items.filter((i) => i.kind === 'desk'), pcs = desks.filter((i) => i.device), on = pcs.filter((i) => power(i) === 'on').length, known = pcs.filter((i) => ['on', 'off'].includes(power(i))).length;
  return { desks, pcs, on, known, people: desks.filter(seated).length, free: desks.filter((i) => !seated(i)).length };
}
export function floorLine(f) {
  const c = counts(f.items), cut = f.items.filter((i) => cutBy(i) != null), roots = [...new Set(cut.map(cutBy))];
  if (trial.ids.size) {
    const all = [...S.office.items.values()].filter((i) => i.kind === 'desk' && seated(i) && cutBy(i) != null), here = all.filter((i) => i.floor_id === f.id).length;
    return ['calm', `If ${listed([...trial.ids].map((id) => S.ix.systems.get(id)?.name), 2)} stopped, ${all.length ? `${plural(all.length, 'person', 'people')} would lose the network` : 'nobody here would lose the network'}`, `${all.length > here ? `${here} on this floor, ${all.length - here} elsewhere. ` : ''}This is only a try-out. Nothing real is touched.`];
  }
  if (cut.length && !stale()) { const d = cut.filter((i) => i.kind === 'desk' && i.device).length; return ['down', d ? `${plural(d, 'computer')} lost the network` : `${plural(cut.length, 'thing')} lost the network`, `${listed(roots.map((r) => S.ix.systems.get(r)?.name), 2)} ${roots.length === 1 ? "isn't" : "aren't"} answering.`]; }
  if (!c.desks.length) return ['calm', null, f.rooms.length ? 'No desks drawn yet.' : 'Nothing drawn yet.'];
  return [c.known ? 'ok' : 'calm', null, [`${plural(c.people, 'person', 'people')} at ${plural(c.desks.length, 'desk')}`, c.known ? `${c.on} of ${plural(c.pcs.length, 'computer')} on` : '', c.free ? `${c.free} free` : 'none free'].filter(Boolean).join(', ') + '.'];
}
