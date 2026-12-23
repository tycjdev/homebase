// Every form that changes the map.
import { del, patch, post, put } from './api.js';
import { h, icon, toast } from './dom.js';
import { standing } from './layout.js';
import { S, refresh } from './state.js';
import { confirm, dialog, dot, field, formDialog, picker, read, showErrors, systemOptions } from './ui.js';
import { CHECK_KIND, KIND, PLACE_KIND } from './words.js';

const opts = (o) => Object.entries(o);
const after = (text, then) => async (r) => { await refresh(); toast(text); then?.(r); };

// Once a map has some size, people know where things are. Fix the places before adding to it.
export async function steady() {
  const { doc } = S;
  if (doc.systems.length < 8 || doc.places.every((p) => p.x != null)) return;
  try { await put('/layout', { places: standing(S.ix) }); } catch { /* only looks */ }
}

export function placeForm(place, then) {
  formDialog({
    title: place ? 'Change this place' : 'Add a place', values: place || { kind: 'office' }, save: place ? 'Save' : 'Add place',
    intro: place ? null : 'A place is an office, a store, a cloud account, or an outside company you depend on.',
    items: [{ name: 'name', label: 'Name', required: true, max: 60, placeholder: 'Head office' }, { name: 'kind', label: 'What kind of place', type: 'select', options: opts(PLACE_KIND) }],
    submit: async (v) => { if (place) return patch(`/places/${place.id}`, v); await steady(); return post('/places', v); }, done: after(place ? 'Saved' : 'Place added', then),
    danger: place && { label: 'Remove', fn: () => confirm(`Remove ${place.name}?`, 'A place can be removed once nothing stands on it.', 'Remove place', async () => { await del(`/places/${place.id}`); await refresh(); toast('Place removed'); }) },
  });
}

// `more` opens the extra details straight away, `focus` puts the cursor in one field.
export function systemForm(sys, { place_id, then, focus } = {}) {
  const { doc } = S, set = (names) => names.some((n) => sys?.[n] != null);
  if (!doc.places.length) return placeForm(null, (r) => systemForm(null, { place_id: r.id, then }));
  const linked = sys && S.azure[sys.id];
  const G = (group, fields) => ({ group, fields, open: sys ? set(fields.map((f) => f.name)) || fields.some((f) => f.name === focus) : false });
  const d = formDialog({
    title: sys ? `Change ${sys.name}` : 'Add a system', wide: true, save: sys ? 'Save' : 'Add system',
    values: sys ? { ...sys, supplier_id: sys.supplier_id ?? '' } : { kind: 'server', place_id: place_id ?? doc.places[0].id },
    intro: sys ? (linked ? 'Azure keeps the address, cores, RAM and disk up to date by itself.' : null) : 'Only the name is needed. Fill in the rest when you know it.',
    items: [
      { name: 'name', label: 'Name', required: true, max: 80, placeholder: 'File server' }, { name: 'kind', label: 'Type', type: 'select', options: opts(KIND), half: true },
      { name: 'place_id', label: 'Place', type: 'select', id: true, half: true, options: doc.places.map((p) => [p.id, p.name]) },
      { name: 'ip', label: 'IP address or web address', max: 80, half: true, placeholder: '10.0.0.20' }, { name: 'owner', label: 'Looked after by', max: 80, half: true, placeholder: 'IT team' },
      G('Size', [{ name: 'cores', label: 'Cores', type: 'number', third: true }, { name: 'ram_gb', label: 'RAM', type: 'number', unit: 'GB', third: true }, { name: 'os', label: 'Runs', max: 80, third: true, placeholder: 'Windows Server' }, { name: 'disk_gb', label: 'Disk size', type: 'number', unit: 'GB', half: true }, { name: 'disk_used_gb', label: 'Disk used', type: 'number', unit: 'GB', half: true }]),
      G('Maker and support', [{ name: 'maker', label: 'Maker', max: 80, half: true, placeholder: 'Dell' }, { name: 'model', label: 'Model', max: 120, half: true }, { name: 'serial', label: 'Serial number', max: 80, half: true },
        { name: 'supplier_id', label: 'Supplier', type: 'select', id: true, half: true, options: [['', 'Not set'], ...doc.suppliers.map((s) => [s.id, s.name])] },
        { name: 'support_until', label: 'Support ends', type: 'date', half: true }, { name: 'support_phone', label: 'Support number', max: 40, half: true, hint: "Leave empty to use the supplier's." }]),
      G('Cost and notes', [{ name: 'monthly_cost', label: `Cost a month (${doc.currency})`, type: 'number', half: true }, { name: 'location', label: 'Exact spot', max: 120, half: true, placeholder: 'Server room, rack A' }, { name: 'notes', label: 'Notes', type: 'textarea', hint: "Don't write passwords here." }]),
    ],
    submit: async (v) => { v.disk_used_gb ??= null; if (v.place_id !== sys?.place_id) await steady(); return sys ? patch(`/systems/${sys.id}`, v) : post('/systems', v); }, done: after(sys ? 'Saved' : 'Added to the map', then || (sys ? null : (r) => { location.hash = `#/map/${r.id}`; })),
    danger: sys && { label: 'Remove', fn: () => removeSystem(sys) },
  });
  if (focus) d.form.elements[focus]?.focus();
}

