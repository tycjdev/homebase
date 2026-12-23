// Every system as a list, for sorting, finding gaps and exporting.
import { day, daysLeft, h, icon, money, plural, size } from '../dom.js';
import { MISSING, missing } from '../details.js';
import { systemForm } from '../forms.js';
import { S, canEdit } from '../state.js';
import { dot, table } from '../ui.js';
import { KIND, TAG, TONE } from '../words.js';

let keep = { q: '', filter: 'all', sort: { key: 'name', up: true } }; // remembered while you look at one and come back
const PAGE = 200;

export function open(root) {
  let shown = PAGE;
  const st = (s) => S.now.of.get(s.id), order = ['down', 'stopped', 'warn', 'unsure', 'none', 'ok'], sup = (s) => S.ix.suppliers.get(s.supplier_id)?.name || '';
  const FILTERS = [['all', 'All', () => true], ['bad', 'Problems', (s) => ['down', 'stopped', 'warn'].includes(st(s).state)], ['none', 'Not checked', (s) => !st(s).checks], ['gaps', 'Missing details', (s) => missing(s).length > 0], ['support', 'Support ending', (s) => s.support_until && daysLeft(s.support_until) < 60]];
  const COLS = [
    { key: 'name', label: 'Name', main: true, sort: (s) => s.name.toLowerCase(), cell: (s) => h('a', { href: `#/map/${s.id}` }, s.name, keep.filter === 'gaps' && h('small', {}, `Missing ${missing(s).map((k) => MISSING[k]).join(', ')}`)) },
    { key: 'state', label: 'State', sort: (s) => order.indexOf(st(s).state), cell: (s) => h('span.st', {}, dot(TONE[st(s).state]), TAG[st(s).state]) },
    { key: 'place', label: 'Place', sort: (s) => S.ix.places.get(s.place_id).name.toLowerCase(), cell: (s) => S.ix.places.get(s.place_id).name },
    { key: 'kind', label: 'Type', sort: (s) => KIND[s.kind], cell: (s) => KIND[s.kind] },
    { key: 'ip', label: 'IP address', sort: (s) => (s.ip || '').split('.').map((n) => n.padStart(3, '0')).join('.'), cell: (s) => s.ip },
    { key: 'cores', label: 'Cores', num: true, sort: (s) => s.cores || 0, cell: (s) => s.cores },
    { key: 'ram', label: 'RAM', num: true, sort: (s) => s.ram_gb || 0, cell: (s) => s.ram_gb && size(s.ram_gb) },
    { key: 'disk', label: 'Disk', num: true, sort: (s) => s.disk_gb || 0, cell: (s) => s.disk_gb && size(s.disk_gb) },
    { key: 'supplier', label: 'Supplier', sort: (s) => sup(s).toLowerCase(), cell: sup },
    { key: 'support', label: 'Support ends', sort: (s) => s.support_until || '', cell: (s) => { if (!s.support_until) return null; const d = daysLeft(s.support_until); return h('span', { class: d < 0 ? 'bad' : d < 60 ? 'warnt' : null }, day(s.support_until)); } },
    { key: 'cost', label: 'A month', num: true, sort: (s) => s.monthly_cost || 0, cell: (s) => s.monthly_cost != null && money(s.monthly_cost) },
  ];
  const list = h('div'), seg = h('div.seg', { role: 'group', 'aria-label': 'Show' }), count = h('p.muted', { role: 'status' });
  const q = h('input', { type: 'search', placeholder: 'Filter this list', 'aria-label': 'Filter this list', value: keep.q, oninput: () => { keep.q = q.value; shown = PAGE; draw(); } });
  root.append(h('div.phead', {}, h('div', {}, h('h1', {}, 'Systems'), count), h('div.acts', {}, h('a.btn', { href: '/api/export.csv', download: 'it-map.csv' }, icon('save'), 'Export'), canEdit() && h('a.btn', { href: '#/import' }, icon('up'), 'Import'), canEdit() && h('button.go', { type: 'button', onclick: () => systemForm(null) }, icon('plus'), 'Add a system'))), h('div.filters', {}, q, seg), list);
  function draw() {
    const { doc } = S, t = keep.q.trim().toLowerCase(), f = FILTERS.find((x) => x[0] === keep.filter), c = COLS.find((x) => x.key === keep.sort.key);
    seg.replaceChildren(...FILTERS.map(([k, label, fn]) => h('button', { type: 'button', 'aria-pressed': String(keep.filter === k), onclick: () => { keep.filter = k; shown = PAGE; draw(); } }, label, k !== 'all' && h('span.muted', { style: keep.filter === k ? 'color:inherit' : '' }, doc.systems.filter(fn).length))));
    const rows = doc.systems.filter((s) => f[2](s) && (!t || [s.name, s.ip, s.serial, s.maker, s.model, s.owner, s.os, sup(s), KIND[s.kind], S.ix.places.get(s.place_id).name].some((v) => v?.toLowerCase().includes(t))));
    rows.sort((a, b) => { const x = c.sort(a), y = c.sort(b), blank = (v) => v === '' || v === 0; if (blank(x) !== blank(y) && c.key !== 'state') return blank(x) ? 1 : -1; return (x < y ? -1 : x > y ? 1 : 0) * (keep.sort.up ? 1 : -1) || a.name.localeCompare(b.name); });
    const cost = rows.reduce((n, s) => n + (s.monthly_cost || 0), 0);
    count.textContent = `${rows.length === doc.systems.length ? plural(rows.length, 'system') : `${rows.length} of ${plural(doc.systems.length, 'system')}`}${cost ? `, ${money(cost)} a month` : ''}`;
    list.replaceChildren(...(rows.length ? [table(COLS, rows.slice(0, shown), { label: 'Systems', sort: keep.sort, onSort: (k) => { keep.sort = { key: k, up: keep.sort.key === k ? !keep.sort.up : !COLS.find((x) => x.key === k).num }; draw(); list.querySelector(`th:nth-child(${COLS.findIndex((x) => x.key === k) + 1}) button`)?.focus(); }, onOpen: (s) => { location.hash = `#/map/${s.id}`; } }), rows.length > shown ? h('p', { style: 'text-align:center;margin-top:16px' }, h('button', { type: 'button', onclick: () => { shown += PAGE; draw(); } }, `Show ${Math.min(PAGE, rows.length - shown)} more`)) : ''] : [h('div.empty', {}, h('h2', {}, doc.systems.length ? 'Nothing here' : 'No systems yet'), h('p', {}, !doc.systems.length ? 'Add them one by one or bring in a spreadsheet you already have.' : t ? `Nothing matches "${keep.q.trim()}".` : { bad: 'No problems right now.', none: 'Every system has a check.', gaps: 'Every system has its details filled in.', support: 'No support runs out in the next 60 days.' }[keep.filter]))]));
  }
  draw();
  return { update: () => draw() };
}
