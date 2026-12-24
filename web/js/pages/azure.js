import { get, patch, post } from '../api.js';
import { h, listed, plural, size, toast, when } from '../dom.js';
import { placeForm, steady } from '../forms.js';
import { S, canEdit, refresh } from '../state.js';
import { dot, formDialog, table } from '../ui.js';
import { fullName } from '../words.js';

const POWER = { running: ['Running', 'ok'], deallocated: ['Switched off', 'grey'], stopped: ['Stopped, still billed', 'warn'], starting: ['Starting', 'warn'], stopping: ['Stopping', 'warn'] };
export function open(root) {
  let d = null, live = true;
  async function load() { try { d = await get('/azure'); if (live) draw(); } catch (e) { if (live && !d) root.replaceChildren(h('p.note.down', {}, e.message)); } }
  const sum = (l, k) => l.reduce((n, v) => n + Number(v[k] || 0), 0);
  function onMap(v) {
    if (!S.doc.places.length) return placeForm(null, () => onMap(v));
    const used = new Set(d.vms.map((x) => x.system_id).filter(Boolean)), free = S.doc.systems.filter((s) => !used.has(s.id) && ['vm', 'server', 'database', 'other'].includes(s.kind)), cloud = S.doc.places.find((p) => p.kind === 'cloud') || S.doc.places[0];
    formDialog({ title: `Put ${v.name} on the map`, save: 'Put on the map', values: { place_id: cloud.id, system_id: free.find((s) => s.name.toLowerCase() === v.name.toLowerCase())?.id ?? '' }, intro: 'After this, Azure keeps its address, cores, RAM and disk right by itself.',
      items: [{ name: 'system_id', label: 'Is it already on the map?', type: 'select', id: true, options: [['', 'No, add it'], ...free.map((s) => [s.id, `Yes, it is ${fullName(S.ix, s.id)}`])] }, { name: 'place_id', label: 'Place, if it is new', type: 'select', id: true, options: S.doc.places.map((p) => [p.id, p.name]) }],
      submit: async (x) => { await steady(); return post(`/azure/${v.id}/place`, x); }, done: async (r) => { await refresh(); toast('It is on the map'); location.hash = `#/map/${r.id}`; } });
  }
  const hide = async (v, hidden) => { try { await patch(`/azure/${v.id}`, { hidden }); await load(); await refresh(); } catch (e) { toast(e.message, true); } };
  function draw() {
    const edit = canEdit(), here = d.vms.filter((v) => !v.gone_at), wait = here.filter((v) => !v.system_id && !v.hidden), on = d.vms.filter((v) => v.system_id), off = here.filter((v) => !v.system_id && v.hidden), cur = new Set(here.map((v) => v.cost_currency).filter(Boolean));
    const m = (v, k) => (v[k] == null ? null : new Intl.NumberFormat('en-US', { style: 'currency', currency: v.cost_currency || 'USD' }).format(v[k]));
    const cols = [
      { label: 'Machine', main: true, cell: (v) => (v.system_id && S.ix.systems.has(v.system_id) ? h('a', { href: `#/map/${v.system_id}` }, fullName(S.ix, v.system_id), h('small', {}, v.name)) : v.name) },
      { label: 'State', cell: (v) => { const [t, c] = v.gone_at ? [`Gone since ${when(v.gone_at)}`, 'warn'] : POWER[v.power] || ['Unknown', 'grey']; return h('span.st', {}, dot(c), t); } },
      { label: 'Address', cell: (v) => v.ip }, { label: 'Size', cell: (v) => h('span', {}, [v.cores && plural(v.cores, 'core'), v.ram_gb && size(v.ram_gb)].filter(Boolean).join(', ') || v.size, h('small', {}, v.size)) },
      { label: 'This month so far', num: true, cell: (v) => m(v, 'cost_month') }, { label: 'Last month', num: true, cell: (v) => m(v, 'cost_last') }];
    const act = (fn) => ({ label: '', cell: (v) => edit && h('div.acts', { style: 'display:flex;gap:7px;justify-content:flex-end;flex-wrap:wrap' }, fn(v)) });
    const block = (title, text, list, extra) => list.length > 0 && h('section.section', {}, h('h2', { style: 'margin-bottom:2px' }, title), h('p.muted', { style: 'margin-bottom:12px' }, text), table(extra ? [...cols, extra] : cols, list, { label: title }));
    root.replaceChildren(...[
      h('div.phead', {}, h('div', {}, h('h1', {}, 'Azure'), h('p', {}, d.on ? 'Homebase only reads from Azure. It can never start, stop or change a machine.' : 'Connect your Azure account to see its machines and what they really cost.'))),
      d.error && h('p.note.warn', { role: 'alert' }, d.error),
      !d.on && h('div.box', {}, h('h2', {}, 'How to connect it'), h('ol', { style: 'padding-left:20px;margin:10px 0;display:grid;gap:7px' }, h('li', {}, 'In Azure, make an app registration for Homebase and give it a client secret.'), h('li', {}, 'On your subscription, give that app two roles: Reader and Cost Management Reader. Nothing more.'), h('li', {}, 'On the server, put the four values in the ', h('code', {}, '.env'), ' file: ', h('code', {}, 'HOMEBASE_AZURE_TENANT_ID, HOMEBASE_AZURE_CLIENT_ID, HOMEBASE_AZURE_CLIENT_SECRET, HOMEBASE_AZURE_SUBSCRIPTIONS'), '.'), h('li', {}, 'Restart Homebase. Machines show up here within a few minutes.')), h('p.muted', {}, 'The secret stays in that file. It is never typed into this page or shown here.')),
      here.length > 0 && h('div.stats', {}, h('div', {}, h('b', {}, here.length), h('span', {}, here.length === 1 ? 'machine' : 'machines')), cur.size === 1 && [h('div', {}, h('b', {}, new Intl.NumberFormat('en-US', { style: 'currency', currency: [...cur][0] }).format(sum(here, 'cost_month'))), h('span', {}, 'this month so far')), h('div', {}, h('b', {}, new Intl.NumberFormat('en-US', { style: 'currency', currency: [...cur][0] }).format(sum(here, 'cost_last'))), h('span', {}, 'last month'))]),
      d.vms_at && h('p.muted', {}, `Machines read ${when(d.vms_at)}.${d.costs_at ? ` Costs read ${when(d.costs_at)}, once a day.` : ''}`),
      d.on && !d.vms.length && !d.error && h('div.empty', {}, h('h2', {}, 'No machines yet'), h('p', {}, d.vms_at ? 'Azure answered, but there are no virtual machines in this subscription.' : 'The first look at Azure is on its way.')),
      block('Not on the map', `Found in Azure. ${sum(wait, 'cost_last') ? `Together they cost ${new Intl.NumberFormat('en-US', { style: 'currency', currency: wait[0]?.cost_currency || 'USD' }).format(sum(wait, 'cost_last'))} last month.` : ''}`, wait, act((v) => [h('button.small', { type: 'button', onclick: () => hide(v, true) }, 'Leave off'), h('button.small.go', { type: 'button', onclick: () => onMap(v) }, 'Put on the map')])),
      block('On the map', 'Address, cores, RAM and disk follow Azure by themselves.', on),
      block('Left off on purpose', listed(off.map((v) => v.name), 3), off, act((v) => h('button.small', { type: 'button', onclick: () => hide(v, false) }, 'Bring back'))),
    ].filter(Boolean));
  }
  load(); const t = setInterval(load, 60000);
  return { leave: () => { live = false; clearInterval(t); } };
}
