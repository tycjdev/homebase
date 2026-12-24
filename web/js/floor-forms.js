// Forms for floors, rooms, desks and racks.
import { api, del, patch, post, put } from './api.js';
import { h, icon, plural, toast } from './dom.js';
import { ROOM } from './office.js';
import { S, refresh } from './state.js';
import { confirm, dialog, formDialog } from './ui.js';

const opts = (o) => Object.entries(o), none = (list, text = 'Not set') => [['', text], ...list];
const systems = (kinds) => S.ix.doc.systems.filter((s) => !kinds || kinds.includes(s.kind)).map((s) => [s.id, `${s.name}, ${S.ix.places.get(s.place_id)?.name}`]).sort((a, b) => a[1].localeCompare(b[1]));

// Big photos are made smaller here, so they load fast later and leave the camera's hidden details behind.
export async function shrink(file) {
  let img; try { img = await createImageBitmap(file); } catch { throw new Error("That file isn't a picture. Use a PNG, JPG or WebP. For a PDF, take a screenshot of the page first."); }
  const k = Math.min(1, 2400 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
  return { blob: await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86)), ratio: img.height / img.width };
}

export function floorForm(f, place_id, then) {
  let pic = null, gone = false;
  const say = h('p.hint', { role: 'status' }, f?.picture ? 'A picture lies under this floor. You see it while editing.' : 'A photo, scan or screenshot of your floor plan. You draw the rooms over it. Crop it to the outer walls first.');
  const pick = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', 'aria-label': 'Picture of the floor plan', onchange: async () => {
    pic = null; if (!pick.files[0]) return; say.textContent = 'Reading the picture…';
    try { pic = await shrink(pick.files[0]); gone = false; say.textContent = 'Ready. Set the width; the depth follows the picture.'; fit(); } catch (e) { say.textContent = e.message; pick.value = ''; }
  } });
  const drop = f?.picture && h('button.small', { type: 'button', style: 'margin-top:8px', onclick: () => { gone = true; pic = null; pick.value = ''; say.textContent = 'The picture goes away when you save.'; } }, 'Take the picture away');
  const d = formDialog({
    title: f ? `Change ${f.name}` : 'Add a floor', save: f ? 'Save' : 'Add floor', values: f || { place_id, name: `Floor ${S.office.floors.filter((x) => x.place_id === place_id).length + 1}`, w: 30, d: 20 },
    items: [...(f ? [] : [{ name: 'place_id', label: 'Building', type: 'select', id: true, options: S.ix.doc.places.map((p) => [p.id, p.name]) }]), { name: 'name', label: 'Name', required: true, max: 60 }, { name: 'pic', label: 'Picture to trace', node: h('div', {}, pick, say, drop) },
      { name: 'w', label: 'Width of the building', type: 'number', unit: 'm', half: true, required: true, hint: 'Left to right.' }, { name: 'd', label: 'Depth', type: 'number', unit: 'm', half: true, required: true, hint: 'Top to bottom.' }],
    submit: async (v) => {
      const { pic: _, ...body } = v, r = f ? await patch(`/floors/${f.id}`, body) : await post('/floors', body);
      if (pic) await api('PUT', `/floors/${r.id}/picture`, pic.blob, true); else if (gone) await del(`/floors/${r.id}/picture`);
      return r;
    }, done: async (r) => { await refresh(); toast(f ? 'Saved' : 'Floor added'); then?.(r); },
    danger: f && { label: 'Remove', fn: () => confirm(`Remove ${f.name}?`, `Its ${plural(f.rooms.length, 'room')} and ${plural(f.items.length, 'thing')} go with it: desks, names, computers and racks. Systems on the map stay. This can't be undone.`, 'Remove floor', async () => { await del(`/floors/${f.id}`); await refresh(); toast('Floor removed'); }) },
  });
  const fit = () => { const w = Number(d.form.elements.w.value); if (pic && w) d.form.elements.d.value = Math.round(w * pic.ratio * 2) / 2; };
  d.form.elements.w.addEventListener('input', fit);
}

