import { onSignedOut, get, post } from './api.js';
import { $, h, icon, logo, toast } from './dom.js';
import { S, canEdit, isAdmin, isStaff, poll, stopPolling, subscribe } from './state.js';
import { dot, menu } from './ui.js';
import { KIND } from './words.js';
import { power } from './office.js';
import { signIn, setUp } from './pages/enter.js';

const PAGES = {
  map: ['Map', () => import('./pages/map.js')], floor: ['Floor plan', () => import('./pages/floor.js')], tickets: ['Tickets', () => import('./pages/tickets.js')], guides: ['Guides', () => import('./pages/guides.js')],
  work: ['Changes', () => import('./pages/work.js')], plans: ['Plans', () => import('./pages/plans.js')], systems: ['Systems', () => import('./pages/systems.js')], computers: ['Computers', () => import('./pages/computers.js')],
  apps: ['Apps', () => import('./pages/apps.js')], licences: ['Licences', () => import('./pages/licences.js')], suppliers: ['Suppliers', () => import('./pages/suppliers.js')], azure: ['Azure', () => import('./pages/azure.js')], people: ['People', () => import('./pages/people.js')], uses: ['What they use', () => import('./pages/uses.js')],
  history: ['History', () => import('./pages/history.js')], import: ['Import', () => import('./pages/import.js')], settings: ['Settings', () => import('./pages/settings.js')], help: ['Ask IT', () => import('./pages/help.js')],
};
// The menu has few words on it. Pages that belong together share one, and show as a second row.
const MENU = [['Map', 'map'], ['Floor plan', 'floor'], ['Tickets', 'tickets', 'guides'], ['Changes', 'work', 'plans'], ['Equipment', 'systems', 'computers', 'apps', 'licences', 'suppliers', 'azure'], ['People', 'people', 'uses'], ['History', 'history']];
const root = $('#app');
let page = null, name = '', shell = null;

const saved = () => { try { return localStorage.getItem('homebase:theme'); } catch { return null; } };
export function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('homebase:theme', t); } catch { /* private window */ }
  page?.theme?.();
}
document.documentElement.dataset.theme = saved() || 'light';

async function start() {
  let s;
  try { s = await get('/session'); } catch (e) { return root.replaceChildren(h('main.lost', {}, logo(48), h('h1', {}, "Can't reach Homebase"), h('p', {}, e.message), h('button.go', { onclick: start }, 'Try again'))); }
  S.demo = s.demo; S.version = s.version; S.me = s.user;
  if (!s.ready) return setUp(root, start);
  if (!s.user) return signIn(root, start, s.demo);
  S.company = s.company || S.company;
  if (isStaff()) { buildStaff(); return route(); }
  try { await poll(); } catch (e) { return root.replaceChildren(h('main.lost', {}, logo(48), h('h1', {}, "The map didn't load"), h('p', {}, e.message), h('button.go', { onclick: start }, 'Try again'))); }
  build(); route();
}

onSignedOut(() => { if (!S.me) return; S.me = null; S.doc = null; S.people = []; S.status = null; stopPolling(); page?.leave?.(); page = null; name = ''; shell = null; document.querySelectorAll('dialog').forEach((d) => d.remove()); start(); });

