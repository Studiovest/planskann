// Turns a raw scan (RoomPlan surfaces and objects in world metres) into a clean, editable plan.
import { rot, dist, edges, area, bbox, inPoly, uid, normAngle, union } from './geom.js';
import { newPlan, alignRooms, snapOpening, snapFixture, defaultSwing, tidyPolygon } from './plan.js';
import { ROOM_TYPES, typeFromName, isOpenAir } from './rooms.js';

const D = Math.PI / 180;
const ends = w => [rot([-w.w / 2, 0], w.angle), rot([w.w / 2, 0], w.angle)].map(p => [p[0] + w.x, p[1] + w.y]);

/** Main wall direction of the whole home, so every floor turns by the same angle. */
export function dominantAngle(segs) {
  let best = 0, score = -1;
  const f = a => segs.reduce((s, g) => { const d = Math.abs(((((g.a - a) % (Math.PI / 2)) + Math.PI * 0.75) % (Math.PI / 2)) - Math.PI / 4); return s + g.l * Math.max(0, 1 - d / (4 * D)); }, 0);
  for (let a = -45; a < 45; a += 0.25) { const v = f(a * D); if (v > score) { score = v; best = a * D; } }
  return best;
}
/** Outline from loose walls, for scans that lack a floor polygon. */
export function chainWalls(walls) {
  const segs = walls.filter(w => w.w > 0.15).map(ends); if (segs.length < 3) return null;
  const out = [...segs.shift()];
  while (segs.length) {
    const p = out[out.length - 1]; let b = 0, bd = Infinity, flip = false;
    segs.forEach((s, i) => { const d0 = dist(p, s[0]), d1 = dist(p, s[1]); if (Math.min(d0, d1) < bd) { bd = Math.min(d0, d1); b = i; flip = d1 < d0; } });
    if (bd > 1.5) break;
    const s = segs.splice(b, 1)[0]; if (flip) s.reverse();
    out.push(...s);
  }
  return out;
}
/** Straightens an outline: walls within tol degrees of the main directions become exactly square. */
export function squareUp(poly, tol = 14) {
  let p = poly.filter((a, i) => dist(a, poly[(i + 1) % poly.length]) > 0.05);
  if (p.length < 3) return poly;
  let es = edges(p).map(e => {
    const a = Math.atan2(e.u[1], e.u[0]) / D, near = Math.abs(a - Math.round(a / 90) * 90) < tol, h = Math.abs(e.u[0]) > Math.abs(e.u[1]);
    return { k: near ? (h ? 'h' : 'v') : 'd', c: h ? (e.a[1] + e.b[1]) / 2 : (e.a[0] + e.b[0]) / 2, len: e.len, a: e.a, b: e.b };
  });
  // merge neighbouring pieces of the same wall
  for (let changed = true; changed && es.length > 3;) {
    changed = false;
    for (let i = 0; i < es.length; i++) {
      const j = (i + 1) % es.length, e = es[i], g = es[j];
      if (e.k !== 'd' && e.k === g.k && Math.abs(e.c - g.c) < 0.12) {
        es[i] = { ...e, c: (e.c * e.len + g.c * g.len) / (e.len + g.len), len: e.len + g.len, b: g.b }; es.splice(j, 1); changed = true; break;
      }
      // drop tiny steps between two pieces of the same wall
      const m = (i + 2) % es.length, q = es[m];
      if (e.k !== 'd' && e.k === q.k && e !== q && g.len < 0.1 && Math.abs(e.c - q.c) < 0.1 && es.length > 5) {
        es[i] = { ...e, c: (e.c * e.len + q.c * q.len) / (e.len + q.len), len: e.len + q.len, b: q.b };
        es = es.filter((_, x) => x !== j && x !== m); changed = true; break;
      }
    }
  }
  const line = e => (e.k === 'h' ? [0, 1, e.c] : e.k === 'v' ? [1, 0, e.c] : (() => { const A = e.b[1] - e.a[1], B = e.a[0] - e.b[0]; return [A, B, A * e.a[0] + B * e.a[1]]; })());
  const out = [];
  es.forEach((e, i) => {
    const g = es[(i + 1) % es.length];
    if (e.k !== 'd' && e.k === g.k) { // parallel walls with a jog between them
      const m = e.k === 'h' ? (e.b[0] + g.a[0]) / 2 : (e.b[1] + g.a[1]) / 2;
      out.push(e.k === 'h' ? [m, e.c] : [e.c, m], e.k === 'h' ? [m, g.c] : [g.c, m]); return;
    }
    const [a, b, c] = line(e), [d, f, h] = line(g), det = a * f - b * d;
    const q = Math.abs(det) > 1e-6 ? [(c * f - b * h) / det, (a * h - c * d) / det] : e.b;
    out.push(dist(q, e.b) < 1.2 ? q : e.b);
  });
  return tidyPolygon(out);
}