export function removeSystem(sys, then) {
  const n = S.ix.usedBy.get(sys.id)?.length || 0;
  confirm(`Remove ${sys.name}?`, `It leaves the map with its details and checks${n ? `, and ${n === 1 ? '1 system that needs it loses' : n + ' systems that need it lose'} that connection` : ''}. This can't be undone.`, 'Remove system', async () => { await del(`/systems/${sys.id}`); if (location.hash.startsWith(`#/map/${sys.id}`)) location.hash = '#/map'; await refresh(); toast('Removed'); then?.(); });
}

const SETS = [['', 'Must work'], ['1', 'Any one of group A'], ['2', 'Any one of group B'], ['3', 'Any one of group C']];
export function needsForm(ix, sys, save, then) {
  const have = new Map((ix.needs.get(sys.id) || []).map((n) => [n.needs_id, n.either])), order = [...new Set([...have.values()].filter((v) => v != null))];
  const pick = new Map([...have].map(([id, e]) => [id, e == null ? '' : String(Math.min(3, order.indexOf(e) + 1))]));
  const p = picker(systemOptions(ix, sys.id), [...have.keys()], {
    empty: 'It works on its own.', label: 'Add something it needs',
    row: (id) => { const s = h('select', { 'aria-label': `How much ${ix.systems.get(id)?.name} matters`, onchange: () => pick.set(id, s.value) }, SETS.map(([v, t]) => h('option', { value: v }, t))); s.value = pick.get(id) || ''; return s; },
  });
  formDialog({
    title: `What ${sys.name} needs`, save: 'Save', wide: true,
    intro: `List everything that would stop ${sys.name} if it stopped. When two things back each other up, such as two internet lines, put both in the same group.`,
    items: [{ name: 'needs', label: 'It needs', node: p.node, value: () => p.value() }],
    submit: ({ needs }) => {
      const count = {}; needs.forEach((id) => { const v = pick.get(id) || ''; count[v] = (count[v] || 0) + 1; });
      return save(needs.map((id) => { const v = pick.get(id) || ''; return { needs_id: id, either: v && count[v] > 1 ? Number(v) : null }; })); // a group of one is just a need
    }, done: then,
  });
}
export const saveNeeds = (sys) => needsForm(S.ix, sys, (needs) => put(`/systems/${sys.id}/needs`, { needs }), after('Saved'));

