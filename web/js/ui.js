// Dialogs, forms and small pieces used on every screen.
import { h, icon, toast } from './dom.js';

let last = 0;
const uid = () => `f${++last}`;

// A dialog with a title. On a phone it fills the screen.
export function dialog(title, body, { wide, onClose } = {}) {
  const id = uid(), from = document.activeElement;
  const d = h('dialog' + (wide ? '.wide' : ''), { 'aria-labelledby': id }, h('div.dhead', {}, h('h2', { id }, title), h('button.icon.plain', { type: 'button', 'aria-label': 'Close', onclick: () => ask() }, icon('close'))), body);
  let dirty = false;
  d.addEventListener('input', () => { dirty = true; });
  let left = false;
  const gone = () => { if (left) return; left = true; d.remove(); onClose?.(); if (from?.isConnected) from.focus({ preventScroll: true }); };
  const close = () => { d.close(); gone(); };
  const ask = () => { if (!dirty || d.saved) return close(); confirmBar(d, 'Leave without saving?', 'Leave', close); };
  d.addEventListener('cancel', (e) => { e.preventDefault(); ask(); });
  d.addEventListener('close', gone);
  document.body.append(d); d.showModal();
  d.done = () => { d.saved = true; close(); };
  return d;
}
function confirmBar(d, text, yes, fn) {
  if (d.querySelector('.leave')) return;
  const bar = h('div.leave', { role: 'alert' }, h('span', {}, text), h('button.risk', { type: 'button', onclick: fn }, yes), h('button', { type: 'button', onclick: () => bar.remove() }, 'Stay'));
  d.append(bar); bar.querySelector('button').focus();
}

export function confirm(title, text, yes, fn) {
  const err = h('p.err', { role: 'alert', hidden: true });
  const b = h('button.risk', { type: 'button', onclick: async () => {
    b.disabled = true; err.hidden = true;
    try { await fn(); d.done(); } catch (e) { err.textContent = e.message; err.hidden = false; b.disabled = false; }
  } }, yes);
  const d = dialog(title, h('div.dbody', {}, h('p', {}, text), err, h('div.dfoot', {}, h('button', { type: 'button', onclick: () => d.done() }, 'Keep it'), b)));
}

// One labelled input. {name, label, type, options, hint, half, required, …}
export function field(f, value) {
  const id = uid();
  let input;
  if (f.node) input = f.node;
  else if (f.type === 'select') {
    input = h('select', { id, name: f.name }, f.options.map(([v, t]) => h('option', { value: v ?? '' }, t)));
    input.value = value ?? f.options[0]?.[0] ?? '';
  } else if (f.type === 'textarea') input = h('textarea', { id, name: f.name, rows: 3, value: value ?? '', maxLength: f.max || 4000 });
  else if (f.type === 'checkbox') {
    input = h('input', { id, name: f.name, type: 'checkbox', checked: Boolean(value) });
    return h('div.field.tick', { 'data-name': f.name }, h('label', { for: id }, input, h('span', {}, f.label, f.hint && h('small', {}, f.hint))), h('p.err', { hidden: true }));
  } else {
    input = h('input', { id, name: f.name, type: f.type === 'number' ? 'text' : f.type || 'text', value: value ?? '', maxLength: f.max || 300, placeholder: f.placeholder || '', autocomplete: f.autocomplete || 'off' });
    if (f.type === 'number') input.inputMode = 'decimal';
    if (f.required) input.setAttribute('aria-required', 'true');
  }
  return h('div.field' + (f.half ? '.half' : '') + (f.third ? '.third' : ''), { 'data-name': f.name }, h(f.node ? 'span.lab' : 'label', { for: f.node ? null : id }, f.label), f.unit ? h('div.unit', {}, input, h('span', {}, f.unit)) : input, f.hint && h('p.hint', {}, f.hint), h('p.err', { hidden: true }));
}

// Reads the values back. Empty text becomes null, numbers become numbers.
export function read(form, fields) {
  const out = {}, bad = {};
  for (const f of fields) {
    if (!f.name || f.node) { if (f.value) out[f.name] = f.value(); continue; }
    const e = form.elements[f.name]; if (!e) continue;
    if (f.type === 'checkbox') out[f.name] = e.checked;
    else if (f.type === 'password') out[f.name] = e.value;
    else {
      const v = e.value.trim();
      if (!v) { out[f.name] = null; if (f.required) bad[f.name] = 'This is needed.'; continue; }
      if (f.type === 'number') {
        const n = Number(v.replace(/[$,\s]/g, ''));
        if (!Number.isFinite(n)) bad[f.name] = 'Use a number.'; else out[f.name] = n;
      } else out[f.name] = f.id ? Number(v) : v;
    }
  }
  return [out, bad];
}

