// API and web app. No dependencies beyond Node 22.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import dns from 'node:dns/promises'; import net from 'node:net'; import { promisify } from 'node:util'; import { fileURLToPath } from 'node:url';
import { Store } from './store.js'; import { importScan, renderPage, makeStyle, PRESETS } from './engine.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)), scrypt = promisify(crypto.scrypt), H15 = 15 * 60e3;
const MIME = ['image/jpeg', 'application/pdf', 'image/svg+xml', 'application/json'];
class Err extends Error { constructor(s, m) { super(m); this.status = s; } }
const hash = async p => { const s = crypto.randomBytes(16); return `${s.toString('hex')}:${(await scrypt(p, s, 64)).toString('hex')}`; };
const NONE = `${'0'.repeat(32)}:${'0'.repeat(128)}`;
const matches = async (p, h) => { const [s, k] = h.split(':'); return crypto.timingSafeEqual(await scrypt(p, Buffer.from(s, 'hex'), 64), Buffer.from(k, 'hex')); };
const isPrivate = a => net.isIPv6(a) ? /^(::1?$|f[cd]|fe80|::ffff:)/i.test(a) : /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(a);
/** Webhooks may only go to public addresses, never into the server's own network. */
async function publicPost(url, o) { const list = await dns.lookup(new URL(url).hostname.replace(/^\[|\]$/g, ''), { all: true }); if (!list.length || list.some(x => isPrivate(x.address))) throw new Error('private address'); return fetch(url, o); }

