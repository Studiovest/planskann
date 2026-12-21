// SQLite storage. Every query is scoped to one organisation, so clients never see each other's work.
import { DatabaseSync } from 'node:sqlite'; import crypto from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path';
export const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const id = () => crypto.randomUUID(), now = () => new Date().toISOString(), DAY = 864e5;
const LIST = 'id,ref,address,postcode,city,unit,first_floor,style,status,rev,scan_at,scan_new,warnings,created,updated,plan IS NOT NULL AS has_plan';
export class Store {
  constructor(dir) {
    this.dir = dir; fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    this.db = new DatabaseSync(path.join(dir, 'planskann.db'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS orgs(id TEXT PRIMARY KEY, name TEXT NOT NULL, webhook TEXT, secret TEXT NOT NULL, created TEXT);
      CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES orgs(id), email TEXT NOT NULL UNIQUE, name TEXT, pass TEXT NOT NULL, created TEXT);
      CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER);
      CREATE TABLE IF NOT EXISTS invites(hash TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES orgs(id), email TEXT, expires INTEGER);
      CREATE TABLE IF NOT EXISTS keys(hash TEXT PRIMARY KEY, id TEXT UNIQUE, org TEXT NOT NULL REFERENCES orgs(id), label TEXT, kind TEXT, created TEXT, used TEXT);
      CREATE TABLE IF NOT EXISTS codes(hash TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES orgs(id), expires INTEGER);
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES orgs(id), ref TEXT, address TEXT, postcode TEXT, city TEXT, unit TEXT, first_floor TEXT, style TEXT, status TEXT, plan TEXT, rev INTEGER DEFAULT 0, scan TEXT, scan_at TEXT, scan_new INTEGER DEFAULT 0, edited INTEGER DEFAULT 0, warnings INTEGER DEFAULT 0, delivered TEXT, created TEXT, updated TEXT, UNIQUE(org, ref));
      CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, kind TEXT NOT NULL, name TEXT, mime TEXT, size INTEGER, created TEXT, UNIQUE(project, kind, name));
      CREATE TABLE IF NOT EXISTS styles(org TEXT, id TEXT, data TEXT, updated TEXT, PRIMARY KEY(org, id));`);
  }
  q(sql, ...a) { return this.db.prepare(sql).all(...a); }
  run(sql, ...a) { return this.db.prepare(sql).run(...a); }
  // clients and users
  org(o) { return this.q('SELECT * FROM orgs WHERE id=?', o)[0]; }
  addOrg(name, webhook = null) { const o = { id: id(), name, webhook, secret: crypto.randomBytes(24).toString('hex') }; this.run('INSERT INTO orgs VALUES(?,?,?,?,?)', o.id, name, webhook, o.secret, now()); return o; }
  setOrg(o, { name, webhook }) { if (name) this.run('UPDATE orgs SET name=? WHERE id=?', name, o); if (webhook !== undefined) this.run('UPDATE orgs SET webhook=? WHERE id=?', webhook || null, o); }
  invite(org, email = null) { const t = crypto.randomBytes(24).toString('base64url'); this.run('INSERT INTO invites VALUES(?,?,?,?)', sha(t), org, email, Date.now() + 7 * DAY); return t; }
  peekInvite(t) { const i = this.q('SELECT i.*, o.name AS org_name FROM invites i JOIN orgs o ON o.id=i.org WHERE hash=?', sha(t))[0]; return i && i.expires > Date.now() ? i : null; }
  userByEmail(e) { return this.q('SELECT * FROM users WHERE email=?', e)[0]; }
  acceptInvite(t, { email, name, pass }) { const i = this.peekInvite(t); if (!i || !this.run('DELETE FROM invites WHERE hash=?', sha(t)).changes) return null; const u = { id: id(), org: i.org }; this.run('INSERT INTO users VALUES(?,?,?,?,?,?)', u.id, i.org, email, name, pass, now()); return u; }
  users(org) { return this.q('SELECT id,email,name,created FROM users WHERE org=? ORDER BY created', org); }
  removeUser(org, uid) { return this.run('DELETE FROM users WHERE org=? AND id=?', org, uid).changes === 1; }
  addSession(user) { const t = crypto.randomBytes(32).toString('base64url'); this.run('DELETE FROM sessions WHERE expires<?', Date.now()); this.run('INSERT INTO sessions VALUES(?,?,?)', sha(t), user, Date.now() + 30 * DAY); return t; }
  session(t) { return this.q('SELECT u.id,u.org,u.email,u.name FROM sessions s JOIN users u ON u.id=s.user WHERE s.hash=? AND s.expires>?', sha(t), Date.now())[0]; }
  endSession(t) { this.run('DELETE FROM sessions WHERE hash=?', sha(t)); }
  addKey(org, label = 'API', kind = 'api') { const k = 'ps_' + crypto.randomBytes(24).toString('base64url'); this.run('INSERT INTO keys VALUES(?,?,?,?,?,?,?)', sha(k), id(), org, label, kind, now(), null); return k; }
  keys(org) { return this.q('SELECT id,label,kind,created,used FROM keys WHERE org=? ORDER BY created DESC', org); }
  removeKey(org, kid) { this.run('DELETE FROM keys WHERE org=? AND id=?', org, kid); }
  orgByKey(k) { const r = this.q('SELECT o.* FROM keys k JOIN orgs o ON o.id=k.org WHERE k.hash=?', sha(k))[0]; if (r) this.run('UPDATE keys SET used=? WHERE hash=?', now(), sha(k)); return r; }
  addCode(org) { const c = Array.from(crypto.randomBytes(10), b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join(''); this.run('INSERT INTO codes VALUES(?,?,?)', sha(c), org, Date.now() + 15 * 60e3); return c; }
  useCode(c) { const r = this.q('DELETE FROM codes WHERE hash=? RETURNING *', sha(c))[0]; return r && r.expires > Date.now() ? r.org : null; }
  // projects
  project(org, pid) { return this.q('SELECT * FROM projects WHERE org=? AND id=?', org, pid)[0]; }
  projects(org, s = '') { const l = `%${s}%`; return this.q(`SELECT ${LIST} FROM projects WHERE org=? AND (IFNULL(address,'') LIKE ? OR IFNULL(city,'') LIKE ? OR IFNULL(ref,'') LIKE ?) ORDER BY updated DESC LIMIT 1000`, org, l, l, l); }
  saveProject(org, b) {
    const old = b.id ? this.project(org, b.id) : b.ref ? this.q('SELECT * FROM projects WHERE org=? AND ref=?', org, b.ref)[0] : null;
    const f = k => (b[k] === undefined ? old?.[k] ?? null : b[k] === null ? null : String(b[k]).slice(0, 300));
    if (old) { this.run('UPDATE projects SET ref=?,address=?,postcode=?,city=?,unit=?,first_floor=?,style=?,updated=? WHERE id=?', f('ref'), f('address'), f('postcode'), f('city'), f('unit'), f('first_floor'), f('style'), now(), old.id); return this.project(org, old.id); }
    const pid = id(); this.run('INSERT INTO projects(id,org,ref,address,postcode,city,unit,first_floor,style,status,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', pid, org, f('ref'), f('address'), f('postcode'), f('city'), f('unit'), f('first_floor') || '1.etasje', f('style'), 'new', now(), now()); return this.project(org, pid);
  }
  /** Saves an edited plan only if the caller had the newest version. */
  savePlan(org, pid, plan, rev, style) { return this.run('UPDATE projects SET plan=?, rev=rev+1, edited=1, warnings=?, style=COALESCE(?,style), status=?, updated=? WHERE org=? AND id=? AND rev=?', JSON.stringify(plan), plan.warnings?.length || 0, style ?? null, 'draft', now(), org, pid, rev).changes === 1; }
  /** A new scan becomes the drawing right away, unless someone has already edited one. */
  saveScan(org, p, scan, plan) {
    this.run('UPDATE projects SET scan=?, scan_at=?, updated=? WHERE id=?', JSON.stringify(scan), now(), now(), p.id);
    if (p.edited) this.run('UPDATE projects SET scan_new=1 WHERE id=?', p.id); else this.usePlan(p.id, plan);
  }
  usePlan(pid, plan) { this.run('UPDATE projects SET plan=?, rev=rev+1, edited=0, scan_new=0, warnings=?, status=?, updated=? WHERE id=?', JSON.stringify(plan), plan.warnings?.length || 0, 'scanned', now(), pid); }
  setDelivered(org, pid) { this.run('UPDATE projects SET status=?, delivered=?, updated=? WHERE org=? AND id=?', 'delivered', now(), now(), org, pid); }
  files(pid, kind) { return this.q(`SELECT id,kind,name,mime,size,created FROM files WHERE project=? ${kind ? 'AND kind=?' : ''} ORDER BY name`, ...[pid, kind].filter(Boolean)); }
  putFile(pid, kind, name, mime, buf) { const fid = id(), old = this.q('SELECT id FROM files WHERE project=? AND kind=? AND name=?', pid, kind, name)[0]; fs.writeFileSync(path.join(this.dir, 'files', fid), buf); this.run('INSERT INTO files VALUES(?,?,?,?,?,?,?) ON CONFLICT(project,kind,name) DO UPDATE SET id=excluded.id,mime=excluded.mime,size=excluded.size,created=excluded.created', fid, pid, kind, name, mime, buf.length, now()); if (old) this.unlink(old.id); return { id: fid, name, mime, size: buf.length }; }
  unlink(fid) { fs.rmSync(path.join(this.dir, 'files', fid), { force: true }); }
  file(pid, fid) { const f = this.q('SELECT * FROM files WHERE project=? AND id=?', pid, fid)[0]; return f && { ...f, path: path.join(this.dir, 'files', f.id) }; }
  clearFiles(pid, kind) { for (const f of this.files(pid, kind)) { this.run('DELETE FROM files WHERE id=?', f.id); this.unlink(f.id); } }
  deleteProject(org, pid) { const p = this.project(org, pid); if (!p) return false; for (const f of this.files(pid)) this.unlink(f.id); this.run('DELETE FROM projects WHERE id=?', pid); return true; }
  /** Scan photos show people's homes, so they are removed a while after delivery. */
  expirePhotos(days) { for (const p of this.q('SELECT id FROM projects WHERE delivered<?', new Date(Date.now() - days * DAY).toISOString())) this.clearFiles(p.id, 'photo'); }
  styles(org) { return this.q('SELECT data FROM styles WHERE org=? ORDER BY updated DESC', org).map(r => JSON.parse(r.data)); }
  putStyle(org, s) { this.run('INSERT INTO styles VALUES(?,?,?,?) ON CONFLICT(org,id) DO UPDATE SET data=excluded.data,updated=excluded.updated', org, String(s.id).slice(0, 80), JSON.stringify(s), now()); }
  deleteStyle(org, sid) { this.run('DELETE FROM styles WHERE org=? AND id=?', org, sid); }
}
