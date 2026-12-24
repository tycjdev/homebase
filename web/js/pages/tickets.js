// Everything people asked for, and everything the map noticed by itself.
import { get, patch, post } from '../api.js';
import { h, icon, lasted, plural, toast, when } from '../dom.js';
import { PRIORITY, STATE, STONE, deskOf, dueSay, itPeople, itemName, openTickets, options, ticketForm } from '../helpdesk.js';
import { nameOf, pluggedInto } from '../office.js';
import { S, canEdit, poll } from '../state.js';
import { dot, table } from '../ui.js';
import { TONE, fullName } from '../words.js';
import { story } from './thread.js';

const keep = { show: 'open', q: '' };
export function open(root, rest) {
  let inner = null;
  const show = (r) => { inner?.leave?.(); root.replaceChildren(); root.className = Number(r[0]) ? 'ticketpage' : 'tickets'; root.scrollTop = 0; inner = Number(r[0]) ? one(root, Number(r[0])) : listing(root); };
  show(rest); return { route: show, update: (w) => inner.update?.(w), leave: () => inner.leave?.() };
}
const about = (t) => (t.system_id && S.ix.systems.has(t.system_id) ? fullName(S.ix, t.system_id) : itemName(t.item_id)?.name || '');

function listing(root) {
  let live = true, wait = 0, seen = '', turn = 0; const stats = h('div.stats'), list = h('div', { 'aria-live': 'polite' }), seg = h('div.seg', { role: 'group', 'aria-label': 'Show' });
  const q = h('input', { type: 'search', value: keep.q, placeholder: 'Words, a name or a number', 'aria-label': 'Search tickets', oninput: () => { keep.q = q.value; clearTimeout(wait); wait = setTimeout(load, 250); } });
  root.append(h('div.phead', {}, h('div', {}, h('h1', {}, 'Tickets'), h('p', {}, 'What people asked for, and what the map noticed by itself.')), canEdit() && h('button.go', { type: 'button', onclick: () => ticketForm() }, icon('plus'), 'Write a ticket')), stats, h('div.filters', {}, q, seg), list);
  async function load() {
    const mine = ++turn, show = keep.show === 'free' ? 'open' : keep.show;
    seg.replaceChildren(...[['open', 'Open'], ['mine', 'Mine'], ['free', 'Nobody has it'], ['solved', 'Solved']].filter(([k]) => canEdit() || k !== 'mine').map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(keep.show === k), onclick: () => { keep.show = k; load(); } }, t)));
    try { const r = await get(`/tickets?show=${show}&q=${encodeURIComponent(q.value.trim())}`); if (live && mine === turn) draw(r); } catch (e) { if (live) list.replaceChildren(h('p.note.down', {}, e.message)); }
  }
  function draw({ tickets, numbers: n }) {
    const mates = {}; tickets.forEach((t) => { if (t.parent_id) mates[t.parent_id] = (mates[t.parent_id] || 0) + 1; });
    const now = openTickets((t) => !t.parent_id), ids = new Set(tickets.map((t) => t.id));
    // People with the same trouble stay behind the ticket they joined.
    const rows = tickets.filter((t) => (!t.parent_id || !ids.has(t.parent_id) || q.value.trim()) && (keep.show !== 'free' || !t.assignee_id)), rank = { urgent: 0, normal: 1, low: 2 };
    if (keep.show !== 'solved') rows.sort((a, b) => b.late - a.late || rank[a.priority] - rank[b.priority] || new Date(a.due_at || 8e15) - new Date(b.due_at || 8e15));
    stats.replaceChildren(...[[now.length, 'open'], [now.filter((t) => t.late).length, 'late'], [now.filter((t) => !t.assignee_id).length, 'nobody has yet'], [n.solved, 'solved in 30 days'], ...(n.on_time == null ? [] : [[`${n.on_time}%`, 'of those on time']]), ...(n.typical_hours == null ? [] : [[n.typical_hours < 1 ? 'Under 1 h' : `${n.typical_hours} h`, 'usual working time to solve']])].map(([a, b], i) => h('div', {}, h('b', { class: i === 1 && a ? 'bad' : null }, a), h('span', {}, b))));
    list.replaceChildren(rows.length ? table([
      { label: 'Ticket', main: true, cell: (t) => h('a', { href: `#/tickets/${t.id}` }, t.title, h('small', {}, `${t.id}. ${t.outage ? 'Noticed by the map' : t.requester || 'Written by IT'}${mates[t.id] ? `, and ${plural(mates[t.id], 'person', 'people')} reported it` : ''}`)) },
      { label: 'About', cell: about }, { label: 'Who has it', cell: (t) => t.assignee || h('span.muted', {}, 'Nobody yet') },
      { label: 'How soon', cell: (t) => h('span', { class: t.priority === 'urgent' ? 'bad' : null }, PRIORITY[t.priority]) }, { label: 'State', cell: (t) => h('span.st', {}, dot(STONE[t.status]), STATE[t.status]) }, { label: 'Promised', cell: (t) => h('span', { class: t.late ? 'bad' : null }, dueSay(t)) },
    ], rows, { label: 'Tickets', onOpen: (t) => { location.hash = `#/tickets/${t.id}`; } }) : h('div.empty', {}, h('h2', {}, q.value.trim() ? 'Nothing matches' : { open: 'Nothing open', mine: 'Nothing on your list', free: 'Someone has every ticket', solved: 'Nothing solved yet' }[keep.show]), h('p', {}, q.value.trim() ? 'Try a shorter word, or look under Solved.' : 'When someone asks for help or something stops, it shows up here.')));
  }
  load(); return { update: () => { const k = JSON.stringify(S.status?.tickets || []); if (k !== seen) { if (seen) load(); seen = k; } }, leave: () => { live = false; clearTimeout(wait); } };
}

