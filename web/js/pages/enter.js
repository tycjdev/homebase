// First start and signing in. The company behind the form is made up and drawn by the same map.
import { post } from '../api.js';
import { h, logo } from '../dom.js';
import { createMap } from '../map.js';
import { index } from '../model.js';
import { field, read, showErrors } from '../ui.js';

const sys = (id, place_id, kind) => ({ id, place_id, kind, name: '' });
const DOC = {
  places: [{ id: 1, name: '', kind: 'office' }, { id: 2, name: '', kind: 'cloud' }, { id: 3, name: '', kind: 'branch' }, { id: 4, name: '', kind: 'outside' }], suppliers: [], groups: [], uses: [],
  systems: [[1, 1, 'network'], [2, 1, 'server'], [3, 1, 'storage'], [4, 1, 'firewall'], [5, 2, 'vm'], [6, 2, 'vm'], [7, 2, 'database'], [8, 2, 'storage'], [9, 3, 'network'], [10, 3, 'computer'], [11, 4, 'service'], [12, 4, 'service'], [13, 1, 'server']].map((a) => sys(...a)),
  needs: [[2, 1], [3, 1], [4, 1], [13, 1], [4, 11], [5, 7], [6, 7], [5, 8], [10, 9], [10, 6], [9, 12]].map(([system_id, needs_id]) => ({ system_id, needs_id, either: null })),
};

function frame(root, title, text, form) {
  const back = h('div.stage.backdrop', { 'aria-hidden': 'true' });
  root.replaceChildren(h('main.enter', {}, back, h('section.card', {}, h('div.sign', {}, logo(42), h('b', {}, 'Homebase')), h('h1', {}, title), text && h('p.muted', {}, text), form)));
  const map = createMap(back, { flat: false, onSelect() {}, onClear() {}, onMoveSystem() {}, onMovePlace() {} });
  map.setDoc(index(DOC)); map.paint({ of: () => ({ cls: '' }), top: 20, bottom: 20 }, true); map.fit(false);
  back.querySelectorAll('[tabindex]').forEach((e) => e.removeAttribute('tabindex'));
  form.querySelector('input')?.focus();
}

function form(fields, label, send, next) {
  const b = h('button.go', { type: 'submit' }, label);
  const f = h('form', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const [v, bad] = read(f, fields);
    for (const x of fields) if (x.type === 'password' && !v[x.name]) bad[x.name] = 'This is needed.';
    if (Object.keys(bad).length) return showErrors(f, bad);
    b.disabled = true;
    try { await send(v); next(); } catch (x) { showErrors(f, x.fields || {}, x.message); b.disabled = false; }
  } }, h('div.fields', {}, fields.map((x) => field(x))), h('p.err.formerr', { role: 'alert', hidden: true }), b);
  return f;
}

export function signIn(root, next, demo) {
  const f = form([{ name: 'email', label: 'Email', type: 'email', autocomplete: 'username' }, { name: 'password', label: 'Password', type: 'password', autocomplete: 'current-password' }], 'Sign in', (v) => post('/login', v), next);
  if (demo) f.append(h('p.hint', {}, 'This is the sample company. The sign-in details are in the README.'));
  else f.append(h('p.hint', {}, 'Forgot your password? An admin can set a new one for you in Settings.'));
  frame(root, 'Sign in', null, f);
}

export function setUp(root, next) {
  frame(root, 'Set up your map', 'You are the first one here, so you become the admin.', form([
    { name: 'company', label: 'Company name', required: true, max: 80 }, { name: 'name', label: 'Your name', required: true, max: 120, autocomplete: 'name' },
    { name: 'email', label: 'Your email', type: 'email', required: true, autocomplete: 'username' }, { name: 'password', label: 'Choose a password', type: 'password', autocomplete: 'new-password', hint: 'At least 10 characters.' },
  ], 'Start my map', (v) => post('/setup', { ...v, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }), next));
}