const LABELS = { livingRoom: 'stue', bedroom: 'soverom', bathroom: 'bad', kitchen: 'kjokken', diningRoom: 'spisestue' };
function guessType(r) {
  const has = c => r.objects.some(o => o.category === c);
  if (has('toilet')) return has('bathtub') || area(r.polygon) > 2.6 ? 'bad' : 'wc';
  if (has('bathtub')) return 'bad';
  if (has('stove') || has('refrigerator') || has('dishwasher') || has('oven')) return 'kjokken';
  if (has('washerDryer')) return 'vaskerom';
  if (has('bed')) return 'soverom';
  if (has('sofa') || has('television') || has('fireplace')) return 'stue';
  if (LABELS[r.label]) return LABELS[r.label];
  return area(r.polygon) < 3 ? 'bod' : 'annet';
}
function fixtureType(o, room) {
  const t = room?.type;
  switch (o.category) {
    case 'storage': return (o.elev || 0) > 1.1 ? (t === 'kjokken' ? 'overskap' : 'hylle') : t === 'kjokken' ? (o.h > 1.6 ? 'skap' : 'benk') : o.h > 1.5 ? (['soverom', 'garderobe', 'gang', 'entre'].includes(t) ? 'garderobe' : 'skap') : ['bad', 'vaskerom'].includes(t) ? 'benk' : 'hylle';
    case 'refrigerator': return 'kjoleskap'; case 'stove': return 'platetopp'; case 'oven': return 'stekeovn'; case 'dishwasher': return 'oppvaskmaskin';
    case 'sink': return t === 'kjokken' ? 'oppvaskkum' : t === 'vaskerom' ? 'utslagsvask' : o.w > 1 ? 'dobbelservant' : 'servant';
    case 'washerDryer': return 'vaskemaskin'; case 'toilet': return 'toalett'; case 'bathtub': return 'badekar'; case 'fireplace': return o.w > 0.8 ? 'peis' : 'vedovn';
    case 'stairs': return Math.min(o.w, o.d) > 1.7 ? 'trapp_u' : 'trapp';
    case 'bed': return o.w > 1.3 ? 'dobbelseng' : 'enkelseng'; case 'sofa': return o.w > 1.8 && o.d > 1.5 ? 'hjornesofa' : o.w < 1.1 ? 'lenestol' : 'sofa';
    case 'table': return o.h < 0.6 ? 'salongbord' : t === 'kontor' ? 'skrivebord' : 'spisebord'; case 'chair': return 'stol'; case 'television': return 'tvbenk';
  }
  return null;
}
const SIZE = { toalett: [0.4, 0.65], servant: [0.6, 0.45], platetopp: [0.6, 0.52], vaskemaskin: [0.6, 0.6], oppvaskmaskin: [0.6, 0.6], stekeovn: [0.6, 0.6] };

