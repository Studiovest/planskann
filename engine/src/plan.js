// The editable plan: rooms are inner outlines, openings and fixtures are placed objects.
import { edges, inPoly, dist, rot, uid, normAngle, segDist } from './geom.js';
import { isOpenAir, ROOM_TYPES } from './rooms.js';
import { FIXTURES } from './fixtures.js';

export const EXT = 0.25, INT = 0.1, MAXWALL = 0.5;
export const FLOOR_ORDER = ['Kjeller', '1.etasje', '2.etasje', '3.etasje', '4.etasje', '5.etasje'];
export function floorNames(first, count) {
  if (first === 'Leilighet' && count === 1) return ['Leilighet'];
  const s = Math.max(0, FLOOR_ORDER.indexOf(first));
  return Array.from({ length: count }, (_, i) => FLOOR_ORDER[s + i] || `${s + i}.etasje`);
}
export const newFloor = name => ({ id: uid(), name, rooms: [], openings: [], fixtures: [], walls: [], labels: [] });
export const newPlan = (names = ['1.etasje']) => ({ version: 1, rev: 0, floors: names.map(newFloor) });
export const newRoom = (type, polygon, name) => ({ id: uid(), type, name: name || ROOM_TYPES[type][0], polygon });
export const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];

/** Every wall face of indoor rooms on a floor. */
export function faces(floor, indoorOnly = true) {
  const out = [];
  for (const r of floor.rooms) if (!indoorOnly || !isOpenAir(r.type)) for (const e of edges(r.polygon)) if (e.len > 0.05) out.push({ ...e, room: r });
  return out;
}
/** Wall on the other side: a face that looks back at this one across at most MAXWALL. */
function opposite(all, f, p) {
  let best = null;
  for (const g of all) {
    if (g.room === f.room || dot(f.out, g.out) > -0.95) continue;
    const gap = dot([g.a[0] - p[0], g.a[1] - p[1]], f.out), s = segDist([p[0] + f.out[0] * gap, p[1] + f.out[1] * gap], g.a, g.b);
    if (gap > -0.05 && gap < MAXWALL && s.d < 0.02 && (!best || gap < best.gap)) best = { gap: Math.max(gap, 0), room: g.room };
  }
  return best;
}
/** Puts a door or window in the nearest wall. Returns false if there is none nearby. */
export function snapOpening(floor, o, max = 0.6) {
  const all = faces(floor), p = [o.x, o.y];
  let best = null;
  for (const f of all) {
    const s = segDist(p, f.a, f.b);
    if (o.angle != null && !o.free && Math.abs(Math.sin(o.angle - Math.atan2(f.u[1], f.u[0]))) > 0.5) continue;
    const outside = dot([p[0] - f.a[0], p[1] - f.a[1]], f.out);
    const cost = s.d + (outside < -0.02 ? 0.02 : 0);
    if (s.d < max && (!best || cost < best.cost - 1e-6)) best = { cost, f };
  }
  if (!best) { o.loose = true; return false; }
  const { f } = best, w = Math.min(o.w, f.len);
  const along = Math.max(w / 2, Math.min(f.len - w / 2, dot([p[0] - f.a[0], p[1] - f.a[1]], f.u)));
  const q = [f.a[0] + f.u[0] * along, f.a[1] + f.u[1] * along], opp = opposite(all, f, q), t = opp ? opp.gap : EXT;
  const old = o.angle ?? 0;
  o.w = +w.toFixed(3); o.t = +t.toFixed(3); o.x = q[0] + (f.out[0] * t) / 2; o.y = q[1] + (f.out[1] * t) / 2;
  // Keep the direction the opening had, so a chosen door swing survives a move.
  let a = Math.atan2(f.u[1], f.u[0]); if (Math.cos(a - old) < -1e-6) a += Math.PI;
  o.angle = normAngle(a); o.rooms = [f.room.id, opp ? opp.room.id : null]; delete o.loose; delete o.free;
  return true;
}
export const resnap = floor => floor.openings.forEach(o => snapOpening(floor, o, 0.8));

