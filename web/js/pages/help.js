// The only page most people ever see: ask for help, and follow what happens.
import { get, post } from '../api.js';
import { day, h, icon, toast, when } from '../dom.js';
import { STONE } from '../helpdesk.js';
import { S } from '../state.js';
import { dot } from '../ui.js';
import { rich } from '../text.js';
import { sendPicture, story } from './thread.js';

const SAY = { new: 'Sent. Nobody has started yet', doing: 'Someone is working on it', waiting: 'IT has a question for you', solved: 'Solved' };
export function open(root, rest) {
  let my = null, live = true, at = rest, timer = 0, stamp = '';
  const draft = { kind: 'problem', title: '', body: '', file: null };
  async function load(force) { try { const m = await get('/my'); if (!live) return; my = m; const k = JSON.stringify([m.known, m.tickets, m.guides.length, m.desk]); if (force || k !== stamp) { stamp = k; draw(); } } catch (e) { if (live && !my) root.replaceChildren(h('p.note.down', {}, e.message)); } }
  const back = () => h('a.back', { href: '#/help' }, icon('left'), 'Back');

  function known(k) {
    return h('div.state.down.known', {}, h('b', {}, k.say), h('p', {}, `IT knows about it since ${when(k.since)}${k.working ? ' and is working on it' : ''}. You don't have to do anything.`),
      k.joined ? h('p.st', {}, icon('check'), "We'll tell you when it works again.") : h('button', { type: 'button', onclick: async (e) => { e.target.disabled = true; try { await post('/my/tickets', { title: k.say, same_as: k.id }); toast("Got it. We'll tell you when it works"); } catch (x) { toast(x.message, true); } await load(true); } }, 'I have this too'));
  }
  function ask() {
    const tips = h('div.tips'), err = h('p.err', { role: 'alert', hidden: true }), title = h('input', { type: 'text', maxLength: 200, value: draft.title, id: 'asktitle', autocomplete: 'off', oninput: () => { draft.title = title.value; offer(); } }), body = h('textarea', { rows: 4, maxLength: 10000, value: draft.body, id: 'askbody', oninput: () => { draft.body = body.value; } }), file = h('input', { type: 'file', id: 'askfile', accept: 'image/png,image/jpeg,image/webp', onchange: () => { draft.file = file.files[0] || null; } }), go = h('button.go', { type: 'submit' }, 'Send to IT'), lab = h('label', { for: 'asktitle' });
    const kinds = h('div.kinds', { role: 'group', 'aria-label': 'What is it?' }), words = () => { lab.textContent = draft.kind === 'problem' ? 'What is wrong?' : 'What do you need?'; title.placeholder = draft.kind === 'problem' ? 'My screen stays black' : 'A second screen'; kinds.replaceChildren(...[['problem', 'warn', 'Something is broken'], ['request', 'plus', 'I need something']].map(([k, i, t]) => h('button', { type: 'button', 'aria-pressed': String(draft.kind === k), onclick: () => { draft.kind = k; words(); } }, icon(i), t))); };
    // While they type, the guides that match come up: often that is the whole answer.
    function offer() { const flat = (x) => x.toLowerCase().replace(/(\p{L})-(?=\p{L})/gu, '$1'), w = flat(title.value).split(/[^\p{L}\p{N}]+/u).filter((x) => x.length > 2 && !['the', 'and', 'can', 'cannot', 'not', 'for', 'with', 'doesn', 'does', 'isn', 'have', 'need', 'work', 'working', 'works'].includes(x)); const hits = w.length ? my.guides.map((g) => [w.filter((x) => flat(g.title).includes(x)).length * 3 + w.filter((x) => flat(g.body).includes(x)).length, g]).filter(([n]) => n >= 3).sort((a, b) => b[0] - a[0]).slice(0, 2) : []; tips.replaceChildren(...(hits.length ? [h('p', {}, 'This may help right away:'), ...hits.map(([, g]) => h('a.tag', { href: `#/help/guide/${g.id}` }, g.title))] : [])); }
    words(); offer();
    return h('form.box.askbox', { onsubmit: async (e) => { e.preventDefault(); err.hidden = true; if (!title.value.trim()) { err.textContent = 'Say in a few words what it is.'; err.hidden = false; return title.focus(); } go.disabled = true;
      try { const r = await post('/my/tickets', { title: draft.title, body: draft.body, kind: draft.kind }); let bad = ''; if (draft.file) try { await sendPicture(r.id, draft.file); } catch (x) { bad = `Sent, but without the picture. ${x.message}`; } Object.assign(draft, { title: '', body: '', file: null }); toast(bad || 'Sent', Boolean(bad)); location.hash = `#/help/${r.id}`; load(); } catch (x) { err.textContent = Object.values(x.fields || {})[0] || x.message; err.hidden = false; go.disabled = false; } } },
    kinds, h('div.field', {}, lab, title), tips, h('div.field', {}, h('label', { for: 'askbody' }, 'Anything that helps us (optional)'), body), h('div.field', {}, h('label', { for: 'askfile' }, 'A picture, such as the error on your screen (optional)'), file), err, go);
  }
  function home() {
    const mine = my.tickets, openOnes = mine.filter((t) => t.status !== 'solved'), done = mine.filter((t) => t.status === 'solved'), line = (t) => h('a.item', { href: `#/help/${t.id}` }, dot(STONE[t.status]), h('span', {}, h('b', {}, t.title), h('small', {}, `${SAY[t.status]}${t.status === 'doing' && t.assignee ? `: ${t.assignee}` : ''}. ${when(t.updated_at)}`)));
    root.replaceChildren(h('div.helphome', {}, h('div', {}, h('h1', {}, `Hi ${S.me.name.split(' ')[0]}, what do you need?`), my.known.map(known), ask()),
      h('aside', {}, h('section.box', {}, h('h2', {}, 'Your requests'), openOnes.length ? h('div.list', {}, openOnes.map(line)) : h('p.muted', {}, 'Nothing open.'), done.length > 0 && h('details', {}, h('summary', {}, `${done.length} solved`), h('div.list', {}, done.map(line)))),
        my.desk && h('section.box', {}, h('h2', {}, 'Your computer'), h('p', {}, [my.desk.device || my.desk.label, [my.desk.maker, my.desk.model].filter(Boolean).join(' ')].filter(Boolean).join(', ')), h('p.muted', {}, [my.desk.kind === 'desk' && `Desk ${my.desk.label}`, my.desk.where, my.desk.warranty_until && `warranty until ${day(my.desk.warranty_until)}`].filter(Boolean).join(', '))),
        my.guides.length > 0 && h('section.box', {}, h('h2', {}, 'Do it yourself'), h('div.list', {}, my.guides.map((g) => h('a.item', { href: `#/help/guide/${g.id}` }, h('span', {}, h('b', {}, g.title)))))))));
  }
  async function one(id) {
    let t; try { t = await get(`/my/tickets/${id}`); } catch (e) { return root.replaceChildren(back(), h('p.note.down', {}, e.message)); } if (!live || Number(at[0]) !== id) return;
    const old = root.querySelector('textarea[data-answer]')?.value || '', text = h('textarea', { rows: 3, maxLength: 10000, 'data-answer': 1, value: old, 'aria-label': 'Write to IT', placeholder: t.status === 'solved' ? "Still trouble? Write what happens and it opens again." : 'Write to IT' }), had = document.activeElement?.dataset?.answer, done = t.status === 'solved';
    const send = async (body) => { try { await post(`/my/tickets/${id}/notes`, body); text.value = ''; toast(body.fixed ? 'Great, closed' : 'Sent'); } catch (e) { toast(Object.values(e.fields || {})[0] || e.message, true); } await load(); await one(id); };
    root.replaceChildren(h('div.helpone', {}, back(), h('h1', {}, t.title), h('div.state.' + ({ blue: '', grey: 'warn' }[STONE[t.status]] ?? STONE[t.status]), { style: 'margin:14px 0' }, h('b', {}, SAY[t.status]), h('p', {}, [`Request ${t.id}`, t.assignee && `with ${t.assignee}`, done ? `solved ${when(t.solved_at)}` : t.status !== 'waiting' && t.due_at && (t.late ? 'taking longer than planned' : `expected by ${when(t.due_at)}`)].filter(Boolean).join(', '))),
      t.body && h('p.pre.box.said', {}, t.body), story(t, { onFile: () => one(id) }), h('form.box.reply', { onsubmit: (e) => { e.preventDefault(); send({ text: text.value }); } }, text, h('div.rrow', {}, h('span.grow'), !done && h('button', { type: 'button', onclick: () => send({ fixed: true }) }, icon('check'), 'It works now'), h('button.go', { type: 'submit' }, 'Send')))));
    if (had) { const e = root.querySelector('[data-answer]'); e.focus(); }
  }
  function draw() {
    if (at[0] === 'guide') { const g = my.guides.find((x) => x.id === Number(at[1])); return root.replaceChildren(h('div.helpone', {}, back(), g ? h('article.box', {}, h('h1', {}, g.title), rich(g.body)) : h('p.note', {}, 'That guide is gone.'))); }
    if (Number(at[0])) return one(Number(at[0]));
    if (root.contains(document.activeElement) && document.activeElement.closest('.askbox') && root.querySelector('.helphome') && !stamp) return; const f = document.activeElement?.id; home(); if (/^ask/.test(f || '')) document.getElementById(f)?.focus();
  }
  load(); timer = setInterval(() => { if (!document.hidden) load(); }, 20000);
  return { route: (r) => { at = r; root.scrollTop = 0; if (my) { draw(); load(); } }, leave: () => { live = false; clearInterval(timer); } };
}
