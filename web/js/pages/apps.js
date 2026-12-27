// What is installed on every computer, and updating what is behind.
import { del, get, post } from '../api.js';
import { agentOf, askUpdate, itemOf, stateOf, whose } from '../agents.js';
import { day, h, icon, listed, plural, size, toast, when } from '../dom.js';
import { S, canEdit, isAdmin, poll, refresh } from '../state.js';
import { confirm, copy, dialog, table } from '../ui.js';

let keep = { q: '', show: 'behind' };
const hostOf = (id) => S.status.agents.find((a) => a.id === id)?.host || 'Removed computer';
const at = (id) => { const host = hostOf(id); return h('a', { href: `#/apps/${id}` }, host); };
const OPEN = ['waiting', 'running'];

export function setUp() {
  const only = h('input', { type: 'checkbox', onchange: () => show() }), box = h('pre.cmd', { tabIndex: 0, 'aria-label': 'Setup command' }), out = h('div', { hidden: true }), err = h('p.err', { role: 'alert', hidden: true }); let key = null;
  const line = () => `& ([scriptblock]::Create((irm ${key.server}/agent.ps1))) -Install -Server ${key.server} -Key ${key.key}${only.checked ? ' -LookOnly' : ''}`;
  const show = () => { if (key) box.textContent = line(); };
  const make = h('button.go', { type: 'button', onclick: async () => { make.disabled = true; try { key = await post('/agents/key'); show(); note.textContent = `Works for any number of computers until ${day(key.until)}. Making a new one ends this one. Keep it inside IT.`; warn.hidden = key.server.startsWith('https://'); out.hidden = false; make.hidden = true; } catch (e) { err.textContent = e.message; err.hidden = false; make.disabled = false; } } }, 'Make the setup command'), note = h('p.small.muted');
  const warn = h('p.note.warn', { hidden: true }, 'Homebase has no https address yet, so this only works on the machine Homebase itself runs on. The install guide shows how to turn on https.');
  dialog('Set up a computer', h('div.dbody', {}, h('p', {}, 'The Homebase agent is a small script for Windows. It sends the list of installed apps, and updates an app when IT asks.'), h('ul.plain', {}, h('li', {}, 'It can only update apps that are already there. It cannot run commands or install something new.'), h('li', {}, "It doesn't see files, screens or what people do.")),
    h('label.tick', {}, only, h('span', {}, 'Only look, never update', h('small', {}, 'The computer then refuses updates, whatever Homebase asks.'))), h('p', { style: 'margin-top:14px' }, make), err,
    out), { wide: true });
  out.append(warn, h('p', {}, 'On the computer, open PowerShell as administrator and paste this:'), box, h('p', {}, h('button', { type: 'button', onclick: () => copy(box.textContent) }, icon('copy'), 'Copy')), note);
}

