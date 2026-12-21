// Draws a floor as SVG: walls are computed from the room outlines, then openings, fixtures and names go on top.
import { union, difference, offset, area, bbox, inPoly, edgeDist, rot, edges } from './geom.js';
import { ROOM_TYPES, isOpenAir } from './rooms.js';
import { FIXTURES, fixtureZ } from './fixtures.js';
import { PAGES } from './styles.js';
import { EXT } from './plan.js';

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const col = (c, d) => (/^#[0-9a-f]{3,8}$/i.test(c) ? c : d);
const n = v => +v.toFixed(3);
const pathOf = ps => ps.map(p => 'M' + p.map(([x, y]) => `${n(x)} ${n(y)}`).join('L') + 'Z').join('');
const deg = a => n((a * 180) / Math.PI);
const place = (o, ox, oy) => { const [x, y] = rot([ox, oy], o.angle); return [o.x + x, o.y + y]; };
const cutRect = (o, ex = 0.01) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => place(o, (a * o.w) / 2, b * (o.t / 2 + ex)));

export function wallPaths(floor) {
  const inside = floor.rooms.filter(r => !isOpenAir(r.type)).map(r => r.polygon);
  const own = floor.walls.map(w => { const l = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1, k = [(-(w.b[1] - w.a[1]) / l) * w.t / 2, ((w.b[0] - w.a[0]) / l) * w.t / 2]; return [[w.a[0] + k[0], w.a[1] + k[1]], [w.b[0] + k[0], w.b[1] + k[1]], [w.b[0] - k[0], w.b[1] - k[1]], [w.a[0] - k[0], w.a[1] - k[1]]]; });
  if (!inside.length) return own;
  // Close the space between rooms, then leave an outer wall around everything.
  const solid = offset(offset(inside.length > 1 ? offset(union(inside), 0.0001) : inside.map(p => p), 0.45), EXT - 0.45);
  const cuts = floor.openings.filter(o => !o.loose).map(o => cutRect(o));
  const w = difference(solid, [...inside, ...cuts]).filter(p => area(p) > 0.003);
  return own.length ? [...w, ...difference(own, cuts)] : w;
}

function drawOpening(o, id) {
  const w = o.w / 2, t = o.t / 2, s = o.side || 1, h = o.hinge || -1;
  let g = '';
  if (o.kind === 'window') g = `<rect class="f" x="${n(-w)}" y="${n(-t)}" width="${n(o.w)}" height="${n(o.t)}"/><line class="l" x1="${n(-w)}" x2="${n(w)}" y1="0" y2="0"/>`;
  else if (o.kind === 'door') g = leaf(h * w, -h, o.w, s * t, s) + jamb(w, t);
  else if (o.kind === 'double') g = leaf(-w, 1, w, s * t, s) + leaf(w, -1, w, s * t, s) + jamb(w, t);
  else if (o.kind === 'sliding') { const k = Math.min(0.045, o.t / 4); g = `<rect class="f" x="${n(-w)}" y="${n(-k)}" width="${n(o.w * 0.53)}" height="${n(k)}"/><rect class="f" x="${n(-w * 0.06)}" y="0" width="${n(o.w * 0.53)}" height="${n(k)}"/>` + jamb(w, t); }
  else if (o.kind === 'garage') g = `<rect class="dash" x="${n(-w)}" y="${n(-t)}" width="${n(o.w)}" height="${n(o.t)}"/>`;
  return `<g data-id="${esc(id)}" transform="translate(${n(o.x)} ${n(o.y)}) rotate(${deg(o.angle)})">${g}</g>`;
}
const leaf = (x, dir, len, y, s) => `<path class="arc" d="M${n(x)} ${n(y + s * len)}A${n(len)} ${n(len)} 0 0 ${dir * s > 0 ? 0 : 1} ${n(x + dir * len)} ${n(y)}"/><rect class="f" x="${n(Math.min(x, x + dir * 0.04))}" y="${n(Math.min(y, y + s * len))}" width="0.04" height="${n(len)}"/>`;
const jamb = (w, t) => `<path class="l" d="M${n(-w)} ${n(-t)}V${n(t)}M${n(w)} ${n(-t)}V${n(t)}"/>`;

