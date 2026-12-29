// A simulated two-floor home with the errors a phone scan has: turned 17°, wobbly walls, doors seen twice.
import { rot, rect } from '../src/index.js';
export function rng(seed) { return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }; }
export const TRUE = [
  { name: 'Kjeller', rooms: [
    ['Kjellerstue', rect(0, 0, 5, 4)], ['Vaskerom', rect(5.1, 0, 2.9, 2.4)], ['Gang', rect(5.1, 2.5, 2.9, 4.5)], ['Bod', rect(0, 4.1, 2.4, 2.9)], ['Soverom', rect(2.5, 4.1, 2.5, 2.9)]],
    doors: [[5.05, 3.2, 90, 0.8], [6.5, 2.45, 0, 0.8], [3.7, 4.05, 0, 0.8], [1.2, 4.05, 0, 0.7], [6.5, 7.1, 0, 0.9]], windows: [[2.5, -0.1, 0, 1.6], [6.6, -0.1, 0, 0.8], [3.7, 7.1, 0, 1.2]], openings: [],
    objects: [['washerDryer', 5.45, 0.35, 0.6, 0.6, 0, 0.85], ['sink', 6.8, 0.3, 0.6, 0.5, 0, 0.9], ['stairs', 7.45, 5.4, 1.0, 2.9, 0, 2.4], ['sofa', 1.3, 0.6, 2.2, 0.95, 0, 0.8], ['fireplace', 0.35, 2.2, 1.1, 0.55, -90, 1], ['bed', 3.1, 6, 0.95, 2.0, 180, 0.5]] },
  { name: '1.etasje', rooms: [
    ['Stue', [[0, 0], [5, 0], [5, 2.4], [3.4, 2.4], [3.4, 4], [0, 4]]], ['Kjøkken', [[5.1, 0], [8, 0], [8, 2.4], [5.1, 2.4]]], ['Gang', [[3.5, 2.5], [8, 2.5], [8, 4], [3.5, 4]]],
    ['Bad', rect(0, 4.1, 2.4, 2.9)], ['Soverom 1', rect(2.5, 4.1, 2.9, 2.9)], ['Soverom 2', rect(5.5, 4.1, 2.5, 2.9)], ['Terrasse', rect(0.6, -2.4, 4, 2.15)]],
    doors: [[3.45, 3.2, 90, 0.8], [6.8, 2.45, 0, 0.8], [1.6, 4.05, 0, 0.8], [4.2, 4.05, 0, 0.8], [6.6, 4.05, 0, 0.8], [8.1, 3.2, 90, 0.9], [2.4, -0.1, 0, 1.6]],
    windows: [[-0.1, 1.5, 90, 1.8], [6.5, -0.1, 0, 1.4], [-0.1, 5.6, 90, 0.6], [4, 7.1, 0, 1.4], [6.8, 7.1, 0, 1.4]], openings: [[5.05, 1.6, 90, 1.4]],
    objects: [['storage', 6.55, 0.3, 2.9, 0.6, 0, 0.9], ['storage', 7.7, 1.5, 1.8, 0.6, 90, 0.9], ['sink', 6.4, 0.3, 0.8, 0.5, 0, 0.9], ['stove', 7.7, 1.3, 0.6, 0.6, 90, 0.9], ['refrigerator', 5.42, 0.33, 0.6, 0.62, 0, 1.9],
      ['toilet', 0.35, 4.75, 0.4, 0.65, -90, 0.4], ['sink', 0.7, 6.75, 0.6, 0.45, 180, 0.9], ['bathtub', 2.02, 6.1, 1.6, 0.75, 90, 0.6], ['storage', 5.1, 5.6, 2.0, 0.6, 90, 2.2], ['storage', 7.7, 5.6, 2.2, 0.6, 90, 2.2],
      ['bed', 3.5, 5.95, 1.8, 2.05, 180, 0.5], ['bed', 6.1, 5.9, 1.2, 2.05, 180, 0.5], ['sofa', 1.3, 3.5, 2.2, 0.95, 180, 0.8], ['fireplace', 4.6, 2.1, 0.5, 0.45, 180, 1], ['table', 3.3, 1.1, 1.6, 0.9, 0, 0.75], ['stairs', 4.05, 3.4, 1, 1, 0, 0.1]].slice(0, 15) },
];
export function noisyScan(seed = 3, noise = 0.035) {
  const r = rng(seed), g = () => (r() + r() + r() - 1.5) * 2 * noise, A = (17 * Math.PI) / 180, O = [3.2, -1.7];
  const T = p => { const q = rot(p, A); return [q[0] + O[0], q[1] + O[1]]; };
  return { version: 1, floors: TRUE.map((f, i) => ({ index: i, name: f.name, rooms: f.rooms.map(([name, poly]) => {
    const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]), X0 = Math.min(...xs) - 0.2, X1 = Math.max(...xs) + 0.2, Y0 = Math.min(...ys) - 0.2, Y1 = Math.max(...ys) + 0.2;
    const near = ([x, y]) => x > X0 && x < X1 && y > Y0 && y < Y1;
    const surf = ([x, y, a, w]) => { const q = T([x + g(), y + g()]); return { x: q[0], y: q[1], angle: (a * Math.PI) / 180 + A + g(), w: w + g(), h: 2 }; };
    const mid = T([xs.reduce((a, b) => a + b) / xs.length, ys.reduce((a, b) => a + b) / ys.length]);
    return { id: `${i}-${name}`, name, photos: [0, Math.PI].map((d, k) => ({ name: `${k + 1}.jpg`, x: mid[0], y: mid[1], heading: d + A, hfov: 1.1 })), polygon: poly.map(p => T([p[0] + g(), p[1] + g()])), walls: [], doors: name === 'Terrasse' ? [] : f.doors.filter(near).map(surf), windows: name === 'Terrasse' ? [] : f.windows.filter(near).map(surf), openings: name === 'Terrasse' ? [] : f.openings.filter(near).map(surf),
      objects: f.objects.filter(o => { let c = false; for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) if ((poly[a][1] > o[2]) !== (poly[b][1] > o[2]) && o[1] < ((poly[b][0] - poly[a][0]) * (o[2] - poly[a][1])) / (poly[b][1] - poly[a][1]) + poly[a][0]) c = !c; return c; })
        .map(([category, x, y, w, d, a, h]) => { const q = T([x + g(), y + g()]); return { category, x: q[0], y: q[1], w: w + g(), d: d + g(), h, elev: h / 2, angle: (a * Math.PI) / 180 + A + g() }; }) };
  }) })) };
}
