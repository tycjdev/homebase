// Planned changes to real systems. The map says what could stop before anyone says yes.
import { del, get, post, put } from '../api.js';
import { h, icon, lasted, plural, toast, when } from '../dom.js';
import { WORK, impactBox } from '../helpdesk.js';
import { pluggedInto } from '../office.js';
import { S, canEdit, isAdmin, poll } from '../state.js';
import { confirm, dot, formDialog, picker, systemOptions } from '../ui.js';
import { TONE, fullName } from '../words.js';

const local = (d) => { const x = new Date(d), p = (n) => String(n).padStart(2, '0'); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}T${p(x.getHours())}:${p(x.getMinutes())}`; };
const span = (w) => `${when(w.starts_at)}, for ${lasted(new Date(w.ends_at) - new Date(w.starts_at))}`;
export function open(root, rest, params) {
  let list = [], sel = null, live = true, shown = '';
  async function load() { try { list = await get('/work'); if (live) draw(true); } catch (e) { if (live) root.replaceChildren(h('p.note.down', {}, e.message)); } }
  function form(w, seed = {}) {
    const box = h('div'), pick = picker(systemOptions(S.ix), w?.systems || seed.systems || [], { empty: 'Nothing picked yet.', label: 'Search and add a system' }), see = () => box.replaceChildren(impactBox(pick.value()));
    pick.node.addEventListener('input', see); see();
    const start = new Date(Date.now() + 864e5); start.setHours(18, 0, 0, 0); const v = w ? { ...w, starts_at: local(w.starts_at), ends_at: local(w.ends_at) } : { title: seed.title || '', starts_at: local(start), ends_at: local(+start + 36e5) };
    formDialog({ title: w ? `Change "${w.title}"` : 'Plan a change', wide: true, values: v, save: 'Save', intro: w && w.status !== 'draft' ? 'Saving makes it a draft again, so it needs a new yes.' : null,
      items: [{ name: 'title', label: 'What will you do?', required: true, max: 160, placeholder: 'Replace the main switch' }, { name: 'systems', label: 'What will you touch?', node: h('div', {}, pick.node, box), value: pick.value }, { name: 'starts_at', label: 'Starts', type: 'datetime-local', half: true, required: true }, { name: 'ends_at', label: 'Done by', type: 'datetime-local', half: true, required: true },
        { name: 'why', label: 'Why', type: 'textarea' }, { name: 'steps', label: 'Steps', type: 'textarea', max: 10000 }, { name: 'way_back', label: 'The way back', type: 'textarea', hint: 'What you do if it goes wrong. Needed before you can ask for a yes.' }],
      submit: (x) => { const body = { ...x, starts_at: new Date(x.starts_at).toISOString(), ends_at: new Date(x.ends_at).toISOString(), ticket_id: w?.ticket_id ?? seed.ticket ?? null }; return w ? put(`/work/${w.id}`, body) : post('/work', body); }, done: async (r) => { await load(); toast('Saved'); location.hash = `#/work/${r.id}`; },
      danger: w && !['done', 'undone'].includes(w.status) && { label: 'Remove', fn: () => confirm(`Remove "${w.title}"?`, "The plan is deleted. Nothing on the real systems changes. This can't be undone.", 'Remove change', async () => { await del(`/work/${w.id}`); location.hash = '#/work'; await load(); toast('Removed'); }) } });
  }
  const act = async (path, body, say) => { try { await post(path, body); await load(); poll(); toast(say); } catch (e) { toast(e.message, true); } };
  const talk = (title, label, save, path, ok, required) => formDialog({ title, save, items: [{ name: 'text', label, type: 'textarea', required, max: 2000 }], submit: (v) => post(path, path.endsWith('decide') ? { ok, answer: v.text } : { ok, result: v.text }), done: async () => { await load(); poll(); toast('Saved'); } });

  function listing() {
    const now = Date.now(), group = [['Waiting for a yes', (w) => w.status === 'asked'], ['Coming up', (w) => w.status === 'approved'], ['Not sent yet', (w) => ['draft', 'refused'].includes(w.status)], ['Finished', (w) => ['done', 'undone'].includes(w.status)]];
    const card = (w) => h('a.item', { href: `#/work/${w.id}` }, dot(WORK[w.status][1]), h('span', {}, h('b', {}, w.title), h('small', {}, `${span(w)}. ${w.owner || 'Someone who left'}${w.status === 'approved' && new Date(w.starts_at) < now ? (new Date(w.ends_at) > now ? '. Happening now' : '. Time is up: say how it went') : ''}`)));
    return [h('div.phead', {}, h('div', {}, h('h1', {}, 'Changes'), h('p', {}, 'Work on real systems: what it could stop, who said yes, and how it went.')), canEdit() && h('button.go', { type: 'button', onclick: () => form(null) }, icon('plus'), 'Plan a change')),
      list.length ? group.map(([t, f]) => [t, list.filter(f)]).filter(([, l]) => l.length).map(([t, l]) => h('section', { style: 'margin-bottom:24px' }, h('h2', { style: 'margin-bottom:8px' }, t), h('div.box.list', {}, (t === 'Finished' ? l : [...l].reverse()).map(card)))) : h('div.empty', {}, h('h2', {}, 'No changes planned'), h('p', {}, 'Plan the next update or swap here. You see who it could hit before you start.'))];
  }
  function detail(w) {
    const mine = w.owner_id === S.me.id, edit = canEdit(), alone = !S.people.some((p) => p.role === 'admin' && p.can_sign_in && p.id !== S.me.id), say = isAdmin() && w.status === 'asked' && (!mine || alone), done = ['done', 'undone'].includes(w.status), text = (t, v) => v && h('section.box', {}, h('h3', {}, t), h('p.pre', {}, v));
    const ids = w.systems.filter((i) => S.ix.systems.has(i)), desk = ids.flatMap((i) => pluggedInto(i))[0], quiet = w.status === 'approved' && new Date(w.ends_at) > Date.now();
    return [h('a.back', { href: '#/work' }, icon('left'), 'All changes'), h('div.phead', {}, h('div', {}, h('h1', {}, w.title), h('p', {}, `${span(w)}. Planned by ${w.owner || 'someone who left'}.`)), h('div.acts', {}, edit && !done && h('button', { type: 'button', onclick: () => form(w) }, icon('edit'), 'Edit'),
      edit && ['draft', 'refused'].includes(w.status) && h('button.go', { type: 'button', onclick: () => act(`/work/${w.id}/ask`, {}, 'Sent for a yes') }, 'Ask for a yes'), edit && w.status === 'approved' && h('button', { type: 'button', onclick: () => talk('It was taken back', 'What went wrong?', 'Save', `/work/${w.id}/finish`, false, true) }, 'Taken back'), edit && w.status === 'approved' && h('button.go', { type: 'button', onclick: () => talk('It is done', 'How did it go?', 'Finish', `/work/${w.id}/finish`, true) }, icon('check'), 'Done'))),
    h('div.tgrid', {}, h('div.stackbox', {},
      say && h('div.state.warn.ask', {}, h('b', {}, `${w.owner || 'Someone'} needs your yes`), h('p', {}, 'Look at what could stop, the time and the way back.'), h('div.tags', {}, h('button.go', { type: 'button', onclick: () => act(`/work/${w.id}/decide`, { ok: true }, 'Approved') }, icon('check'), 'Yes, go ahead'), h('button', { type: 'button', onclick: () => talk('Not like this', 'What should change?', 'Say no', `/work/${w.id}/decide`, false, true) }, 'No'))),
      mine && w.status === 'asked' && !alone && h('p.note', {}, `${isAdmin() ? 'Another' : 'An'} admin has to say yes to this first.`), !isAdmin() && !mine && w.status === 'asked' && h('p.note', {}, 'Waiting for an admin to say yes.'),
      quiet && h('p.note', {}, `No alarm goes off for these systems between ${when(w.starts_at)} and ${when(w.ends_at)}. If they are still down after that, it does.`),
      done ? w.impact && h('div.state', {}, h('b', {}, 'What the map expected'), h('p', {}, [w.impact.uses?.join(', '), w.impact.desks ? `the network for ${plural(w.impact.desks, 'person', 'people')}` : ''].filter(Boolean).join(', ') || 'Nothing people use would stop.')) : impactBox(ids),
      !done && ids.length > 0 && h('div.tags', {}, h('a.btn', { href: `#/map?try=${ids}` }, icon('play'), 'Try it on the map'), desk && h('a.btn', { href: `#/floor/${desk.floor_id}?try=${ids}` }, icon('cube'), 'Try it on the floor plan')),
      text('Why', w.why), text('Steps', w.steps), text('The way back', w.way_back), text(w.status === 'undone' ? 'Why it was taken back' : 'How it went', w.result)),
    h('aside.tside', {}, h('div.box', {}, h('h3', {}, 'State'), h('p.st', {}, dot(WORK[w.status][1]), h('b', {}, WORK[w.status][0])), w.decided_by && h('p.muted', {}, `${w.decided_by}, ${when(w.decided_at)}${w.answer ? `: "${w.answer}"` : ''}`)),
      h('div.box', {}, h('h3', {}, 'Touches'), ids.map((i) => h('p.st', {}, dot(TONE[S.now.of.get(i).state]), h('a', { href: `#/map/${i}` }, fullName(S.ix, i)))), !ids.length && h('p.muted', {}, 'These systems are no longer on the map.')), w.ticket_id && h('div.box', {}, h('h3', {}, 'Because of'), h('a', { href: `#/tickets/${w.ticket_id}` }, `Ticket ${w.ticket_id}`))))];
  }
  function draw(force) {
    const w = list.find((x) => x.id === sel), k = [sel, S.doc.revision, JSON.stringify(list)].join(); if (k === shown && !force) return; shown = k;
    root.replaceChildren(...(sel && !w ? [h('a.back', { href: '#/work' }, icon('left'), 'All changes'), h('p.note', {}, 'That change was removed.')] : w ? detail(w) : listing()).flat(9).filter(Boolean));
  }
  function route(r, p) { if (r[0] === 'new') { history.replaceState(null, '', '#/work'); sel = null; draw(true); if (canEdit()) form(null, { ticket: Number(p.ticket) || null, systems: (p.systems || '').split(',').map(Number).filter((i) => S.ix.systems.has(i)) }); return; } sel = Number(r[0]) || null; draw(true); root.scrollTop = 0; }
  load().then(() => live && route(rest, params)); return { route, update: (what) => { if (what === 'map') draw(); }, leave: () => { live = false; } };
}