export function showErrors(form, map, message) {
  form.querySelectorAll('.field .err').forEach((e) => { e.hidden = true; });
  form.querySelectorAll('[aria-invalid]').forEach((e) => e.removeAttribute('aria-invalid'));
  let first = null, left = message;
  for (const k in map) {
    const w = form.querySelector(`[data-name="${CSS.escape(k.split('.')[0])}"]`); if (!w) { left = map[k]; continue; }
    const e = w.querySelector('.err'); e.textContent = map[k]; e.hidden = false;
    const i = w.querySelector('input,select,textarea,button'); i?.setAttribute('aria-invalid', 'true'); first ||= i;
    w.closest('details')?.setAttribute('open', '');
    if (left === message) left = '';
  }
  const all = form.querySelector('.formerr');
  if (all) { all.textContent = left || ''; all.hidden = !left; }
  first?.focus();
}

// items: fields, or {group: 'Title', open, fields} to tuck some away
export function formDialog({ title, items, values = {}, save = 'Save', submit, done, danger, intro, wide }) {
  const flat = items.flatMap((i) => (i.fields ? i.fields : [i]));
  const draw = (f) => field(f, values[f.name]);
  const go = h('button.go', { type: 'submit' }, save);
  const form = h('form.dbody', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const [v, bad] = read(form, flat);
    if (Object.keys(bad).length) return showErrors(form, bad);
    go.disabled = true;
    try { const r = await submit(v, form); d.done(); done?.(r, v); } catch (x) { showErrors(form, x.fields || {}, x.message); go.disabled = false; if (!x.message) throw x; }
  } }, intro && h('p.muted', {}, intro), h('div.fields', {}, items.map((i) => (i.fields ? h('details.group', { open: Boolean(i.open) }, h('summary', {}, i.group), h('div.fields', {}, i.fields.map(draw))) : draw(i)))),
  h('p.err.formerr', { role: 'alert', hidden: true }), h('div.dfoot', {}, danger && h('button.risk.left', { type: 'button', onclick: () => { d.done(); danger.fn(); } }, danger.label), h('button', { type: 'button', onclick: () => d.done() }, 'Cancel'), go));
  const d = dialog(title, form, { wide });
  const first = form.querySelector('input,select,textarea'); if (matchMedia('(min-width:861px)').matches) first?.focus();
  d.form = form;
  return d;
}

// Pick several systems by typing. `value()` gives the chosen ids in order.
export function picker(options, chosen, { empty = 'Nothing chosen yet.', row, label = 'Search and add' } = {}) {
  const by = new Map(options.map((o) => [o.id, o])), ids = chosen.filter((i) => by.has(i));
  const list = h('ul.picked'), hits = h('div.phits', { hidden: true });
  const changed = () => box.dispatchEvent(new Event('input', { bubbles: true }));
  const input = h('input', { type: 'search', placeholder: label, 'aria-label': label, autocomplete: 'off', oninput: () => find(), onfocus: () => find(), onkeydown: (e) => {
    if (e.key === 'Enter') { e.preventDefault(); hits.querySelector('button')?.click(); }
    if (e.key === 'ArrowDown') { e.preventDefault(); hits.querySelector('button')?.focus(); }
  } });
  const box = h('div.picker', { onfocusout: (e) => { if (!box.contains(e.relatedTarget)) hits.hidden = true; } }, list, input, hits);
  function find() {
    const q = input.value.trim().toLowerCase();
    const m = options.filter((o) => !ids.includes(o.id) && `${o.name} ${o.sub || ''}`.toLowerCase().includes(q)).slice(0, 40);
    hits.replaceChildren(...(m.length ? m.map((o) => h('button', { type: 'button', onclick: () => { ids.push(o.id); input.value = ''; hits.hidden = true; draw(); changed(); input.focus(); hits.hidden = true; } }, o.name, o.sub && h('small', {}, o.sub))) : [h('p', {}, q ? 'Nothing matches.' : 'Everything is already chosen.')]));
    hits.hidden = false;
  }
  function draw() {
    list.replaceChildren(...(ids.length ? ids.map((id) => { const o = by.get(id); return h('li', {}, h('span', {}, o.name, o.sub && h('small', {}, o.sub)), row?.(id), h('button.icon.plain', { type: 'button', 'aria-label': `Take ${o.name} off`, onclick: () => { ids.splice(ids.indexOf(id), 1); draw(); changed(); } }, icon('close'))); }) : [h('li.none', {}, empty)]));
  }
  draw();
  return { node: box, value: () => [...ids], draw };
}