function obstacles(floor, style) {
  const out = shownFixtures(floor, style).filter(x => x.type !== 'skratak' && x.type !== 'overskap').map(x => bbox([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => place(x, (a * x.w) / 2, (b * x.d) / 2 + (x.type === 'spisebord' ? b * 0.3 : 0)))));
  for (const o of floor.openings) if (o.kind === 'door' || o.kind === 'double') { const l = o.kind === 'door' ? o.w : o.w / 2, s = o.side || 1; out.push(bbox([[-o.w / 2, 0], [o.w / 2, 0], [-o.w / 2, s * (o.t / 2 + l)], [o.w / 2, s * (o.t / 2 + l)]].map(p => place(o, ...p)))); }
  return out;
}
export const shownFixtures = (floor, style) => floor.fixtures.filter(x => FIXTURES[x.type] && (style.showLoose || !FIXTURES[x.type].loose)).sort((a, b) => fixtureZ(a.type) - fixtureZ(b.type));

/** Finds a spot where the name fits level, clear of walls, fixtures and door swings. */
export function placeLabel(poly, lines, size, blocks, measure) {
  const b = bbox(poly), variants = [lines]; 
  if (lines.length === 1 && /[\s/]/.test(lines[0])) { const m = lines[0].match(/^(.+?)[\s/]+(.+)$/); if (m) variants.push([m[1] + (lines[0].includes('/') ? '/' : ''), m[2]]); }
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  for (const strict of [true, false]) for (const k of [1, 0.88, 0.76, 0.66, 0.56]) for (const ls of variants) {
    const fs = size * k, w = Math.max(...ls.map(l => measure(l, fs))), h = fs * 1.15 * ls.length, m = 0.05;
    let best = null;
    for (let i = 0; i <= 28; i++) for (let j = 0; j <= 28; j++) {
      const x = b.x0 + (b.w * i) / 28, y = b.y0 + (b.h * j) / 28, x0 = x - w / 2 - m, x1 = x + w / 2 + m, y0 = y - h / 2 - m, y1 = y + h / 2 + m;
      if (![[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x, y0], [x, y1], [x0, y], [x1, y]].every(p => inPoly(p, poly))) continue;
      const hit = blocks.reduce((s, o) => s + Math.max(0, Math.min(x1, o.x1) - Math.max(x0, o.x0)) * Math.max(0, Math.min(y1, o.y1) - Math.max(y0, o.y0)), 0);
      if (strict && hit > 0) continue;
      const clear = Math.min(edgeDist([x, y], poly), ...blocks.map(o => Math.hypot(Math.max(o.x0 - x, 0, x - o.x1), Math.max(o.y0 - y, 0, y - o.y1))));
      const score = Math.min(clear, 1.2) * 1.2 - Math.hypot(x - cx, y - cy) * 0.45 - hit * 40;
      if (!best || score > best.score) best = { score, x, y };
    }
    if (best) return { x: best.x, y: best.y, size: fs, lines: ls, overlaps: !strict };
  }
  return { x: cx, y: cy, size: size * 0.5, lines, overlaps: true };
}

