// Portal API and web dashboard. No dependencies beyond Node 22.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
import { Store } from './store.js';
const here = path.dirname(fileURLToPath(import.meta.url)), PUB = path.join(here, 'public');
const MIME = { 'image/jpeg': 1, 'application/pdf': 1, 'image/svg+xml': 1, 'application/json': 1, 'application/zip': 1 };
class Err extends Error { constructor(s, m) { super(m); this.status = s; } }

export function createApp({ dir = process.env.PLANSKANN_DATA || path.join(here, 'data'), origins = (process.env.PLANSKANN_ORIGINS || '').split(',').filter(Boolean), hook = fetch, publicURL = process.env.PLANSKANN_URL || '' } = {}) {
  const db = new Store(dir), tries = new Map();
  const body = (req, max) => new Promise((ok, no) => { const c = []; let n = 0; req.on('data', d => { n += d.length; if (n > max) { no(new Err(413, 'For stor fil')); req.destroy(); } else c.push(d); }); req.on('end', () => ok(Buffer.concat(c))); req.on('error', no); });
  const json = async (req, max = 12e6) => { try { const v = JSON.parse(await body(req, max)); if (!v || typeof v !== 'object') throw 0; return v; } catch (e) { if (e instanceof Err) throw e; throw new Err(400, 'Ugyldig JSON'); } };
  const limited = ip => { const t = Date.now(), e = tries.get(ip); if (!e || e.t < t - 60e3) { tries.set(ip, { t, n: 1 }); if (tries.size > 5000) tries.clear(); return false; } return ++e.n > 20; };
  const view = p => { const { org, plan, ...r } = p; return { ...r, plan: plan ? JSON.parse(plan) : null }; };

  async function webhook(org, p) {
    if (!org.webhook) return { sent: false };
    const data = JSON.stringify({ event: 'floorplan.delivered', project: { id: p.id, ref: p.ref, address: p.address, style: p.style, rev: p.rev }, files: db.files(p.id).map(f => ({ ...f, url: `${publicURL}/api/v1/projects/${p.id}/files/${f.id}` })) });
    try { const r = await hook(org.webhook, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000), headers: { 'content-type': 'application/json', 'x-planskann-signature': 'sha256=' + crypto.createHmac('sha256', org.secret).update(data).digest('hex') }, body: data }); return { sent: r.ok, status: r.status }; } catch { return { sent: false, error: 'Portalen svarte ikke' }; }
  }
  async function api(req, res, url) {
    const seg = url.pathname.split('/').slice(3).map(decodeURIComponent), m = req.method, out = (s, d) => { res.writeHead(s, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(d)); };
    if (seg[0] === 'pair' && m === 'POST') { if (limited(req.socket.remoteAddress)) throw new Err(429, 'For mange forsøk'); const b = await json(req, 2000), o = db.useCode(String(b.code || '').toUpperCase()); if (!o) throw new Err(403, 'Koden er ugyldig eller utløpt'); const org = db.q('SELECT * FROM orgs WHERE id=?', o)[0]; return out(200, { key: db.addKey(o, String(b.device || 'iPhone').slice(0, 80)), organisation: org.name }); }
    const org = db.orgByKey((req.headers.authorization || '').replace(/^Bearer /, '')); if (!org) throw new Err(401, 'Mangler gyldig nøkkel');
    if (seg[0] === 'me') return out(200, { organisation: org.name, api: 1 });
    if (seg[0] === 'pairing-code' && m === 'POST') return out(201, { code: db.addCode(org.id), minutes: 15 });
    if (seg[0] === 'styles') {
      if (m === 'GET') return out(200, db.styles(org.id)); if (m === 'PUT') { const s = await json(req); if (!s.id || !s.name) throw new Err(400, 'Stilen mangler id eller navn'); db.putStyle(org.id, s); return out(200, { ok: true }); }
      if (m === 'DELETE' && seg[1]) { db.deleteStyle(org.id, seg[1]); return out(200, { ok: true }); }
    }
    if (seg[0] === 'projects') {
      if (!seg[1]) { if (m === 'GET') return out(200, db.projects(org.id, url.searchParams.get('q') || '')); if (m === 'POST') { const b = await json(req); if (!b.address && !b.id && !b.ref) throw new Err(400, 'Mangler adresse'); if (b.id && !db.project(org.id, b.id)) throw new Err(404, 'Fant ikke prosjektet'); return out(200, view(db.saveProject(org.id, b))); } throw new Err(405, 'Ikke støttet'); }
      const p = db.project(org.id, seg[1]); if (!p) throw new Err(404, 'Fant ikke prosjektet');
      if (!seg[2]) { if (m === 'GET') return out(200, { ...view(p), files: db.files(p.id) }); if (m === 'DELETE') { db.deleteProject(org.id, p.id); return out(200, { ok: true }); } }
      if (seg[2] === 'plan' && m === 'PUT') { const b = await json(req); if (!Array.isArray(b.plan?.floors)) throw new Err(400, 'Ugyldig plantegning'); if (!Number.isInteger(b.rev)) throw new Err(400, 'Mangler rev'); if (!db.savePlan(org.id, p.id, b.plan, b.rev, b.style)) return out(409, { error: 'Tegningen er endret et annet sted', rev: db.project(org.id, p.id).rev }); return out(200, { rev: b.rev + 1 }); }
      if (seg[2] === 'files') {
        if (m === 'GET' && !seg[3]) return out(200, db.files(p.id));
        if (m === 'GET') { const f = db.file(p.id, seg[3]); if (!f) throw new Err(404, 'Fant ikke filen'); res.writeHead(200, { 'content-type': f.mime, 'content-length': f.size, 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" }); return fs.createReadStream(f.path).pipe(res); }
        if (m === 'PUT' && seg[3]) { const mime = (req.headers['content-type'] || '').split(';')[0]; if (!MIME[mime]) throw new Err(415, 'Filtypen støttes ikke'); const name = seg[3].replace(/[^\wæøåÆØÅ .()-]/g, '').slice(0, 150); if (!name.trim()) throw new Err(400, 'Ugyldig filnavn'); return out(201, db.putFile(p.id, name, mime, await body(req, 80e6))); }
      }
      if (seg[2] === 'deliver' && m === 'POST') { if (!db.files(p.id).length) throw new Err(400, 'Ingen filer å levere'); db.setStatus(org.id, p.id, 'delivered'); return out(200, { status: 'delivered', webhook: await webhook(org, p) }); }
    }
    throw new Err(404, 'Finnes ikke');
  }
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'), o = req.headers.origin;
    if (o && origins.includes(o)) { res.setHeader('access-control-allow-origin', o); res.setHeader('vary', 'Origin'); res.setHeader('access-control-allow-headers', 'authorization,content-type'); res.setHeader('access-control-allow-methods', 'GET,POST,PUT,DELETE'); }
    res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'no-referrer');
    try {
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
      if (url.pathname.startsWith('/api/v1/')) return await api(req, res, url);
      const f = { '/': 'index.html', '/studio.html': 'studio.html' }[url.pathname]; if (!f || req.method !== 'GET') throw new Err(404, 'Finnes ikke');
      res.setHeader('content-security-policy', `frame-ancestors 'self' ${origins.join(' ')}`); res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); fs.createReadStream(path.join(PUB, f)).pipe(res);
    } catch (e) { if (!e.status) console.error(e); if (!res.headersSent) res.writeHead(e.status || (e instanceof URIError ? 400 : 500), { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: e.status ? e.message : 'Noe gikk galt' })); }
  });
  return { server, db };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, name, hook] = process.argv.slice(2), { server, db } = createApp();
  if (cmd === 'add-client') { if (!name || (hook && !/^https:\/\//.test(hook))) { console.error('Bruk: node server/server.js add-client "Navn" [https://portal/webhook]'); process.exit(1); } const o = db.addOrg(name, hook); console.log(`Kunde:            ${name}\nAPI-nøkkel:       ${db.addKey(o.id, 'admin')}\nWebhook-hemmelighet: ${o.secret}\nLagre disse nå. Nøkkelen vises ikke igjen.`); }
  else { const port = +process.env.PORT || 8080, host = process.env.HOST || '127.0.0.1'; server.listen(port, host, () => console.log(`Planskann på http://${host}:${port}`)); }
}
