// Every computer and device in one list: at a desk, in someone's bag or on the shelf.
import { del, post, put } from '../api.js';
import { day, h, icon, plural, toast } from '../dom.js';
import { appsLine } from '../agents.js';
import { ITEM, oldness, power } from '../office.js';
import { S, canEdit, refresh } from '../state.js';
import { confirm, dot, formDialog, table } from '../ui.js';

let keep = { q: '', show: 'all' };
const GEAR = ['printer', 'wifi', 'camera', 'screen', 'other'];
export const isSpare = (i) => i.kind === 'computer' && !i.person_id;
const names = () => S.people.filter((p) => p.is_active).map((p) => p.name);

export function computerForm(i) {
  const list = h('datalist', { id: 'names' }, [...new Set(names())].map((n) => h('option', { value: n })));
  const d = formDialog({ title: i ? `Change ${i.label}` : 'Add a computer', wide: true, save: i ? 'Save' : 'Add computer', values: { ...i, supplier_id: i?.supplier_id ?? '' }, intro: i ? null : 'For laptops people carry and spares on the shelf. A computer that stays at a desk belongs on the floor plan.',
    items: [{ name: 'label', label: 'Name', required: true, max: 60, half: true, placeholder: 'LAPTOP-014' }, { name: 'person', label: 'Who has it', max: 120, half: true, hint: 'Leave empty for a spare.' }, { name: 'maker', label: 'Maker', max: 80, half: true }, { name: 'model', label: 'Model', max: 120, half: true }, { name: 'serial', label: 'Serial number', max: 80, half: true }, { name: 'os', label: 'Runs', max: 80, half: true }, { name: 'warranty_until', label: 'Warranty ends', type: 'date', half: true }, { name: 'supplier_id', label: 'Supplier', type: 'select', id: true, half: true, options: [['', 'Not set'], ...S.ix.doc.suppliers.map((s) => [s.id, s.name])] }, { name: 'notes', label: 'Notes', type: 'textarea', hint: "Don't write passwords here." }],
    submit: (v) => { const body = { ...v, device: v.label, ip: i?.ip ?? null }; return i ? put(`/computers/${i.id}`, body) : post('/computers', body); }, done: async () => { await refresh(); toast('Saved'); },
    danger: i && { label: 'Remove', fn: () => confirm(`Remove ${i.label}?`, "It is taken off the list for good. This can't be undone.", 'Remove computer', async () => { await del(`/computers/${i.id}`); await refresh(); toast('Removed'); }) } });
  d.form.append(list); d.form.elements.person.setAttribute('list', 'names');
}
// From a spare to a desk, or from a desk to a spare. The two trade places.
export function swapForm({ desk, spare }) {
  const desks = [...S.office.items.values()].filter((i) => i.kind === 'desk').sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true })), spares = S.office.loose.filter(isSpare);
  formDialog({ title: desk ? `Another computer for ${desk.label}` : `Put ${spare.label} on a desk`, save: 'Swap', intro: desk ? (desk.device ? `${desk.device} goes to the spares.` : null) : 'If the desk has a computer already, that one goes to the spares.',
    items: [desk ? { name: 'cid', label: 'Which spare?', type: 'select', id: true, options: spares.map((i) => [i.id, `${i.label}${i.model ? `, ${i.model}` : ''}`]) } : { name: 'desk_id', label: 'Which desk?', type: 'select', id: true, options: desks.map((i) => [i.id, `${i.label}, ${i.person || 'free'}${i.device ? ` (${i.device})` : ''}`]) }],
    submit: (v) => post(`/computers/${desk ? v.cid : spare.id}/desk`, { desk_id: desk ? desk.id : v.desk_id }), done: async (r) => { await refresh(); toast(r.spare ? `Swapped. ${r.spare} is a spare now` : 'Done'); } });
}

