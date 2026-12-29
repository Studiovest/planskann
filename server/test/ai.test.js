// Claude's checks, run for real against the PHP server, with a stand-in for Claude's API.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http'; import { spawn } from 'node:child_process';
import { noisyScan } from '../../engine/test/house.js'; import { importScan } from '../../engine/src/index.js';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psai-')), port = 19000 + (process.pid % 900), SETUP = 'test-setup-key-1234567890', B = `http://127.0.0.1:${port}/api/v1/`;
// The stand-in answers like Claude does: a bathroom gets a shower in corner A-B, the review lists one thing to check.
const calls = []; let busy = 0;
const claude = http.createServer((q, r) => { let b = ''; q.on('data', d => { b += d; }); q.on('end', () => {
  const j = JSON.parse(b); calls.push({ key: q.headers['x-api-key'], body: j });
  if (busy > 0) { busy--; r.writeHead(529); r.end(JSON.stringify({ error: { message: 'Overloaded' } })); return; }
  const text = j.messages[0].content.filter(c => c.type === 'text').map(c => c.text).join('\n'), images = j.messages[0].content.filter(c => c.type === 'image').length;
  const input = j.tool_choice.name === 'record_room'
    ? { room_type: /"Bad"/.test(text) ? 'bad' : /"Bod"/.test(text) ? 'teknisk' : (text.match(/type now: (\w+)/) || [])[1], add: /"Bad"/.test(text) ? [{ type: 'dusj', corner: 'A-B', confidence: 0.92, photo: 1 }, { type: 'varmepumpe', wall: 'B', confidence: 0.3, photo: 2 }] : [], change: [], notes: /"Kjøkken"/.test(text) ? ['Vinduet over benken mangler.'] : [] }
    : { issues: [{ severity: 'sjekk', text: 'Sjekk trappen mellom etasjene.' }], summary: 'Tegningen ser riktig ut.' };
  r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify({ content: [{ type: 'tool_use', name: j.tool_choice.name, input }], usage: { input_tokens: 1000 + images * 900, output_tokens: 200 } }));
}); });
await new Promise(ok => claude.listen(0, '127.0.0.1', ok));
const env = { ...process.env, PLANSKANN_DATA_DIR: dir, PLANSKANN_SETUP_KEY: SETUP, PHP_CLI_SERVER_WORKERS: '4', PLANSKANN_ANTHROPIC_URL: `http://127.0.0.1:${claude.address().port}`, PLANSKANN_AI_BACKOFF: '0', PLANSKANN_AI_SECONDS: '20', ...(process.env.PLANSKANN_DB_NAME ? {} : { PLANSKANN_DB_DRIVER: 'sqlite' }) };
const php = spawn('php', ['-d', 'error_reporting=E_ALL', '-S', `127.0.0.1:${port}`, '-t', 'server', 'server/dev.php'], { env, detached: true }); let log = ''; php.stderr.on('data', d => { log += d; });
test.after(() => { claude.close(); try { process.kill(-php.pid); } catch { /* gone */ } assert.deepEqual(log.split('\n').filter(l => /planskann:|PHP (Warning|Fatal|Deprecated|Notice)/.test(l)), []); });
for (let i = 0; i < 60; i++) { try { await fetch(B + 'health'); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
const call = async (k, m, p, b, h = {}) => { const r = await fetch(B + p, { method: m, headers: { ...(k && (k.startsWith('ps=') ? { cookie: k, 'x-planskann': '1' } : { authorization: 'Bearer ' + k })), ...h }, body: b === undefined ? undefined : Buffer.isBuffer(b) ? b : JSON.stringify(b) }); return { s: r.status, d: await r.json().catch(() => null), h: r.headers }; };
const join = async (inv, email) => { const r = await call('', 'POST', 'invite/' + inv, { name: 'Test', email, password: 'a-long-password' }); assert.equal(r.s, 200, JSON.stringify(r.d)); return r.h.get('set-cookie').split(';')[0]; }, tok = p => p.split('/').pop();
const KEY = 'sk-ant-api03-' + 'x'.repeat(40);
let admin, A;
/** What the phone does after scanning: address, scan with photo positions, photos, then the drawing. */
async function scanned(seed = 3) {
  const p = (await call(A, 'POST', 'projects', { address: `Testveien ${seed}` })).d, scan = noisyScan(seed);
  assert.equal((await call(A, 'PUT', `projects/${p.id}/scan`, { scan })).d.status, 'scanned');
  for (const f of scan.floors) for (const r of f.rooms) for (const ph of r.photos) assert.equal((await call(A, 'PUT', `projects/${p.id}/photos/${encodeURIComponent(r.id)}/${ph.name}`, Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { 'content-type': 'image/jpeg' })).s, 201);
  const g = (await call(A, 'GET', `projects/${p.id}?scan=1`)).d;
  return (await call(A, 'PUT', `projects/${p.id}/drawing`, { plan: importScan(g.scan), scan_at: g.scan_at })).d;
}
const finish = async id => { let r; for (let i = 0; i < 40; i++) { r = (await call(A, 'POST', `projects/${id}/ai`)).d; if (!['rooms', 'review'].includes(r.ai_state)) return r; } return r; };

test('setup, and the key is checked, stored encrypted and never shown again', async () => {
  const s = await call('', 'POST', 'setup', { key: SETUP, name: 'Studio' }); admin = await join(tok(s.d.path), 'a@example.no'); A = (await call(admin, 'POST', 'settings/keys', { label: 't' })).d.key;
  assert.equal((await call(admin, 'PUT', 'settings', { ai_on: true })).s, 400, 'cannot turn on without a key');
  assert.equal((await call(admin, 'PUT', 'settings/ai-key', { key: 'hello' })).s, 400);
  assert.equal((await call(admin, 'PUT', 'settings/ai-key', { key: KEY })).s, 200);
  const st = (await call(admin, 'GET', 'settings')).d; assert.equal(st.ai.on, true); assert.equal(st.ai.key, '…xxxx'); assert.ok(!JSON.stringify(st).includes(KEY.slice(0, 20)));
  if (!process.env.PLANSKANN_DB_NAME) assert.ok(!fs.readFileSync(path.join(dir, 'planskann.sqlite')).includes(KEY.slice(10, 40)), 'the key is not readable in the database file');
  assert.equal((await call(A, 'GET', 'me')).d.ai, true);
});
test('a scan goes through both checks: shower added in the right corner, notes, review and cost', async () => {
  calls.length = 0; const p = await scanned(); assert.equal(p.status, 'processing'); assert.equal(p.ai_state, 'rooms'); assert.ok(p.ai.total >= 10);
  const r = await finish(p.id); assert.equal(r.ai_state, 'done'); assert.equal(r.status, 'review');
  const g = (await call(A, 'GET', `projects/${p.id}`)).d, notes = g.ai.notes.map(n => n.text).join('\n');
  assert.equal(calls.length, p.ai.total + 1, 'one call per room with photos, and one review'); assert.ok(calls.every(c => c.key === KEY));
  assert.ok(calls[0].body.messages[0].content.some(c => c.type === 'image'), 'photos are sent'); assert.match(calls[0].body.messages[0].content[1].text, /facing wall [A-Z]/);
  const showers = g.plan.floors.flatMap(f => f.fixtures).filter(x => x.type === 'dusj'); assert.equal(showers.length, 1); assert.equal(showers[0].ai, 1);
  // The shower must sit inside the bathroom, against two walls.
  const bath = g.plan.floors.flatMap(f => f.rooms).find(x => x.name === 'Bad'), xs = bath.polygon.map(q => q[0]), ys = bath.polygon.map(q => q[1]), s = showers[0];
  assert.ok(s.x > Math.min(...xs) && s.x < Math.max(...xs) && s.y > Math.min(...ys) && s.y < Math.max(...ys), 'inside the room');
  const gaps = [s.x - Math.min(...xs), Math.max(...xs) - s.x, s.y - Math.min(...ys), Math.max(...ys) - s.y].map(v => Math.abs(v - 0.45)).filter(v => v < 0.02); assert.equal(gaps.length, 2, 'in a corner');
  const ab = bath.polygon[1]; assert.ok(Math.abs(Math.hypot(s.x - ab[0], s.y - ab[1]) - Math.hypot(0.45, 0.45)) < 0.03, 'in the corner between wall A and wall B');
  assert.match(notes, /Dusj, firkantet lagt til i hjørnet A-B/); assert.match(notes, /Mulig varmepumpe/, 'unsure items are notes, not drawn'); assert.match(notes, /Vinduet over benken mangler/); assert.match(notes, /Romtype endret fra Bod til Teknisk rom/);
  assert.equal(g.plan.floors.flatMap(f => f.rooms).find(x => x.type === 'teknisk').name, 'Teknisk rom', 'an automatic name follows the new type');
  assert.equal(g.ai.issues[0].text, 'Sjekk trappen mellom etasjene.'); assert.equal(g.ai.summary, 'Tegningen ser riktig ut.'); assert.ok(g.ai.usage.usd > 0); assert.ok(g.rev > p.rev);
  const st = (await call(admin, 'GET', 'settings')).d; assert.equal(st.ai.month.projects, 1); assert.ok(st.ai.month.usd > 0);
});
test('an edit stops Claude, and Claude never touches an edited drawing', async () => {
  const p = await scanned(4), g = (await call(A, 'GET', `projects/${p.id}`)).d;
  assert.equal((await call(admin, 'PUT', `projects/${p.id}/plan`, { plan: g.plan, rev: g.rev })).s, 200);
  const r = (await call(A, 'POST', `projects/${p.id}/ai`)).d; assert.equal(r.ai_state, 'stopped'); assert.equal(r.status, 'draft');
  assert.equal((await call(A, 'POST', `projects/${p.id}/ai`, { action: 'restart' })).s, 409);
});
test('Claude being busy is retried, and a dead key stops the checks with a clear message', async () => {
  busy = 2; const p = await scanned(5); let r = await finish(p.id); assert.equal(r.ai_state, 'done', JSON.stringify(r));
  const q = await scanned(6); claude.removeAllListeners('request'); claude.on('request', (_, res) => { res.writeHead(401); res.end('{"error":{"message":"invalid x-api-key"}}'); });
  r = await finish(q.id); assert.equal(r.ai_state, 'failed'); assert.equal(r.status, 'review', 'the drawing still reaches the person who checks it'); assert.match(r.error, /avviste nøkkelen/);
});
test('the scheduled call needs its own key', async () => { assert.equal((await call('', 'GET', 'tick?key=wrong')).s, 403); const t = (await call(admin, 'GET', 'settings')).d.tick; assert.equal((await fetch(t.replace(/^https?:\/\/[^/]+/, `http://127.0.0.1:${port}`))).status, 200); });
test('with Claude off, drawings go straight to review', async () => { await call(admin, 'PUT', 'settings', { ai_on: false }); const p = await scanned(7); assert.equal(p.status, 'review'); assert.equal(p.ai_state, ''); });
test('order formats, share link for the end customer, and roles', async () => {
  await call(admin, 'PUT', 'settings', { formats: ['jpg', 'pdf', 'exe'] }); const p = (await call(A, 'POST', 'projects', { address: 'Formatveien 1' })).d; assert.deepEqual(p.formats, ['jpg', 'pdf']);
  assert.deepEqual((await call(A, 'POST', 'projects', { id: p.id, formats: ['svg'] })).d.formats, ['svg']); assert.match(p.scan_link, /^planskann:\/\/scan\?host=127\.0\.0\.1%3A\d+&project=/);
  await call(A, 'PUT', `projects/${p.id}/files/plan.jpg`, Buffer.from([1, 2, 3]), { 'content-type': 'image/jpeg' });
  const url = (await call(A, 'POST', `projects/${p.id}/share`)).d.url, t = url.split('/').pop(); assert.equal((await call(A, 'POST', `projects/${p.id}/share`)).d.url, url, 'same link each time');
  const pub = await call('', 'GET', 'share/' + t); assert.equal(pub.s, 200); assert.equal(pub.d.files.length, 1); assert.equal(pub.d.address, 'Formatveien 1'); assert.ok(!('plan' in pub.d));
  assert.equal((await fetch(`${B}share/${t}/files/${pub.d.files[0].id}`)).status, 200); assert.equal((await call('', 'GET', 'share/' + t.slice(0, -1) + 'x')).s, 404);
  await call(A, 'DELETE', `projects/${p.id}/share`); assert.equal((await call('', 'GET', 'share/' + t)).s, 404);
  const inv = (await call(admin, 'POST', 'settings/invite', { email: 'm@example.no', role: 'member' })).d, mem = await join(tok(inv.path), 'x@example.no');
  assert.equal((await call(mem, 'GET', 'me')).d.user.role, 'member'); assert.equal((await call(mem, 'GET', 'settings')).s, 403); assert.equal((await call(mem, 'PUT', 'settings/ai-key', { key: KEY })).s, 403); assert.equal((await call(mem, 'GET', 'projects')).s, 200);
});