export function open(root, rest) {
  let sel = Number(rest[0]) || null, data = null, pc = null, live = true, timer = 0, shown = 200, seen = '';
  const fail = (e) => { if (live) root.replaceChildren(h('a.back', { href: '#/apps' }, icon('left'), 'All apps'), h('p.note.down', {}, e.message)); };
  async function load() {
    const want = sel;
    try {
      const got = await get(want ? `/agents/${want}` : '/apps'); if (!live || want !== sel) return;
      if (want) pc = got; else data = got;
      // Redrawing would take the cursor out of the search box, so only do it for news.
      const now = JSON.stringify(got, (k, v) => (['seen_at'].includes(k) ? undefined : v)); if (now !== seen) { seen = now; draw(); }
      clearTimeout(timer); if (got.scan_wanted || got.updates.some((u) => OPEN.includes(u.state))) timer = setTimeout(load, 4000);
    } catch (e) { fail(e); }
  }
  const drop = (u) => h('button.small', { type: 'button', onclick: async () => { try { await del(`/updates/${u.id}`); toast('Cancelled'); } catch (e) { toast(e.message, true); } load(); } }, 'Cancel');
  const jobs = (list, one) => table([!one && { label: 'Computer', main: true, cell: (u) => at(u.agent_id) }, { label: 'App', main: one, cell: (u) => u.name }, { label: 'From', cell: (u) => u.from_version }, { label: 'To', cell: (u) => u.to_version }, { label: 'How it went', cell: (u) => h('span', {}, stateOf(u), u.message && h('small.sub2', {}, u.message)) }, { label: 'When', cell: (u) => when(u.ended_at || u.started_at || u.asked_at) }, { label: 'Asked by', cell: (u) => u.asked_by }, { label: '', cell: (u) => canEdit() && u.state === 'waiting' && drop(u) }].filter(Boolean), list, { label: 'Updates' });

  function overview() {
    const { apps, updates } = data, can = new Set(data.can_update), busy = new Set(updates.filter((u) => OPEN.includes(u.state)).map((u) => `${u.agent_id}|${u.package}`)), agents = S.status.agents;
    const left = (a) => a.behind.filter((b) => !busy.has(`${b.agent_id}|${a.package}`)), behind = apps.filter((a) => a.behind.length), all = [...S.office.items.values()].filter((i) => i.kind === 'desk' && i.device).concat(S.office.loose), without = all.filter((i) => !agentOf(i)), strange = agents.filter((a) => !itemOf(a.host));
    const SHOW = [['behind', 'To update', behind.length], ['all', 'All apps', apps.length], ['log', 'Updates', updates.length]];
    const seg = h('div.seg', { role: 'group', 'aria-label': 'Show' }, SHOW.map(([k, t, n]) => h('button', { type: 'button', 'aria-pressed': String(keep.show === k), onclick: () => { keep.show = k; shown = 200; draw(); } }, t, h('span', { class: keep.show === k ? null : 'muted' }, n))));
    const q = h('input', { type: 'search', value: keep.q, placeholder: 'App, maker or computer', 'aria-label': 'Filter this list', oninput: () => { keep.q = q.value; shown = 200; fill(); } }), body = h('div');
    const update = (a) => askUpdate(`Update ${a.name}`, left(a).filter((b) => can.has(b.agent_id)).map((b) => ({ agent_id: b.agent_id, package: a.package, title: `${hostOf(b.agent_id)}, ${whose(hostOf(b.agent_id))}`, sub: `${b.version || 'Unknown version'} to ${b.latest}` })), load);
    const fill = () => {
      const t = keep.q.trim().toLowerCase(), hit = (...v) => !t || v.some((x) => x?.toLowerCase().includes(t));
      if (keep.show === 'log') { const list = updates.filter((u) => hit(u.name, hostOf(u.agent_id), u.asked_by)); return body.replaceChildren(list.length ? jobs(list) : h('div.empty', {}, h('h2', {}, 'No updates yet'), h('p', {}, 'Updates you ask for show up here, with how each one went.'))); }
      const list = (keep.show === 'behind' ? behind : apps).filter((a) => hit(a.name, a.publisher, ...(t.length > 2 ? a.behind.map((b) => hostOf(b.agent_id)) : [])));
      if (keep.show === 'behind') list.sort((a, b) => b.behind.length - a.behind.length || a.name.localeCompare(b.name));
      const newest = (a) => [...new Set(a.behind.map((b) => b.latest))], some = (a) => { const n = left(a).filter((b) => can.has(b.agent_id)).length; return canEdit() && n > 0 ? h('button.small', { type: 'button', 'aria-label': `Update ${a.name}`, onclick: () => update(a) }, `Update ${n > 1 ? n : ''}`.trim()) : a.behind.length && !left(a).length ? h('span.muted', {}, 'On its way') : ''; };
      body.replaceChildren(...(list.length ? [table([{ label: 'App', main: true, cell: (a) => h('button.link', { type: 'button', onclick: () => where(a) }, a.name) }, { label: 'Made by', cell: (a) => a.publisher }, { label: 'On', cell: (a) => plural(a.on, 'computer') }, { label: 'To update', cell: (a) => (a.behind.length ? h('span.warnt', {}, a.behind.length === 1 ? hostOf(a.behind[0].agent_id) : plural(a.behind.length, 'computer')) : '') }, { label: 'Newest', cell: (a) => listed(newest(a), 2) }, { label: '', cell: some }], list.slice(0, shown), { label: 'Apps', onOpen: where }), list.length > shown && h('p', { style: 'text-align:center;margin-top:16px' }, h('button', { type: 'button', onclick: () => { shown += 200; fill(); } }, 'Show more'))].filter(Boolean) : [h('div.empty', {}, h('h2', {}, t ? 'Nothing found' : 'Everything is up to date'), h('p', {}, t ? `Nothing matches "${keep.q.trim()}".` : 'Apps with a newer version show up here.'))]));
    };
    const needs = new Set(behind.flatMap((a) => a.behind.map((b) => b.agent_id))).size;
    root.replaceChildren(...[h('div.phead', {}, h('div', {}, h('h1', {}, 'Apps'), h('p', {}, agents.length ? `${all.length - without.length} of ${plural(all.length, 'computer')} ${all.length - without.length === 1 ? 'has' : 'have'} the agent. ${needs ? `${needs} ${needs === 1 ? 'has' : 'have'} something to update.` : 'All are up to date.'}` : 'What is installed on every computer, and what needs an update.')), isAdmin() && h('button.go', { type: 'button', onclick: setUp }, icon('plus'), 'Set up a computer')),
      strange.map((a) => h('p.note', {}, h('span', {}, h('a', { href: `#/apps/${a.id}` }, a.host), " reports its apps but isn't on your list of computers. "), canEdit() && h('button.small', { type: 'button', onclick: async (e) => { e.target.disabled = true; try { await post('/computers', { label: a.host, device: a.host, ...await get(`/agents/${a.id}`).then((x) => ({ maker: x.maker, model: x.model, serial: x.serial, os: x.os })) }); await refresh(); draw(); toast('Added to Computers'); } catch (x) { toast(x.message, true); e.target.disabled = false; } } }, 'Add it'))),
      agents.length ? h('div.filters', {}, q, seg) : null, agents.length ? body : h('div.empty', {}, h('h2', {}, 'No computer reports yet'), h('p', {}, 'Put the small Homebase agent on your Windows computers. It sends the list of installed apps, so you see what runs where and what is out of date.'), isAdmin() ? h('button', { type: 'button', onclick: setUp }, 'Set up a computer') : 'An admin can set this up.')].flat().filter(Boolean));
    if (agents.length) fill();
  }
  async function where(a) {
    let list; try { list = await get(`/apps/where?name=${encodeURIComponent(a.name)}${a.package ? `&package=${encodeURIComponent(a.package)}` : ''}`); } catch (e) { return toast(e.message, true); }
    const d = dialog(a.name, h('div.dbody', { onclick: (e) => { if (e.target.closest('a')) d.done(); } }, h('p.muted', {}, [a.publisher, plural(a.on, 'computer')].filter(Boolean).join(', ')), !a.package && h('p.small.muted', {}, 'Homebase cannot tell if there is a newer version of this one. Update it the way its maker says.'), table([{ label: 'Computer', main: true, cell: (x) => at(x.agent_id) }, { label: 'Who has it', cell: (x) => whose(x.host) }, { label: 'Version', cell: (x) => x.version }, { label: 'Newest', cell: (x) => x.latest && h('span.warnt', {}, x.latest) }], list, { label: `Computers with ${a.name}` }), h('div.dfoot')), { wide: true });
  }

  function one() {
    const i = itemOf(pc.host), behind = pc.apps.filter((a) => a.latest), blind = pc.apps.filter((a) => !a.package).length, busy = new Set(pc.updates.filter((u) => OPEN.includes(u.state)).map((u) => u.package)), free = behind.filter((a) => !busy.has(a.package)), kv = (a, b) => b && h('div.kv', {}, h('dt', {}, a), h('dd', {}, b));
    const ask = (list) => askUpdate(`Update ${pc.host}`, list.map((a) => ({ agent_id: pc.id, package: a.package, title: a.name, sub: `${a.version || 'Unknown version'} to ${a.latest}` })), load), q = h('input', { type: 'search', placeholder: 'Find an app', 'aria-label': 'Find an app', oninput: () => fill() }), body = h('div');
    const fill = () => { const t = q.value.trim().toLowerCase(), list = pc.apps.filter((a) => !t || `${a.name} ${a.publisher || ''}`.toLowerCase().includes(t)); body.replaceChildren(list.length ? table([{ label: 'App', main: true, cell: (a) => a.name }, { label: 'Made by', cell: (a) => a.publisher }, { label: 'Version', cell: (a) => a.version }, { label: 'Newest', cell: (a) => a.latest ? h('span.warnt', {}, a.latest) : !a.package && h('span.muted', {}, "Can't check") }], list, { label: 'Installed apps' }) : h('p.muted', {}, 'Nothing found.')); };
    const full = pc.disk_gb && pc.disk_free_gb / pc.disk_gb < 0.1;
    root.replaceChildren(...[h('a.back', { href: '#/apps' }, icon('left'), 'All apps'), h('div.phead', {}, h('div', {}, h('h1', {}, pc.host), h('p', {}, whose(pc.host))), h('div.acts', {}, i?.floor_id && h('a.btn', { href: `#/floor/${i.floor_id}/${i.id}` }, icon('cube'), 'On the floor plan'), canEdit() && h('button', { type: 'button', disabled: pc.scan_wanted, onclick: async () => { try { await post(`/agents/${pc.id}/scan`); } catch (e) { toast(e.message, true); } load(); } }, pc.scan_wanted ? 'Waiting for its list' : 'Check now'), isAdmin() && h('button.risk', { type: 'button', onclick: () => confirm(`Stop listening to ${pc.host}?`, 'Its list of apps and its updates go away here. To take the agent off the computer itself, run the uninstall line from the guide there.', 'Stop listening', async () => { await del(`/agents/${pc.id}`); await poll(); location.hash = '#/apps'; }) }, 'Remove'))),
      pc.needs_restart && h('p.note.warn', {}, 'Windows waits for a restart to finish an earlier update.'), !pc.can_update && h('p.note', {}, pc.seen_at ? 'This computer only reports. It takes no updates from Homebase, because it was set up that way or has no winget.' : 'The first report is on its way. It can take five minutes.'),
      h('div.cards.two', {}, h('section.box', {}, h('h2', {}, 'This computer'), h('dl', {}, kv('Runs', pc.os), kv('Model', [pc.maker, pc.model].filter(Boolean).join(' ')), kv('Serial number', pc.serial), kv('Memory', pc.ram_gb && `${pc.ram_gb} GB`), kv('Disk', pc.disk_gb && h('span', { class: full ? 'warnt' : null }, `${size(pc.disk_free_gb)} free of ${size(pc.disk_gb)}`)), kv('Last heard', pc.seen_at && when(pc.seen_at)))),
        h('section.box', {}, h('div.title', {}, h('h2', {}, behind.length ? `${plural(behind.length, 'app')} to update` : 'Nothing to update'), canEdit() && pc.can_update && free.length > 1 && h('button.go.small', { type: 'button', onclick: () => ask(free) }, 'Update all')), behind.length ? h('div.list', {}, behind.map((a) => h('div.item.upd', {}, h('span', {}, h('b', {}, a.name), h('small', {}, `${a.version || 'Unknown version'} to ${a.latest}`)), busy.has(a.package) ? h('span.muted.small', {}, 'On its way') : canEdit() && pc.can_update && h('button.small', { type: 'button', 'aria-label': `Update ${a.name}`, onclick: () => ask([a]) }, 'Update')))) : h('p.muted', {}, pc.scanned_at ? 'Nothing newer is known for the apps we can check.' : 'No list yet.'), blind > 0 && h('p.muted.small', { style: 'margin-top:14px' }, `Homebase can't check ${plural(blind, 'app')} here, for example those installed for one person only. The list below marks them.`))),
      pc.updates.length > 0 && [h('h2.below', {}, 'Updates'), jobs(pc.updates, true)], h('div.phead.below', {}, h('h2', {}, `${plural(pc.apps.length, 'app')} installed`), q), body].flat().filter(Boolean)); fill();
  }
  function draw() {
    if (S.office.names_hidden) return root.replaceChildren(h('div.phead', {}, h('h1', {}, 'Apps')), h('div.empty', {}, h('h2', {}, 'Hidden for you'), h('p', {}, 'An admin chose to hide whose computer is whose from people who can only look.')));
    if (sel ? !pc : !data) return; const y = root.scrollTop; if (sel) one(); else overview(); root.scrollTop = y;
  }
  const begin = () => { pc = null; seen = ''; if (S.office.names_hidden) return draw(); if (!sel && data) { draw(); } load(); };
  begin();
  let tick = 0; return { update: (w) => { if (w === 'status' && ++tick % 3 === 0 && !root.contains(document.activeElement?.closest?.('input'))) load(); }, route: (r) => { sel = Number(r[0]) || null; root.scrollTop = 0; begin(); }, leave: () => { live = false; clearTimeout(timer); } };
}
