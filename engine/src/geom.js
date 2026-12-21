// Geometry helpers. Units are metres, y points down (seen from above).
import ClipperLib from 'clipper-lib';
const S = 10000;
const toC = p => p.map(([x, y]) => ({ X: Math.round(x * S), Y: Math.round(y * S) }));
const fromC = p => p.map(({ X, Y }) => [X / S, Y / S]);
const { ClipType, PolyType, PolyFillType, JoinType, EndType } = ClipperLib;

function clip(type, subj, clp) {
  const c = new ClipperLib.Clipper(), out = new ClipperLib.Paths();
  if (subj.length) c.AddPaths(subj.map(p => orientC(toC(p))), PolyType.ptSubject, true);
  if (clp.length) c.AddPaths(clp.map(p => orientC(toC(p))), PolyType.ptClip, true);
  c.Execute(type, out, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
  return out.map(fromC);
}
// Inputs are plain outlines, so give them one winding. Paths with holes go through clipRaw.
function orientC(p) { return ClipperLib.Clipper.Orientation(p) ? p : p.slice().reverse(); }
function clipRaw(type, subj, clp) {
  const c = new ClipperLib.Clipper(), out = new ClipperLib.Paths();
  c.AddPaths(subj.map(toC), PolyType.ptSubject, true);
  if (clp.length) c.AddPaths(clp.map(p => orientC(toC(p))), PolyType.ptClip, true);
  c.Execute(type, out, PolyFillType.pftEvenOdd, PolyFillType.pftNonZero);
  return out.map(fromC);
}
export const union = polys => clip(ClipType.ctUnion, polys, []);
export const difference = (paths, polys) => clipRaw(ClipType.ctDifference, paths, polys);
export function offset(paths, d) {
  const co = new ClipperLib.ClipperOffset(4, 0.25), out = new ClipperLib.Paths();
  co.AddPaths(paths.map(toC), JoinType.jtMiter, EndType.etClosedPolygon);
  co.Execute(out, d * S);
  return out.map(fromC);
}
export const signedArea = p => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;
export const area = p => Math.abs(signedArea(p));
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const rot = ([x, y], a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
export function inPoly([x, y], p) {
  let r = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i], [xj, yj] = p[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) r = !r;
  }
  return r;
}
export function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return { d: Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy), t };
}
export function edgeDist(p, poly) {
  let m = Infinity;
  poly.forEach((a, i) => { m = Math.min(m, segDist(p, a, poly[(i + 1) % poly.length]).d); });
  return m;
}
export function bbox(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}
export const normAngle = a => { while (a <= -Math.PI) a += 2 * Math.PI; while (a > Math.PI) a -= 2 * Math.PI; return a; };
/** Edges of a polygon with unit direction and the normal that points out of the room. */
export function edges(poly) {
  const ccw = signedArea(poly) > 0;
  return poly.map((a, i) => {
    const b = poly[(i + 1) % poly.length], len = dist(a, b) || 1e-9;
    const u = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    return { i, a, b, len, u, out: ccw ? [u[1], -u[0]] : [-u[1], u[0]] };
  });
}
export const uid = () => Math.random().toString(36).slice(2, 10);