export const estimate = (s, size) => s.length * size * 0.56;
const css = (st, u) => {
  const c = st.colors, f = col(c.fixture, '#fff'), l = col(c.line, '#333');
  return `.f{fill:${f};stroke:${l};stroke-width:${u}}.l{fill:none;stroke:${l};stroke-width:${u}}.arc{fill:none;stroke:${l};stroke-width:${n(u * 0.8)}}.w{fill:${col(c.wall, '#111')};stroke:none}.dash{fill:none;stroke:${l};stroke-width:${u};stroke-dasharray:.09 .07}.ft{fill:${l};font-family:Inter,Arial,sans-serif}`;
};
/** Extent of a floor, including the outer wall. */
export function extent(floor) {
  const pts = floor.rooms.flatMap(r => r.polygon); if (!pts.length) return { x0: 0, y0: 0, x1: 6, y1: 5, w: 6, h: 5 };
  const all = [...pts, ...floor.fixtures.map(x => [x.x, x.y])], b = bbox(all);
  return { x0: b.x0 - EXT, y0: b.y0 - EXT, x1: b.x1 + EXT, y1: b.y1 + EXT, w: b.w + 2 * EXT, h: b.h + 2 * EXT };
}
/** Plan content in metres. labelM is the name size in metres. */
export function drawFloor(floor, style, { labelM = 0.24, measure = estimate, editor = false, px = 100 } = {}) {
  const c = style.colors, u = n(0.016 * (style.wallLine || 1));
  const fill = r => col(c[ROOM_TYPES[r.type]?.[1] || 'dry'], '#fff');
  const walls = wallPaths(floor), indoor = floor.rooms.filter(r => !isOpenAir(r.type)), open = floor.rooms.filter(r => isOpenAir(r.type));
  let s = '';
  for (const r of open) s += `<path data-room="${esc(r.id)}" d="${pathOf([r.polygon])}" fill="${fill(r)}" stroke="${col(c.line, '#333')}" stroke-width="${n(u * 1.6)}"/>`;
  for (const r of indoor) s += `<path data-room="${esc(r.id)}" d="${pathOf([r.polygon])}" fill="${fill(r)}"/>`;
  // Floor colour runs through the opening, so no line shows between open rooms.
  for (const o of floor.openings) { const r = floor.rooms.find(q => q.id === o.rooms?.[0]); if (r && !o.loose) s += `<path d="${pathOf([cutRect(o, 0.012)])}" fill="${fill(r)}"/>`; }
  s += `<path class="w" fill-rule="evenodd" d="${pathOf(walls)}"/>`;
  for (const x of shownFixtures(floor, style)) s += `<g data-id="${esc(x.id)}" transform="translate(${n(x.x)} ${n(x.y)}) rotate(${deg(x.angle)})${x.mirror ? ' scale(-1 1)' : ''}">${FIXTURES[x.type].draw(x.w, x.d)}</g>`;
  for (const o of floor.openings) s += drawOpening(o, o.id);
  const blocks = obstacles(floor, style); let t = '';
  const text = (x, y, size, lines, id) => {
    const fs = size * px;
    return `<g ${id ? `data-label="${esc(id)}"` : ''} fill="${col(c.label, '#111')}" font-family="'${esc(style.font)}',sans-serif" font-size="${n(fs)}" text-anchor="middle">` + lines.map((l, i) => `<text x="${n(x * px)}" y="${n(y * px + (i - (lines.length - 1) / 2) * fs * 1.15 + fs * 0.35)}">${esc(style.uppercase ? l.toUpperCase() : l)}</text>`).join('') + '</g>';
  };
  const placed = [];
  for (const r of floor.rooms) {
    if (r.hideName) continue;
    const lines = [r.name], b = bbox(r.polygon);
    if (style.showDims) lines.push(`${b.w.toFixed(1)} × ${b.h.toFixed(1)} m`.replaceAll('.', ','));
    if (style.showArea) lines.push(`${area(r.polygon).toFixed(1).replace('.', ',')} m²`);
    const shown = style.uppercase ? lines.map(l => l.toUpperCase()) : lines;
    const q = r.label ? { x: r.label[0], y: r.label[1], size: labelM, lines } : placeLabel(r.polygon, shown, labelM, blocks, measure);
    placed.push({ room: r.id, ...q }); t += text(q.x, q.y, q.size, q.lines, r.id);
  }
  for (const l of floor.labels) t += text(l.x, l.y, labelM, [l.text], l.id);
  return { css: css(style, u), body: `<g transform="scale(${px})">${s}</g>${t}`, labels: placed, walls };
}
/** One scale for all floors of a home, so they look the same size on every page. */
export function commonScale(plan, style) {
  const [, W, H] = PAGES[style.page] || PAGES.landscape, foot = footHeight(style), k = (style.planSize || 100) / 100;
  let s = Infinity;
  for (const f of plan.floors) { const e = extent(f); s = Math.min(s, (W * 0.8) / e.w, (H - foot - headHeight(style) - H * 0.05) / e.h); }
  return Math.min(s, W * 0.11) * k;
}
const footHeight = st => st.footTop ? (PAGES[st.page] || PAGES.landscape)[2] - st.footTop + 40 : (st.title ? st.titleSize * 1.9 : 0) + st.disclaimer.filter(Boolean).length * st.titleSize * 0.62 + 90;
const headHeight = st => (st.logos.topRight ? st.logoWidth.topRight * 0.42 : 70);