function one(root, id) {
  let t = null, live = true, stamp = ''; const main = h('div.tmain'), side = h('aside.tside', { 'aria-label': 'About this ticket' }), top = h('div'), log = h('div'), box = h('div');
  root.append(h('a.back', { href: '#/tickets' }, icon('left'), 'All tickets'), h('div.tgrid', {}, main, side)); main.append(top, log, box);
  async function load() {
    try { const n = await get(`/tickets/${id}`); if (!live) return; const k = JSON.stringify(n); t = n; if (k !== stamp) { stamp = k; draw(); } } catch (e) { if (live && !t) root.replaceChildren(h('a.back', { href: '#/tickets' }, icon('left'), 'All tickets'), h('p.note.down', {}, e.message)); }
  }
  const change = async (v, say) => { try { await patch(`/tickets/${id}`, v); await load(); poll(); if (say) toast(say); } catch (e) { toast(e.message, true); stamp = ''; await load(); } };

  function banner() {
    const s = S.ix.systems.get(t.system_id); if (!t.outage || !s) return null;
    const sup = S.ix.suppliers.get(s.supplier_id), phone = s.support_phone || sup?.phone, st = S.now.of.get(s.id), here = pluggedInto(s.id), up = t.back_at || st.state === 'ok', hit = t.affected.length;
    const names = t.affected.map((x) => S.people.find((p) => p.id === x)).filter(Boolean);
    return h(`div.state.outage.${up ? 'ok' : 'down'}`, {}, h('b', {}, up ? `${s.name} answers again` : `${s.name} still isn't answering`), h('p', {}, up ? (t.back_at ? `Since ${when(t.back_at)}. ${t.status === 'solved' ? '' : 'Check it, then mark this solved.'}` : '') : `Down for ${lasted(Date.now() - new Date(st.since || t.created_at))}.${t.where ? ` It is in ${t.where}.` : ''}`),
      hit > 0 && h('details', {}, h('summary', {}, `${plural(hit, 'person', 'people')} ${up ? 'were' : hit === 1 ? 'is' : 'are'} affected`), h('p', {}, names.map((p) => p.name).join(', '))),
      h('div.tags', {}, h('a.btn', { href: `#/map/${s.id}` }, 'On the map'), here.length > 0 && h('a.btn', { href: `#/floor/${here[0].floor_id}?switch=${s.id}` }, icon('cube'), 'On the floor plan'), !up && phone && h('a.btn', { href: `tel:${phone.replace(/[^\d+]/g, '')}` }, icon('phone'), `${sup?.name || 'Support'}, ${phone}`)));
  }
  function draw() {
    const edit = canEdit(), done = t.status === 'solved';
    top.replaceChildren(...[h('p.muted', {}, `Ticket ${t.id}. ${t.outage ? 'Noticed by the map' : t.requester ? `From ${t.requester}` : 'Written by IT'}, ${when(t.created_at)}`), h('h1', {}, t.title),
      t.parent && h('p.note', { style: 'margin-top:14px' }, 'Joined with ', h('a', { href: `#/tickets/${t.parent.id}` }, `${t.parent.id}: ${t.parent.title}`), '. It is solved together with that one.'), banner(), t.body && h('div.box.pre.said', {}, t.body)].filter(Boolean));
    log.replaceChildren(story(t, { onFile: load }));
    if (edit && !box.firstChild) box.append(replyBox());
    box.hidden = false; box.querySelectorAll('[data-open]').forEach((b) => { b.hidden = done; }); box.querySelectorAll('[data-done]').forEach((b) => { b.hidden = !done; });
    drawSide(edit, done);
  }
  function replyBox() {
    const text = h('textarea', { rows: 4, maxLength: 10000, 'aria-label': 'Your answer', placeholder: 'Write an answer' }), priv = h('input', { type: 'checkbox', onchange: () => form.classList.toggle('private', priv.checked) }), err = h('p.err', { role: 'alert', hidden: true });
    const send = async (status) => {
      if (!text.value.trim() && status) return change({ status }, STATE[status]);
      err.hidden = true; form.inert = true;
      try { await post(`/tickets/${id}/notes`, { text: text.value, private: priv.checked, ...(status ? { status } : {}) }); text.value = ''; priv.checked = false; form.classList.remove('private'); await load(); poll(); } catch (e) { err.textContent = e.message; err.hidden = false; } form.inert = false;
    };
    const form = h('form.box.reply', { onsubmit: (e) => { e.preventDefault(); send(); } }, text, err, h('div.rrow', {}, h('label.tickline', {}, priv, 'Only IT can read this'), h('span.grow'),
      h('button', { type: 'button', 'data-open': 1, onclick: () => send('waiting') }, 'Wait for their answer'), h('button', { type: 'button', 'data-open': 1, onclick: () => send('solved') }, icon('check'), 'Mark solved'), h('button', { type: 'button', 'data-done': 1, onclick: () => send('doing') }, 'Open again'), h('button.go', { type: 'submit' }, 'Send')));
    return form;
  }
  function drawSide(edit, done) {
    const pick = (label, value, opts, fn) => { const s = h('select', { 'aria-label': label, disabled: !edit, onchange: () => fn(s.value) }, opts.map(([v, x]) => h('option', { value: v }, x))); s.value = value ?? ''; return h('label.pick', {}, h('span', {}, label), s); };
    const p = S.people.find((x) => x.id === t.requester_id), d = deskOf(t.requester_id), thing = itemName(t.item_id), s = S.ix.systems.get(t.system_id), it = itPeople(); if (t.assignee_id && !it.some((x) => x.id === t.assignee_id)) it.push({ id: t.assignee_id, name: t.assignee || 'Someone who left', role: 'admin' });
    const others = openTickets((x) => x.id !== t.id && !x.parent_id), kv = (a, b) => b && h('div.kv', {}, h('dt', {}, a), h('dd', {}, b));
    side.replaceChildren(...[
      h('div.box', {}, pick('State', t.status, Object.entries(STATE), (v) => change({ status: v })), pick('Who has it', t.assignee_id, options(it, 'Nobody yet'), (v) => change({ assignee_id: v ? Number(v) : null })),
        edit && !t.assignee_id && !done && h('button.go.fullw', { type: 'button', onclick: () => change({ assignee_id: S.me.id }, 'It is yours') }, 'I take it'), pick('How soon', t.priority, Object.entries(PRIORITY), (v) => change({ priority: v })), h('p.promise', { class: t.late ? 'bad' : 'muted' }, dueSay(t))),
      (p || t.requester) && h('div.box', {}, h('h3', {}, 'Asked by'), h('h2', {}, p ? h('a', { href: `#/people/${p.id}` }, p.name) : t.requester), h('dl', {}, kv('Team', p?.team), kv('Phone', p?.phone && h('a', { href: `tel:${p.phone.replace(/[^\d+]/g, '')}` }, p.phone)), kv('Desk', d && h('a', { href: `#/floor/${d.floor_id}/${d.id}` }, `${d.label}, ${S.office.by.get(d.floor_id).name}`)), kv('Computer', d?.device))),
      (s || thing) && h('div.box', {}, h('h3', {}, 'About'), s ? h('p.st', {}, dot(TONE[S.now.of.get(s.id).state]), h('a', { href: `#/map/${s.id}` }, fullName(S.ix, s.id))) : h('p', {}, h('a', { href: thing.href }, thing.name), thing.i.person && thing.i.person !== p?.name && `, ${nameOf(thing.i)}`)),
      t.joined.length > 0 && h('div.box', {}, h('h3', {}, `${plural(t.joined.length, 'person', 'people')} reported it too`), h('div.list', {}, t.joined.map((k) => h('a.item', { href: `#/tickets/${k.id}` }, dot(STONE[k.status]), h('span', {}, h('b', {}, k.requester || k.title), h('small', {}, k.title)))))),
      (t.work.length > 0 || (edit && !done)) && h('div.box', {}, h('h3', {}, 'Planned change'), t.work.map((w) => h('p', {}, h('a', { href: `#/work/${w.id}` }, w.title))), edit && !done && h('a.btn.fullw', { href: `#/work/new?ticket=${t.id}${s ? `&systems=${s.id}` : ''}` }, icon('plus'), 'Plan a change')),
      edit && !done && !t.joined.length && (t.parent ? h('button.link', { type: 'button', onclick: () => change({ parent_id: null }, 'On its own again') }, 'Take it apart from the other ticket') : others.length > 0 && h('details.box', {}, h('summary', {}, 'Same trouble as another ticket?'), pick('Join with', '', [['', 'Pick a ticket'], ...others.map((x) => [x.id, `${x.id}: ${x.title}`])], (v) => v && change({ parent_id: Number(v) }, 'Joined')))),
    ].filter(Boolean));
  }
  load(); return { update: () => load(), leave: () => { live = false; } };
}
