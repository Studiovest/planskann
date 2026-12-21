// In-memory stand-in for the server, used only by the demo page.
export function demoApi(E, noisyScan) {
  const day = n => new Date(Date.now() - n * 864e5).toISOString(), S = new Map(), mk = (id, address, postcode, city, status, d, seed, floors) => { const plan = seed ? E.importScan(noisyScan(seed)) : null; if (plan && floors) plan.floors = floors.map(i => plan.floors[i]); if (plan && floors) plan.floors.forEach((f, i) => { f.name = floors.length === 1 ? 'Leilighet' : f.name; }); S.set(id, { id, address, postcode, city, unit: '', first_floor: 'Kjeller', status, style: null, rev: 1, created: day(d), updated: day(d), scan_at: seed ? day(d) : null, scan: seed, plan, files: [], photos: [], warnings: 0 }); };
  mk('a', 'Eksempelveien 12', '5460', 'Husnes', 'scanned', 0, 3); mk('b', 'Fjordgata 4', '5411', 'Stord', 'draft', 1, 8, [1]); mk('c', 'Prøvebakken 7', '5455', 'Halsnøy Kloster', 'new', 0); mk('d', 'Testhagen 21', '5430', 'Bremnes', 'delivered', 4, 12);
  let styles = []; const get = id => { const p = S.get(id); if (!p) throw new Error('Fant ikke prosjektet'); return p; }, row = p => ({ ...p, has_plan: !!p.plan, plan: undefined }), touch = p => { p.updated = new Date().toISOString(); };
  const api = async (path, { method = 'GET', json, body, type } = {}) => {
    const [a, id, b, c] = path.split('/').map(decodeURIComponent);
    if (a === 'me') return { organisation: 'Eksempelfirma', user: { id: 'u', name: 'Demo' } }; if (a === 'pairing-code') return { code: 'DEMO234567', minutes: 15 };
    if (a === 'settings') { if (method !== 'GET') throw new Error('Kan ikke endres i demoen'); return { name: 'Eksempelfirma', webhook: '', secret: '', users: [{ id: 'u', name: 'Demo', email: 'demo@example.no' }], keys: [{ id: 'k', label: 'iPhone 16 Pro', kind: 'phone', used: day(0) }] }; }
    if (a === 'styles') { if (method === 'PUT') styles = [structuredClone(json), ...styles.filter(s => s.id !== json.id)]; if (method === 'DELETE') styles = styles.filter(s => s.id !== id); return structuredClone(styles); }
    if (!id) { if (method === 'POST') { const n = json.id || E.uid(), old = S.get(n); S.set(n, { status: 'new', rev: 0, files: [], photos: [], plan: null, created: day(0), ...old, ...json, id: n, updated: day(0) }); return get(n); } return [...S.values()].sort((x, y) => (x.updated < y.updated ? 1 : -1)).map(row); }
    const p = get(id); if (!b) { if (method === 'DELETE') { S.delete(id); return {}; } return structuredClone({ ...p, files: p.files }); }
    if (b === 'plan') { p.plan = structuredClone(json.plan); p.style = json.style; p.rev++; p.status = 'draft'; p.warnings = json.plan.warnings?.length || 0; touch(p); return { rev: p.rev }; }
    if (b === 'scan') { p.plan = E.importScan(json.scan); p.status = 'scanned'; p.scan_at = day(0); p.rev++; touch(p); return p; } if (b === 'files') { if (method === 'DELETE') p.files = []; else p.files.push({ id: c, name: c, mime: type, url: URL.createObjectURL(body) }); return {}; }
    if (b === 'deliver') { p.status = 'delivered'; touch(p); return { webhook: { sent: false } }; } throw new Error('Finnes ikke i demoen');
  };
  api.preview = (id, floor) => { const p = get(id), s = [...styles, ...E.PRESETS].find(x => x.id === p.style) || E.PRESETS[1] || E.PRESETS[0]; return 'data:image/svg+xml,' + encodeURIComponent(E.renderPage(p.plan, floor, s)); };
  return api;
}