export function createApp({ dir = process.env.PLANSKANN_DATA || path.join(here, 'data'), origins = (process.env.PLANSKANN_ORIGINS || '').split(',').filter(Boolean), hook = publicPost, publicURL = (process.env.PLANSKANN_URL || '').replace(/\/$/, ''), photoDays = +process.env.PLANSKANN_PHOTO_DAYS || 30 } = {}) {
  const db = new Store(dir), tries = new Map(); db.expirePhotos(photoDays); const timer = setInterval(() => db.expirePhotos(photoDays), 6 * 36e5); timer.unref();
  const body = (req, max) => new Promise((ok, no) => { const c = []; let n = 0; req.on('data', d => { n += d.length; if (n > max) { no(new Err(413, 'For stor fil')); req.destroy(); } else c.push(d); }); req.on('end', () => ok(Buffer.concat(c))); req.on('error', no); });
  const json = async (req, max = 12e6) => { try { const v = JSON.parse(await body(req, max)); if (!v || typeof v !== 'object') throw 0; return v; } catch (e) { if (e instanceof Err) throw e; throw new Err(400, 'Ugyldig JSON'); } };
  const limit = (key, max) => { const t = Date.now(); let e = tries.get(key); if (!e || e.t < t - H15) { if (tries.size > 20000) tries.clear(); tries.set(key, e = { t, n: 0 }); } if (++e.n > max) throw new Err(429, 'For mange forsøk. Vent et kvarter.'); };
  const view = p => { const { org, plan, scan, edited, ...r } = p; return { ...r, plan: plan ? JSON.parse(plan) : null }; };
  const cookie = req => (req.headers.cookie || '').match(/(?:^|;\s*)ps=([\w-]+)/)?.[1];
  const setCookie = (req, res, t) => res.setHeader('set-cookie', `ps=${t}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${t ? 30 * 86400 : 0}${publicURL.startsWith('https') || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`);
  const convert = scan => { try { const p = importScan(structuredClone(scan)); if (!p.floors.some(f => f.rooms.length)) throw new Error('no rooms'); return p; } catch (e) { console.error('scan', e); throw new Err(422, 'Skannen kunne ikke leses'); } };
  const styleOf = (org, sid) => makeStyle(db.styles(org).find(s => s.id === sid) || PRESETS.find(s => s.id === sid) || PRESETS[0]);

  async function webhook(org, p) {
    if (!org.webhook) return { sent: false };
    const data = JSON.stringify({ event: 'floorplan.delivered', project: { id: p.id, ref: p.ref, address: p.address, style: p.style, rev: p.rev }, files: db.files(p.id, 'export').map(f => ({ ...f, url: `${publicURL}/api/v1/projects/${p.id}/files/${f.id}` })) });
    try { const r = await hook(org.webhook, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000), headers: { 'content-type': 'application/json', 'x-planskann-signature': 'sha256=' + crypto.createHmac('sha256', org.secret).update(data).digest('hex') }, body: data }); return { sent: r.ok, status: r.status, ...(r.ok ? {} : { error: `Portalen svarte ${r.status}` }) }; } catch { return { sent: false, error: 'Portalen svarte ikke' }; }
  }
  async function api(req, res, url) {
    const seg = url.pathname.split('/').slice(3).map(decodeURIComponent), m = req.method, ip = req.socket.remoteAddress;
    const out = (s, d) => { res.writeHead(s, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(d)); }, ok = () => out(200, { ok: true });
    if (seg[0] === 'pair' && m === 'POST') { limit('pair' + ip, 30); const b = await json(req, 2000), o = db.useCode(String(b.code || '').toUpperCase()); if (!o) throw new Err(403, 'Koden er ugyldig eller utløpt'); return out(200, { key: db.addKey(o, String(b.device || 'iPhone').slice(0, 80), 'phone'), organisation: db.org(o).name }); }
    if (seg[0] === 'login' && m === 'POST') { const b = await json(req, 4000), e = String(b.email || '').trim().toLowerCase(); limit('login' + ip, 60); limit('login' + e, 10); const u = db.userByEmail(e), good = await matches(String(b.password || ''), u?.pass || NONE); if (!u || !good) throw new Err(401, 'Feil e-post eller passord'); setCookie(req, res, db.addSession(u.id)); return ok(); }
    if (seg[0] === 'invite' && seg[1] && m === 'GET') { limit('inv' + ip, 60); const i = db.peekInvite(seg[1]); if (!i) throw new Err(404, 'Invitasjonen er brukt eller utløpt'); return out(200, { organisation: i.org_name, email: i.email }); }
    if (seg[0] === 'invite' && seg[1] && m === 'POST') {
      limit('inv' + ip, 60); const b = await json(req, 4000), i = db.peekInvite(seg[1]); if (!i) throw new Err(404, 'Invitasjonen er brukt eller utløpt');
      const email = (i.email || String(b.email || '')).trim().toLowerCase(); if (!/^\S+@\S+\.\S+$/.test(email)) throw new Err(400, 'Skriv en gyldig e-postadresse'); if (String(b.password || '').length < 10) throw new Err(400, 'Passordet må ha minst 10 tegn'); if (db.userByEmail(email)) throw new Err(409, 'Denne e-postadressen har allerede en bruker');
      const u = db.acceptInvite(seg[1], { email, name: String(b.name || '').slice(0, 100), pass: await hash(String(b.password)) }); if (!u) throw new Err(404, 'Invitasjonen er brukt eller utløpt'); setCookie(req, res, db.addSession(u.id)); return ok();
    }
    // Phones and other systems use a key. People use a session cookie, which also needs a custom header to change anything.
    const bearer = (req.headers.authorization || '').match(/^Bearer (.+)/)?.[1], tok = cookie(req), user = !bearer && tok ? db.session(tok) : null, org = bearer ? db.orgByKey(bearer) : user && db.org(user.org);
    if (!org) throw new Err(401, 'Logg inn på nytt'); if (user && m !== 'GET' && !req.headers['x-planskann']) throw new Err(403, 'Avvist');
    if (seg[0] === 'logout' && user) { db.endSession(tok); setCookie(req, res, ''); return ok(); }
    if (seg[0] === 'me') return out(200, { organisation: org.name, api: 1, user: user ? { id: user.id, email: user.email, name: user.name } : null });
    if (seg[0] === 'pairing-code' && m === 'POST') return out(201, { code: db.addCode(org.id), minutes: 15 });
    if (seg[0] === 'settings') {
      if (!user) throw new Err(403, 'Bare for innloggede brukere');
      if (m === 'GET') return out(200, { name: org.name, webhook: org.webhook, secret: org.secret, users: db.users(org.id), keys: db.keys(org.id) });
      if (m === 'PUT') { const b = await json(req, 4000); if (b.webhook) { let u; try { u = new URL(b.webhook); } catch { u = {}; } if (u.protocol !== 'https:') throw new Err(400, 'Adressen må starte med https://'); } db.setOrg(org.id, { name: b.name && String(b.name).slice(0, 100), webhook: b.webhook }); return ok(); }
      if (seg[1] === 'keys' && m === 'POST') return out(201, { key: db.addKey(org.id, String((await json(req, 2000)).label || 'API').slice(0, 80)) }); if (seg[1] === 'keys' && m === 'DELETE') { db.removeKey(org.id, seg[2]); return ok(); }
      if (seg[1] === 'invite' && m === 'POST') { const e = String((await json(req, 2000)).email || '').trim().toLowerCase(); if (e && db.userByEmail(e)) throw new Err(409, 'Denne e-postadressen har allerede en bruker'); return out(201, { path: '/#/invitasjon/' + db.invite(org.id, e || null) }); }
      if (seg[1] === 'users' && m === 'DELETE') { if (seg[2] === user.id) throw new Err(400, 'Du kan ikke fjerne deg selv'); db.removeUser(org.id, seg[2]); return ok(); }
    }
    if (seg[0] === 'styles') {
      if (m === 'GET') return out(200, db.styles(org.id)); if (m === 'PUT') { const s = await json(req); if (!s.id || !s.name) throw new Err(400, 'Stilen mangler id eller navn'); db.putStyle(org.id, s); return ok(); }
      if (m === 'DELETE' && seg[1]) { db.deleteStyle(org.id, seg[1]); return ok(); }
    }
    if (seg[0] === 'projects') {
      if (!seg[1]) { if (m === 'GET') return out(200, db.projects(org.id, url.searchParams.get('q') || '')); if (m === 'POST') { const b = await json(req); if (!b.address && !b.id && !b.ref) throw new Err(400, 'Mangler adresse'); if (b.id && !db.project(org.id, b.id)) throw new Err(404, 'Fant ikke prosjektet'); return out(200, view(db.saveProject(org.id, b))); } throw new Err(405, 'Ikke støttet'); }
      const p = db.project(org.id, seg[1]); if (!p) throw new Err(404, 'Fant ikke prosjektet'); const fresh = () => out(200, view(db.project(org.id, p.id)));
      if (!seg[2]) { if (m === 'GET') return out(200, { ...view(p), files: db.files(p.id, 'export'), photos: db.files(p.id, 'photo') }); if (m === 'DELETE') { db.deleteProject(org.id, p.id); return ok(); } }
      if (seg[2] === 'plan' && m === 'PUT') { const b = await json(req); if (!Array.isArray(b.plan?.floors)) throw new Err(400, 'Ugyldig plantegning'); if (!Number.isInteger(b.rev)) throw new Err(400, 'Mangler rev'); if (!db.savePlan(org.id, p.id, b.plan, b.rev, b.style)) return out(409, { error: 'Tegningen er endret et annet sted', rev: db.project(org.id, p.id).rev }); return out(200, { rev: b.rev + 1 }); }
      if (seg[2] === 'scan' && m === 'PUT') { const b = await json(req, 40e6), scan = b.scan; if (!Array.isArray(scan?.floors) || !scan.floors.some(f => f?.rooms?.length)) throw new Err(400, 'Skannen har ingen rom'); db.saveScan(org.id, p, scan, convert(scan)); return fresh(); }
      if (seg[2] === 'rebuild' && m === 'POST') { if (!p.scan) throw new Err(400, 'Prosjektet har ingen skann'); db.usePlan(p.id, convert(JSON.parse(p.scan))); return fresh(); }
      if (seg[2] === 'preview.svg' && m === 'GET') { if (!p.plan) throw new Err(404, 'Ingen tegning'); const plan = JSON.parse(p.plan), i = Math.min(plan.floors.length - 1, Math.max(0, +url.searchParams.get('floor') || 0)), svg = renderPage(plan, i, { ...styleOf(org.id, p.style), logos: {} }); res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'private, max-age=300', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" }); return res.end(svg); }
      if (seg[2] === 'files' || seg[2] === 'photos') {
        const kind = seg[2] === 'photos' ? 'photo' : 'export';
        if (m === 'GET' && !seg[3]) return out(200, db.files(p.id, kind)); if (m === 'DELETE' && !seg[3]) { db.clearFiles(p.id, kind); return ok(); }
        if (m === 'GET') { const f = db.file(p.id, seg[3]); if (!f) throw new Err(404, 'Fant ikke filen'); res.writeHead(200, { 'content-type': f.mime, 'content-length': f.size, 'cache-control': 'private, max-age=86400', 'content-disposition': `${kind === 'photo' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name.replace(/\//g, '-'))}`, 'content-security-policy': "default-src 'none'; sandbox" }); return fs.createReadStream(f.path).pipe(res); }
        if (m === 'PUT' && seg[3]) { const mime = (req.headers['content-type'] || '').split(';')[0]; if (!MIME.includes(mime) || (kind === 'photo' && mime !== 'image/jpeg')) throw new Err(415, 'Filtypen støttes ikke'); const name = seg.slice(3).map(x => x.replace(/[^\wæøåÆØÅ .()-]/g, '').slice(0, 150)).join('/'); if (!name.trim()) throw new Err(400, 'Ugyldig filnavn'); return out(201, db.putFile(p.id, kind, name, mime, await body(req, kind === 'photo' ? 5e6 : 80e6))); }
      }
      if (seg[2] === 'deliver' && m === 'POST') { if (!db.files(p.id, 'export').length) throw new Err(400, 'Ingen filer å levere'); db.setDelivered(org.id, p.id); return out(200, { status: 'delivered', webhook: await webhook(org, p) }); }
    }
    throw new Err(404, 'Finnes ikke');
  }
  const server = http.createServer(async (req, res) => {
    const o = req.headers.origin;
    if (o && origins.includes(o)) { res.setHeader('access-control-allow-origin', o); res.setHeader('vary', 'Origin'); res.setHeader('access-control-allow-headers', 'authorization,content-type'); res.setHeader('access-control-allow-methods', 'GET,POST,PUT,DELETE'); }
    res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'no-referrer');
    try {
      const url = new URL(req.url, 'http://x'); if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
      if (url.pathname.startsWith('/api/v1/')) return await api(req, res, url);
      if (url.pathname !== '/' || req.method !== 'GET') throw new Err(404, 'Finnes ikke');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'content-security-policy': `frame-ancestors 'self' ${origins.join(' ')}` }); fs.createReadStream(path.join(here, 'public', 'index.html')).pipe(res);
    } catch (e) { if (!e.status && !(e instanceof URIError)) console.error(e); if (!res.headersSent) res.writeHead(e.status || (e instanceof URIError ? 400 : 500), { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: e.status ? e.message : 'Noe gikk galt' })); }
  });
  server.on('close', () => clearInterval(timer));
  return { server, db, publicURL };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, name, email] = process.argv.slice(2), { server, db, publicURL } = createApp(), port = +process.env.PORT || 8080, host = process.env.HOST || '127.0.0.1';
  if (cmd === 'add-client') { if (!name) { console.error('Bruk: node server/server.js add-client "Navn" [e-post]'); process.exit(1); } const o = db.addOrg(name); console.log(`Åpne lenken for å lage den første brukeren (gyldig i 7 dager):\n${publicURL || `http://${host}:${port}`}/#/invitasjon/${db.invite(o.id, email?.toLowerCase() || null)}`); process.exit(0); }
  server.listen(port, host, () => console.log(`Planskann på http://${host}:${port}`));
}
