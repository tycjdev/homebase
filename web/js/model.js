// What is broken, what that stops, and who notices.
// backend/homebase/services/impact.py holds the same rules for the alert emails; a test keeps the two in step.

export function index(doc) {
  const systems = new Map(doc.systems.map((s) => [s.id, s]));
  const places = new Map(doc.places.map((p) => [p.id, p]));
  const groups = new Map(doc.groups.map((g) => [g.id, g]));
  const suppliers = new Map((doc.suppliers || []).map((s) => [s.id, s]));
  const needs = new Map(doc.systems.map((s) => [s.id, []]));
  const usedBy = new Map(doc.systems.map((s) => [s.id, []]));
  for (const n of doc.needs) {
    if (!systems.has(n.system_id) || !systems.has(n.needs_id)) continue;
    needs.get(n.system_id).push(n);
    usedBy.get(n.needs_id).push(n);
  }
  return { doc, systems, places, groups, suppliers, needs, usedBy };
}

// A need marked with an `either` number has a backup: it only fails when every need with that number fails.
function failing(list, stopped) {
  const sets = new Map();
  for (const n of list) {
    if (n.either == null) {
      if (stopped.has(n.needs_id)) return n.needs_id;
      continue;
    }
    if (!sets.has(n.either)) sets.set(n.either, []);
    sets.get(n.either).push(n.needs_id);
  }
  for (const ids of sets.values()) if (ids.every((id) => stopped.has(id))) return ids[0];
  return null;
}

// down: ids that are not working. proven: ids whose own website check passes, so they do work.
// Returns id -> the id that caused it (its own id when it is the cause).
export function spread(ix, down, proven = new Set()) {
  const cause = new Map();
  for (const id of down) if (ix.systems.has(id)) cause.set(id, id);
  let queue = [...cause.keys()];
  while (queue.length) {
    const next = new Set();
    for (const id of queue) for (const n of ix.usedBy.get(id)) next.add(n.system_id);
    queue = [];
    for (const id of next) {
      if (cause.has(id) || proven.has(id)) continue;
      const by = failing(ix.needs.get(id), cause);
      if (by != null) { cause.set(id, cause.get(by)); queue.push(id); }
    }
  }
  return cause;
}

export function effect(ix, cause) {
  const uses = [], hit = new Set();
  for (const u of ix.doc.uses) {
    const by = u.needs.find((id) => cause.has(id));
    if (by != null) {
      uses.push({ use: u, all: true, groups: u.groups.map((g) => g.group_id), cause: cause.get(by) });
      u.groups.forEach((g) => hit.add(g.group_id));
      continue;
    }
    const cut = u.groups.filter((g) => g.path.some((id) => cause.has(id)));
    if (cut.length) {
      uses.push({ use: u, all: false, groups: cut.map((g) => g.group_id), cause: cause.get(cut[0].path.find((id) => cause.has(id))) });
      cut.forEach((g) => hit.add(g.group_id));
    }
  }
  let people = 0;
  for (const id of hit) people += ix.groups.get(id)?.people || 0;
  return { uses, groups: hit, people, customers: uses.some((u) => u.use.customers && u.all) };
}

// states: id -> {state: up|warn|down|none, strong, reason, since}
export function evaluate(ix, states, practice = new Set(), blind = false) {
  const down = new Set(practice), proven = new Set();
  for (const [id, s] of states) {
    if (s.state === 'down') down.add(id);
    else if (s.strong && s.state !== 'none' && !practice.size) proven.add(id);
  }
  const cause = spread(ix, down, proven);
  const out = new Map(), odd = [];
  for (const id of ix.systems.keys()) {
    const s = states.get(id) || { state: 'none' };
    let state;
    if (practice.has(id)) state = 'practice';
    else if (s.state === 'down') state = 'down';
    else if (cause.has(id)) state = 'stopped';
    else if (blind && s.state !== 'none') state = 'unsure';
    else state = { up: 'ok', warn: 'warn', none: 'none' }[s.state];
    out.set(id, { ...s, measured: s.state, state, cause: cause.get(id) ?? null });
    if (proven.has(id)) {
      const by = failing(ix.needs.get(id), cause);
      if (by != null) odd.push({ id, needs: by });
    }
  }
  return { of: out, cause, odd, ...effect(ix, cause) };
}

export function upstream(ix, ids) {
  const seen = new Set(), todo = [...ids];
  while (todo.length) {
    const id = todo.pop();
    if (seen.has(id) || !ix.systems.has(id)) continue;
    seen.add(id);
    for (const n of ix.needs.get(id)) todo.push(n.needs_id);
  }
  return seen;
}
export function downstream(ix, id) {
  const seen = new Set([id]), todo = [id];
  while (todo.length) for (const n of ix.usedBy.get(todo.pop())) if (!seen.has(n.system_id)) { seen.add(n.system_id); todo.push(n.system_id); }
  return seen;
}

// Everything that, on its own, would stop something people use. Worst first.
export function weakSpots(ix) {
  const list = [];
  for (const id of ix.systems.keys()) {
    const e = effect(ix, spread(ix, [id]));
    if (e.uses.length) list.push({ id, uses: e.uses, people: e.people, customers: e.customers });
  }
  return list.sort((a, b) => b.people - a.people || b.uses.length - a.uses.length || Number(b.customers) - Number(a.customers));
}

export const totalCost = (doc) => doc.systems.reduce((n, s) => n + (Number(s.monthly_cost) || 0), 0);
