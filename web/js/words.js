// The sentences. Plain words first; how we know comes after.
import { lasted, listed, plural } from './dom.js';
import { effect, spread, upstream } from './model.js';

export const KIND = { server: 'Server', vm: 'Virtual machine', database: 'Database', storage: 'Storage', network: 'Network', firewall: 'Firewall', computer: 'Computer', service: 'Online service', other: 'Other' };
export const PLACE_KIND = { office: 'Office', branch: 'Store or branch', cloud: 'Cloud', outside: 'Outside company', other: 'Other' };
export const CHECK_KIND = { http: 'Website', tcp: 'Port', ping: 'Ping', cert: 'Certificate' };

export const nameOf = (ix, id) => ix.systems.get(id)?.name || 'a removed system';
export function fullName(ix, id) {
  const s = ix.systems.get(id); if (!s) return 'a removed system';
  const same = ix.doc.systems.filter((x) => x.name === s.name).length > 1;
  return same ? `${s.name} at ${ix.places.get(s.place_id)?.name}` : s.name;
}
export const isAre = (n) => (n === 1 ? 'is' : 'are');
const people = (n) => (n === 1 ? '1 person' : `${n.toLocaleString('en-US')} people`);

export function who(ev) {
  const parts = [];
  if (ev.people) parts.push(people(ev.people));
  if (ev.customers) parts.push('customers');
  return parts.join(' and ');
}
// "Email" when it stopped for everyone, "Email for Downtown staff" when only some can't reach it
export const useSay = (ix, u) => (u.all ? u.use.name : `${u.use.name} for ${listed(u.groups.map((g) => ix.groups.get(g)?.name || '?'), 2)}`);

// Short line on the map label and in lists.
export const TAG = { practice: 'Pretend stopped', down: 'Not answering', stopped: 'Affected', warn: 'Needs a look', unsure: "Can't tell", ok: 'Working', none: 'Not checked' };
export const TONE = { practice: 'down', down: 'down', stopped: 'warn', warn: 'warn', unsure: 'grey', ok: 'ok', none: 'grey' };

// Two lines for the details panel: what it is, and how we know.
export function story(ix, id, st, { past, practice, checker } = {}) {
  const cause = st.cause != null && st.cause !== id ? fullName(ix, st.cause) : '';
  const ago = st.since ? `Since ${lasted(Date.now() - new Date(st.since))} ago.` : '';
  switch (st.state) {
    case 'practice': return ['Pretend this stopped', 'This is only a try-out. Nothing real is touched.'];
    case 'down': return [`It isn't answering`, [st.reason && st.reason + '.', !past && ago].filter(Boolean).join(' ')];
    case 'stopped': return [practice ? `It would stop working` : `Affected by ${cause}`, practice ? `It needs ${cause}.` : st.measured === 'up' || st.measured === 'warn' ? `The machine itself answers, but it needs ${cause}, which is down.` : `Worked out from the map: it needs ${cause}, which is down.`];
    case 'warn': return ['It works, but needs a look', [st.reason && st.reason + '.', !past && ago].filter(Boolean).join(' ')];
    case 'unsure': return ["We can't tell right now", st.measured === 'none' || !st.checks ? 'Nothing checks this system.' : checker || 'The last known state was fine, but it is old.'];
    case 'none': return st.checks ? ['First check is on its way', 'A result shows up within a minute or so.'] : ['Nobody is checking this', 'Add a check below and the map will watch it.'];
    default: return ["It's working", past ? '' : `Checked ${st.at ? lasted(Date.now() - new Date(st.at)) + ' ago' : 'just now'}${st.ms != null ? `, answered in ${st.ms} ms` : ''}.`];
  }
}

export function useState(ix, ev, u) {
  const hit = ev.uses.find((x) => x.use.id === u.id);
  if (hit) return { tone: 'down', say: hit.all ? 'Not working' : `Not for ${listed(hit.groups.map((g) => ix.groups.get(g)?.name || '?'), 2)}`, hit };
  const chain = [...upstream(ix, [...u.needs, ...u.groups.flatMap((g) => g.path)])].map((id) => ev.of.get(id)?.state);
  if (chain.includes('unsure')) return { tone: 'grey', say: "Can't tell" };
  const blank = chain.filter((s) => s === 'none').length;
  if (chain.includes('warn')) return { tone: 'warn', say: 'Works, needs a look' };
  if (blank === chain.length) return { tone: 'grey', say: 'Not checked' };
  return blank ? { tone: 'ok', say: `No problem seen, ${blank} not checked` } : { tone: 'ok', say: 'Working' };
}