export function roomForm(f, r, at, then) {
  formDialog({
    title: r ? `Change ${r.name}` : 'What is this room?', save: r ? 'Save' : 'Add room', values: r ? { ...r, door: r.door || '' } : { ...at, kind: 'office', door: at.y + at.d / 2 < f.d / 2 ? 's' : 'n', door_at: 0.5 },
    items: [{ name: 'name', label: 'Name', required: true, max: 60, placeholder: 'Engineering' }, { name: 'kind', label: 'Kind of room', type: 'select', half: true, options: opts(ROOM) },
      { name: 'door', label: 'Door', type: 'select', half: true, options: [['', 'No door drawn'], ['n', 'Top wall'], ['s', 'Bottom wall'], ['w', 'Left wall'], ['e', 'Right wall']], hint: 'As seen from above.' }, { name: 'w', label: 'Width', type: 'number', unit: 'm', half: true, required: true }, { name: 'd', label: 'Depth', type: 'number', unit: 'm', half: true, required: true },
      ...(r ? [{ name: 'door_at', label: 'Where on the wall', type: 'select', id: true, options: [[0.15, 'Near the start'], [0.5, 'In the middle'], [0.85, 'Near the end'], ...([0.15, 0.5, 0.85].includes(r.door_at) ? [] : [[r.door_at, 'Where it is now']])] }] : [])],
    submit: (v) => (r ? patch(`/rooms/${r.id}`, v) : post(`/floors/${f.id}/rooms`, { x: at.x, y: at.y, ...v })), done: async (x) => { if (then) return then(x); await refresh(); toast('Saved'); },
  });
}

export function itemForm(f, i) {
  const desk = i.kind === 'desk', plain = ['table', 'plant'].includes(i.kind), teams = [...new Set([...S.office.teams])];
  const list = h('datalist', { id: 'teams' }, teams.map((t) => h('option', { value: t })));
  const gear = [{ name: 'maker', label: 'Maker', max: 80, half: true, placeholder: 'Dell' }, { name: 'model', label: 'Model', max: 120, half: true }, { name: 'ip', label: 'IP address', max: 80, half: true, placeholder: '10.0.1.21', hint: desk ? 'Shows if it is on or off. Never raises an alarm.' : 'Shows if it is on.' }, { name: 'serial', label: 'Serial number', max: 80, half: true }, ...(desk ? [{ name: 'os', label: 'Runs', max: 80, half: true, placeholder: 'Windows 11 Pro' }] : []), { name: 'warranty_until', label: 'Warranty ends', type: 'date', half: true }, { name: 'supplier_id', label: 'Supplier', type: 'select', id: true, half: true, options: none(S.ix.doc.suppliers.map((s) => [s.id, s.name])) }];
  const wire = [{ name: 'outlet', label: 'Wall socket', max: 40, third: true, placeholder: '1-24' }, { name: 'switch_id', label: 'Switch or Wi-Fi', type: 'select', id: true, third: true, options: none(systems(['network', 'firewall'])) }, { name: 'switch_port', label: 'Port', max: 20, third: true }];
  const d = formDialog({
    title: `Change ${i.label}`, wide: !plain, values: { ...i, supplier_id: i.supplier_id ?? '', switch_id: i.switch_id ?? '', system_id: i.system_id ?? '' },
    items: desk ? [{ name: 'person', label: 'Who sits here', max: 120, half: true, hint: 'Leave empty for a free desk.' }, { name: 'team', label: 'Team', max: 60, half: true }, { name: 'label', label: 'Desk name', required: true, max: 60, half: true }, { name: 'device', label: 'Computer name', max: 80, half: true, placeholder: 'PC-014' }, { group: 'The computer', open: true, fields: gear }, { group: 'How it is connected', open: true, fields: wire }, { name: 'notes', label: 'Notes', type: 'textarea', hint: "Don't write passwords here." }]
      : [{ name: 'label', label: 'Name', required: true, max: 60 }, ...(i.kind === 'rack' ? [{ name: 'units', label: 'Slots high', type: 'number', required: true, hint: 'A full-size rack has 42.' }] : []), ...(plain ? [] : [{ name: 'system_id', label: 'Same as this system on the map', type: 'select', id: true, options: none(systems(), 'None') }, { group: 'Maker and warranty', open: true, fields: gear }, { group: 'How it is connected', open: Boolean(i.switch_id || i.outlet), fields: wire }]), { name: 'notes', label: 'Notes', type: 'textarea' }],
    submit: (v) => patch(`/floors/${f.id}/items`, { items: [{ id: i.id, ...v }] }), done: async () => { await refresh(); toast('Saved'); },
  });
  if (desk) { d.form.append(list); d.form.elements.team.setAttribute('list', 'teams'); }
}

