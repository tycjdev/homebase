// A made-up company of any size, the same every time.
export function company(n) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647), pick = (a) => a[Math.floor(rnd() * a.length)];
  const doc = { places: [], systems: [], needs: [], groups: [], uses: [], suppliers: [] };
  const place = (name, kind) => { doc.places.push({ id: doc.places.length + 1, name, kind }); return doc.places.length; };
  const sys = (place_id, name, kind) => { doc.systems.push({ id: doc.systems.length + 1, place_id, name, kind }); return doc.systems.length; };
  const need = (a, b) => doc.needs.push({ system_id: a, needs_id: b, either: null });
  const out = place('Outside services', 'outside'), hq = place('Head office', 'office'), dc = place('Azure cloud', 'cloud');
  const line = sys(out, 'Internet line', 'service'), mail = sys(out, 'Microsoft 365 email', 'service'); sys(out, 'Payroll service', 'service');
  const sw = sys(hq, 'Main switch', 'network'), fw = sys(hq, 'Firewall', 'firewall'); need(fw, line); need(fw, sw);
  const db = sys(dc, 'Main database', 'database'), app = sys(dc, 'Till system server', 'vm'); need(app, db);
  const shops = Math.max(2, Math.round(n / 25)), names = ['Downtown', 'Riverside', 'Hillcrest', 'Market Street', 'Airport', 'Old Town', 'Lakeside', 'North Gate', 'Harbour', 'University', 'Station', 'Westfield', 'Garden City', 'Parkway', 'Uptown', 'Eastside'];
  for (let i = 0; i < shops; i++) {
    const p = place(`${names[i % names.length]} store`, 'branch'), r = sys(p, 'Store router', 'network'); need(r, app);
    for (let k = 0; k < Math.min(9, 1 + Math.round(n / 50)); k++) { const t = sys(p, `Till ${k + 1}`, 'computer'); need(t, r); }
    doc.groups.push({ id: doc.groups.length + 1, name: names[i % names.length], people: 6 + Math.floor(rnd() * 12), place_id: p });
  }
  doc.groups.push({ id: doc.groups.length + 1, name: 'Head office', people: 54, place_id: hq });
  const kinds = [['File server', 'server'], ['Print server', 'server'], ['Backup box', 'storage'], ['Office Wi-Fi', 'network'], ['Floor switch', 'network'], ['Camera recorder', 'server'], ['Reports server', 'vm'], ['Orders database', 'database'], ['Web server', 'vm'], ['Photo storage', 'storage'], ['Warehouse scanner hub', 'computer']];
  while (doc.systems.length < n) {
    const [name, kind] = pick(kinds), p = kind === 'vm' || kind === 'database' ? dc : rnd() < 0.62 ? hq : dc, id = sys(p, `${name} ${doc.systems.length}`, kind);
    if (p === hq) need(id, sw); else if (kind !== 'database') need(id, db);
  }
  doc.uses.push({ id: 1, name: 'Tills', customers: false, needs: [app], groups: doc.groups.map((g) => ({ group_id: g.id, path: [] })) }, { id: 2, name: 'Email', customers: false, needs: [mail], groups: [] });
  return doc;
}
