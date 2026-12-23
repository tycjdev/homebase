import { daysLeft, h, icon, money, plural } from '../dom.js';
import { supplierForm } from '../forms.js';
import { S, canEdit } from '../state.js';
import { copy } from '../ui.js';

export function open(root, rest, params) {
  let lit = Number(params.id) || null;
  function draw(scroll) {
    const { doc } = S, edit = canEdit();
    root.replaceChildren(h('div.phead', {}, h('div', {}, h('h1', {}, 'Suppliers'), h('p', {}, 'Who to call, and what they look after.')), edit && h('button.go', { type: 'button', onclick: () => supplierForm(null) }, icon('plus'), 'Add a supplier')),
      doc.suppliers.length ? h('div.cards', {}, doc.suppliers.map((s) => {
        const mine = doc.systems.filter((x) => x.supplier_id === s.id), cost = mine.reduce((n, x) => n + (x.monthly_cost || 0), 0), soon = mine.filter((x) => x.support_until && daysLeft(x.support_until) < 60).length;
        const row = (k, v, btn) => v && h('div.kv', {}, h('dt', {}, k), h('dd', {}, h('span', {}, v), btn));
        return h('article.box' + (lit === s.id ? '.lit' : ''), { id: `sup${s.id}` }, h('div.title', {}, h('h2', {}, s.name), edit && h('button.small', { type: 'button', 'aria-label': `Change ${s.name}`, onclick: () => supplierForm(s) }, 'Change')),
          h('p.muted', {}, `${plural(mine.length, 'system')}${cost ? `, ${money(cost)} a month` : ''}`), soon > 0 && h('p.warnt', {}, `Support ends soon for ${plural(soon, 'system')}`),
          h('dl', {}, row('Support', s.phone && h('a', { href: `tel:${s.phone.replace(/[^\d+]/g, '')}` }, s.phone), s.phone && h('button.icon.plain', { type: 'button', 'aria-label': `Copy the number of ${s.name}`, onclick: () => copy(s.phone) }, icon('copy'))), row('Email', s.email && h('a', { href: `mailto:${s.email}` }, s.email)), row('Website', s.website && h('a', { href: s.website, target: '_blank', rel: 'noopener noreferrer' }, s.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''))), row('Your account', s.account, s.account && h('button.icon.plain', { type: 'button', 'aria-label': `Copy your account number at ${s.name}`, onclick: () => copy(s.account) }, icon('copy'))), row('Notes', s.notes && h('span.pre', {}, s.notes))),
          mine.length > 0 && h('div.tags', {}, mine.slice(0, 6).map((x) => h('a.tag', { href: `#/map/${x.id}` }, x.name)), mine.length > 6 && h('span.muted', {}, `and ${mine.length - 6} more`)));
      })) : h('div.empty', {}, h('h2', {}, 'No suppliers yet'), h('p', {}, "Add them once, and every system you buy from them shows the right number to call.")));
    if (scroll && lit) document.getElementById(`sup${lit}`)?.scrollIntoView({ block: 'center' });
  }
  draw(true); return { update: () => draw(), route: (r, p) => { lit = Number(p.id) || null; draw(true); } };
}