const account = () => menu(h('button.me', { type: 'button', 'aria-label': `${S.me.name}: account and settings` }, S.me.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()), () => [
  { text: isStaff() ? S.me.name : `${S.me.name}, ${{ viewer: 'can look', editor: 'can edit', admin: 'admin' }[S.me.role]}` },
  { label: isAdmin() ? 'Settings' : 'My account', href: '#/settings' }, !isStaff() && { label: 'Ask IT for something', href: '#/help' },
  { label: document.documentElement.dataset.theme === 'dark' ? 'Light colors' : 'Dark colors', fn: () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark') },
  { label: 'Sign out', fn: async () => { try { await post('/logout'); } catch { /* already out */ } location.hash = ''; location.reload(); } },
].filter(Boolean));
// People outside IT get one page: ask for help and see how it goes.
function buildStaff() {
  shell = h('div.shell.staff', {}, h('header.top', {}, h('a.brand', { href: '#/help' }, logo(), h('span', {}, h('b', { id: 'company' }, S.company), h('small', {}, 'Ask IT'))), h('span.grow'), account()), h('main', { id: 'main', tabIndex: -1 }));
  root.replaceChildren(shell);
}

function build() {
  const hide = S.office.names_hidden ? ['tickets', 'people'] : [];
  const nav = h('nav', { 'aria-label': 'Main', id: 'nav' }, MENU.filter(([, p]) => !hide.includes(p)).map(([text, ...pages]) => h('a', { href: `#/${pages[0]}`, 'data-pages': pages.join(' ') }, text, h('b.count', { hidden: true }))));
  const hits = h('div.hits', { id: 'hits', hidden: true });
  const q = h('input', { type: 'search', id: 'q', placeholder: matchMedia('(max-width:860px)').matches ? 'Find' : 'Find anything', 'aria-label': 'Find a person, system, address, supplier or serial number', autocomplete: 'off', oninput: search, onfocus: search, onkeydown: (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); $('a,button', hits)?.focus(); } if (e.key === 'Enter') { e.preventDefault(); $('a,button', hits)?.click(); } if (e.key === 'Escape') { q.value = ''; hits.hidden = true; } } });
  const find = h('div.find', { onfocusout: (e) => { if (!find.contains(e.relatedTarget)) hits.hidden = true; }, onkeydown: (e) => { const all = [...hits.querySelectorAll('a')], i = all.indexOf(document.activeElement); if (i < 0) return; if (e.key === 'ArrowDown') { e.preventDefault(); all[i + 1]?.focus(); } if (e.key === 'ArrowUp') { e.preventDefault(); (all[i - 1] || q).focus(); } if (e.key === 'Escape') { hits.hidden = true; q.focus(); } } }, icon('search'), q, hits);
  const me = account();
  const burger = h('button.icon.burger', { type: 'button', 'aria-label': 'Menu', 'aria-expanded': 'false', 'aria-controls': 'nav', onclick: () => { const on = shell.classList.toggle('navopen'); burger.setAttribute('aria-expanded', String(on)); } }, icon('more'));
  shell = h('div.shell', {}, h('a.skip', { href: '#main', onclick: (e) => { e.preventDefault(); $('#main').focus(); } }, 'Skip to the page'),
    h('header.top', {}, h('a.brand', { href: '#/map' }, logo(), h('span', {}, h('b', { id: 'company' }, S.company), h('small', {}, 'Homebase'))), nav, find, me, burger),
    h('nav.sub', { id: 'sub', 'aria-label': 'More pages', hidden: true }),
    h('main', { id: 'main', tabIndex: -1 }));
  root.replaceChildren(shell); chrome();

  function search() {
    const t = q.value.trim().toLowerCase();
    if (!t) { hits.hidden = true; return; }
    const ix = S.ix, out = [];
    for (const s of ix.doc.systems) {
      const sup = ix.suppliers.get(s.supplier_id), place = ix.places.get(s.place_id)?.name;
      const spots = [['', s.name], ['', s.ip], ['Serial ', s.serial], ['', s.maker], ['', s.model], ['Supplier: ', sup?.name], ['', s.owner], ['Runs ', s.os], ['', place], ['', KIND[s.kind]], ['Notes: ', s.notes]];
      const f = spots.findIndex(([, v]) => v && v.toLowerCase().includes(t));
      if (f >= 0) out.push({ rank: f + (f === 0 && s.name.toLowerCase().startsWith(t) ? -1 : 0), href: `#/map/${s.id}`, name: s.name, sub: f > 0 && f !== 8 ? `${place}. ${spots[f][0]}${spots[f][1].slice(0, 60)}` : place, tone: S.now ? { down: 'down', stopped: 'warn', warn: 'warn', ok: 'ok' }[S.now.of.get(s.id).state] || 'grey' : 'grey' });
    }
    for (const i of S.office.items.values()) {
      const f = S.office.by.get(i.floor_id), spots = [['', i.person], ['', i.label], ['', i.device], ['', i.ip], ['Serial ', i.serial], ['', i.model], ['Wall socket ', i.outlet]], n = ['plant', 'table'].includes(i.kind) ? -1 : spots.findIndex(([, v]) => v && v.toLowerCase().includes(t));
      if (n >= 0) out.push({ rank: n + 0.5 - (spots[n][1].toLowerCase().startsWith(t) ? 1.2 : 0), href: `#/floor/${f.id}/${i.id}`, name: n > 1 ? i.person || i.label : spots[n][1], sub: `${n === 0 ? `${i.label}, ` : n > 1 ? `${spots[n][0]}${spots[n][1]}, ` : ''}${f.name}, ${ix.places.get(f.place_id)?.name}`, tone: { on: 'ok', off: 'grey' }[power(i)] || '' });
    }
    const seated = new Set([...S.office.items.values()].map((i) => i.person_id).filter(Boolean));
    for (const p of S.people) if (p.is_active && !seated.has(p.id) && p.name.toLowerCase().includes(t)) out.push({ rank: p.name.toLowerCase().startsWith(t) ? -0.7 : 0.5, href: `#/people/${p.id}`, name: p.name, sub: [p.team, 'No desk'].filter(Boolean).join(', '), tone: '' });
    for (const i of S.office.loose) if ([i.label, i.serial, i.model].some((v) => v?.toLowerCase().includes(t))) out.push({ rank: 2, href: '#/computers', name: i.label, sub: i.person || 'Spare computer', tone: '' });
    for (const x of S.status?.tickets || []) if (`${x.id}` === t || x.title.toLowerCase().includes(t)) out.push({ rank: `${x.id}` === t ? -2 : 2.5, href: `#/tickets/${x.id}`, name: x.title, sub: `Ticket ${x.id}`, tone: x.late ? 'down' : 'warn' });
    for (const u of ix.doc.uses) if (u.name.toLowerCase().includes(t)) out.push({ rank: 0, href: `#/map?use=${u.id}`, name: u.name, sub: 'What people use', tone: 'ok' });
    for (const u of ix.doc.suppliers) if (`${u.name} ${u.phone || ''}`.toLowerCase().includes(t)) out.push({ rank: 1, href: `#/suppliers?id=${u.id}`, name: u.name, sub: `Supplier${u.phone ? ', ' + u.phone : ''}`, tone: '' });
    out.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
    hits.replaceChildren(...(out.length ? out.slice(0, 12).map((o) => h('a', { href: o.href, onclick: () => { hits.hidden = true; q.value = ''; } }, dot(o.tone), h('span', {}, o.name, h('small', {}, o.sub)))) : [h('p', {}, `Nothing matches "${q.value.trim()}".`)]));
    if (out.length > 12) hits.append(h('p', {}, `And ${out.length - 12} more. Keep typing.`));
    hits.hidden = false;
  }
}