export function importScan(scan) {
  const scanned = scan.floors.filter(f => f.rooms.length), warnings = [], segsBy = {};
  for (const f of scanned) for (const r of f.rooms) {
    r.polygon = r.polygon?.length >= 3 && area(r.polygon) > 0.5 ? r.polygon : chainWalls(r.walls || []);
    if (r.polygon) edges(r.polygon).forEach(e => (segsBy[r.session || ''] ||= []).push({ a: Math.atan2(e.u[1], e.u[0]), l: e.len }));
  }
  // Each scan session has its own coordinate system, so turn and place each one by itself.
  const plan = newPlan(scanned.map(f => f.name)), move = {}, turns = {}; plan.photos = [];
  let first = null;
  for (const [ses, segs] of Object.entries(segsBy)) {
    const at = turn => scanned.map(f => f.rooms.filter(r => r.polygon && (r.session || '') === ses).map(r => ({ in: !isOpenAir(typeFromName(r.name) || ''), p: r.polygon.map(q => rot(q, turn)) })));
    const frame = own => { const all = own.flat(), inn = all.filter(r => r.in); return bbox((inn.length ? inn : all).flatMap(r => r.p)); };
    turns[ses] = -dominantAngle(segs); let own = at(turns[ses]), b = frame(own); move[ses] = [0, 0];
    if (!first) { first = { ...b, used: new Set(own.flatMap((r, i) => (r.length ? [i] : []))), shape: own.flat().filter(r => r.in).map(r => r.p) }; continue; }
    // A new session can start facing any way. Use the quarter turn whose outline covers the first one best.
    let best = Infinity, turn = turns[ses];
    for (let k = 0; k < 4; k++) {
      const o = at(turn + (k * Math.PI) / 2), c = frame(o), v = [first.x0 - c.x0, first.y0 - c.y0];
      const cover = union([...first.shape, ...o.flat().filter(r => r.in).map(r => r.p.map(q => [q[0] + v[0], q[1] + v[1]]))]).reduce((t, q) => t + area(q), 0);
      if (cover < best - 0.5) { best = cover; turns[ses] = turn + (k * Math.PI) / 2; own = o; b = c; }
    }
    const clash = own.findIndex((r, i) => r.length && first.used.has(i));
    move[ses] = [(clash >= 0 ? first.x1 + 1 : first.x0) - b.x0, first.y0 - b.y0]; if (clash >= 0) first.x1 += 1 + b.w;
    own.forEach((r, i) => r.length && first.used.add(i));
    warnings.push(clash >= 0 ? `${scanned[clash].name}: skannet i flere omganger – flytt rommene på plass` : 'Etasjene er skannet hver for seg – sjekk at de ligger riktig over hverandre');
  }
  scanned.forEach((sf, fi) => {
    const floor = plan.floors[fi], pending = { openings: [], objects: [] };
    for (const r of sf.rooms) {
      if (!r.polygon) { warnings.push(`${sf.name}: «${r.name || 'Rom'}» mangler vegger og må tegnes inn`); continue; }
      const turn = turns[r.session || ''], mv = move[r.session || ''], to = p => { const q = rot(p, turn); return [q[0] + mv[0], q[1] + mv[1]]; };
      const turned = o => { const [x, y] = to([o.x, o.y]); return { ...o, x, y, angle: normAngle(o.angle + turn) }; };
      const rr = { ...r, objects: (r.objects || []).map(turned), polygon: squareUp(r.polygon.map(to)) };
      const type = (r.type && ROOM_TYPES[r.type] && r.type) || typeFromName(r.name) || guessType(rr);
      const room = { id: r.id || uid(), type, name: r.name || ROOM_TYPES[type][0], polygon: rr.polygon };
      floor.rooms.push(room);
      for (const k of ['door', 'window', 'opening']) for (const o of r[k + 's'] || []) pending.openings.push({ ...turned(o), kind: k });
      rr.objects.forEach(o => pending.objects.push({ ...o, room }));
      // Where each photo was taken and which way the camera looked, so it can be matched to walls later.
      for (const ph of r.photos || []) { const [x, y] = to([ph.x, ph.y]); plan.photos.push({ floor: fi, room: room.id, file: `${room.id}/${ph.name}`, x, y, heading: normAngle(ph.heading + turn), hfov: ph.hfov || 1.1 }); }
    }
    alignRooms(floor);
    floor.rooms.forEach(r => { r.polygon = tidyPolygon(r.polygon); });
    // The same door is seen from both rooms: keep one.
    const rank = { door: 0, window: 1, opening: 2 };
    for (const o of pending.openings.sort((a, b) => rank[a.kind] - rank[b.kind])) {
      const n = { id: uid(), kind: o.kind, x: o.x, y: o.y, w: +Math.max(0.4, o.w).toFixed(2), angle: o.angle, t: 0.1, side: 1, hinge: -1 };
      if (!snapOpening(floor, n)) { warnings.push(`${sf.name}: en ${o.kind === 'window' ? 'vindusåpning' : 'dør'} passet ikke i noen vegg`); continue; }
      const same = floor.openings.find(q => dist([q.x, q.y], [n.x, n.y]) < Math.max(0.35, Math.min(q.w, n.w) * 0.6) && Math.abs(Math.sin(q.angle - n.angle)) < 0.3);
      if (same) { if (same.kind === n.kind) same.w = +((same.w + n.w) / 2).toFixed(2); continue; }
      if (n.kind === 'door') { if (n.w > 1.35) n.kind = 'double'; defaultSwing(floor, n); }
      floor.openings.push(n);
    }
    for (const o of pending.objects) {
      const type = fixtureType(o, o.room); if (!type) continue;
      const [w, d] = SIZE[type] || [o.w, o.d];
      const x = { id: uid(), type, x: o.x, y: o.y, w: +w.toFixed(2), d: +d.toFixed(2), angle: o.angle };
      if (floor.fixtures.some(q => q.type === type && dist([q.x, q.y], [x.x, x.y]) < 0.3)) continue;
      x.angle = Math.abs(normAngle(x.angle * 4)) < 1 ? Math.round(x.angle / (Math.PI / 2)) * (Math.PI / 2) : x.angle;
      snapFixture(floor, x, 0.45); floor.fixtures.push(x);
    }
    // Sinks and hobs sit on the worktop, so use its direction and back edge.
    for (const x of floor.fixtures) if (['platetopp', 'oppvaskkum'].includes(x.type)) snapFixture(floor, x, 0.5);
    for (const r of floor.rooms) {
      if (isOpenAir(r.type)) continue;
      const doors = floor.openings.filter(o => o.kind !== 'window' && o.rooms.includes(r.id)).length;
      if (!doors) warnings.push(`${sf.name}: ${r.name} har ingen dør`);
      if (['bad'].includes(r.type) && !floor.fixtures.some(x => ['badekar', 'dusj'].includes(x.type) && inPoly([x.x, x.y], r.polygon))) warnings.push(`${sf.name}: ${r.name} – dusj oppdages ikke av skanneren, legg den inn`);
    }
  });
  shiftToOrigin(plan); plan.warnings = warnings;
  return plan;
}
export function shiftToOrigin(plan) {
  const pts = plan.floors.flatMap(f => f.rooms.flatMap(r => r.polygon)); if (!pts.length) return;
  const { x0, y0 } = bbox(pts), r = v => +v.toFixed(4);
  for (const f of plan.floors) {
    f.rooms.forEach(q => { q.polygon = q.polygon.map(([x, y]) => [r(x - x0), r(y - y0)]); });
    [...f.openings, ...f.fixtures, ...f.labels].forEach(o => { o.x = r(o.x - x0); o.y = r(o.y - y0); });
  }
  for (const o of plan.photos || []) { o.x = r(o.x - x0); o.y = r(o.y - y0); o.heading = r(o.heading); }
}