// The big sentence at the top: [tone, headline, detail]
export function headline(ix, ev, { practice, lost, checker, status, cutOff = () => 0 } = {}) {
  const roots = [...ev.cause].filter(([a, b]) => a === b).map(([a]) => a), names = ev.uses.map((u) => useSay(ix, u)), w = who(ev);
  if (practice?.size) {
    // Count only what the try-out itself breaks, not what is broken already.
    const only = spread(ix, practice), e = effect(ix, only), names = e.uses.map((u) => useSay(ix, u)), w = who(e), p = listed([...practice].map((id) => fullName(ix, id)), 2);
    if (!names.length && cutOff(only)) return ['warn', `If ${p} stopped, ${plural(cutOff(only), 'person', 'people')} would lose the network`, 'The floor plan shows who.'];
    if (!names.length) return ['calm', `If ${p} stopped, nothing people use would stop`, only.size > practice.size ? `${plural(only.size - practice.size, 'other system')} would be affected.` : 'As far as the map knows.'];
    return ['warn', `If ${p} stopped, ${w || 'something people use'} would notice`, `${listed(names, 4)} would stop working.`];
  }
  if (!ix.doc.systems.length) return ['calm', 'Your map is empty', 'Add your first system, or bring in a spreadsheet.'];
  // When the news is old, say that first: a problem from before may be long gone.
  const known = roots.length ? ` Last known problem: ${roots.length === 1 ? `${fullName(ix, roots[0])} wasn't answering` : `${roots.length} systems weren't answering`}.` : '';
  if (lost) return ['grey', "We've lost touch with Homebase", 'The map shows the last thing we heard. Trying again.' + known];
  if (checker?.blind) return ['grey', "We can't tell what's working right now", "Nothing answers at all, so the checker itself has probably lost its connection." + known];
  if (checker?.stale) return ['grey', checker.last_pass_at ? 'The checker has stopped' : "The checker hasn't started yet", checker.last_pass_at ? `Last looked ${lasted(Date.now() - new Date(checker.last_pass_at))} ago. What you see may be old.${known}` : 'Nothing has been checked yet, so the map only shows how things connect.'];
  if (roots.length) {
    const why = roots.length === 1 ? `${fullName(ix, roots[0])} isn't answering.` : `${roots.length} systems aren't answering.`;
    if (!names.length) return ['down', roots.length === 1 ? `${fullName(ix, roots[0])} isn't answering` : `${roots.length} systems aren't answering`, cutOff(ev.cause) ? `${plural(cutOff(ev.cause), 'person', 'people')} lost the network. The floor plan shows who.` : 'Nobody is affected, as far as the map knows.'];
    const head = names.length === 1 ? `${names[0]} ${/s$/.test(ev.uses[0].use.name) && !/ss$/.test(ev.uses[0].use.name) ? "aren't" : "isn't"} working` : `${names.length} things people use aren't working`;
    const cut = cutOff(ev.cause);
    return ['down', head, `${why} ${w ? `${w[0].toUpperCase() + w.slice(1)} affected.` : ''}${cut ? ` ${plural(cut, 'person', 'people')} lost the network at their desk.` : ''}`];
  }
  const all = [...ev.of.values()], watched = all.filter((s) => s.checks || (status && s.measured !== 'none')).length, warn = all.filter((s) => s.state === 'warn').length;
  if (!watched) return ['grey', 'Nothing is being checked yet', 'Open a system and add a check to see if it works.'];
  const seen = watched === all.length ? `All ${plural(watched, 'system')} checked.` : `${watched} of ${plural(all.length, 'system')} are checked.`;
  if (warn) return ['warn', `Everything works, ${warn === 1 ? '1 system needs' : warn + ' systems need'} a look`, seen];
  return watched === all.length ? ['ok', 'Everything is working', seen] : ['ok', 'No problems seen', seen];
}
