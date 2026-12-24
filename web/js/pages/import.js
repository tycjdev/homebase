// Bring in a spreadsheet: look first, save after.
import { api } from '../api.js';
import { h, icon, plural, toast } from '../dom.js';
import { steady } from '../forms.js';
import { S, refresh } from '../state.js';
import { table } from '../ui.js';
import { KIND } from '../words.js';

export function open(root) {
  const out = h('div'), input = h('input', { type: 'file', accept: '.csv,.xlsx,.tsv,.txt', class: 'sr', id: 'file', onchange: () => input.files[0] && look(input.files[0]) });
  const drop = h('label.empty.drop', { for: 'file', ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); }, ondragleave: () => drop.classList.remove('over'), ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) look(f); } }, h('h2', {}, 'Choose a file, or drop it here'), h('p', {}, 'An Excel or CSV file with one row for each system. It needs a Name column. Place, Type, IP address, Cores, RAM, Supplier and the rest are picked up when they are there.'), h('span.btn.go', {}, icon('up'), 'Choose a file'));
  root.append(h('div.phead', {}, h('div', {}, h('h1', {}, 'Bring in a spreadsheet'), h('p', {}, "You'll see what changes before anything is saved.")), h('div.acts', {}, h('a.btn', { href: '/api/import/template.csv', download: 'homebase-example.csv' }, icon('save'), 'Get an example sheet'))), input, drop, out);
  async function look(file) {
    input.value = '';
    if (file.size > 5 * 1024 * 1024) return out.replaceChildren(h('p.note.down', { role: 'alert' }, 'That file is over 5 MB. Split it or save only the columns you need.'));
    out.replaceChildren(h('p.note', { role: 'status' }, `Reading ${file.name}…`));
    let p;
    try { p = await api('POST', '/import/preview', file, true); } catch (e) { return out.replaceChildren(h('p.note.down', { role: 'alert' }, e.message)); }
    const n = (w) => p.rows.filter((r) => r.what === w).length, notes = p.rows.filter((r) => r.problems.length || r.skip).length; let all = notes === 0;
    const go = h('button.go', { type: 'button', disabled: n('add') + n('update') === 0, onclick: async () => {
      go.disabled = true;
      try { if (n('add') < S.doc.systems.length / 2) await steady(); const r = await api('POST', '/import', file, true); await refresh(); toast(`${plural(r.added, 'system')} added, ${r.updated} changed, ${plural(r.linked, 'connection')} made`); location.hash = '#/map'; } catch (e) { toast(e.message, true); go.disabled = false; }
    } }, `Save ${plural(n('add') + n('update'), 'system')}`);
    const list = h('div'), WORD = { add: ['Add', 'ok'], update: ['Update', 'accent'], skip: ['Skip', 'bad'] };
    const show = () => {
      const rows = all ? p.rows : p.rows.filter((r) => r.problems.length || r.skip);
      list.replaceChildren(notes > 0 && notes < p.rows.length ? h('div.seg', { style: 'margin-bottom:12px' }, [[false, `Needs a look (${notes})`], [true, `All rows (${p.rows.length})`]].map(([v, t]) => h('button', { type: 'button', 'aria-pressed': String(all === v), onclick: () => { all = v; show(); } }, t))) : '',
        table([{ label: 'Row', cell: (r) => r.row }, { label: 'What happens', cell: (r) => WORD[r.what][0] }, { label: 'Name', main: true, cell: (r) => r.name || 'No name' }, { label: 'Place', cell: (r) => r.place }, { label: 'Type', cell: (r) => KIND[r.kind] }, { label: 'IP address', cell: (r) => r.ip }, { label: 'Notes', cell: (r) => (r.skip || r.problems.length ? h('span.wrap', { class: r.skip ? 'wrap bad' : 'wrap warnt' }, r.skip || r.problems.join('. ')) : null) }], rows.slice(0, 500), { label: 'What will happen' }));
    };
    show();
    out.replaceChildren(h('div.section', {}, h('div.shead', {}, h('h2', {}, file.name), h('div.acts', {}, go)), h('div.stats', {}, [['add', 'new'], ['update', 'already here, updated'], ['skip', 'skipped']].map(([w, t]) => h('div', {}, h('b', {}, n(w)), h('span', {}, t)))),
      p.new_places.length > 0 && h('p.note', {}, `New places will be made: ${p.new_places.join(', ')}.`), p.ignored.length > 0 && h('p.note', {}, `These columns aren't used: ${p.ignored.join(', ')}.`), list));
    out.scrollIntoView({ block: 'start' });
  }
  return {};
}