/** Sensible first door swing: into the room rather than the hallway, outwards for an outside door. */
export function defaultSwing(floor, o) {
  const [a, b] = (o.rooms || []).map(id => floor.rooms.find(r => r.id === id));
  const hall = r => r && ['gang', 'entre', 'trapp', 'stue', 'kjellerstue', 'loftstue'].includes(r.type);
  const target = !b ? null : hall(a) && !hall(b) ? b : a, nrm = [-Math.sin(o.angle), Math.cos(o.angle)];
  const probe = [o.x + nrm[0] * (o.t / 2 + 0.15), o.y + nrm[1] * (o.t / 2 + 0.15)];
  o.side = target ? (inPoly(probe, target.polygon) ? 1 : -1) : inPoly(probe, a.polygon) ? -1 : 1;
  // Hinge at the end closest to a corner, so the leaf folds against a wall.
  const room = target || a, u = [Math.cos(o.angle), Math.sin(o.angle)];
  const free = s => { const q = [o.x + u[0] * s * (o.w / 2), o.y + u[1] * s * (o.w / 2)]; return Math.min(...room.polygon.map(v => dist(v, q))); };
  o.hinge = free(-1) <= free(1) ? -1 : 1;
}

/** Moves a wall fixture so its back is flush with the nearest wall. */
export function snapFixture(floor, x, max = 0.35, turn = true) {
  const def = FIXTURES[x.type]; if (!def || !def.wall) return false;
  let best = null;
  const room = floor.rooms.find(r => inPoly([x.x, x.y], r.polygon));
  for (const f of faces(floor, false)) {
    if (room && f.room !== room) continue;
    const inw = [-f.out[0], -f.out[1]], front = rot([0, 1], x.angle), al = dot(front, inw);
    if (!turn && al < 0.9) continue;
    const half = turn && al < 0.7 && Math.abs(al) < 0.7 ? x.w / 2 : x.d / 2;
    const depth = dot([x.x - f.a[0], x.y - f.a[1]], inw), along = dot([x.x - f.a[0], x.y - f.a[1]], f.u);
    if (along < -0.1 || along > f.len + 0.1 || depth < -0.3) continue;
    const gap = Math.abs(depth - half) + (al > 0.7 ? 0 : 0.18);
    if (gap < max && (!best || gap < best.gap)) best = { gap, f, inw, along };
  }
  if (!best) return false;
  const { f, inw } = best;
  let al = best.along; const w2 = x.w / 2;
  if (x.w <= f.len + 0.02) { if (al < w2 + 0.12) al = Math.min(w2, f.len - w2); else if (al > f.len - w2 - 0.12) al = f.len - w2; }
  x.angle = normAngle(Math.atan2(inw[1], inw[0]) - Math.PI / 2);
  x.x = f.a[0] + f.u[0] * al + (inw[0] * x.d) / 2; x.y = f.a[1] + f.u[1] * al + (inw[1] * x.d) / 2;
  return true;
}

const axis = e => (Math.abs(e.u[1]) < 0.02 ? 'h' : Math.abs(e.u[0]) < 0.02 ? 'v' : null);
/** Moves one wall of a room outwards by d. The neighbour's wall follows when it is the same wall. */
export function moveEdge(floor, room, i, d, link = true) {
  const es = edges(room.polygon), e = es[i], n = room.polygon.length, mv = [e.out[0] * d, e.out[1] * d];
  const partners = [];
  if (link) for (const g of faces(floor)) {
    if (g.room === room || dot(e.out, g.out) > -0.95) continue;
    const gap = dot([g.a[0] - e.a[0], g.a[1] - e.a[1]], e.out);
    const s = [dot([g.a[0] - e.a[0], g.a[1] - e.a[1]], e.u), dot([g.b[0] - e.a[0], g.b[1] - e.a[1]], e.u)].sort((p, q) => p - q);
    const ov = Math.min(s[1], e.len) - Math.max(s[0], 0);
    if (gap > -0.05 && gap < MAXWALL && ov > 0.6 * g.len) partners.push(g);
  }
  const shift = (poly, a, b, v) => { poly[a] = [poly[a][0] + v[0], poly[a][1] + v[1]]; poly[b] = [poly[b][0] + v[0], poly[b][1] + v[1]]; };
  shift(room.polygon, i, (i + 1) % n, mv);
  partners.forEach(g => shift(g.room.polygon, g.i, (g.i + 1) % g.room.polygon.length, mv));
}
/** Splits a wall in two so half of it can be pulled out. */
export function splitEdge(room, i) {
  const p = room.polygon, a = p[i], b = p[(i + 1) % p.length], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  p.splice(i + 1, 0, [...m], [...m]);
}
export function tidyPolygon(p) {
  let q = p.filter((a, i) => dist(a, p[(i + 1) % p.length]) > 0.02);
  q = q.filter((b, i) => { const a = q[(i - 1 + q.length) % q.length], c = q[(i + 1) % q.length]; return Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) > 1e-4; });
  return q.length >= 3 ? q : p;
}