export function renderPage(plan, index, style, { measure = estimate, fontCss = '' } = {}) {
  const [, W, H] = PAGES[style.page] || PAGES.landscape, floor = plan.floors[index], px = commonScale(plan, style), e = extent(floor);
  const d = drawFloor(floor, style, { px, labelM: style.labelSize / px, measure });
  const foot = footHeight(style), head = headHeight(style);
  const tx = (W - e.w * px) / 2 - e.x0 * px, ty = head + (H - foot - head - e.h * px) / 2 - e.y0 * px;
  const c = style.colors, lines = style.disclaimer.filter(Boolean), ds = style.titleSize * 0.44; let y = H - foot + 60, s = '';
  const tcol = col(c.text, '#111'), font = `font-family="'${esc(style.font)}',sans-serif" fill="${tcol}" text-anchor="middle"`;
  if (style.footTop) { y = style.footTop + style.titleSize * 0.8; if (style.title) s += `<text x="${W / 2}" y="${n(y)}" ${font} font-size="${style.titleSize}" font-weight="700">${esc(floor.name)}</text>`; y = style.textTop + style.textSize * 0.8; for (const l of lines) { s += `<text x="${W / 2}" y="${n(y)}" ${font} font-size="${style.textSize}">${esc(l)}</text>`; y += style.textPitch; } }
  else { if (style.title) { y += style.titleSize * 0.6; s += `<text x="${W / 2}" y="${n(y)}" ${font} font-size="${style.titleSize}" font-weight="700">${esc(floor.name)}</text>`; y += style.titleSize * 0.35; }
  for (const l of lines) { y += style.titleSize * 0.62; s += `<text x="${W / 2}" y="${n(y)}" ${font} font-size="${n(ds)}">${esc(l)}</text>`; } }
  const logo = (src, x, yy, w, h, align) => (/^data:image\/(png|jpeg|svg\+xml|webp);base64,[A-Za-z0-9+/=]+$/.test(src || '') ? `<image href="${src}" x="${n(x)}" y="${n(yy)}" width="${w}" height="${n(h)}" preserveAspectRatio="${align}"/>` : '');
  const a = style.logoWidth.topRight, b = style.logoWidth.bottomLeft;
  const [mx, my] = style.logoMargin || [70, 60];
  s += logo(style.logos.topRight, W - a - mx, my, a, a * 0.4, 'xMaxYMin meet') + logo(style.logos.bottomLeft, mx, H - b * 0.5 - my, b, b * 0.5, 'xMinYMax meet');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><style>${fontCss}${d.css}</style><rect width="${W}" height="${H}" fill="${col(c.background, '#fff')}"/><g transform="translate(${n(tx)} ${n(ty)})">${d.body}</g>${s}</svg>`;
}
