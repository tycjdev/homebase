import { get } from '../api.js';
import { h, lasted, listed, plural, when } from '../dom.js';
import { changeLine } from '../details.js';
import { S } from '../state.js';
import { dot } from '../ui.js';

export function open(root, rest) {
  let tab = rest[0] === 'changes' ? 'changes' : 'problems', days = 30, live = true, list = [], more = false;
  const body = h('div', { 'aria-live': 'polite' }), seg = h('div.seg', { role: 'group', 'aria-label': 'Show' }), pick = h('select', { 'aria-label': 'How far back', style: 'width:auto', onchange: () => { days = Number(pick.value); load(); } }, [[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [365, 'Last year']].map(([v, t]) => h('option', { value: v }, t))); pick.value = 30;
  root.append(h('div.phead', {}, h('div', {}, h('h1', {}, 'History'), h('p', {}, 'What went wrong, and who changed what.'))), h('div.filters', {}, seg, pick), body);
  const affected = (i) => { const a = i.affected || {}, p = [a.people && `${a.people} people`, a.customers && 'customers'].filter(Boolean).join(' and '); return a.uses?.length ? `Stopped ${listed(a.uses, 4)}${p ? ` for ${p}` : ''}.` : a.desks ? `${plural(a.desks, 'person', 'people')} lost the network.` : i.state === 'down' && !i.caused_by && i.alerted_at ? 'Nobody was affected.' : ''; };
  async function load() {
    const mine = tab + days;
    seg.replaceChildren(...[['problems', 'Problems'], ['changes', 'Changes']].map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(tab === k), onclick: () => { tab = k; history.replaceState(null, '', k === 'changes' ? '#/history/changes' : '#/history'); load(); } }, t))); pick.hidden = tab !== 'problems';
    try {
      if (tab === 'changes') { list = await get('/changes?limit=60'); more = list.length === 60; if (live && mine === tab + days) changes(); return; }
      const r = await get(`/history?days=${days}`); if (!live || mine !== tab + days) return;
      const rows = [...r.incidents.map((i) => ({ at: i.started_at, i })), ...r.gaps.map((g) => ({ at: g.started_at, g }))].sort((a, b) => new Date(b.at) - new Date(a.at)), real = r.incidents.filter((i) => i.state === 'down' && !i.caused_by && !i.planned);
      body.replaceChildren(!r.first ? h('div.empty', {}, h('h2', {}, 'Nothing is being checked yet'), h('p', {}, 'Open a system on the map and add a check. Problems then show up here.')) : !rows.length ? h('div.empty', {}, h('h2', {}, 'No problems'), h('p', {}, 'Everything that is checked kept working in this time.')) : h('div', {}, h('p.muted', { style: 'margin-bottom:8px' }, `${plural(real.length, 'outage')}. ${real.length ? `The longest took ${lasted(Math.max(...real.map((i) => new Date(i.ended_at || r.to) - new Date(i.started_at))))}.` : ''}`), h('div.box.list', {}, rows.map(({ i, g }) => (g ? h('div.item', {}, dot('open'), h('span', {}, h('b', {}, g.reason === 'off' ? 'The checker was off' : 'The checker lost its connection'), h('small', {}, `${when(g.started_at)}, ${g.ended_at ? `for ${lasted(new Date(g.ended_at) - new Date(g.started_at))}` : 'and still so'}. Nothing is known about this time.`)))
        : h(S.ix.systems.has(i.system_id) ? 'a.item' : 'div.item', { href: S.ix.systems.has(i.system_id) ? `#/map/${i.system_id}` : null }, dot(i.state === 'down' ? 'down' : 'warn'), h('span', {}, h('b', {}, `${i.system_name.replace(/, (?=[^,]*$)/, ' at ')} ${i.state === 'down' ? "didn't answer" : 'needed a look'}`), h('small', {}, `${when(i.started_at)}, ${i.ended_at ? `for ${lasted(new Date(i.ended_at) - new Date(i.started_at))}` : 'still going on'}. ${i.reason || ''}${i.reason ? '.' : ''} ${i.planned ? `During approved work: ${i.planned}. ` : ''}${i.caused_by ? `Caused by ${i.caused_by}.` : affected(i)}`))))))));
    } catch (e) { if (live) body.replaceChildren(h('p.note.down', {}, e.message)); }
  }
  function changes() {
    body.replaceChildren(list.length ? h('div.box.list', {}, list.map((c) => h('div.change', {}, c.system_id && S.ix.systems.has(c.system_id) ? h('a', { href: `#/map/${c.system_id}`, style: 'color:inherit;font-weight:500' }, c.summary) : h('b', {}, c.summary), changeLine(c), h('small', {}, `${c.who}, ${when(c.at)}`)))) : h('div.empty', {}, h('h2', {}, 'No changes yet')));
    if (more) body.append(h('p', { style: 'text-align:center;margin-top:16px' }, h('button', { type: 'button', onclick: async () => { const l = await get(`/changes?limit=60&before=${list.at(-1).id}`); more = l.length === 60; list = [...list, ...l]; changes(); } }, 'Show older')));
  }
  load(); return { leave: () => { live = false; }, route: (r) => { const t = r[0] === 'changes' ? 'changes' : 'problems'; if (t !== tab) { tab = t; load(); } } };
}