export function open(root) {
  let shown = 200; const body = h('div'), seg = h('div.seg', { role: 'group', 'aria-label': 'Show' }), count = h('p');
  const q = h('input', { type: 'search', value: keep.q, placeholder: 'Name, person or serial number', 'aria-label': 'Filter this list', oninput: () => { keep.q = q.value; shown = 200; draw(); } });
  root.append(h('div.phead', {}, h('div', {}, h('h1', {}, 'Computers and devices'), count), canEdit() && h('button.go', { type: 'button', onclick: () => computerForm(null) }, icon('plus'), 'Add a computer')), h('div.filters', {}, q, seg), body);
  const all = () => [...S.office.items.values()].filter((i) => (i.kind === 'desk' && i.device) || GEAR.includes(i.kind)).concat(S.office.loose), pc = (i) => ['desk', 'computer'].includes(i.kind);
  const SHOW = [['all', 'All', () => true], ['pc', 'Computers', pc], ['spare', 'Spares', isSpare], ['gear', 'Other equipment', (i) => !pc(i)], ['old', 'Warranty over or ending', (i) => ['ended', 'soon'].includes(oldness(i))]];
  const place = (i) => { const f = S.office.by.get(i.floor_id); return f ? `${i.kind === 'desk' ? `${i.label}, ` : ''}${f.name}` : isSpare(i) ? 'On the shelf' : 'Carried around'; };
  function draw() {
    const list = all(), t = keep.q.trim().toLowerCase(), f = SHOW.find((x) => x[0] === keep.show);
    seg.replaceChildren(...SHOW.map(([k, text, fn]) => h('button', { type: 'button', 'aria-pressed': String(keep.show === k), onclick: () => { keep.show = k; draw(); } }, text, h('span', { class: keep.show === k ? null : 'muted' }, list.filter(fn).length))));
    const rows = list.filter((i) => f[2](i) && (!t || [i.device, i.label, i.person, i.maker, i.model, i.serial, i.ip].some((v) => v?.toLowerCase().includes(t)))).sort((a, b) => (a.device || a.label).localeCompare(b.device || b.label, 'en', { numeric: true }));
    count.textContent = `${plural(list.filter(pc).length, 'computer')}, ${list.filter(isSpare).length} of them spare, and ${plural(list.filter((i) => !pc(i)).length, 'other device')}.`;
    const go = (i) => { if (i.floor_id) location.hash = `#/floor/${i.floor_id}/${i.id}`; else if (canEdit()) computerForm(i); };
    body.replaceChildren(...(rows.length ? [table([
      { label: 'Name', main: true, cell: (i) => { const text = i.kind === 'desk' ? i.device : i.label; return i.floor_id ? h('a', { href: `#/floor/${i.floor_id}/${i.id}` }, text) : canEdit() ? h('button.link', { type: 'button', onclick: () => computerForm(i) }, text) : text; } }, { label: 'What', cell: (i) => (pc(i) ? 'Computer' : ITEM[i.kind]) },
      { label: 'Who has it', cell: (i) => (i.person_id ? h('a', { href: `#/people/${i.person_id}` }, i.person) : i.person || (isSpare(i) ? h('span.muted', {}, 'Spare') : '')) }, { label: 'Where', cell: place }, { label: 'Model', cell: (i) => [i.maker, i.model].filter(Boolean).join(' ') },
      { label: 'Now', cell: (i) => { const p = power(i); return ['on', 'off'].includes(p) ? h('span.st', {}, dot(p === 'on' ? 'ok' : 'grey'), p === 'on' ? 'On' : 'Off') : ''; } }, !S.office.names_hidden && { label: 'Apps', cell: (i) => pc(i) && appsLine(i) }, { label: 'Warranty', cell: (i) => i.warranty_until && h('span', { class: { ended: 'bad', soon: 'warnt' }[oldness(i)] }, `${day(i.warranty_until)}${oldness(i) === 'ended' ? ', ended' : ''}`) },
      { label: '', cell: (i) => canEdit() && isSpare(i) && h('button.small', { type: 'button', onclick: () => swapForm({ spare: i }) }, 'Put on a desk') },
    ].filter(Boolean), rows.slice(0, shown), { label: 'Computers and devices', onOpen: go }), rows.length > shown && h('p', { style: 'text-align:center;margin-top:16px' }, h('button', { type: 'button', onclick: () => { shown += 200; draw(); } }, 'Show more'))].filter(Boolean) : [h('div.empty', {}, h('h2', {}, 'Nothing here'), h('p', {}, t ? `Nothing matches "${keep.q.trim()}".` : { spare: 'No spares on the shelf.', old: 'Every warranty is fine.' }[keep.show] || 'Computers you put on the floor plan show up here by themselves.'))]));
  }
  draw(); return { update: draw };
}
