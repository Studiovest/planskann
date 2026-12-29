import * as E from '../engine/src/index.js'; import { noisyScan } from '../engine/test/house.js';

export function makePdf(pages) {
  const te = new TextEncoder(), parts = [], off = []; let len = 0; const add = d => { const b = typeof d === 'string' ? te.encode(d) : d; parts.push(b); len += b.length; }, obj = (i, ...b) => { off[i] = len; add(`${i} 0 obj\n`); b.forEach(add); add('\nendobj\n'); };
  add('%PDF-1.4\n'); obj(1, '<</Type/Catalog/Pages 2 0 R>>'); obj(2, `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`);
  pages.forEach((p, i) => { const k = 842 / Math.max(p.w, p.h), w = (p.w * k).toFixed(1), h = (p.h * k).toFixed(1), n = 3 + i * 3, s = `q ${w} 0 0 ${h} 0 0 cm /I Do Q`; obj(n, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${w} ${h}]/Contents ${n + 1} 0 R/Resources<</XObject<</I ${n + 2} 0 R>>>>>>`); obj(n + 1, `<</Length ${s.length}>>stream\n${s}\nendstream`); obj(n + 2, `<</Type/XObject/Subtype/Image/Width ${p.w}/Height ${p.h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${p.data.length}>>stream\n`, p.data, '\nendstream'); });
  const x = len, N = 3 + pages.length * 3; add(`xref\n0 ${N}\n0000000000 65535 f \n` + Array.from({ length: N - 1 }, (_, i) => `${String(off[i + 1]).padStart(10, '0')} 00000 n \n`).join('') + `trailer<</Size ${N}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`);
  const out = new Uint8Array(len); let o = 0; parts.forEach(p => { out.set(p, o); o += p.length; }); return out;
}

/** Puts the editor inside an element. It has its own styles and never affects the page around it. */
export function mountStudio(host, { html, css, send }) {
const root = host.shadowRoot || host.attachShadow({ mode: 'open' }); root.innerHTML = `<style>${css}</style>${html}`;
const $ = s => root.querySelector(s), cv = $('#cv'), panel = $('#panel'), off = new AbortController();
const FONT_DATA = globalThis.__PLANSKANN_FONTS__ || {};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const S = { done: new Set(), seen: new Set(), plan: E.newPlan(), floor: 0, sel: null, view: { x: 0, y: 0, k: 60 }, tab: 'edit', place: null, styles: [], styleId: 'standard', undo: [], redo: [], project: {}, host: {}, cat: 'kjokken' };
const floor = () => S.plan.floors[S.floor], style = () => S.styles.find(s => s.id === S.styleId) || S.styles[0];

/* ---------- host ---------- */
const studio = {
  view: () => ({ ...S.view, floor: S.floor, sel: S.sel }),
  load({ project = {}, plan, scan, styles, styleId, photos = [], host = {} }) {
    S.project = project; S.host = host; S.photos = photos; S.done = new Set(plan?.reviewed || []); S.seen = new Set();
    (host.review?.items || []).forEach((i, n) => { i.key ||= `${n}:${i.text}`; });
    if (styles) S.styles = mergeStyles(styles);
    S.plan = plan ? structuredClone(plan) : (host.sample ? E.importScan(noisyScan()) : scan ? E.importScan(scan) : E.newPlan([project.firstFloor || '1.etasje']));
    S.plan.floors.forEach(f => { f.walls ||= []; f.labels ||= []; });
    S.styleId = S.styles.some(s => s.id === styleId) ? styleId : S.styles[0].id;
    Object.assign(S, { floor: 0, sel: null, undo: [], redo: [], tab: host.tab || 'edit', place: null }); S.warnOpen = !host.sample && open().length > 0; fit(); ready().then(draw); draw(); requestAnimationFrame(() => { fit(); draw(); });
  },
  flush() { clearTimeout(saveT); return { plan: S.plan, styleId: S.styleId, styles: S.styles, dirty: S.dirty }; },
  destroy() { off.abort(); clearTimeout(saveT); clearTimeout(saveStyles.t); shots?.forEach(f => URL.revokeObjectURL(f.url)); root.innerHTML = ''; },
};
const mergeStyles = list => { const own = list.map(E.makeStyle); return [...own, ...E.PRESETS.filter(p => !own.some(s => s.id === p.id)).map(p => structuredClone(p))]; };
let saveT; const save = () => { if (S.host.sample) return; S.dirty = true; clearTimeout(saveT); saveT = setTimeout(() => { S.dirty = false; send({ type: 'save', plan: structuredClone(S.plan), styleId: S.styleId }); }, 500); };
const saveStyles = () => { clearTimeout(saveStyles.t); saveStyles.t = setTimeout(() => send({ type: 'styles', styles: S.styles }), 400); };

/* ---------- history ---------- */
const snap = () => JSON.stringify(S.plan);
function commit(before) { const now = snap(); if (before === now) return; S.undo.push(before); if (S.undo.length > 80) S.undo.shift(); S.redo = []; save(); }
function edit(fn) { const b = snap(); fn(); commit(b); draw(); }
function step(from, to) { if (!from.length) return; to.push(snap()); S.plan = JSON.parse(from.pop()); S.floor = Math.min(S.floor, S.plan.floors.length - 1); if (!target()) S.sel = null; save(); draw(); }
$('#undo').onclick = () => step(S.undo, S.redo); $('#redo').onclick = () => step(S.redo, S.undo);
addEventListener('keydown', e => { if (/INPUT|TEXTAREA|SELECT/.test((e.composedPath()[0] || e.target).tagName || '')) return; if ((e.metaKey || e.ctrlKey) && e.key === 'z') { e.preventDefault(); e.shiftKey ? step(S.redo, S.undo) : step(S.undo, S.redo); } if (['Delete', 'Backspace'].includes(e.key) && S.sel) remove(); if (e.key === 'Escape') { S.place = null; S.sel = null; draw(); } }, { signal: off.signal });

/* ---------- drawing ---------- */
const mc = document.createElement('canvas').getContext('2d');
const measure = (s, size) => { mc.font = `100px "${style().font}", sans-serif`; return (mc.measureText(s).width / 100) * size; };
const target = () => { const s = S.sel, f = floor(); if (!s) return null; return s.kind === 'room' || s.kind === 'edge' ? f.rooms.find(r => r.id === s.id) : f[{ open: 'openings', fix: 'fixtures', label: 'labels' }[s.kind]].find(o => o.id === s.id); };
function fit() { const b = E.extent(floor()), r = cv.getBoundingClientRect(), W = r.width || innerWidth, H = r.height || innerHeight - 200; const k = Math.min((W - 40) / b.w, (H - 40) / b.h, 160); S.view = { k, x: W / 2 - (b.x0 + b.w / 2) * k, y: H / 2 - (b.y0 + b.h / 2) * k }; }
const toW = (x, y) => [(x - S.view.x) / S.view.k, (y - S.view.y) / S.view.k], toS = ([x, y]) => [x * S.view.k + S.view.x, y * S.view.k + S.view.y];
function draw() {
  const st = style(), f = floor();
  $('#floors').innerHTML = S.plan.floors.map((x, i) => `<button data-f="${i}" class="${i === S.floor ? 'on' : ''}">${esc(x.name)}</button>`).join('') + '<button data-f="+" aria-label="Ny etasje">+</button>';
  $('#undo').disabled = !S.undo.length; $('#redo').disabled = !S.redo.length;
  $('#hint').hidden = !S.place; if (S.place) { $('#hint').innerHTML = `${esc(S.place.hint)} <button>Avbryt</button>`; $('#hint button').onclick = () => { S.place = null; draw(); }; }
  const w = (S.plan.warnings || []).length + open().length; $('#warn').hidden = !w || S.tab !== 'edit' || !!S.place; $('#warn').textContent = `${w} å sjekke`;
  const paper = S.tab === 'style' || S.tab === 'export'; $('#page').hidden = !paper; cv.style.visibility = paper ? 'hidden' : '';
  if (paper) $('#page').innerHTML = E.renderPage(S.plan, S.floor, st, { measure }); else canvas(st, f);
  tabs(); drawPanel(); if (!paper) reveal();
}
/** Keeps the selected item clear of the panel that just opened. */
function reveal() {
  const t = target(); if (!t || g) return; const r = cv.getBoundingClientRect(), b = t.polygon && E.bbox(t.polygon), e = S.sel.kind === 'edge' && E.edges(t.polygon)[S.sel.i];
  const [x, y] = toS(e ? [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2] : b ? [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2] : [t.x, t.y]), m = 50, dx = x < m ? m - x : x > r.width - m ? r.width - m - x : 0, dy = y < m ? m - y : y > r.height - m ? r.height - m - y : 0;
  if (dx || dy) { S.view = { ...S.view, x: S.view.x + dx, y: S.view.y + dy }; canvas(); }
}
function canvas(st = style(), f = floor()) {
  const px = 100, d = E.drawFloor(f, { ...st, showLoose: true }, { px, labelM: st.labelSize / E.commonScale(S.plan, st), measure }), v = S.view, s = S.sel, t = target(); let o = '';
  const circ = ([x, y], id, r = 11, c = '') => `<circle data-h="${id}" cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="#8B5A3A" stroke-width="3" ${c}/>`;
  if (t && s.kind !== 'room' && s.kind !== 'edge') {
    const w = (t.w || 0.8) / 2, h = (s.kind === 'open' ? t.t + 0.06 : t.d || 0.3) / 2, c = [[-w, -h], [w, -h], [w, h], [-w, h]].map(([a, b]) => { const p = E.rot([a, b], t.angle || 0); return toS([t.x + p[0], t.y + p[1]]); });
    o = `<polygon points="${c}" fill="#8B5A3A22" stroke="#8B5A3A" stroke-width="2"/>`; if (s.kind === 'fix') o += circ(c[2], 'size');
  } else if (t) {
    const p = t.polygon, sp = p.map(toS); o = `<polygon points="${sp}" fill="#8B5A3A14" stroke="#8B5A3A" stroke-width="2"/>`;
    E.edges(p).forEach(e => { const a = toS(e.a), b = toS(e.b), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], on = s.kind === 'edge' && s.i === e.i; if (on) o += `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="#8B5A3A" stroke-width="6"/>`; if (e.len * v.k > 26 || on) o += circ(m, `e${e.i}`, 10, on ? 'style="fill:#8B5A3A"' : ''); });
    const b = E.bbox(p), c = toS([(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]); o += `<g data-h="move"><circle cx="${c[0]}" cy="${c[1]}" r="17" fill="#8B5A3A"/><path d="M${c[0] - 8} ${c[1]}h16M${c[0]} ${c[1] - 8}v16" stroke="#fff" stroke-width="2.5"/></g>`;
  }
  for (const x of f.fixtures) if (x.ai && !S.seen?.has(x.id)) { const [a, b] = toS([x.x, x.y]); o += `<g pointer-events="none"><circle cx="${a}" cy="${b}" r="13" fill="#d9a866" stroke="#fff" stroke-width="2"/><text x="${a}" y="${b + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#2b1d0e">AI</text></g>`; }
  cv.innerHTML = `<style>${d.css}</style><g transform="translate(${v.x} ${v.y}) scale(${v.k / px})">${d.body}</g>${o}`;
}

/* ---------- touch ---------- */
const ptr = new Map(); let g = null;
const pt = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
function hit(p) {
  const f = floor(), pad = 10 / S.view.k, loc = o => E.rot([p[0] - o.x, p[1] - o.y], -(o.angle || 0));
  for (const o of f.openings) { const [x, y] = loc(o); if (Math.abs(x) < o.w / 2 + pad / 2 && Math.abs(y) < o.t / 2 + pad) return { kind: 'open', id: o.id }; }
  for (const o of f.labels) if (Math.abs(p[0] - o.x) < 0.7 && Math.abs(p[1] - o.y) < 0.25 + pad) return { kind: 'label', id: o.id };
  const c = f.fixtures.filter(o => { const [x, y] = loc(o); return Math.abs(x) < o.w / 2 + pad / 3 && Math.abs(y) < o.d / 2 + pad / 3; }).sort((a, b) => a.w * a.d - b.w * b.d);
  if (c.length) return { kind: 'fix', id: c[0].id };
  const r = f.rooms.filter(o => E.inPoly(p, o.polygon)).sort((a, b) => E.area(a.polygon) - E.area(b.polygon))[0]; return r ? { kind: 'room', id: r.id } : null;
}
cv.addEventListener('pointerdown', e => {
  try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ } ptr.set(e.pointerId, pt(e));
  if (ptr.size === 2) { if (g?.before && g.moved) commit(g.before); const [a, b] = [...ptr.values()]; g = { type: 'pinch', d: E.dist(a, b), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], v: { ...S.view } }; return; }
  const p = pt(e), w = toW(...p), h = e.target.closest?.('[data-h]')?.dataset.h, t = target(); g = { type: 'pan', p, v: { ...S.view }, moved: false };
  if (h && t) { g = { type: h === 'size' ? 'size' : h === 'move' ? 'room' : 'edge', i: +h.slice(1), p, w, last: w, moved: false, before: snap(), o: structuredClone(t) }; return; }
  const k = !S.place && hit(w); if (k && S.sel && k.id === S.sel.id && k.kind !== 'room') g = { type: 'obj', p, w, moved: false, before: snap(), o: structuredClone(t) };
});
cv.addEventListener('pointermove', e => {
  if (!ptr.has(e.pointerId) || !g) return; const p = pt(e); ptr.set(e.pointerId, p); const v = S.view;
  if (g.type === 'pinch') { if (ptr.size < 2) return; const [a, b] = [...ptr.values()], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], k = Math.max(12, Math.min(500, (g.v.k * E.dist(a, b)) / g.d)); S.view = { k, x: m[0] - ((g.m[0] - g.v.x) / g.v.k) * k, y: m[1] - ((g.m[1] - g.v.y) / g.v.k) * k }; return canvas(); }
  if (!g.moved && E.dist(p, g.p) < 6) return; g.moved = true;
  if (g.type === 'pan') { S.view = { k: v.k, x: g.v.x + p[0] - g.p[0], y: g.v.y + p[1] - g.p[1] }; return canvas(); }
  const w = toW(...p), t = target(), f = floor(); if (!t) return; const dx = w[0] - g.w[0], dy = w[1] - g.w[1];
  if (g.type === 'obj') { t.x = g.o.x + dx; t.y = g.o.y + dy; if (S.sel.kind === 'open') { t.free = true; E.snapOpening(f, t, 3); } else if (S.sel.kind === 'fix') E.snapFixture(f, t); }
  if (g.type === 'size') { const q = E.rot([w[0] - g.o.x, w[1] - g.o.y], -g.o.angle), W = Math.max(0.2, Math.round((q[0] + g.o.w / 2) * 20) / 20), H = Math.max(0.05, Math.round((q[1] + g.o.d / 2) * 20) / 20); resize(t, g.o, W, H); }
  if (g.type === 'room') { t.polygon = g.o.polygon.map(([x, y]) => [x + dx, y + dy]); }
  if (g.type === 'edge') { const ed = E.edges(t.polygon)[g.i], d = (w[0] - g.last[0]) * ed.out[0] + (w[1] - g.last[1]) * ed.out[1]; const keep = snap(); E.moveEdge(f, t, g.i, d); g.last = w; const bad = f.rooms.some(r => { const b = E.bbox(r.polygon); return b.w < 0.4 || b.h < 0.4; }); if (bad) { S.plan = JSON.parse(keep); } else E.resnap(f); }
  canvas();
});
const up = e => {
  if (!ptr.delete(e.pointerId) || !g) return; if (g.type === 'pinch') { g = ptr.size ? { type: 'idle' } : null; return; }
  const p = pt(e), w = toW(...p), f = floor();
  if (!g.moved && g.type !== 'idle' && e.type !== 'pointercancel') {
    if (S.place) return doPlace(w);
    if (g.type === 'edge') { S.sel = { kind: 'edge', id: S.sel.id, i: g.i }; S.tab = 'edit'; } else if (g.type !== 'size') { S.sel = g.type === 'room' ? hitUnder(w) : hit(w); S.tab = 'edit'; }
  } else if (g.before) {
    if (g.type === 'room') { const t = target(), ex = E.isOpenAir(t.type); if (!ex) E.alignRooms(f, { tol: 0.12 }); const id = t.id; f.fixtures.forEach((x, i) => { if (E.inPoly([x.x, x.y], g.o.polygon)) { const n = f.rooms.find(r => r.id === id).polygon[0]; x.x += n[0] - g.o.polygon[0][0]; x.y += n[1] - g.o.polygon[0][1]; } }); E.resnap(f); }
    if (g.type === 'edge') { E.alignRooms(f, { tol: 0.05, rounds: 2 }); const n = target().polygon.length; f.rooms.forEach(r => { r.polygon = E.tidyPolygon(r.polygon); }); if (target().polygon.length !== n) S.sel = { kind: 'room', id: S.sel.id }; E.resnap(f); f.fixtures.forEach(x => E.snapFixture(f, x, 0.2, false)); }
    commit(g.before);
  }
  g = null; draw();
};
const hitUnder = w => { const h = hit(w); return h && h.kind !== 'room' ? h : S.sel; };
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
cv.addEventListener('wheel', e => { e.preventDefault(); const p = pt(e), v = S.view, k = Math.max(12, Math.min(500, v.k * Math.exp(-e.deltaY * 0.0015))); S.view = { k, x: p[0] - ((p[0] - v.x) / v.k) * k, y: p[1] - ((p[1] - v.y) / v.k) * k }; canvas(); }, { passive: false });
function resize(t, o, W, H) { const c = E.rot([(W - o.w) / 2, (H - o.d) / 2], o.angle); t.w = W; t.d = H; t.x = o.x + c[0]; t.y = o.y + c[1]; }
function doPlace(w) {
  const P = S.place, f = floor(); g = null; let ok = true;
  edit(() => {
    if (P.kind === 'open') { const o = { id: E.uid(), kind: P.type, x: w[0], y: w[1], w: { door: 0.9, double: 1.6, sliding: 1.8, window: 1.2, opening: 1.2, garage: 2.5 }[P.type], t: 0.1, side: 1, hinge: -1, free: true }; ok = E.snapOpening(f, o, 1); if (!ok) return; E.defaultSwing(f, o); f.openings.push(o); S.sel = { kind: 'open', id: o.id }; }
    if (P.kind === 'fix') { const d = E.FIXTURES[P.type], o = { id: E.uid(), type: P.type, x: w[0], y: w[1], w: d.w, d: d.d, angle: 0 }; E.snapFixture(f, o, 0.9); f.fixtures.push(o); S.sel = { kind: 'fix', id: o.id }; }
    if (P.kind === 'room') { const n = f.rooms.filter(r => r.type === P.type).length, r = E.newRoom(P.type, E.rect(w[0] - 1.5, w[1] - 1.5, 3, 3)); if (n && P.type === 'soverom') r.name += ` ${n + 1}`; f.rooms.push(r); if (!E.isOpenAir(P.type)) E.alignRooms(f, { tol: 0.15 }); E.resnap(f); S.sel = { kind: 'room', id: r.id }; }
    if (P.kind === 'label') { const o = { id: E.uid(), text: 'Tekst', x: w[0], y: w[1] }; f.labels.push(o); S.sel = { kind: 'label', id: o.id }; }
  });
  if (!ok) return toast('Trykk nærmere en vegg'); S.place = null; S.tab = 'edit'; draw();
}
function remove() { const s = S.sel; edit(() => { const f = floor(); if (s.kind === 'room' || s.kind === 'edge') { const r = target(); f.fixtures = f.fixtures.filter(x => !E.inPoly([x.x, x.y], r.polygon)); f.rooms = f.rooms.filter(x => x !== r); f.openings = f.openings.filter(o => E.snapOpening(f, o, 0.4)); } else { const k = { open: 'openings', fix: 'fixtures', label: 'labels' }[s.kind]; f[k] = f[k].filter(o => o.id !== s.id); } S.sel = null; }); }

/* ---------- panels ---------- */
const ICON = { edit: 'M4 20l4-1L19 8l-3-3L5 16zM14 7l3 3', room: 'M4 4h16v16H4zM12 4v7M12 15v5M4 12h5', open: 'M5 21V4h9v17M14 6l5 2v13M3 21h18M11 12v1', fix: 'M4 11V8a3 3 0 013-3h10a3 3 0 013 3v3M3 11h18v6H3zM6 17v3M18 17v3', style: 'M12 3a9 9 0 100 18c1.5 0 2-1 1.5-2-.6-1.300.3-2.500 1.700-2.500H18a3 3 0 003-3A9 9 0 0012 3zM8 10h.01M12 7h.01M16 10h.01', export: 'M12 15V4M8 8l4-4 4 4M5 13v7h14v-7' };
const TABS = [['edit', 'Rediger'], ['room', 'Rom'], ['open', 'Dør/vindu'], ['fix', 'Innredning'], ['style', 'Stil'], ['export', 'Eksport']];
function tabs() { $('#tabs').innerHTML = TABS.map(([k, n]) => `<button data-t="${k}" class="${S.tab === k ? 'on' : ''}"><svg viewBox="0 0 24 24"><path d="${ICON[k]}"/></svg>${n}</button>`).join(''); }
$('#tabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.tab = b.dataset.t; S.place = null; if (S.tab !== 'edit') S.sel = null; shots = null; draw(); };
$('#floors').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.f === '+') { edit(() => { const i = E.FLOOR_ORDER.indexOf(S.plan.floors.at(-1).name); S.plan.floors.push(E.newFloor(E.FLOOR_ORDER[i + 1] || 'Loft')); S.floor = S.plan.floors.length - 1; S.sel = null; }); return fit(), draw(); } const i = +b.dataset.f; if (i === S.floor && S.tab === 'edit') { S.sel = null; S.floorPanel = !S.floorPanel; } else { S.floor = i; S.sel = null; S.floorPanel = false; } fit(); draw(); };
$('#light').onclick = $('#light').onkeydown = () => { $('#light').hidden = true; };
$('#warn').onclick = () => { S.warnOpen = true; drawPanel(); };
const head = t => `<div class="head"><h2>${esc(t)}</h2><button class="x" data-a="close" aria-label="Lukk">×</button></div>`;
const num = (n, k, v) => `<div class="num"><span>${n}</span><button data-a="dec" data-k="${k}" aria-label="Mindre">−</button><input inputmode="decimal" data-k="${k}" value="${Math.round(v * 100)}" aria-label="${n} i cm"><button data-a="inc" data-k="${k}" aria-label="Større">+</button></div>`;
const btn = (a, n, c = '') => `<button class="btn ${c}" data-a="${a}">${n}</button>`;
const OPEN = { door: 'Dør', double: 'Dobbeltdør', sliding: 'Skyvedør', window: 'Vindu', opening: 'Åpning', garage: 'Garasjeport' };
let shots = null;
/** Claude's findings that nobody has ticked off yet. */
const open = () => (S.host.review?.items || []).filter(i => !S.done.has(i.key));
const LEVEL = { error: 'Feil', check: 'Sjekk', added: 'Lagt til', info: 'Endret' };
function checklist() {
  const r = S.host.review || {}, items = open(), rooms = new Map(S.plan.floors.flatMap((f, fi) => f.rooms.map(x => [x.id, [fi, x]])));
  let h = head('Sjekk dette') + (r.summary ? `<p class="note"><strong>Claude:</strong> ${esc(r.summary)}</p>` : '');
  h += items.map(i => { const at = rooms.get(i.room); return `<div class="chk ${esc(i.level)}"><div><span class="lv">${LEVEL[i.level] || 'Sjekk'}</span>${at ? ` <span class="note">${esc(at[1].name)}</span>` : ''}<p>${esc(i.text)}</p></div><div class="row">${at ? `<button class="btn" data-goto="${esc(i.key)}">Vis</button>` : ''}<button class="btn" data-ok="${esc(i.key)}">OK</button></div></div>`; }).join('');
  h += (S.plan.warnings || []).map(w => `<div class="chk check"><div><span class="lv">Skanner</span><p>${esc(w)}</p></div></div>`).join('');
  return h + `<div class="row">${btn('warnDone', 'Alt er sjekket', 'pri')}</div>`;
}
function drawPanel() {
  const s = S.sel, t = target(); let h = '';
  if (S.warnOpen) h = checklist();
  else if (S.tab === 'room') h = head('Legg til rom') + `<div class="row">${Object.entries(E.ROOM_TYPES).map(([k, [n]]) => `<button class="chip" data-room="${k}">${n}</button>`).join('')}<button class="chip" data-room="label">Fri tekst</button></div>`;
  else if (S.tab === 'open') h = head('Legg til dør eller vindu') + `<div class="row">${Object.entries(OPEN).map(([k, n]) => `<button class="chip" data-open="${k}">${n}</button>`).join('')}</div>`;
  else if (S.tab === 'fix') h = head('Legg til innredning') + `<div class="row scroll">${Object.entries(E.FIXTURE_CATS).map(([k, n]) => `<button class="chip ${S.cat === k ? 'on' : ''}" data-cat="${k}">${n}</button>`).join('')}</div><div class="grid">${Object.entries(E.FIXTURES).filter(([, d]) => d.cat === S.cat).map(([k, d]) => { const m = Math.max(d.w, d.d) * 0.62; return `<button class="tile" data-fix="${k}"><svg viewBox="${-m} ${-m} ${2 * m} ${2 * m}"><style>#panel .f{fill:#fff;stroke:#222;stroke-width:${m / 28}}#panel .l{fill:none;stroke:#222;stroke-width:${m / 34}}#panel .w{fill:#222}#panel .dash{fill:none;stroke:#222;stroke-width:${m / 28};stroke-dasharray:${m / 9}}#panel .ft{fill:#222;font-family:sans-serif}</style>${d.draw(d.w, d.d).replaceAll('class="', `style="stroke-width:${(m / 30).toFixed(3)}" class="`)}</svg>${d.name}</button>`; }).join('')}</div>`;
  else if (S.tab === 'style') h = stylePanel(); else if (S.tab === 'export') h = exportPanel();
  else if (S.floorPanel) h = head('Etasje') + `<label class="f">Navn<input data-floor value="${esc(floor().name)}"></label><div class="row">${[...E.FLOOR_ORDER.slice(0, 4), 'Loft', 'Underetasje', 'Leilighet'].map(n => `<button class="chip" data-fname="${n}">${n}</button>`).join('')}</div><div class="row">${S.plan.floors.length > 1 ? btn('floorDel', 'Slett etasje', 'bad') : ''}</div>`;
  else if (t && s.kind === 'room') h = head(t.name) + `<label class="f">Navn<input data-name value="${esc(t.name)}"></label><div class="row scroll">${Object.entries(E.ROOM_TYPES).map(([k, [n]]) => `<button class="chip ${t.type === k ? 'on' : ''}" data-type="${k}">${n}</button>`).join('')}</div><div class="row">${btn('hide', t.hideName ? 'Vis navn' : 'Skjul navn')}${btn('del', 'Slett rom', 'bad')}</div><p class="note">Dra i en sirkel for å flytte veggen. Trykk på den for mål og deling.</p>`;
  else if (t && s.kind === 'edge') { const e = E.edges(t.polygon)[s.i]; h = head(`Vegg i ${t.name}`) + `<div class="row"><label class="f">Målt lengde (cm)<input inputmode="decimal" data-len value="${Math.round(e.len * 100)}"></label></div><div class="row">${btn('calib', 'Skaler hele boligen etter målet', 'pri')}${btn('split', 'Del veggen i to')}</div><p class="note">Mål én lang vegg med laser. Alle etasjer skaleres likt; dører og innredning beholder størrelsen.</p>`; }
  else if (t && s.kind === 'open') h = head(OPEN[t.kind]) + `<div class="row scroll">${Object.entries(OPEN).map(([k, n]) => `<button class="chip ${t.kind === k ? 'on' : ''}" data-okind="${k}">${n}</button>`).join('')}</div><div class="row">${num('Bredde', 'w', t.w)}${['door', 'double'].includes(t.kind) ? btn('side', 'Snu retning') : ''}${t.kind === 'door' ? btn('hinge', 'Bytt hengsel') : ''}${btn('del', 'Slett', 'bad')}</div>`;
  else if (t && s.kind === 'fix') h = head(E.FIXTURES[t.type]?.name || 'Innredning') + `<div class="row">${num('Bredde', 'w', t.w)}${num('Dybde', 'd', t.d)}</div><div class="row">${btn('rot', 'Roter 90°')}${btn('rot15', 'Roter 15°')}${btn('mirror', 'Speil')}${btn('dup', 'Dupliser')}${btn('del', 'Slett', 'bad')}</div>`;
  else if (t && s.kind === 'label') h = head('Tekst') + `<label class="f">Tekst<input data-label value="${esc(t.text)}"></label><div class="row">${btn('del', 'Slett', 'bad')}</div>`;
  if (S.photos?.length && S.tab === 'edit' && !S.warnOpen && (!t || s.kind === 'room' || s.kind === 'edge')) h += photoStrip(t);
  if (!h && !floor().rooms.length) h = '<h2>Ingen rom ennå</h2><p class="note">Skann boligen, eller velg «Rom» for å tegne for hånd.</p>';
  if (!h) h = `<h2>Rediger plantegningen</h2><p class="note">Klikk på et rom, en dør, et vindu eller et møbel for å endre det. Dra på tom bakgrunn for å flytte tegningen, og rull for å zoome.</p><p class="note"><kbd>Ctrl</kbd> + <kbd>Z</kbd> angrer. <kbd>Delete</kbd> sletter det du har valgt.</p>`;
  const y = panel.dataset.key === S.tab + (s?.id || '') ? panel.scrollTop : 0; panel.dataset.key = S.tab + (s?.id || ''); panel.hidden = !h; panel.innerHTML = h; panel.scrollTop = y;
}
function photoStrip(room) {
  const list = S.photos.filter(p => !room || p.room === room.id).slice(0, 24); if (!list.length) return room ? '<h3>Bilder fra skannen</h3><p class="note">Ingen bilder av dette rommet.</p>' : '';
  return `<h3>${room ? 'Bilder av rommet' : 'Bilder fra skannen'}</h3><div class="photos">${list.map(p => `<button data-photo="${esc(p.url)}"><img loading="lazy" src="${esc(p.url)}" alt="Bilde fra skannen"></button>`).join('')}</div>`;
}
const CNAMES = { wall: 'Vegger', dry: 'Tørre rom', wet: 'Våtrom', outdoor: 'Uteplass', fixture: 'Innredning', line: 'Streker', label: 'Romnavn', text: 'Tittel og tekst', background: 'Bakgrunn' };
function stylePanel() {
  const s = style(), lg = (k, n) => `<div class="row">${s.logos[k] ? `<img class="logo" src="${esc(s.logos[k])}" alt="">` : ''}<label class="btn">${s.logos[k] ? 'Bytt' : 'Last opp'} ${n}<input type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" data-logo="${k}" hidden></label>${s.logos[k] ? btn(`rmlogo:${k}`, 'Fjern') : ''}<div class="num"><span>Bredde</span><input inputmode="numeric" data-lw="${k}" value="${s.logoWidth[k]}" aria-label="Logobredde"></div></div>`;
  const sw = (k, n) => `<label class="sw"><input type="checkbox" data-sw="${k}" ${s[k] ? 'checked' : ''}>${n}</label>`, rg = (k, n, a, b) => `<label class="f">${n}<input type="range" min="${a}" max="${b}" value="${s[k]}" data-rg="${k}"></label>`;
  return `<div class="row scroll">${S.styles.map(x => `<button class="chip ${x.id === s.id ? 'on' : ''}" data-style="${esc(x.id)}">${esc(x.name)}</button>`).join('')}<button class="chip" data-a="newStyle">+ Ny stil</button></div>
  <div class="row"><label class="f">Navn på stil<input data-sname value="${esc(s.name)}"></label><label class="f">Skrift<select data-font>${[...new Set([...E.FONTS, s.font])].map(f => `<option ${f === s.font ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select></label><label class="f">Side<select data-page>${Object.entries(E.PAGES).map(([k, [n]]) => `<option value="${k}" ${s.page === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div>
  <h3>Farger</h3><div class="colors">${Object.entries(CNAMES).map(([k, n]) => `<label><input type="color" data-col="${k}" value="${esc(s.colors[k])}">${n}</label>`).join('')}</div>
  <h3>Logoer</h3>${lg('topRight', 'logo oppe til høyre')}${lg('bottomLeft', 'logo nede til venstre')}
  <h3>Størrelser</h3><div class="row">${rg('planSize', 'Plantegning', 60, 125)}${rg('labelSize', 'Romnavn', 16, 56)}${rg('titleSize', 'Tittel', 30, 90)}</div>
  <h3>Vis på tegningen</h3><div class="row">${sw('title', 'Etasjenavn')}${sw('showLoose', 'Møbler')}${sw('uppercase', 'Store bokstaver')}${sw('showDims', 'Rommål')}${sw('showArea', 'Areal')}</div>
  <label class="f">Tekst nederst<textarea rows="3" data-disc>${esc(s.disclaimer.join('\n'))}</textarea></label>
  <div class="row"><label class="btn">Last opp egen skrift<input type="file" accept=".woff2,.woff,.ttf,.otf" data-fontfile hidden></label>${btn('copyStyle', 'Dupliser stil')}${S.styles.length > 1 ? btn('delStyle', 'Slett stil', 'bad') : ''}</div>`;
}
function exportPanel() {
  const n = S.plan.floors.filter(f => f.rooms.length).length;
  return `<div class="head"><h2>${n} ${n === 1 ? 'etasje' : 'etasjer'} i stilen ${esc(style().name)}</h2></div><div class="row">${S.host.deliver ? btn('deliver', `Lever ${(S.host.formats || ['jpg']).map(f => f.toUpperCase()).join(' + ')}`, 'pri') : ''}${btn('jpg', 'JPG per etasje', S.host.deliver ? '' : 'pri')}${S.host.demo ? '' : btn('png', 'PNG') + btn('pdf', 'PDF') + btn('svg', 'SVG')}</div>${S.host.demo ? '<p class="note">Eksempelbolig fra en simulert skann. Hold fingeren på et bilde for å lagre det.</p>' : ''}${shots ? `<div class="shots">${shots.map(f => `<figure>${f.mime === 'image/jpeg' ? `<img src="${f.url}" alt="${esc(f.name)}">` : ''}<figcaption><a download="${esc(f.name)}" href="${f.url}">${esc(f.name)}</a></figcaption></figure>`).join('')}</div>` : ''}`;
}
const cur = () => { const t = target(); return S.sel?.kind === 'fix' || S.sel?.kind === 'open' ? t : null; };
const setNum = (k, v) => edit(() => { const t = cur(); if (!t) return; v = Math.max(k === 'w' ? 0.2 : 0.04, Math.min(12, v)); if (S.sel.kind === 'open') { t.w = v; E.snapOpening(floor(), t); } else { const o = { ...t }; resize(t, o, k === 'w' ? v : t.w, k === 'd' ? v : t.d); } });
const ACT = {
  close() { S.sel = null; S.floorPanel = false; S.warnOpen = false; S.tab = 'edit'; }, rebuild() { send({ type: 'rebuild' }); }, warnDone() { open().forEach(i => S.done.add(i.key)); S.plan.floors.forEach(f => f.fixtures.forEach(x => { if (x.ai) S.seen.add(x.id); })); S.plan.reviewed = [...S.done]; S.plan.warnings = []; S.warnOpen = false; save(); }, del: () => remove(),
  hide: () => edit(() => { target().hideName = !target().hideName; }), split: () => edit(() => { E.splitEdge(target(), S.sel.i); S.sel = { kind: 'room', id: S.sel.id }; }),
  calib() { const e = E.edges(target().polygon)[S.sel.i], v = parseFloat($('[data-len]').value.replace(',', '.')) / 100; if (!(v > 0.3) || v / e.len > 1.6 || v / e.len < 0.6) return toast('Sjekk målet – det avviker for mye'); edit(() => E.calibrate(S.plan, v / e.len)); fit(); toast(`Skalert ${(100 * (v / e.len - 1)).toFixed(1).replace('.', ',')} %`); },
  side: () => edit(() => { target().side *= -1; }), hinge: () => edit(() => { target().hinge *= -1; }), rot: () => edit(() => { target().angle = E.normAngle(target().angle + Math.PI / 2); }), rot15: () => edit(() => { target().angle = E.normAngle(target().angle + Math.PI / 12); }),
  mirror: () => edit(() => { target().mirror = !target().mirror; }), dup: () => edit(() => { const c = { ...structuredClone(target()), id: E.uid() }; c.x += 0.3; c.y += 0.3; floor().fixtures.push(c); S.sel = { kind: 'fix', id: c.id }; }),
  floorDel: () => edit(() => { S.plan.floors.splice(S.floor, 1); S.floor = Math.max(0, S.floor - 1); S.floorPanel = false; }),
  newStyle: () => addStyle(E.makeStyle({ id: E.uid(), name: 'Ny stil' })), copyStyle: () => addStyle({ ...structuredClone(style()), id: E.uid(), name: `${style().name} kopi` }),
  delStyle() { if (E.PRESETS.some(p => p.id === S.styleId)) return toast('Innebygde stiler kan ikke slettes'); S.styles = S.styles.filter(s => s.id !== S.styleId); S.styleId = S.styles[0].id; saveStyles(); save(); },
  jpg: () => doExport('jpg'), png: () => doExport('png'), pdf: () => doExport('pdf'), svg: () => doExport('svg'), deliver: () => doExport(S.host.formats?.length ? S.host.formats : ['jpg'], true),
};
function addStyle(s) { S.styles.unshift(s); S.styleId = s.id; saveStyles(); save(); }
const setStyle = fn => { fn(style()); saveStyles(); $('#page').innerHTML = E.renderPage(S.plan, S.floor, style(), { measure }); };
panel.addEventListener('click', e => {
  const ok = e.target.closest('[data-ok]'), go = e.target.closest('[data-goto]');
  if (ok) { S.done.add(ok.dataset.ok); S.plan.reviewed = [...S.done]; save(); if (!open().length && !(S.plan.warnings || []).length) S.warnOpen = false; draw(); return; }
  if (go) { const i = (S.host.review?.items || []).find(x => x.key === go.dataset.goto), fi = S.plan.floors.findIndex(f => f.rooms.some(r => r.id === i?.room)); if (fi < 0) return;
    if (fi !== S.floor) { S.floor = fi; fit(); } const fx = i.fixture && S.plan.floors[fi].fixtures.find(x => x.id === i.fixture); if (fx) S.seen.add(fx.id); S.sel = fx ? { kind: 'fix', id: fx.id } : { kind: 'room', id: i.room }; S.warnOpen = false; S.tab = 'edit'; draw(); return; }
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.photo) { const l = $('#light'); l.hidden = false; l.innerHTML = `<img src="${esc(d.photo)}" alt="Bilde fra skannen">`; return l.focus(); }
  if (d.a === 'inc' || d.a === 'dec') return setNum(d.k, cur()[d.k] + (d.a === 'inc' ? 0.05 : -0.05));
  if (d.a?.startsWith('rmlogo:')) { style().logos[d.a.slice(7)] = null; saveStyles(); return draw(); }
  if (d.a) { ACT[d.a]?.(); return draw(); }
  if (d.room) S.place = d.room === 'label' ? { kind: 'label', hint: 'Trykk der teksten skal stå' } : { kind: 'room', type: d.room, hint: 'Trykk der rommet skal ligge' };
  if (d.open) S.place = { kind: 'open', type: d.open, hint: 'Trykk på veggen' }; if (d.fix) S.place = { kind: 'fix', type: d.fix, hint: 'Trykk der den skal stå' };
  if (S.place) { S.tab = 'edit'; S.sel = null; S.floorPanel = false; return draw(); }
  if (d.cat) S.cat = d.cat; if (d.style) { S.styleId = d.style; save(); } if (d.fname) return edit(() => { floor().name = d.fname; });
  if (d.type) return edit(() => { const t = target(), std = Object.values(E.ROOM_TYPES).some(([n]) => t.name.replace(/ \d+$/, '') === n); t.type = d.type; if (std) t.name = E.ROOM_TYPES[d.type][0]; E.resnap(floor()); });
  if (d.okind) return edit(() => { target().kind = d.okind; }); draw();
});
panel.addEventListener('input', e => { const d = e.target.dataset, v = e.target.value; if (d.col) setStyle(s => { s.colors[d.col] = v; }); if (d.rg) setStyle(s => { s[d.rg] = +v; }); if ('disc' in d) setStyle(s => { s.disclaimer = v.split('\n').slice(0, 5); }); });
panel.addEventListener('change', async e => {
  const d = e.target.dataset, v = e.target.value.trim(), file = e.target.files?.[0];
  if (d.k) { const n = parseFloat(v.replace(',', '.')); return n > 0 ? setNum(d.k, n / 100) : draw(); }
  if ('name' in d) return edit(() => { target().name = v || E.ROOM_TYPES[target().type][0]; const k = E.typeFromName(v); if (k && target().type === 'annet') target().type = k; });
  if ('label' in d) return edit(() => { target().text = v; }); if ('floor' in d) return edit(() => { floor().name = v || floor().name; });
  if ('sname' in d) { style().name = v || 'Uten navn'; saveStyles(); return draw(); } if ('font' in d) { style().font = v; saveStyles(); await ready(); return draw(); }
  if ('page' in d) { style().page = v; saveStyles(); return draw(); } if (d.sw) { style()[d.sw] = e.target.checked; saveStyles(); return draw(); }
  if (d.lw) { style().logoWidth[d.lw] = Math.max(60, Math.min(1200, +v || 300)); saveStyles(); return draw(); }
  if (d.logo && file) { if (file.size > 3e6) return toast('Logoen er for stor (maks 3 MB)'); style().logos[d.logo] = await dataURL(file); saveStyles(); return draw(); }
  if ('fontfile' in d && file) { const name = file.name.replace(/\.\w+$/, '').replace(/[^\w æøåÆØÅ-]/g, ' ').trim(); style().font = name; style().fontData = await dataURL(file); await ready(); saveStyles(); draw(); }
});
const dataURL = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });
let tt; function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 2600); }

/* ---------- fonts and export ---------- */
function fontCss(st) {
  if (st.fontData && /^data:[\w/.+-]*;base64,[A-Za-z0-9+/=]+$/.test(st.fontData) && !E.FONTS.includes(st.font)) return `@font-face{font-family:'${st.font.replace(/[^\w æøåÆØÅ-]/g, '')}';src:url(${st.fontData})}`;
  return Object.entries(FONT_DATA[st.font] || {}).map(([w, b]) => `@font-face{font-family:'${st.font}';font-weight:${w};src:url(data:font/woff2;base64,${b}) format('woff2')}`).join('');
}
async function ready() { const s = style(); if (s.fontData && !E.FONTS.includes(s.font)) { try { const f = new FontFace(s.font, `url(${s.fontData})`); document.fonts.add(await f.load()); } catch { toast('Skriften kunne ikke leses'); } } try { await Promise.all([400, 700].map(w => document.fonts.load(`${w} 20px "${s.font}"`))); } catch { /* falls back to sans-serif */ } }
const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768)); return btoa(s); };
async function jpeg(svg, W, H, type = 'image/jpeg') {
  const im = new Image(); im.src = 'data:image/svg+xml;base64,' + b64(new TextEncoder().encode(svg)); await im.decode();
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
  // Safari can paint an SVG before its embedded font is ready, so paint, wait, and paint again.
  for (let i = 0; i < 2; i++) { x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.drawImage(im, 0, 0, W, H); await new Promise(r => setTimeout(r, 160)); }
  return new Uint8Array(await (await new Promise(r => c.toBlob(r, type, 0.95))).arrayBuffer());
}
async function doExport(kinds, deliver = false) {
  const files = []; for (const k of [kinds].flat()) { const f = await render(k); if (!f) return; files.push(...f); }
  shots?.forEach(f => URL.revokeObjectURL(f.url)); shots = files.filter(f => f.mime.startsWith('image/')).map(f => ({ name: f.name, mime: f.mime, url: URL.createObjectURL(new Blob([f.data], { type: f.mime })) })); S.tab = 'export'; draw();
  send({ type: 'export', deliver, files }); toast(deliver ? 'Leveres …' : 'Ferdig');
}
async function render(kind) {
  const st = style(), [, W, H] = E.PAGES[st.page], idx = S.plan.floors.map((f, i) => i).filter(i => S.plan.floors[i].rooms.length); if (!idx.length) return toast('Ingen rom å eksportere');
  toast('Lager filer …'); await ready(); const base = (S.project.address || 'Plantegning').replace(/[^\wæøåÆØÅ .-]/g, '').trim(), files = [];
  if (!idx.length) return null;
  const svgs = idx.map(i => ({ n: S.plan.floors[i].name.replace(/[^\wæøåÆØÅ .-]/g, ''), s: E.renderPage(S.plan, i, st, { measure, fontCss: fontCss(st) }) }));
  if (kind === 'svg') svgs.forEach(v => files.push({ name: `${base} - ${v.n}.svg`, mime: 'image/svg+xml', data: new TextEncoder().encode(v.s) }));
  else if (kind === 'png') { for (const v of svgs) files.push({ name: `${base} - ${v.n}.png`, mime: 'image/png', data: await jpeg(v.s, W, H, 'image/png') }); }
  else { const js = []; for (const v of svgs) js.push({ ...v, w: W, h: H, data: await jpeg(v.s, W, H) }); if (kind === 'pdf') files.push({ name: `${base}.pdf`, mime: 'application/pdf', data: makePdf(js) }); else js.forEach(v => files.push({ name: `${base} - ${v.n}.jpg`, mime: 'image/jpeg', data: v.data })); }
  return files;
}
S.styles = mergeStyles([]);
const ro = new ResizeObserver(() => { if (!g) { fit(); canvas(); } }); ro.observe(cv); off.signal.addEventListener('abort', () => ro.disconnect());
return studio;
}
