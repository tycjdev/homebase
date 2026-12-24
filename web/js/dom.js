export const $ = (s, el = document) => el.querySelector(s);

export function svg(tag, attrs = {}, parent, text) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  parent?.append(e);
  return e;
}

// h('button.go', {onclick}, children…). Children are always added as text or nodes, never as HTML.
export function h(spec, props, ...kids) {
  const [tag, ...cls] = spec.split('.');
  const e = document.createElement(tag);
  if (cls.length) e.className = cls.join(' ');
  for (const k in props || {}) {
    const v = props[k];
    if (v == null || v === false) continue;
    if (typeof v === 'function' && k.startsWith('on')) { e.addEventListener(k.slice(2), v); continue; }
    if (k in e && !['style', 'list', 'form'].includes(k)) e[k] = v; else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(9).filter((k) => k != null && k !== false && k !== ''));
  return e;
}

const ICONS = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm5 12 5 5', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', close: 'M6 6l12 12M18 6 6 18',
  left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', down: 'M5 9l7 7 7-7', edit: 'M4 20h4L19 9l-4-4L4 16v4Z', copy: 'M8 8h12v12H8zM4 16V4h12',
  phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2Z', moon: 'M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10Z',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19',
  more: 'M4 7h16M4 12h16M4 17h16', move: 'M12 3v18M3 12h18M12 3 9 6M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',
  check: 'M5 12.5l5 5L19 7', up: 'M12 19V5M6 11l6-6 6 6', save: 'M12 4v11M7 10l5 5 5-5M5 20h14', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', play: 'M8 5l11 7-11 7Z', warn: 'M12 4 2.5 20h19L12 4ZM12 10v4.5M12 17.4v.1', undo: 'M8 5 4 9l4 4M4 9h10a5 5 0 0 1 0 10h-3',
  cube: 'M12 3 20 7.5v9L12 21l-8-4.500v-9L12 3ZM4 7.500l8 4.500 8-4.500M12 12v9', turn: 'M20 12a8 8 0 1 1-2.500-5.800M20 3v4.500h-4.500', room: 'M4 5h16v14H4zM4 13h7M15 19v-5', desk: 'M3 9h18M5 9v10M19 9v10M9 9V4h7v5', arrow: 'M5 3l13 8-6 1.500L9 19 5 3Z', image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.500 9v.1',
  warn: 'M12 4 2.500 20h19L12 4ZM12 10v4.500M12 17.200v.1', image: 'M4 5h16v14H4V5ZM4 16l5-5 4 4 2-2 5 5M15.500 9.500h.1',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM4 21a8 8 0 0 1 16 0', print: 'M7 9V3h10v6M7 18H4V9h16v9h-3M7 14h10v7H7z',
};
export const icon = (name) => {
  const e = svg('svg', { viewBox: '0 0 24 24', class: 'i', 'aria-hidden': 'true' });
  svg('path', { d: ICONS[name] }, e);
  return e;
};

// The mark: a building block with its near corner cut away, so you can see the light inside.
export function logo(px = 34) {
  const e = svg('svg', { viewBox: '0 0 32 32', width: px, height: px, 'aria-hidden': 'true', class: 'logo' });
  for (const [d, fill] of MARK) svg('path', { d, fill }, e);
  return e;
}
const MARK = [
  ['M16 2 28.1 9 16 16 3.9 9Z', '#8FAEFF'], ['M3.900 9 16 16v14L3.900 23Z', '#3D63DB'], ['M28.100 9 16 16v14l12.100-7Z', '#2A48A8'],
  ['M16 16 9.300 12.100 16 8.200l6.700 3.900Z', '#14203A'], ['M9.300 12.100 16 16 9.300 19.900Z', '#14203A'], ['M9.300 19.900 16 16l6.700 3.900-6.700 3.900Z', '#F2B544'], ['M22.700 12.100 16 16l6.700 3.900Z', '#1D2C4F'], ['M16 8.200 9.300 12.100v7.800L16 16Z', '#1D2C4F'], ['M16 8.200l6.700 3.900v7.800L16 16Z', '#14203A'],
];

let timer;
export function toast(text, bad = false) {
  let e = $('#toast');
  if (!e) document.body.append(e = h('div', { id: 'toast' }));
  e.className = 'toast' + (bad ? ' bad' : ''); e.setAttribute('role', bad ? 'alert' : 'status');
  e.textContent = text; e.hidden = false;
  clearTimeout(timer); timer = setTimeout(() => { e.hidden = true; }, bad ? 6000 : 2800);
}

let CUR = 'USD';
export const setCurrency = (c) => { CUR = c || 'USD'; };
export const money = (n, cents = false) => new Intl.NumberFormat('en-US', { style: 'currency', currency: CUR, maximumFractionDigits: cents ? 2 : 0, minimumFractionDigits: cents ? 2 : 0 }).format(Number(n) || 0);
export const day = (iso) => new Date(iso.length === 10 ? iso + 'T12:00' : iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
export const clock = (d) => new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
export const when = (d) => {
  const t = new Date(d), today = new Date();
  if (t.toDateString() === today.toDateString()) return clock(t);
  return t.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(t.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) }) + ', ' + clock(t);
};
export const lasted = (ms) => {
  const m = Math.max(0, Math.round(ms / 6e4));
  if (m < 1) return 'less than a minute';
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
  const hr = Math.floor(m / 60), r = m % 60;
  if (hr < 24) return `${hr} hour${hr === 1 ? '' : 's'}${r && hr < 6 ? ` ${r} min` : ''}`;
  const d = Math.round(hr / 24);
  return `${d} day${d === 1 ? '' : 's'}`;
};
export const size = (gb) => (gb >= 1000 ? `${+(gb / 1000).toFixed(1)} TB` : `${+gb} GB`);
export const daysLeft = (iso) => Math.round((new Date(iso + 'T12:00') - new Date().setHours(12, 0, 0, 0)) / 864e5);
export const plural = (n, one, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
export const listed = (names, max = 3) => names.length <= max ? names.join(', ').replace(/, ([^,]*)$/, ' and $1') : `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