const HELP = {
  http: ['Web address', 'https://shop.example.com', 'Opens the page and looks at the answer. This is the strongest proof that something works.'],
  tcp: ['Address and port', '10.0.0.20:445', 'Sees if the program is listening, such as 3389 for remote desktop or 5432 for a database.'],
  ping: ['Name or IP address', '10.0.0.20', 'Only shows that the machine is switched on and reachable.'],
  cert: ['Website name', 'shop.example.com', "Warns 21 days before the site's security certificate runs out."],
};
const EVERY = [[30, 'Every 30 seconds'], [60, 'Every minute'], [300, 'Every 5 minutes'], [900, 'Every 15 minutes'], [3600, 'Every hour'], [21600, 'Every 6 hours']];
export function checkForm(sys, check, then) {
  let kind = check?.kind || (sys.kind === 'service' || /^https?:/.test(sys.ip || '') ? 'http' : 'ping');
  const guess = () => (!sys.ip ? '' : kind === 'http' ? (/^https?:/.test(sys.ip) ? sys.ip : `http://${sys.ip}`) : kind === 'tcp' ? `${sys.ip}:` : sys.ip);
  const body = h('div.fields'), result = h('p.result', { role: 'status', hidden: true });
  let fields = [], first = true;
  const draw = () => {
    const old = body.querySelector('[name=target]')?.value, [label, placeholder, hint] = HELP[kind], every = check?.interval_s ?? (kind === 'cert' ? 21600 : 60);
    const auto = !old || Object.keys(HELP).some((k) => { const was = kind; kind = k; const g = guess(); kind = was; return g === old; });
    fields = [
      { name: 'kind', label: 'How to check', type: 'select', options: [['http', 'Open a web page'], ['tcp', 'Knock on a port'], ['ping', 'Ping it'], ['cert', 'Watch a certificate']] },
      { name: 'target', label, placeholder, hint, required: true, max: 500 },
      ...(kind === 'http' ? [{ name: 'expect_text', label: 'Words that must be on the page', hint: 'Optional. Catches a page that opens but shows an error.', max: 200 }] : []),
      { name: 'interval_s', label: 'How often', type: 'select', id: true, options: EVERY.some(([v]) => v === every) ? (kind === 'cert' ? EVERY.slice(4) : EVERY) : [[every, `Every ${every} seconds`], ...EVERY], half: true },
      ...(kind === 'http' || kind === 'tcp' ? [{ name: 'slow_ms', label: 'Call it slow after', type: 'number', unit: 'ms', half: true, hint: 'Optional' }] : []),
      ...(check ? [{ name: 'enabled', label: 'This check is on', type: 'checkbox' }] : []),
    ];
    const v = { ...check, kind, target: first && check ? check.target : auto ? guess() : old, interval_s: every, enabled: check?.enabled ?? true };
    body.replaceChildren(...fields.map((f) => field(f, v[f.name]))); first = false; result.hidden = true;
    body.querySelector('[name=kind]').onchange = (e) => { kind = e.target.value; draw(); };
  };
  draw();
  const values = () => { const [v, bad] = read(form, fields); if (Object.keys(bad).length) { showErrors(form, bad); return null; } return { enabled: true, ...v }; };
  const test = h('button', { type: 'button', onclick: async () => {
    const v = values(); if (!v) return;
    test.disabled = true; result.className = 'result'; result.textContent = 'Checking…'; result.hidden = false; showErrors(form, {});
    try {
      const r = await post('/checks/try', v);
      result.className = `result ${r.state === 'up' ? 'ok' : r.state === 'warn' ? 'warn' : 'down'}`;
      result.replaceChildren(dot(r.state === 'up' ? 'ok' : r.state), r.state === 'up' ? `It works${r.ms != null ? `. Answered in ${r.ms} ms` : ''}.` : `${r.reason}.`);
    } catch (e) { result.hidden = true; showErrors(form, e.fields || {}, e.message); }
    test.disabled = false;
  } }, icon('play'), 'Try it now');
  const go = h('button.go', { type: 'submit' }, check ? 'Save' : 'Add check');
  const form = h('form.dbody', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); const v = values(); if (!v) return; go.disabled = true;
    try { await (check ? put(`/checks/${check.id}`, v) : post(`/systems/${sys.id}/checks`, v)); d.done(); await refresh(); toast(check ? 'Saved' : 'Check added. The first result shows up shortly.'); then?.(); } catch (x) { showErrors(form, x.fields || {}, x.message); go.disabled = false; }
  } }, body, result, h('p.err.formerr', { role: 'alert', hidden: true }), h('div.dfoot', {}, check && h('button.risk.left', { type: 'button', onclick: () => { d.done(); confirm('Remove this check?', `${CHECK_KIND[check.kind]} ${check.target} will no longer be watched. Its history stays.`, 'Remove check', async () => { await del(`/checks/${check.id}`); await refresh(); toast('Check removed'); then?.(); }); } }, 'Remove'), test, go));
  const d = dialog(check ? 'Change this check' : `Add a check to ${sys.name}`, form);
}

