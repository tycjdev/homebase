// What people use and who they are. This is what lets the map say who is affected.
import { h, icon, listed, plural } from '../dom.js';
import { groupForm, useForm } from '../forms.js';
import { S, canEdit } from '../state.js';
import { dot } from '../ui.js';
import { fullName, useState } from '../words.js';

export function open(root) {
  function draw() {
    const { ix, doc, now } = S, edit = canEdit();
    root.replaceChildren(
      h('div.phead', {}, h('div', {}, h('h1', {}, 'People and what they use'), h('p', {}, 'This is how the map knows who notices when something stops.'))),
      h('section', {}, h('div.shead', {}, h('h2', {}, 'What people use'), edit && h('button.go', { type: 'button', onclick: () => useForm(null) }, icon('plus'), 'Add')),
        doc.uses.length ? h('div.cards', {}, doc.uses.map((u) => { const s = useState(ix, now, u); return h('article.box', {}, h('div.title', {}, h('h2', {}, u.name), edit && h('button.small', { type: 'button', 'aria-label': `Change ${u.name}`, onclick: () => useForm(u) }, 'Change')), h('p.st', {}, dot(s.tone), ' ', h('a', { href: `#/map?use=${u.id}` }, s.say)),
          h('dl', {}, h('div.kv', {}, h('dt', {}, 'Runs on'), h('dd', {}, listed(u.needs.map((i) => fullName(ix, i)), 4) || 'Nothing yet')), h('div.kv', {}, h('dt', {}, 'Used by'), h('dd', {}, [...u.groups.map((g) => ix.groups.get(g.group_id)?.name), u.customers && 'Customers'].filter(Boolean).join(', ') || 'Nobody yet')))); })) : h('div.empty', {}, h('h2', {}, 'Nothing here yet'), h('p', {}, 'Add things by the name people use for them: Email, Payroll, the online shop. Then say which system each one runs on.'))),
      h('section.section', {}, h('div.shead', {}, h('h2', {}, 'Groups of people'), edit && h('button', { type: 'button', onclick: () => groupForm(null) }, icon('plus'), 'Add a group')),
        doc.groups.length ? h('div.cards', {}, doc.groups.map((g) => h('article.box', {}, h('div.title', {}, h('h2', {}, g.name), edit && h('button.small', { type: 'button', 'aria-label': `Change ${g.name}`, onclick: () => groupForm(g) }, 'Change')), h('p.muted', {}, `${plural(g.people, 'person', 'people')} at ${ix.places.get(g.place_id)?.name}`), h('p', {}, listed(doc.uses.filter((u) => u.groups.some((x) => x.group_id === g.id)).map((u) => u.name), 9) || 'Nothing linked yet')))) : h('div.empty', {}, h('h2', {}, 'No groups yet'), h('p', {}, 'A group is a team or everyone at one place, with how many people it has.'))),
    );
  }
  draw(); return { update: () => draw() };
}
