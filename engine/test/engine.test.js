import test from 'node:test'; import assert from 'node:assert/strict';
import { importScan, bbox, area, dist, inPoly, renderPage, PRESETS, wallPaths, commonScale, calibrate, floorNames, moveEdge, edges, makeStyle, drawFloor, FIXTURES, newPlan, newRoom, rect, snapOpening, edgeDist, rot } from '../src/index.js';
import { noisyScan, TRUE } from './house.js';

for (const [noise, tol] of [[0.02, 0.03], [0.035, 0.04]]) test(`20 simulated scans with ${noise * 100} cm noise keep rooms, doors and wall lengths`, () => {
  for (let seed = 1; seed <= 20; seed++) {
    const p = importScan(noisyScan(seed, noise));
    p.floors.forEach((f, i) => {
      const T = TRUE[i];
      assert.equal(f.rooms.length, T.rooms.length);
      assert.equal(f.openings.filter(o => o.kind === 'window').length, T.windows.length, `windows seed ${seed} floor ${i}`);
      assert.equal(f.openings.filter(o => ['door', 'double'].includes(o.kind)).length, T.doors.length, `doors seed ${seed} floor ${i}`);
      for (const [name, poly] of T.rooms) {
        const r = f.rooms.find(q => q.name === name), a = bbox(r.polygon), b = bbox(poly);
        assert.equal(r.polygon.length, poly.length, `${name} corners seed ${seed}`);
        assert.ok(Math.abs(a.w - b.w) < Math.max(0.16, tol * b.w) && Math.abs(a.h - b.h) < Math.max(0.16, tol * b.h), `${name} ${a.w}x${a.h} vs ${b.w}x${b.h} seed ${seed}`);
        for (const e of edges(r.polygon)) assert.ok(Math.abs(e.u[0]) < 1e-3 || Math.abs(e.u[1]) < 1e-3, 'square walls');
      }
      for (let a = 0; a < f.rooms.length; a++) for (let b = a + 1; b < f.rooms.length; b++) for (const v of f.rooms[a].polygon) assert.ok(!inPoly(v, f.rooms[b].polygon) || edgeDist(v, f.rooms[b].polygon) < 0.01, 'no overlapping rooms');
    });
  }
});
test('wardrobes, kitchen and bathroom fixtures are recognised', () => {
  const t = importScan(noisyScan()).floors[1].fixtures.map(x => x.type);
  for (const k of ['garderobe', 'benk', 'oppvaskkum', 'platetopp', 'kjoleskap', 'toalett', 'servant', 'badekar', 'vedovn']) assert.ok(t.includes(k), k);
});
test('all names are level, inside their room and clear of fixtures', () => {
  const p = importScan(noisyScan()); const px = commonScale(p, PRESETS[1]);
  for (const f of p.floors) for (const l of drawFloor(f, PRESETS[1], { px, labelM: 30 / px }).labels) { assert.ok(!l.overlaps, l.lines.join()); assert.ok(inPoly([l.x, l.y], f.rooms.find(r => r.id === l.room).polygon)); }
});
test('pages never show areas or measurements unless a style asks for it', () => {
  const p = importScan(noisyScan());
  for (const s of PRESETS) assert.doesNotMatch(renderPage(p, 1, s), /m²| × /);
  assert.match(renderPage(p, 1, makeStyle({ showArea: true })), /m²/);
});
test('text from users cannot inject markup or scripts', () => {
  const p = importScan(noisyScan()); p.floors[0].name = '<script>x</script>'; p.floors[0].rooms[0].name = '"><img onerror=1>'; p.floors[0].rooms[0].id = '"><script>';
  const s = renderPage(p, 0, makeStyle({ logos: { topRight: 'javascript:alert(1)' }, colors: { wall: 'red;}</style>' } }));
  assert.doesNotMatch(s, /<script|<img|javascript:|red;/);
});
test('calibration scales walls but not doors', () => {
  const p = importScan(noisyScan()), r = p.floors[1].rooms[0], w = bbox(r.polygon).w, d = p.floors[1].openings[0].w; calibrate(p, 1.05);
  assert.ok(Math.abs(bbox(r.polygon).w / w - 1.05) < 0.01); assert.equal(p.floors[1].openings[0].w, d);
});
test('moving a shared wall moves both rooms', () => {
  const p = newPlan(), f = p.floors[0]; f.rooms.push(newRoom('stue', rect(0, 0, 4, 3)), newRoom('bad', rect(4.1, 0, 2, 3)));
  moveEdge(f, f.rooms[0], 1, 0.5); assert.equal(bbox(f.rooms[0].polygon).w, 4.5); assert.ok(Math.abs(bbox(f.rooms[1].polygon).w - 1.5) < 1e-9);
});
test('every fixture draws, and floor names count upwards', () => {
  for (const [k, d] of Object.entries(FIXTURES)) assert.doesNotMatch(d.draw(d.w, d.d), /NaN|undefined/, k);
  assert.deepEqual(floorNames('Kjeller', 3), ['Kjeller', '1.etasje', '2.etasje']); assert.deepEqual(floorNames('Leilighet', 1), ['Leilighet']);
});
test('a scan without floor outlines is rebuilt from its walls', () => {
  const s = noisyScan(2, 0.01); for (const f of s.floors) for (const r of f.rooms) { const p = r.polygon; r.walls = p.map((a, i) => { const b = p[(i + 1) % p.length]; return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, w: dist(a, b), angle: Math.atan2(b[1] - a[1], b[0] - a[0]) }; }); r.polygon = null; }
  const p = importScan(s); assert.equal(p.floors[1].rooms.length, 7); assert.ok(Math.abs(area(p.floors[0].rooms[0].polygon) - 20) < 0.7);
});
test('floors scanned in separate sessions are turned and stacked correctly', () => {
  const s = noisyScan(4, 0.01); s.floors[1].rooms.forEach(r => { r.session = 'b'; const T = q => { const p = rot(q, 0.7); return [p[0] + 40, p[1] - 9]; }; r.polygon = r.polygon.map(T); [...r.doors, ...r.windows, ...r.openings, ...r.objects].forEach(o => { [o.x, o.y] = T([o.x, o.y]); o.angle += 0.7; }); });
  const p = importScan(s), [a, b] = p.floors.map(f => bbox(f.rooms.filter(r => r.type !== 'terrasse').flatMap(r => r.polygon)));
  assert.ok(Math.abs(a.w - b.w) < 0.15 && Math.abs(a.x0 - b.x0) < 0.15 && Math.abs(a.y0 - b.y0) < 0.15, JSON.stringify([a, b])); assert.equal(p.floors[1].openings.length, 13); assert.ok(p.warnings.some(w => w.includes('hver for seg')));
});
