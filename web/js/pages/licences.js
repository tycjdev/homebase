import { del, get, post, put } from '../api.js';
import { day, daysLeft, h, icon, money, plural, toast } from '../dom.js';
import { S, canEdit } from '../state.js';
import { confirm, formDialog, picker } from '../ui.js';

export function open(root) {
  let list = [], live = true;
  const load = async () => { try { list = await get('/licences'); if (live) draw(); } catch (e) { if (live) root.replaceChildren(h('p.note.down', {}, e.message)); } };
  function form(x) {
    const pick = picker(S.people.filter((p) => p.is_active).map((p) => ({ id: p.id, name: p.name, sub: p.team })), x?.people || [], { empty: 'Nobody has a seat yet.', label: 'Search and add people' });
    formDialog({ title: x ? `Change ${x.name}` : 'Add a licence', wide: true, save: x ? 'Save' : 'Add licence', values: { ...x, supplier_id: x?.supplier_id ?? '' }, items: [{ name: 'name', label: 'Name', required: true, max: 120, placeholder: 'Microsoft 365 Business Standard' }, { name: 'seats', label: 'Seats you pay for', type: 'number', required: true, third: true }, { name: 'monthly_cost', label: 'Cost a month', type: 'number', third: true }, { name: 'renews_on', label: 'Renews on', type: 'date', third: true }, { name: 'supplier_id', label: 'Supplier', type: 'select', id: true, options: [['', 'Not set'], ...S.ix.doc.suppliers.map((s) => [s.id, s.name])] }, { name: 'people', label: 'Who has a seat', node: pick.node, value: pick.value }, { name: 'notes', label: 'Notes', type: 'textarea', hint: "Don't write licence keys or passwords here." }],
      submit: (v) => (x ? put(`/licences/${x.id}`, v) : post('/licences', v)), done: async () => { await load(); toast('Saved'); }, danger: x && { label: 'Remove', fn: () => confirm(`Remove ${x.name}?`, "It goes off this list. Your contract with the supplier doesn't change. This can't be undone.", 'Remove licence', async () => { await del(`/licences/${x.id}`); await load(); toast('Removed'); }) } });
  }
  function draw() {
    const total = list.reduce((n, x) => n + (x.monthly_cost || 0), 0), idle = list.reduce((n, x) => n + (x.monthly_cost && x.seats ? (x.monthly_cost / x.seats) * (x.seats - x.used) : 0), 0);
    root.replaceChildren(h('div.phead', {}, h('div', {}, h('h1', {}, 'Licences'), h('p', {}, list.length ? `${money(total)} a month.${idle >= 1 ? ` ${money(idle)} of it goes to seats nobody uses.` : ''}` : 'Who has a seat, what it costs and when it renews.')), canEdit() && h('button.go', { type: 'button', onclick: () => form(null) }, icon('plus'), 'Add a licence')),
      list.length ? h('div.cards', {}, list.map((x) => { const left = x.renews_on ? daysLeft(x.renews_on) : null, free = x.seats - x.used, sup = S.ix.suppliers.get(x.supplier_id), kv = (a, b) => b && h('div.kv', {}, h('dt', {}, a), h('dd', {}, b));
        return h('article.box', {}, h('div.title', {}, h('h2', {}, x.name), canEdit() && h('button.small', { type: 'button', 'aria-label': `Change ${x.name}`, onclick: () => form(x) }, 'Change')), h('div.disk' + (free === 0 ? '.full' : ''), {}, `${x.used} of ${plural(x.seats, 'seat')} used${free === 0 ? ', none left' : ''}`, h('i', { style: `--w:${x.seats ? (x.used / x.seats) * 100 : 0}%` })),
          h('dl', {}, kv('Cost', x.monthly_cost != null && `${money(x.monthly_cost)} a month`), kv('Renews', left != null && h('span', { class: left < 0 ? 'bad' : left < 45 ? 'warnt' : null }, left < 0 ? `${day(x.renews_on)}, passed` : left < 45 ? `${day(x.renews_on)}, in ${plural(left, 'day')}` : day(x.renews_on))), kv('Supplier', sup && h('a', { href: `#/suppliers?id=${sup.id}` }, sup.name)), kv('Notes', x.notes)),
          x.people.length > 0 && h('details', {}, h('summary', {}, 'Who has one'), h('p.muted', {}, x.people.map((i) => S.people.find((p) => p.id === i)?.name).filter(Boolean).join(', ')))); })) : h('div.empty', {}, h('h2', {}, 'No licences yet'), h('p', {}, 'Add Microsoft 365, Adobe or anything you pay for by the seat. When someone leaves, their seat comes free.')));
  }
  load(); return { leave: () => { live = false; } };
}
