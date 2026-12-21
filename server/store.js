// SQLite storage. Every query is scoped to one organisation, so clients never see each other's work.
import { DatabaseSync } from 'node:sqlite'; import crypto from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path';
export const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const id = () => crypto.randomUUID(), now = () => new Date().toISOString();
export class Store {
  constructor(dir) {
    this.dir = dir; fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    this.db = new DatabaseSync(path.join(dir, 'planskann.db'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS orgs(id TEXT PRIMARY KEY, name TEXT NOT NULL, webhook TEXT, secret TEXT NOT NULL, created TEXT);
      CREATE TABLE IF NOT EXISTS keys(hash TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES orgs(id), label TEXT, created TEXT);
      CREATE TABLE IF NOT EXISTS codes(hash TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES orgs(id), expires INTEGER);
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES orgs(id), ref TEXT, address TEXT, postcode TEXT, city TEXT, unit TEXT, first_floor TEXT, style TEXT, status TEXT, plan TEXT, rev INTEGER DEFAULT 0, created TEXT, updated TEXT, UNIQUE(org, ref));
      CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name TEXT, mime TEXT, size INTEGER, created TEXT, UNIQUE(project, name));
      CREATE TABLE IF NOT EXISTS styles(org TEXT, id TEXT, data TEXT, updated TEXT, PRIMARY KEY(org, id));`);
  }
  q(sql, ...a) { return this.db.prepare(sql).all(...a); }
  run(sql, ...a) { return this.db.prepare(sql).run(...a); }
  addOrg(name, webhook = null) { const o = { id: id(), name, webhook, secret: crypto.randomBytes(24).toString('hex') }; this.run('INSERT INTO orgs VALUES(?,?,?,?,?)', o.id, name, webhook, o.secret, now()); return o; }
  addKey(org, label) { const k = 'ps_' + crypto.randomBytes(24).toString('base64url'); this.run('INSERT INTO keys VALUES(?,?,?,?)', sha(k), org, label, now()); return k; }
  orgByKey(k) { return this.q('SELECT o.* FROM keys k JOIN orgs o ON o.id=k.org WHERE k.hash=?', sha(k))[0]; }
  addCode(org) { const c = Array.from(crypto.randomBytes(10), b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join(''); this.run('INSERT INTO codes VALUES(?,?,?)', sha(c), org, Date.now() + 15 * 60e3); return c; }
  useCode(c) { const r = this.q('DELETE FROM codes WHERE hash=? RETURNING *', sha(c))[0]; return r && r.expires > Date.now() ? r.org : null; }
  project(org, pid) { return this.q('SELECT * FROM projects WHERE org=? AND id=?', org, pid)[0]; }
  projects(org, s = '') { return this.q(`SELECT id,ref,address,postcode,city,unit,first_floor,style,status,rev,created,updated,plan IS NOT NULL AS has_plan FROM projects WHERE org=? AND (address LIKE ? OR city LIKE ? OR IFNULL(ref,'') LIKE ?) ORDER BY updated DESC LIMIT 500`, org, `%${s}%`, `%${s}%`, `%${s}%`); }
  saveProject(org, b) {
    const old = b.id ? this.project(org, b.id) : b.ref ? this.q('SELECT * FROM projects WHERE org=? AND ref=?', org, b.ref)[0] : null;
    const f = k => (b[k] === undefined ? old?.[k] ?? null : b[k] === null ? null : String(b[k]).slice(0, 300));
    if (old) { this.run('UPDATE projects SET ref=?,address=?,postcode=?,city=?,unit=?,first_floor=?,style=?,updated=? WHERE id=?', f('ref'), f('address'), f('postcode'), f('city'), f('unit'), f('first_floor'), f('style'), now(), old.id); return this.project(org, old.id); }
    const pid = id(); this.run('INSERT INTO projects(id,org,ref,address,postcode,city,unit,first_floor,style,status,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', pid, org, f('ref'), f('address'), f('postcode'), f('city'), f('unit'), f('first_floor') || '1.etasje', f('style'), 'new', now(), now()); return this.project(org, pid);
  }
  /** Saves a plan only if the caller edited the newest version. */
  savePlan(org, pid, plan, rev, style) { return this.run('UPDATE projects SET plan=?, rev=rev+1, style=COALESCE(?,style), status=CASE status WHEN ? THEN ? ELSE status END, updated=? WHERE org=? AND id=? AND rev=?', JSON.stringify(plan), style ?? null, 'new', 'draft', now(), org, pid, rev).changes === 1; }
  setStatus(org, pid, s) { this.run('UPDATE projects SET status=?, updated=? WHERE org=? AND id=?', s, now(), org, pid); }
  files(pid) { return this.q('SELECT id,name,mime,size,created FROM files WHERE project=? ORDER BY name', pid); }
  putFile(pid, name, mime, buf) { const fid = id(), old = this.q('SELECT id FROM files WHERE project=? AND name=?', pid, name)[0]; fs.writeFileSync(path.join(this.dir, 'files', fid), buf); this.run('INSERT INTO files VALUES(?,?,?,?,?,?) ON CONFLICT(project,name) DO UPDATE SET id=excluded.id,mime=excluded.mime,size=excluded.size,created=excluded.created', fid, pid, name, mime, buf.length, now()); if (old) fs.rmSync(path.join(this.dir, 'files', old.id), { force: true }); return { id: fid, name, mime, size: buf.length }; }
  file(pid, fid) { const f = this.q('SELECT * FROM files WHERE project=? AND id=?', pid, fid)[0]; return f && { ...f, path: path.join(this.dir, 'files', f.id) }; }
  deleteProject(org, pid) { const p = this.project(org, pid); if (!p) return false; for (const f of this.files(pid)) fs.rmSync(path.join(this.dir, 'files', f.id), { force: true }); this.run('DELETE FROM projects WHERE id=?', pid); return true; }
  styles(org) { return this.q('SELECT data FROM styles WHERE org=? ORDER BY updated DESC', org).map(r => JSON.parse(r.data)); }
  putStyle(org, s) { this.run('INSERT INTO styles VALUES(?,?,?,?) ON CONFLICT(org,id) DO UPDATE SET data=excluded.data,updated=excluded.updated', org, String(s.id).slice(0, 80), JSON.stringify(s), now()); }
  deleteStyle(org, sid) { this.run('DELETE FROM styles WHERE org=? AND id=?', org, sid); }
}