export const systemOptions = (ix, not) => ix.doc.systems.filter((s) => s.id !== not).map((s) => ({ id: s.id, name: s.name, sub: ix.places.get(s.place_id)?.name })).sort((a, b) => a.name.localeCompare(b.name) || a.sub.localeCompare(b.sub));

export const dot = (tone) => h('i.dot' + (tone ? '.' + tone : ''), { 'aria-hidden': 'true' });

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); } catch {
    const t = h('textarea', { value: text, style: 'position:fixed;opacity:0' }); (document.querySelector('dialog[open]') || document.body).append(t); t.select(); document.execCommand('copy'); t.remove();
  }
  toast('Copied');
}

// A small menu under a button.
export function menu(button, items) {
  const box = h('div.menu', { role: 'menu', hidden: true });
  const shut = (e) => { if (!e || (!box.contains(e.target) && !button.contains(e.target))) { box.hidden = true; button.setAttribute('aria-expanded', 'false'); removeEventListener('pointerdown', shut); } };
  button.setAttribute('aria-haspopup', 'menu'); button.setAttribute('aria-expanded', 'false');
  button.addEventListener('click', () => {
    if (!box.hidden) return shut();
    box.replaceChildren(...items().filter(Boolean).map((i) => (i.text ? h('p', {}, i.text) : h(i.href ? 'a' : 'button', { role: 'menuitem', ...(i.href ? { href: i.href } : { type: 'button' }), onclick: () => { shut(); i.fn?.(); } }, i.label))));
    box.hidden = false; button.setAttribute('aria-expanded', 'true'); addEventListener('pointerdown', shut);
    box.querySelector('[role=menuitem]')?.focus();
  });
  box.addEventListener('keydown', (e) => {
    const all = [...box.querySelectorAll('[role=menuitem]')], i = all.indexOf(document.activeElement);
    if (e.key === 'Escape') { shut(); button.focus(); }
    if (e.key === 'ArrowDown') { e.preventDefault(); all[(i + 1) % all.length].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); all[(i - 1 + all.length) % all.length].focus(); }
  });
  return h('div.menuwrap', {}, button, box);
}

// Rows on a wide screen, cards on a phone. cols: {key, label, num, cell(row), sort(row)}
export function table(cols, rows, { sort, onSort, label, onOpen }) {
  const head = h('tr', {}, cols.map((c) => h('th' + (c.num ? '.num' : ''), { scope: 'col', 'aria-sort': sort && sort.key === c.key ? (sort.up ? 'ascending' : 'descending') : null }, c.sort ? h('button', { type: 'button', onclick: () => onSort(c.key) }, c.label, h('span.arrow', { 'aria-hidden': 'true' }, sort?.key === c.key ? (sort.up ? '↑' : '↓') : '')) : c.label)));
  return h('div.tablewrap', {}, h('table', { 'aria-label': label }, h('thead', {}, head), h('tbody', {}, rows.map((r) => h('tr', { onclick: onOpen ? (e) => { if (!e.target.closest('a,button') && !String(getSelection())) onOpen(r); } : null, class: onOpen ? 'open' : null }, cols.map((c) => { const v = c.cell(r); return h('td' + (c.num ? '.num' : '') + (c.main ? '.main' : '') + (v == null || v === '' ? '.blank' : ''), { 'data-label': c.label }, v); }))))));
}

// ---- 2D or 3D, remembered for every drawing on this computer
const FLAT = 'homebase:flat';
export const isFlat = () => { try { return localStorage.getItem(FLAT) === '1'; } catch { return false; } };
export function flatSwitch(fn) {
  const b = [['3D', false], ['2D', true]].map(([text, v]) => h('button', { type: 'button', title: v ? 'Flat plan, seen from above' : 'Seen at an angle', onclick: () => { el.show(v); fn(v); } }, text)), el = h('div.dims', { role: 'group', 'aria-label': '3D or 2D' }, b);
  el.show = (v) => b.forEach((x, i) => x.setAttribute('aria-pressed', String(Boolean(i) === v)));
  el.keep = (v) => { try { localStorage.setItem(FLAT, v ? '1' : '0'); } catch { /* private window */ } };
  el.show(isFlat()); return el;
}