export function groupForm(group, then) {
  if (!S.doc.places.length) return placeForm(null, () => groupForm(group, then));
  formDialog({
    title: group ? `Change ${group.name}` : 'Add a group of people', values: group || { place_id: S.doc.places[0].id }, save: group ? 'Save' : 'Add group',
    items: [{ name: 'name', label: 'Name', required: true, max: 80, placeholder: 'Head office staff' }, { name: 'people', label: 'How many people', type: 'number', required: true, half: true }, { name: 'place_id', label: 'Where they work', type: 'select', id: true, half: true, options: S.doc.places.map((p) => [p.id, p.name]) }],
    submit: async (v) => { if (v.place_id !== group?.place_id) await steady(); return group ? patch(`/groups/${group.id}`, v) : post('/groups', v); }, done: after(group ? 'Saved' : 'Group added', then),
    danger: group && { label: 'Remove', fn: () => confirm(`Remove ${group.name}?`, 'They will no longer be counted when something stops.', 'Remove group', async () => { await del(`/groups/${group.id}`); await refresh(); toast('Group removed'); }) },
  });
}

export function useForm(use, then) {
  const { ix, doc } = S, needs = picker(systemOptions(ix), use?.needs || [], { empty: 'Add the system people open, such as the web server. What that system needs is already on the map.', label: 'Find a system' });
  const chosen = new Map((use?.groups || []).map((g) => [g.group_id, g.path])), paths = new Map();
  const groups = h('div.usegroups', {}, doc.groups.length ? doc.groups.map((g) => {
    const p = picker(systemOptions(ix), chosen.get(g.id) || [], { empty: 'Nothing in between.', label: 'Add, for example, the office Wi-Fi' }); paths.set(g.id, p);
    const inside = h('div.path', { hidden: !chosen.has(g.id) }, h('p.hint', {}, 'What do they go through to reach it?'), p.node);
    const tick = h('input', { type: 'checkbox', checked: chosen.has(g.id), onchange: () => { inside.hidden = !tick.checked; tick.checked ? chosen.set(g.id, []) : chosen.delete(g.id); } });
    return h('div', {}, h('label.tickline', {}, tick, h('span', {}, g.name, h('small', {}, `${g.people} people`))), inside);
  }) : h('p.hint', {}, 'There are no groups of people yet. You can add them after this.'));
  formDialog({
    title: use ? `Change ${use.name}` : 'Add something people use', wide: true, values: use || {}, save: use ? 'Save' : 'Add',
    items: [{ name: 'name', label: 'Name people know it by', required: true, max: 80, placeholder: 'Email, Payroll, Online shop' }, { name: 'needs', label: 'It runs on', node: needs.node, value: needs.value }, { name: 'groups', label: 'Who uses it', node: groups, value: () => [...chosen.keys()].map((id) => ({ group_id: id, path: paths.get(id).value() })) }, { name: 'customers', label: 'Customers use it too', type: 'checkbox' }],
    submit: (v) => { if (!v.needs.length) throw Object.assign(new Error('x'), { fields: { needs: 'Add at least one system.' } }); return use ? put(`/uses/${use.id}`, v) : post('/uses', v); }, done: after(use ? 'Saved' : 'Added', then),
    danger: use && { label: 'Remove', fn: () => confirm(`Remove ${use.name}?`, "The systems stay. The map just won't mention this when something stops.", 'Remove', async () => { await del(`/uses/${use.id}`); await refresh(); toast('Removed'); }) },
  });
}

export function supplierForm(sup, then) {
  formDialog({
    title: sup ? `Change ${sup.name}` : 'Add a supplier', values: sup || {}, save: sup ? 'Save' : 'Add supplier',
    items: [{ name: 'name', label: 'Name', required: true, max: 120 }, { name: 'phone', label: 'Support number', max: 40, half: true, type: 'tel' }, { name: 'account', label: 'Your account number', max: 80, half: true }, { name: 'email', label: 'Support email', max: 254, half: true, type: 'email' }, { name: 'website', label: 'Website', max: 300, half: true }, { name: 'notes', label: 'Notes', type: 'textarea', hint: "Opening hours, what to have ready when you call. Don't write passwords here." }],
    submit: (v) => (sup ? patch(`/suppliers/${sup.id}`, v) : post('/suppliers', v)), done: after(sup ? 'Saved' : 'Supplier added', then),
    danger: sup && { label: 'Remove', fn: () => confirm(`Remove ${sup.name}?`, 'Systems from this supplier stay, without a supplier.', 'Remove supplier', async () => { await del(`/suppliers/${sup.id}`); await refresh(); toast('Supplier removed'); }) },
  });
}