export function rackForm(i) {
  let rows = (i.slots || []).map((s) => ({ ...s })); const box = h('div.slots'), n = i.units || 42;
  const free = () => { const used = new Set(rows.flatMap((s) => Array.from({ length: Number(s.h) || 1 }, (_, k) => Number(s.u) + k))); for (let u = n; u >= 1; u--) if (!used.has(u)) return u; return 1; };
  const taken = new Set([...S.office.racked].filter(([, v]) => v.rack.id !== i.id).map(([id]) => id)), choices = systems(['server', 'storage', 'network', 'firewall', 'database', 'other', 'computer']).filter(([id]) => !taken.has(id));
  const changed = () => box.dispatchEvent(new Event('input', { bubbles: true }));
  function draw() {
    box.replaceChildren(...rows.map((s, k) => { const pick = h('select', { 'aria-label': 'What it is', onchange: () => { s.system_id = pick.value ? Number(pick.value) : null; draw(); } }, h('option', { value: '' }, 'Something else:'), choices.map(([v, t]) => h('option', { value: v }, t))); pick.value = s.system_id ?? '';
      return h('div.slotrow', {}, h('input', { type: 'number', min: 1, max: n, value: s.u, 'aria-label': 'Lowest slot', oninput: (e) => { s.u = e.target.value; } }), h('input', { type: 'number', min: 1, max: n, value: s.h, 'aria-label': 'How many slots high', oninput: (e) => { s.h = e.target.value; } }), h('div', {}, pick, s.system_id == null && h('input', { type: 'text', maxLength: 80, value: s.name || '', placeholder: 'Patch panel, floor 1', 'aria-label': 'Name', oninput: (e) => { s.name = e.target.value; } })), h('button.icon.plain', { type: 'button', 'aria-label': 'Take it out', onclick: () => { rows.splice(k, 1); draw(); changed(); } }, icon('close'))); }),
    h('button.small', { type: 'button', onclick: () => { rows.push({ u: free(), h: 1, name: '', system_id: null }); draw(); changed(); box.querySelector('.slotrow:last-of-type select')?.focus(); } }, icon('plus'), 'Add something'));
  }
  draw();
  formDialog({ title: `What is in ${i.label}`, wide: true, intro: `Slots count from the bottom, 1 to ${n}. Give the lowest slot it fills and how many it takes.`, items: [{ name: 'slots', label: 'Slot, height, and what it is', node: box, value: () => rows.map((s) => ({ u: Number(s.u) || 0, h: Number(s.h) || 0, name: s.system_id ? null : s.name || null, system_id: s.system_id ?? null })) }],
    submit: (v) => put(`/items/${i.id}/slots`, v), done: async () => { await refresh(); toast('Saved'); } });
}

