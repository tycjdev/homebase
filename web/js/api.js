// Talks to the server. Every failure becomes an Error with a sentence a person can read.
const cookie = (n) => document.cookie.split('; ').find((c) => c.startsWith(n + '='))?.slice(n.length + 1);

export class ApiError extends Error {
  constructor(status, message, fields = {}, code) { super(message); this.status = status; this.fields = fields; this.code = code; }
}

const gone = new Set();
export const onSignedOut = (fn) => gone.add(fn);

export async function api(method, path, body, raw) {
  const headers = {};
  if (method !== 'GET') headers['x-csrf-token'] = cookie('homebase_csrf') || '';
  if (body !== undefined && !raw) { headers['content-type'] = 'application/json'; body = JSON.stringify(body); }
  let r;
  try { r = await fetch('/api' + path, { method, headers, body, credentials: 'same-origin' }); } catch { throw new ApiError(0, "Can't reach Homebase. Check your connection and try again."); }
  if (r.status === 204) return null;
  const data = await r.json().catch(() => null);
  if (r.ok) return data;
  if (r.status === 401 && path !== '/login') gone.forEach((fn) => fn());
  const fields = {};
  for (const e of data?.errors || []) if (e.field) fields[e.field] = tidy(e.message);
  throw new ApiError(r.status, data?.detail || 'Something went wrong. Try again.', fields, data?.code);
}

// The checker's own wording ("Input should be greater than 0") reads badly, so say it plainly.
function tidy(m) {
  m = m.replace(/^Value error, /, '');
  const rules = [
    [/greater than or equal to (\S+)/, 'Use $1 or more.'], [/greater than (\S+)/, 'Use more than $1.'], [/less than or equal to (\S+)/, 'Use $1 or less.'],
    [/at least 1 (character|item)/, 'This is needed.'], [/at most (\d+) character/, 'Use up to $1 letters.'], [/valid (integer|number|decimal)/, 'Use a number.'],
    [/fractional part/, 'Use a whole number.'], [/valid date/, 'Use a date.'], [/Field required|valid string/, 'This is needed.'],
  ];
  for (const [re, say] of rules) { const f = m.match(re); if (f) return say.replace('$1', f[1] || ''); }
  return m.endsWith('.') ? m : m + '.';
}

export const get = (p) => api('GET', p);
export const post = (p, b = {}) => api('POST', p, b);
export const put = (p, b) => api('PUT', p, b);
export const patch = (p, b) => api('PATCH', p, b);
export const del = (p) => api('DELETE', p);
