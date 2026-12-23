import { get, patch, post } from '../api.js';
import { h, icon, lasted, setCurrency, toast, when } from '../dom.js';
import { S, isAdmin, refresh } from '../state.js';
import { dot, field, formDialog, read, showErrors, table } from '../ui.js';

const ROLE = { viewer: 'Can look', editor: 'Can edit', admin: 'Admin' };
export function open(root) {
  const people = h('section.section'), mails = h('section.section');
  function inline(fields, values, send) {
    const b = h('button.go', { type: 'submit' }, 'Save');
    const f = h('form', { novalidate: true, onsubmit: async (e) => { e.preventDefault(); const [v, bad] = read(f, fields); if (Object.keys(bad).length) return showErrors(f, bad); b.disabled = true; try { showErrors(f, {}); await send(v, f); toast('Saved'); } catch (x) { showErrors(f, x.fields || {}, x.message); } b.disabled = false; } }, h('div.fields', { style: 'margin-top:12px' }, fields.map((x) => field(x, values[x.name]))), h('p.err.formerr', { role: 'alert', hidden: true }), h('div', { style: 'margin-top:16px' }, b));
    return f;
  }
  const mine = h('div.cards', { style: 'grid-template-columns:repeat(auto-fit,minmax(min(100%,380px),1fr))' },
    h('section.box', {}, h('h2', {}, 'You'), inline([{ name: 'name', label: 'Your name', required: true, max: 120 }, { name: 'alerts', label: 'Email me when something stops', type: 'checkbox', hint: 'One email per problem, and one when it works again.' }], S.me, async (v) => { S.me = await patch('/me', v); })),
    h('section.box', {}, h('h2', {}, 'Your password'), inline([{ name: 'current_password', label: 'Current password', type: 'password', autocomplete: 'current-password' }, { name: 'new_password', label: 'New password', type: 'password', autocomplete: 'new-password', hint: 'At least 10 characters. Your other devices are signed out.' }], {}, async (v, f) => { await patch('/me', v); f.reset(); })));
  root.append(h('div.phead', {}, h('div', {}, h('h1', {}, isAdmin() ? 'Settings' : 'My account'), h('p', {}, `Signed in as ${S.me.email}. Cutaway ${S.version}.`))), mine);
  if (!isAdmin()) return {};
  const company = h('div'); mine.after(h('section.section', {}, h('h2', {}, 'Company and checker'), company), people, mails);
  let on = false;

  async function loadCompany() {
    const s = await get('/settings'), c = S.status.checker; on = s.email_on;
    const state = c.stale ? ['down', c.last_pass_at ? `The checker has been quiet for ${lasted(Date.now() - new Date(c.last_pass_at))}. On the server, see if the worker is running.` : "The checker hasn't run yet. On the server, see if the worker is running."] : c.blind ? ['warn', "The checker is running, but nothing answers it. It has probably lost its own connection."] : ['ok', 'The checker is running.'];
    company.replaceChildren(h('div.cards', { style: 'grid-template-columns:repeat(auto-fit,minmax(min(100%,380px),1fr))' },
      h('div.box', {}, h('h2', {}, 'Company'), inline([{ name: 'name', label: 'Company name', required: true, max: 80 }, { name: 'currency', label: 'Currency', type: 'select', options: [...new Set([s.currency, 'USD', 'EUR', 'GBP', 'AUD', 'CAD', 'SGD', 'JPY', 'PHP', 'INR', 'CHF', 'NZD', 'ZAR', 'SEK', 'NOK', 'DKK'])].map((x) => [x, `${x}, ${new Intl.DisplayNames('en', { type: 'currency' }).of(x)}`]) }, { name: 'hide_names', label: 'Hide who sits where from people who can only look', type: 'checkbox', hint: 'They still see the floor plan and which desks are taken, but no names.' }], s, async (v) => { await patch('/settings', v); setCurrency(v.currency); await refresh(); })),
      h('div.box', {}, h('h2', {}, 'Checker'), h('p.st', { style: 'margin-top:6px' }, dot(state[0]), ' ', state[1]), inline([{ name: 'anchor', label: 'An address that always answers', max: 300, placeholder: '10.0.0.1 or 1.1.1.1:443', hint: "Used to tell \"everything is down\" from \"the checker lost its connection\". Your router's address is a good choice." }], s, (v) => patch('/settings', v)))));
  }
  async function loadPeople() {
    const list = await get('/users');
    const form = (u) => formDialog({ title: u ? `Change ${u.name}` : 'Add a person', save: u ? 'Save' : 'Add person', values: u || { role: 'viewer' }, items: [{ name: 'name', label: 'Name', required: true, max: 120 }, { name: 'email', label: 'Email', type: 'email', required: true }, { name: 'role', label: 'What they can do', type: 'select', options: [['viewer', 'Look at everything, change nothing'], ['editor', 'Look and edit the map'], ['admin', 'Everything, people and settings too']] }, { name: 'alerts', label: 'Email them when something stops', type: 'checkbox' }, ...(u ? [{ name: 'is_active', label: 'They can sign in', type: 'checkbox' }] : []), { name: 'password', label: u ? 'New password' : 'First password', type: 'password', autocomplete: 'new-password', hint: u ? 'Leave empty to keep the old one.' : 'At least 10 characters. Tell it to them yourself; they can change it later.' }],
      submit: (v) => { if (u && !v.password) delete v.password; return u ? patch(`/users/${u.id}`, v) : post('/users', v); }, done: (r) => { if (r.id === S.me.id) S.me = { ...S.me, ...r }; toast('Saved'); loadPeople(); } });
    people.replaceChildren(h('div.shead', {}, h('h2', {}, 'People who can sign in'), h('button', { type: 'button', onclick: () => form(null) }, icon('plus'), 'Add a person')),
      table([{ label: 'Name', main: true, cell: (u) => h('span', {}, u.name, h('small', {}, u.email)) }, { label: 'Can', cell: (u) => (u.is_active ? ROLE[u.role] : "Can't sign in") }, { label: 'Alerts', cell: (u) => (u.alerts ? 'By email' : 'Off') }, { label: 'Last signed in', cell: (u) => (u.last_login_at ? when(u.last_login_at) : 'Never') }, { label: '', cell: (u) => h('button.small', { type: 'button', 'aria-label': `Change ${u.name}`, onclick: () => form(u) }, 'Change') }], list, { label: 'People' }));
  }
  async function loadMails() {
    const list = await get('/emails'), WORD = { sent: 'Sent', queued: 'Waiting', kept: 'Not sent', failed: 'Failed' };
    mails.replaceChildren(h('div.shead', {}, h('h2', {}, 'Alert emails'), h('button', { type: 'button', onclick: async () => { try { const r = await post('/emails/test'); toast(`A test is on its way to ${r.to}`); setTimeout(loadMails, 4000); } catch (e) { toast(e.message, true); } } }, 'Send me a test')),
      !on && h('p.note.warn', {}, "No mail server is set up, so nothing is sent. The messages below show what would go out. Put your mail server in the ", h('code', {}, '.env'), ' file on the server to turn it on.'),
      list.length ? h('div.box.list', {}, list.map((m) => h('details.change', {}, h('summary', { style: 'cursor:pointer' }, h('b', {}, m.subject), h('small', {}, `${WORD[m.status]}${m.error ? `: ${m.error}` : ''}, ${when(m.sent_at || m.created_at)}, to ${m.to.join(', ')}`)), h('p.pre', { style: 'padding:8px 0 6px' }, m.body)))) : h('p.muted', {}, 'No alerts yet.'));
  }
  const fail = (box) => (e) => box.replaceChildren(h('p.note.down', {}, e.message));
  loadCompany().catch(fail(company)).then(() => loadMails().catch(fail(mails))); loadPeople().catch(fail(people));
  return {};
}