/** Lines walls up across rooms and gives shared walls one even thickness. */
export function alignRooms(floor, { tol = 0.07, inner = INT, rounds = 5 } = {}) {
  const coord = f => (axis(f) === 'h' ? f.a[1] : f.a[0]);
  const span = f => (axis(f) === 'h' ? [f.a[0], f.b[0]] : [f.a[1], f.b[1]]).sort((p, q) => p - q);
  const set = (f, v) => { const k = axis(f) === 'h' ? 1 : 0, p = f.room.polygon; p[f.i][k] = v; p[(f.i + 1) % p.length][k] = v; };
  const get = () => faces(floor).filter(f => axis(f)).map(f => ({ ...f, ax: axis(f), c: coord(f), s: span(f), sign: Math.sign(axis(f) === 'h' ? f.out[1] : f.out[0]) }));
  for (let k = 0; k < rounds; k++) {
    // same-facing walls that nearly line up
    const fs = get().sort((a, b) => a.c - b.c), used = new Set();
    for (const f of fs) {
      if (used.has(f)) continue;
      const g = fs.filter(o => !used.has(o) && o.ax === f.ax && o.sign === f.sign && o.c - f.c >= 0 && o.c - f.c < tol);
      g.forEach(o => used.add(o));
      if (g.length > 1) { const W = g.reduce((s, o) => s + o.len, 0), v = g.reduce((s, o) => s + o.c * o.len, 0) / W; g.forEach(o => set(o, v)); }
    }
    // walls that face each other
    const hs = get();
    for (let i = 0; i < hs.length; i++) for (let j = i + 1; j < hs.length; j++) {
      const a = hs[i], b = hs[j];
      if (a.room === b.room || a.ax !== b.ax || a.sign === b.sign) continue;
      if (Math.min(a.s[1], b.s[1]) - Math.max(a.s[0], b.s[0]) < 0.25) continue;
      const [lo, hi] = a.sign > 0 ? [a, b] : [b, a], gap = hi.c - lo.c;
      if (gap < -0.3 || gap > 0.28) continue;
      const want = gap < 0.2 ? inner : gap, mid = (lo.c + hi.c) / 2;
      lo.c = mid - want / 2; hi.c = mid + want / 2; set(lo, lo.c); set(hi, hi.c);
    }
  }
}
/** Scales the plan from one measured wall. Doors and fixtures keep their real size. */
export function calibrate(plan, factor) {
  for (const f of plan.floors) {
    f.rooms.forEach(r => { r.polygon = r.polygon.map(([x, y]) => [x * factor, y * factor]); });
    [...f.openings, ...f.fixtures, ...f.labels].forEach(o => { o.x *= factor; o.y *= factor; });
    f.walls.forEach(w => { w.a = w.a.map(v => v * factor); w.b = w.b.map(v => v * factor); });
    alignRooms(f, { tol: 0.01, rounds: 2 }); resnap(f);
    (plan.photos || []).forEach(o => { o.x *= factor; o.y *= factor; });
    f.fixtures.forEach(x => snapFixture(f, x, 0.2, false));
  }
}
