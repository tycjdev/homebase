import { del, get, post, put } from '../api.js';
import { h, icon, plural, toast, when } from '../dom.js';
import { canEdit } from '../state.js';
import { confirm, formDialog } from '../ui.js';
import { rich } from '../text.js';

export function open(root, rest) {
  let list = [], sel = Number(rest[0]) || null, live = true, q = '';
  const load = async () => { try { list = await get('/guides'); if (live) draw(); } catch (e) { if (live) root.replaceChildren(h('p.note.down', {}, e.message)); } };
  const form = (g) => formDialog({ title: g ? `Change "${g.title}"` : 'Write a guide', wide: true, save: g ? 'Save' : 'Add guide', values: g || { staff: true }, items: [{ name: 'title', label: 'Title', required: true, max: 160, placeholder: 'Connect to the office Wi-Fi' }, { name: 'body', label: 'What to do', type: 'textarea', required: true, max: 20000, hint: 'Start a line with 1. for steps or - for points. **Two stars** make a word bold.' }, { name: 'staff', label: 'Everyone can read it', type: 'checkbox', hint: 'It is offered while they type a request. Untick it for notes only IT should see.' }],
    submit: (v) => (g ? put(`/guides/${g.id}`, v) : post('/guides', v)), done: async (r) => { sel = r.id; await load(); toast('Saved'); }, danger: g && { label: 'Remove', fn: () => confirm(`Remove "${g.title}"?`, "The guide is gone for everyone. This can't be undone.", 'Remove guide', async () => { await del(`/guides/${g.id}`); sel = null; await load(); toast('Guide removed'); }) } });
  function draw() {
    const g = list.find((x) => x.id === sel), find = h('input', { type: 'search', value: q, placeholder: 'Find a guide', 'aria-label': 'Find a guide', oninput: () => { q = find.value; fill(); } }), box = h('div.list');
    const fill = () => { const hit = list.filter((x) => `${x.title} ${x.body}`.toLowerCase().includes(q.trim().toLowerCase())); box.replaceChildren(...(hit.length ? hit.map((x) => h('a.item', { href: `#/guides/${x.id}`, 'aria-current': x.id === sel ? 'true' : null }, h('span', {}, h('b', {}, x.title), h('small', {}, x.staff ? 'For everyone' : 'Only for IT')))) : [h('p.muted', {}, 'Nothing matches.')])); };
    root.replaceChildren(h('div.phead', {}, h('div', {}, h('h1', {}, 'Guides'), h('p', {}, 'Short answers, so the same question is asked once.')), canEdit() && h('button.go', { type: 'button', onclick: () => form(null) }, icon('plus'), 'Write a guide')),
      list.length ? h('div.split', {}, h('div.box', {}, find, box), h('article.box', {}, g ? [h('div.title', {}, h('div', {}, h('h2.big', {}, g.title), h('p.muted', {}, `${g.updated_by}, ${when(g.updated_at)}`)), canEdit() && h('button', { type: 'button', onclick: () => form(g) }, icon('edit'), 'Edit')), rich(g.body)] : h('p.muted', {}, `${plural(list.length, 'guide')}. Pick one to read it.`))) : h('div.empty', {}, h('h2', {}, 'No guides yet'), h('p', {}, 'Write down the answer to the question you get most.'))); fill();
  }
  load(); return { route: (r) => { sel = Number(r[0]) || null; draw(); }, leave: () => { live = false; } };
}
