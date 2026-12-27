// The small program on company computers: finding the one that belongs to a computer, and asking for updates.
import { post } from './api.js';
import { h, plural, toast } from './dom.js';
import { S, poll } from './state.js';
import { dialog, dot } from './ui.js';

const nameOf = (i) => (i.kind === 'desk' ? i.device : i.label)?.toLowerCase();
export const agentOf = (i) => (nameOf(i) && S.status?.agents.find((a) => a.host.toLowerCase() === nameOf(i))) || null;
export const itemOf = (host) => [...S.office.items.values()].filter((i) => i.kind === 'desk').concat(S.office.loose).find((i) => nameOf(i) === host.toLowerCase()) || null;
export const whose = (host) => { const i = itemOf(host); return i ? i.person || (i.kind === 'desk' ? `Desk ${i.label}` : 'Spare') : 'Not on your list yet'; };

// "3 to update", for lists of computers.
export function appsLine(i) {
  const a = agentOf(i);
  if (!a) return h('span.muted', {}, 'No agent');
  return h('a', { href: `#/apps/${a.id}` }, !a.scanned ? 'Just joined' : a.behind ? h('span.warnt', {}, `${a.behind} to update`) : 'Nothing to update');
}

export const STATE = { waiting: ['blue', 'Waiting for the computer'], running: ['blue', 'Updating now'], done: ['ok', 'Updated'], failed: ['down', "Didn't work"], cancelled: ['grey', 'Cancelled'] };
export const stateOf = (u) => h('span.st', {}, dot(STATE[u.state][0]), STATE[u.state][1]);

// Asks before anything happens. list: [{ agent_id, package, title, sub }], every one can be left out.
export function askUpdate(title, list, done) {
  const boxes = list.map((x) => h('input', { type: 'checkbox', checked: true, onchange: () => count() })), err = h('p.err', { role: 'alert', hidden: true });
  const go = h('button.go', { type: 'button', onclick: async () => {
    go.disabled = true; err.hidden = true;
    try {
      const r = await post('/updates', { items: list.filter((_, n) => boxes[n].checked).map(({ agent_id, package: p }) => ({ agent_id, package: p })) });
      d.done(); toast(r.asked ? `Asked for ${plural(r.asked, 'update')}` : 'Already on its way'); poll().catch(() => {}); done?.();
    } catch (e) { err.textContent = e.message; err.hidden = false; go.disabled = false; }
  } });
  const count = () => { const n = boxes.filter((b) => b.checked).length; go.disabled = !n; go.textContent = n ? `Update ${n}` : 'Nothing chosen'; };
  const every = list.length > 5 && h('button.small', { type: 'button', onclick: () => { const on = boxes.some((b) => !b.checked); boxes.forEach((b) => { b.checked = on; }); count(); } }, 'All or none');
  const d = dialog(title, h('div.dbody', {}, h('p', {}, 'A computer starts within five minutes, or when it is next switched on. After a week without it, the update is dropped.'), h('p.muted', { style: 'margin:6px 0 12px' }, 'If the app is open, it may close or the update may fail. Trying one computer first is a good idea.'), every,
    h('div.ticks', {}, list.map((x, n) => h('label.tick', {}, boxes[n], h('span', {}, x.title, h('small', {}, x.sub))))), err, h('div.dfoot', {}, h('button', { type: 'button', onclick: () => d.done() }, 'Cancel'), go)));
  count();
}
