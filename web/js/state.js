// What the server told us, shared by every screen.
import { get } from './api.js';
import { setCurrency } from './dom.js';
import { evaluate, index } from './model.js';
import { indexFloors } from './office.js';

export const S = { me: null, demo: false, version: '', doc: null, ix: null, azure: {}, company: '', status: null, now: null, heard: 0, lost: false, office: null, people: [] };
const fns = new Set();
export const subscribe = (fn) => { fns.add(fn); return () => fns.delete(fn); };
const tell = (what) => fns.forEach((fn) => fn(what));

export const canEdit = () => ['editor', 'admin'].includes(S.me?.role);
export const isStaff = () => S.me?.role === 'staff';
export const isAdmin = () => S.me?.role === 'admin';

export async function loadMap() {
  const [m, f, p] = await Promise.all([get('/map'), get('/floors'), get('/people')]);
  S.people = p; S.office = indexFloors(f);
  S.doc = m; S.ix = index(m); S.azure = m.azure; S.company = m.company; setCurrency(m.currency);
  if (S.status) think();
  tell('map');
}

// Old information must never look like good news, so when the checker or the server goes quiet we say we can't tell.
export const stale = () => S.lost || !S.status || S.status.checker.stale || S.status.checker.blind;
function think() {
  const states = new Map(Object.entries(S.status.systems).map(([id, s]) => [Number(id), s]));
  S.now = evaluate(S.ix, states, new Set(), S.lost || S.status.checker.stale || S.status.checker.blind);
}

let timer = 0, busy = false;
export async function poll() {
  if (busy) return;
  busy = true; clearTimeout(timer);
  try {
    const s = await get('/status');
    S.status = s; S.heard = Date.now(); S.lost = false;
    if (!S.doc || s.revision !== S.doc.revision) await loadMap(); else think();
    tell('status');
  } catch (e) {
    if (e.status === 401) return;
    if (S.status && Date.now() - S.heard > 45000 && !S.lost) { S.lost = true; think(); tell('status'); }
    if (!S.doc) throw e;
  } finally {
    busy = false;
    if (S.me) timer = setTimeout(poll, document.hidden ? 60000 : S.lost ? 6000 : 12000);
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.me) poll().catch(() => {}); });
export const stopPolling = () => clearTimeout(timer);

// Call after saving something: brings the map up to date.
export const refresh = () => loadMap().then(() => poll()).catch((e) => console.error(e));
