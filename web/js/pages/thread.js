// The story of a ticket, oldest first. IT and the person who asked see the same one, minus the private notes.
import { api } from '../api.js';
import { h, icon, toast, when } from '../dom.js';
import { shrink } from '../floor-forms.js';
import { S } from '../state.js';

export function story(t, { onFile }) {
  const rows = [...t.notes.map((n) => ({ ...n, n })), ...t.files.map((f) => ({ ...f, f }))].sort((a, b) => new Date(a.at) - new Date(b.at));
  const pick = h('input', { type: 'file', class: 'sr', accept: 'image/png,image/jpeg,image/webp', 'aria-label': 'Add a picture', onchange: async () => { if (!pick.files[0]) return; try { await sendPicture(t.id, pick.files[0]); await onFile(); toast('Picture added'); } catch (e) { toast(e.message, true); } pick.value = ''; } });
  return h('section.thread', { 'aria-label': 'What happened' }, rows.map((r) => (r.f ? h('div.msg', {}, h('small', {}, `${r.who}, ${when(r.at)}`), h('a', { href: `/api/files/${r.id}`, target: '_blank', rel: 'noopener' }, h('img', { src: `/api/files/${r.id}`, alt: `Picture from ${r.who}`, loading: 'lazy' })))
    : r.kind === 'event' ? h('p.event', {}, h('span', {}, r.body), h('small', {}, `${r.who}, ${when(r.at)}`))
      : h('div.msg' + (r.kind === 'private' ? '.private' : r.who_id === S.me.id ? '.mine' : ''), {}, h('small', {}, `${r.who}, ${when(r.at)}${r.kind === 'private' ? '. Only IT sees this' : ''}`), h('p.pre', {}, r.body)))),
  t.files.length < 10 && (t.requester_id === S.me.id || ['editor', 'admin'].includes(S.me.role)) ? h('label.link.addpic', {}, pick, icon('image'), 'Add a picture') : null);
}
export const sendPicture = async (id, file) => api('POST', `/tickets/${id}/files`, (await shrink(file)).blob, true);
