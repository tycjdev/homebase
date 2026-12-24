// The pieces every ticket and change screen shares.
import { post } from './api.js';
import { h, icon, lasted, listed, plural, toast, when } from './dom.js';
import { effect, spread } from './model.js';
import { cutOff } from './office.js';
import { S, canEdit, poll } from './state.js';
import { dot, formDialog } from './ui.js';
import { fullName, useSay, who } from './words.js';

export const STATE = { new: 'New', doing: 'In progress', waiting: 'Waiting for them', solved: 'Solved' };
export const STONE = { new: 'blue', doing: 'warn', waiting: 'grey', solved: 'ok' };
export const PRIORITY = { urgent: 'Urgent', normal: 'Normal', low: 'Can wait' };
export const WORK = { draft: ['Draft', 'grey'], asked: ['Waiting for a yes', 'warn'], approved: ['Approved', 'blue'], refused: ['Refused', 'down'], done: ['Done', 'ok'], undone: ['Taken back', 'grey'] };
export const NEEDS_HELP = 'Asked by';

export const dueSay = (t) => (t.status === 'solved' ? `Solved ${when(t.solved_at)}` : t.status === 'waiting' ? 'Clock stopped' : !t.due_at ? '' : t.late ? `Late by ${lasted(Date.now() - new Date(t.due_at))}` : `Due ${when(t.due_at)}`);
export const people = (fn = () => true) => S.people.filter((p) => p.is_active && fn(p));
export const itPeople = () => people((p) => ['editor', 'admin'].includes(p.role));
export const options = (list, empty) => [['', empty], ...list.map((p) => [p.id, p.team && !['editor', 'admin'].includes(p.role) ? `${p.name}, ${p.team}` : p.name])];
export const deskOf = (id) => (id == null ? null : [...S.office.items.values()].find((i) => i.kind === 'desk' && i.person_id === id) || null);
export const openTickets = (fn) => (S.status?.tickets || []).filter(fn);
export const itemName = (id) => { const i = S.office.items.get(id) || S.office.loose.find((x) => x.id === id); return i && { i, name: i.device || i.label, href: i.floor_id ? `#/floor/${i.floor_id}/${i.id}` : '#/computers' }; };

export function ticketForm(v = {}, about) {
  formDialog({
    title: 'Write a ticket', save: 'Save ticket', values: { kind: 'problem', priority: 'normal', ...v }, intro: about && `About ${about}.`,
    items: [{ name: 'title', label: 'What is wrong, or what is needed?', required: true, max: 200 }, { name: 'body', label: 'Details', type: 'textarea', max: 10000 },
      { name: 'requester_id', label: 'Who asked', type: 'select', id: true, half: true, options: options(people(), 'Nobody, we saw it ourselves') }, { name: 'assignee_id', label: 'Who does it', type: 'select', id: true, half: true, options: options(itPeople(), 'Not decided yet') },
      { name: 'priority', label: 'How soon', type: 'select', half: true, options: Object.entries(PRIORITY) }, { name: 'kind', label: 'Kind', type: 'select', half: true, options: [['problem', 'Something is broken'], ['request', 'Something is needed']] },
      ...(about ? [] : [{ name: 'system_id', label: 'About a system on the map', type: 'select', id: true, options: [['', 'No, or not sure'], ...S.ix.doc.systems.map((s) => [s.id, fullName(S.ix, s.id)]).sort((a, b) => a[1].localeCompare(b[1]))], hint: 'Leave it empty and it goes to the computer of whoever asked.' }])],
    submit: (x) => post('/tickets', { ...(about ? { system_id: v.system_id, item_id: v.item_id } : {}), ...x }), done: async (r) => { await poll(); toast('Ticket saved'); location.hash = `#/tickets/${r.id}`; },
  });
}
export const ticketLine = (t) => h('a.item', { href: `#/tickets/${t.id}` }, dot(t.late ? 'down' : STONE[t.status]), h('span', {}, h('b', {}, t.title), h('small', {}, `Ticket ${t.id}. ${t.late ? 'Late' : STATE[t.status]}`)));
// Open tickets about one thing, for the panels beside the map and the floor plan.
export function ticketsAbout(fn, v, about) {
  const list = openTickets(fn), add = canEdit() && h('button.small', { type: 'button', onclick: () => ticketForm(v, about) }, icon('plus'), 'Write one');
  return !list.length && !add ? [] : [h('h3', {}, h('span', {}, list.length ? plural(list.length, 'open ticket') : 'No open tickets'), add), list.length > 0 && h('div.list', {}, list.slice(0, 8).map(ticketLine))];
}
export const ticketsKey = () => (S.status?.tickets || []).map((t) => `${t.id}${t.status}${t.late}`).join();

// What stops when these systems stop, in one box. The same sums as "Try it on the map".
export function impactBox(ids, given) {
  const stopped = ids.length ? spread(S.ix, ids) : new Map(), e = effect(S.ix, stopped), desks = cutOff(stopped), more = [...stopped.keys()].filter((i) => !ids.includes(i));
  if (!ids.length) return h('p.muted', {}, 'Pick what you will touch, and you see here what it could stop.');
  const bad = e.uses.length || desks;
  return h(`div.state.${bad ? 'warn' : 'ok'}`, {}, h('b', {}, bad ? 'This could stop' : 'Nothing people use should stop'), h('ul.plain', {},
    desks > 0 && h('li', {}, `The network for ${plural(desks, 'person', 'people')} at their desk`), e.uses.map((u) => h('li', {}, useSay(S.ix, u))), more.length > 0 && h('li', {}, `On the map: ${listed(more.map((i) => fullName(S.ix, i)), 5)}`)),
  who(e) && h('p', {}, `${who(e)[0].toUpperCase()}${who(e).slice(1)} would notice.`), given && h('p.muted', {}, given));
}
