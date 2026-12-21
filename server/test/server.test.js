import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto'; import { createApp } from '../server.js'; import { noisyScan } from '../../engine/test/house.js';
const calls = []; const { server, db } = createApp({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'ps-')), hook: async (u, o) => { calls.push({ u, o }); return { ok: true, status: 200 }; } });
await new Promise(r => server.listen(0, r)); test.after(() => server.close()); const B = `http://127.0.0.1:${server.address().port}/api/v1/`;
const A1 = db.addOrg('A', 'https://a.example/hook'), A = db.addKey(A1.id, 't'), C = db.addKey(db.addOrg('B').id, 't');
const call = async (k, m, p, b, h = {}) => { const r = await fetch(B + p, { method: m, headers: { ...(k && (k.startsWith('ps=') ? { cookie: k, 'x-planskann': '1' } : { authorization: 'Bearer ' + k })), ...h }, body: b === undefined ? undefined : Buffer.isBuffer(b) ? b : JSON.stringify(b) }); return { s: r.status, d: await r.json().catch(() => null), h: r.headers }; };
const plan = { floors: [] }; let P;
test('rejects missing and wrong keys', async () => { assert.equal((await call('', 'GET', 'projects')).s, 401); assert.equal((await call('ps_x', 'GET', 'projects')).s, 401); });
test('invite creates one user, login works, and the wrong password does not', async () => {
  const t = db.invite(A1.id, 'a@a.no'); assert.equal((await call('', 'POST', 'invite/' + t, { password: 'short' })).s, 400); const r = await call('', 'POST', 'invite/' + t, { name: 'Ann', password: 'a-long-password', email: 'other@x.no' }); assert.equal(r.s, 200); assert.equal((await call('', 'POST', 'invite/' + t, { password: 'a-long-password' })).s, 404);
  assert.equal((await call('', 'POST', 'login', { email: 'a@a.no', password: 'wrong' })).s, 401); assert.equal((await call('', 'POST', 'login', { email: 'nobody@a.no', password: 'wrong' })).s, 401);
  const l = await call('', 'POST', 'login', { email: 'A@a.no', password: 'a-long-password' }), ck = l.h.get('set-cookie'); assert.match(ck, /HttpOnly; SameSite=Strict/); const c = ck.split(';')[0]; assert.equal((await call(c, 'GET', 'me')).d.user.email, 'a@a.no');
  assert.equal((await fetch(B + 'projects', { method: 'POST', headers: { cookie: c }, body: '{"address":"x"}' })).status, 403, 'needs the custom header');
  assert.equal((await call(c, 'PUT', 'settings', { webhook: 'http://a.no' })).s, 400); assert.equal((await call(A, 'GET', 'settings')).s, 403, 'a phone key cannot read settings');
  await call(c, 'POST', 'logout'); assert.equal((await call(c, 'GET', 'me')).s, 401);
});
test('password guessing is stopped', async () => { let last; for (let i = 0; i < 12; i++) last = await call('', 'POST', 'login', { email: 'guess@a.no', password: 'x' }); assert.equal(last.s, 429); });
test('creates projects, and the same reference is not duplicated', async () => { P = (await call(A, 'POST', 'projects', { ref: '77', address: 'Testveien 1' })).d; assert.equal((await call(A, 'POST', 'projects', { ref: '77', city: 'Stord' })).d.id, P.id); assert.equal((await call(A, 'GET', 'projects?q=test')).d.length, 1); });
test('a scan becomes a drawing with a preview', async () => {
  assert.equal((await call(A, 'PUT', `projects/${P.id}/scan`, { scan: { floors: [] } })).s, 400); assert.equal((await call(A, 'PUT', `projects/${P.id}/scan`, { scan: { floors: [{ rooms: [{ polygon: 'x' }] }] } })).s, 422);
  const r = (await call(A, 'PUT', `projects/${P.id}/scan`, { scan: noisyScan() })).d; assert.equal(r.status, 'scanned'); assert.equal(r.plan.floors.length, 2); assert.equal(r.rev, 1);
  const s = await fetch(`${B}projects/${P.id}/preview.svg?floor=1`, { headers: { authorization: 'Bearer ' + A } }); assert.match(await s.text(), /^<svg.*Kjøkken/s);
});
test('one client cannot read, change or delete the work of another', async () => { for (const [m, p, b] of [['GET', ''], ['DELETE', ''], ['PUT', '/plan', { plan, rev: 0 }], ['PUT', '/scan', { scan: noisyScan() }], ['POST', '/rebuild'], ['GET', '/preview.svg'], ['GET', '/files'], ['GET', '/photos'], ['POST', '/deliver']]) assert.equal((await call(C, m, `projects/${P.id}${p}`, b)).s, 404, m + p); assert.equal((await call(C, 'POST', 'projects', { id: P.id, address: 'x' })).s, 404); assert.equal((await call(C, 'GET', 'projects')).d.length, 0); });
test('an old copy cannot overwrite a newer plan, and a new scan never replaces edits', async () => {
  assert.equal((await call(A, 'PUT', `projects/${P.id}/plan`, { plan, rev: 1 })).d.rev, 2); const r = await call(A, 'PUT', `projects/${P.id}/plan`, { plan, rev: 1 }); assert.equal(r.s, 409); assert.equal(r.d.rev, 2);
  const s = (await call(A, 'PUT', `projects/${P.id}/scan`, { scan: noisyScan(2) })).d; assert.equal(s.plan.floors.length, 0); assert.equal(s.scan_new, 1); assert.equal(s.status, 'draft'); const n = (await call(A, 'POST', `projects/${P.id}/rebuild`)).d; assert.equal(n.plan.floors.length, 2); assert.equal(n.scan_new, 0);
});
test('files are stored, replaced and delivered with a signed webhook', async () => {
  assert.equal((await call(A, 'POST', `projects/${P.id}/deliver`)).s, 400); assert.equal((await call(A, 'PUT', `projects/${P.id}/files/a.html`, Buffer.from('x'), { 'content-type': 'text/html' })).s, 415);
  assert.equal((await call(A, 'PUT', `projects/${P.id}/photos/room1/1.jpg`, Buffer.from('x'), { 'content-type': 'image/jpeg' })).s, 201);
  for (const n of [1, 2]) assert.equal((await call(A, 'PUT', `projects/${P.id}/files/${encodeURIComponent('../Kjeller.jpg')}`, Buffer.alloc(n), { 'content-type': 'image/jpeg' })).s, 201);
  const f = (await call(A, 'GET', `projects/${P.id}/files`)).d; assert.equal(f.length, 1); assert.equal(f[0].size, 2);
  assert.equal((await call(A, 'POST', `projects/${P.id}/deliver`)).d.webhook.sent, true); assert.equal(calls[0].o.headers['x-planskann-signature'], 'sha256=' + crypto.createHmac('sha256', A1.secret).update(calls[0].o.body).digest('hex')); assert.doesNotMatch(calls[0].o.body, /room1/);
  db.expirePhotos(-1); assert.equal((await call(A, 'GET', `projects/${P.id}/photos`)).d.length, 0); assert.equal((await call(A, 'GET', `projects/${P.id}/files`)).d.length, 1);
});
test('a pairing code works once and gives a key for the right client', async () => { const { code } = (await call(A, 'POST', 'pairing-code')).d, r = await call('', 'POST', 'pair', { code }); assert.equal(r.d.organisation, 'A'); assert.equal((await call(r.d.key, 'GET', 'me')).d.organisation, 'A'); assert.equal((await call('', 'POST', 'pair', { code })).s, 403); });
test('styles belong to one client', async () => { await call(A, 'PUT', 'styles', { id: 'x', name: 'X' }); assert.equal((await call(A, 'GET', 'styles')).d.length, 1); assert.equal((await call(C, 'GET', 'styles')).d.length, 0); });
test('bad input gives a clear error', async () => { assert.equal((await call(A, 'PUT', `projects/${P.id}/plan`, { plan: 1, rev: 1 })).s, 400); assert.equal((await call(A, 'POST', 'projects', Buffer.from('{'))).s, 400); assert.equal((await call(A, 'GET', 'projects/%E0%A4%A')).s, 400); });
test('webhooks never reach the internal network', async () => { const { server: s2, db: d2 } = createApp({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'ps-')) }); await new Promise(r => s2.listen(0, r)); test.after(() => s2.close()); const o = d2.addOrg('X', 'https://localhost/x'), k = d2.addKey(o.id), p = d2.saveProject(o.id, { address: 'a' }); d2.putFile(p.id, 'export', 'a.jpg', 'image/jpeg', Buffer.from('x')); const r = await fetch(`http://127.0.0.1:${s2.address().port}/api/v1/projects/${p.id}/deliver`, { method: 'POST', headers: { authorization: 'Bearer ' + k } }); assert.equal((await r.json()).webhook.sent, false); }); 