function chrome() {
  if (!shell) return;
  $('#company', shell).textContent = S.company;
  const bad = S.now && [...S.now.cause].filter(([a, c]) => a === c).length, title = `${name === 'help' && isStaff() ? 'Ask IT' : PAGES[name]?.[0] || 'Map'} · ${S.company || 'Homebase'}`;
  document.title = `${bad ? `(${bad}) ` : ''}${title}`; if (isStaff()) return;
  const mine = (S.status?.tickets || []).filter((t) => !t.parent_id), count = { azure: [S.status?.azure.waiting || 0, 'not on the map yet'], tickets: [mine.filter((t) => !t.assignee_id || t.late).length, 'late, or nobody has them'] };
  const badge = (b, page) => { const [n, say] = count[page] || [0]; b.textContent = n; b.hidden = !n; if (n) b.title = `${n} ${say}`; };
  shell.querySelectorAll('#nav a').forEach((a) => badge(a.lastElementChild, a.dataset.pages.split(' ').find((p) => count[p]?.[0])));
  const at = name === 'import' ? 'systems' : name, group = MENU.find(([, ...p]) => p.includes(at)), sub = $('#sub', shell), many = group?.length > 2;
  shell.querySelectorAll('#nav a').forEach((a) => a.toggleAttribute('aria-current', a.dataset.pages.split(' ').includes(at)));
  sub.hidden = !many || shell.querySelector('main').classList.contains('planedit');
  if (many && !sub.hidden) { const key = `${at}|${count.azure[0]}`; if (sub.dataset.key !== key) { sub.dataset.key = key; sub.replaceChildren(...group.slice(1).filter((p) => !['uses', 'apps'].includes(p) || !S.office.names_hidden).map((p) => { const b = h('b.count', { hidden: true }), a = h('a', { href: `#/${p}` }, PAGES[p][0], b); a.toggleAttribute('aria-current', p === at); if (p === 'azure') badge(b, p); return a; })); } }
}

export const go = (hash) => { location.hash = hash; };
let turn = 0;
async function route() {
  if (!S.me || !shell) return;
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?'), [first, ...rest] = path.split('/'), want = isStaff() ? (first === 'settings' ? 'settings' : 'help') : PAGES[first] ? first : 'map', params = Object.fromEntries(new URLSearchParams(query));
  shell.classList.remove('navopen'); $('.burger', shell)?.setAttribute('aria-expanded', 'false');
  if (want === name && page?.route) { page.route(rest, params); return chrome(); }
  if (['import'].includes(want) && !canEdit()) return go('#/systems');
  const mine = ++turn, main = $('#main', shell);
  let mod;
  try { mod = await PAGES[want][1](); } catch { return toast("That page didn't load. Check your connection.", true); }
  if (mine !== turn) return;
  page?.leave?.(); page = null; name = want; main.className = want; main.replaceChildren(); main.scrollTop = 0;
  page = mod.open(main, rest, params) || {}; chrome();
}
addEventListener('hashchange', route);
subscribe((what) => { chrome(); page?.update?.(what); });
addEventListener('keydown', (e) => { if (e.key === '/' && !e.ctrlKey && !e.metaKey && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && !document.querySelector('dialog[open]') && $('#q')) { e.preventDefault(); $('#q').focus(); } });
start();