// ---- many desks from a spreadsheet: copied cells arrive as text with tabs between them
const HEADS = { label: ['desk', 'desk name', 'seat', 'label'], person: ['person', 'who', 'user', 'employee', 'name', 'full name'], team: ['team', 'department', 'dept'], device: ['computer', 'computer name', 'pc', 'device', 'hostname'], maker: ['maker', 'brand', 'manufacturer'], model: ['model'], serial: ['serial', 'serial number', 'serial no', 'service tag'], os: ['runs', 'os', 'operating system'], ip: ['ip', 'ip address', 'address'], warranty_until: ['warranty', 'warranty ends', 'warranty end', 'warranty until'], outlet: ['socket', 'wall socket', 'wall port', 'outlet'], switch_id: ['switch'], switch_port: ['port', 'switch port'] };
export function cells(text) {
  const tab = text.includes('\t') ? '\t' : ',', out = [[]]; let cur = '', quoted = false;
  for (let k = 0; k < text.length; k++) { const c = text[k]; if (quoted) { if (c === '"' && text[k + 1] === '"') { cur += '"'; k++; } else if (c === '"') quoted = false; else cur += c; } else if (c === '"' && !cur) quoted = true; else if (c === tab) { out.at(-1).push(cur.trim()); cur = ''; } else if (c === '\n') { out.at(-1).push(cur.trim()); cur = ''; out.push([]); } else if (c !== '\r') cur += c; }
  out.at(-1).push(cur.trim()); return out.filter((r) => r.some(Boolean));
}
export function readDesks(text, f, nets) {
  const [head = [], ...rows] = cells(text), cols = head.map((t) => Object.keys(HEADS).find((k) => HEADS[k].includes(t.toLowerCase().replace(/[_.]/g, ' ').trim()))), desks = new Map(f.items.filter((i) => i.kind === 'desk').map((i) => [i.label.toLowerCase(), i])), items = new Map(), bad = [];
  if (!cols.includes('label')) return { items: [], bad: [], problem: 'The first row needs headings, and one of them has to be "Desk".' };
  if (cols.filter(Boolean).length < 2) return { items: [], bad: [], problem: 'Add at least one more column, such as Person or Computer.' };
  rows.forEach((r) => {
    const v = {}, why = []; cols.forEach((k, n) => { if (k && r[n]) v[k] = r[n]; });
    const i = desks.get((v.label || '').toLowerCase()); if (!i) return bad.push(`${v.label || 'A row without a desk'}: not on this floor`);
    if (v.switch_id) { const s = nets.find((x) => x.name.toLowerCase() === v.switch_id.toLowerCase()); if (s) v.switch_id = s.id; else { why.push(`no switch called ${v.switch_id}`); delete v.switch_id; } }
    if (v.warranty_until && !/^\d{4}-\d{2}-\d{2}$/.test(v.warranty_until)) { const d = /^[A-Za-z]/.test(v.warranty_until) || /[A-Za-z]/.test(v.warranty_until) ? new Date(v.warranty_until) : new Date(NaN); if (isNaN(d)) { why.push(`write the date as 2027-03-31, not ${v.warranty_until}`); delete v.warranty_until; } else v.warranty_until = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
    delete v.label; if (why.length) bad.push(`${i.label}: ${why.join(', and ')}`); if (Object.keys(v).length) items.set(i.id, { id: i.id, ...v });
  });
  return { items: [...items.values()], bad, problem: '' };
}
export function fillForm(f) {
  const nets = S.ix.doc.systems.filter((s) => ['network', 'firewall'].includes(s.kind)); let got = { items: [], bad: [] };
  const say = h('div', { role: 'status', style: 'margin-top:12px' }), go = h('button.go', { type: 'button', disabled: true, onclick: async () => { go.disabled = true; try { await patch(`/floors/${f.id}/items`, { items: got.items }); await refresh(); toast(`${plural(got.items.length, 'desk')} filled in`); d.done(); } catch (e) { say.replaceChildren(h('p.err', {}, e.message)); go.disabled = false; } } }, 'Fill desks');
  const t = h('textarea', { rows: 9, 'aria-label': 'Paste the cells here', placeholder: 'Desk\tPerson\tComputer\tIP address\nE-01\tGrace Hartley\tPC-014\t10.0.1.21', oninput: () => { got = t.value.trim() ? readDesks(t.value, f, nets) : { items: [], bad: [] }; go.disabled = !got.items.length; go.textContent = got.items.length ? `Fill ${plural(got.items.length, 'desk')}` : 'Fill desks'; say.replaceChildren(...[got.problem && h('p.err', {}, got.problem), got.items.length > 0 && h('p', {}, h('b', {}, `${plural(got.items.length, 'desk')} ready.`), ' Empty cells leave what is there.'), got.bad.length > 0 && h('div.note.warn', { style: 'margin:8px 0 0' }, got.bad.slice(0, 6).map((b) => h('p', {}, b)), got.bad.length > 6 && h('p', {}, `And ${got.bad.length - 6} more.`))].filter(Boolean)); } });
  const d = dialog('Fill desks from a spreadsheet', h('div.dbody', {}, h('p.muted', {}, 'Copy the cells in Excel with their headings and paste them here. "Desk" says which desk a row is for. Also understood: Person, Team, Computer, Maker, Model, Serial, IP address, Warranty, Socket, Switch, Port.'), t, say, h('div.dfoot', {}, h('button', { type: 'button', onclick: () => d.done() }, 'Cancel'), go)), { wide: true });
}
