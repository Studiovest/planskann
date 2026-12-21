// Web app: projects, editing, styles, phones and settings.
import qrcode from 'qrcode-generator';
import { mountStudio } from '../studio/main.js'; import * as E from '../engine/src/index.js'; import { noisyScan } from '../engine/test/house.js'; import { demoApi } from './demo.js';
import studioHtml from '../studio/studio.html'; import studioCss from '../studio/style.css';
const DEMO = !!globalThis.__PLANSKANN_DEMO__, $ = s => document.querySelector(s), app = $('#app'), layer = $('#layer');
const h = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`), enc = encodeURIComponent;
const ICON = { home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', list: 'M4 6h16M4 12h16M4 18h10', style: 'M12 3a9 9 0 100 18c1.500 0 2-1 1.500-2-.6-1.300.3-2.500 1.700-2.500H18a3 3 0 003-3A9 9 0 0012 3zM8 10h.01M12 7h.01M16 10h.01', phone: 'M8 3h8a1 1 0 011 1v16a1 1 0 01-1 1H8a1 1 0 01-1-1V4a1 1 0 011-1zM11 18h2', gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4', plus: 'M12 5v14M5 12h14', back: 'M15 5l-7 7 7 7' };
const ic = k => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[k]}"/></svg>`, topo = '<svg class="topo" aria-hidden="true"><use href="#topo"/></svg>';
const logo = `<span class="serif">PLAN</span><span class="bold">SKANN</span>`;
const STATUS = { new: 'Venter på skann', scanned: 'Klar for redigering', draft: 'Under arbeid', delivered: 'Levert' };
const chip = p => `<span class="chip ${p.status}">${STATUS[p.status] || p.status}</span>`, when = d => new Date(d).toLocaleDateString('nb', { day: 'numeric', month: 'short', year: 'numeric' });
const title = p => (p.address || 'Uten adresse') + (p.unit ? `, ${p.unit}` : ''), place = p => [p.postcode, p.city].filter(Boolean).join(' ');
let me = null, list = [], filter = 'all', leave = null, seq = 0;

async function live(p, { method = 'GET', json, body, type, raw } = {}) {
  const over = ['PUT', 'DELETE'].includes(method); // some web hosts block these, so they travel as POST
  const r = await fetch('/api/v1/' + p, { method: over ? 'POST' : method, headers: { 'x-planskann': '1', ...(over ? { 'x-http-method-override': method } : {}), ...(json ? { 'content-type': 'application/json' } : type ? { 'content-type': type } : {}) }, body: json ? JSON.stringify(json) : body });
  if (!r.ok) { const e = new Error((await r.json().catch(() => ({}))).error || 'Noe gikk galt'); e.status = r.status; if (r.status === 401 && me) { me = null; route(); } throw e; }
  return raw ? r.blob() : r.json();
}
const api = DEMO ? demoApi(E, noisyScan) : live;
const plans = new Map(); // drawings already fetched, by project and version
const planOf = p => { const k = `${p.id}:${p.rev}`; if (!plans.has(k)) { if (plans.size > 300) plans.clear(); plans.set(k, api('projects/' + p.id).then(x => x.plan).catch(e => { plans.delete(k); throw e; })); } return plans.get(k); };
let styleCache = null; const styleFor = async p => { const l = await (styleCache ||= styles()); return [...l, ...E.PRESETS].find(s => s.id === p.style) || E.PRESETS[1] || E.PRESETS[0]; };
const drawing = async (p, floor) => { const plan = p.plan || await planOf(p), s = await styleFor(p); return 'data:image/svg+xml,' + enc(E.renderPage(plan, Math.min(floor, plan.floors.length - 1), s)); };
/** Fills in the previews on the page as they scroll into view. */
function hydrate() { const io = new IntersectionObserver(es => es.forEach(e => { if (!e.isIntersecting) return; io.unobserve(e.target); const p = list.find(x => x.id === e.target.dataset.pv); if (p) drawing(p, 0).then(u => { e.target.src = u; }).catch(() => { e.target.replaceWith('Forhåndsvisning mangler'); }); }), { rootMargin: '300px' }); document.querySelectorAll('img[data-pv]').forEach(i => io.observe(i)); }
/** New scans are turned into drawings here, in the browser. Returns true if anything changed. */
const failed = new Set(); let drawJob = null;
const drawScans = l => (drawJob ||= (async () => { // pages opened meanwhile wait for the same job
  let n = 0;
  for (const p of l.filter(x => x.needs_draw && !failed.has(x.id + x.scan_at)).slice(0, 20)) { try { await drawOne(p.id); n++; } catch (e) { console.error(e); if (!e.status) failed.add(p.id + p.scan_at); } }
  return n > 0;
})().finally(() => { drawJob = null; }));
async function drawOne(id) { const p = await api(`projects/${id}?scan=1`); if (!p.needs_draw) return p; const plan = E.importScan(p.scan); if (!plan.floors.some(f => f.rooms.length)) throw new Error('Skannen har ingen brukbare rom'); return { ...p, ...(await api(`projects/${id}/drawing`, { method: 'PUT', json: { plan, scan_at: p.scan_at } })) }; }
const fileURL = (p, f, kind = 'files') => (DEMO ? f.url : `/api/v1/projects/${p.id}/${kind}/${f.id}`);
let tt; const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 4200); };
const run = async (fn, btn) => { if (btn) btn.disabled = true; try { return await fn(); } catch (e) { toast(e.message); } finally { if (btn?.isConnected) btn.disabled = false; } };
const styles = async () => (await api('styles')).concat().map(E.makeStyle), allStyles = own => [...own, ...E.PRESETS.filter(p => !own.some(s => s.id === p.id))];

/* ---------- dialogs ---------- */
function dialog(html, setup) { const back = document.activeElement; layer.innerHTML = `<form class="dlg" role="dialog" aria-modal="true">${html}</form>`; const close = () => { layer.innerHTML = ''; document.removeEventListener('keydown', key); back?.focus?.(); }, key = e => { if (e.key === 'Escape') close(); }; document.addEventListener('keydown', key); layer.onpointerdown = e => { if (e.target === layer) close(); }; const f = layer.firstChild; f.onsubmit = e => e.preventDefault(); f.querySelectorAll('[data-x]').forEach(b => { b.onclick = close; }); setup(f, close); (f.querySelector('input,button.acc,button.blk') || f).focus(); }
const ask = (head, text, yes, fn) => dialog(`<h2>${h(head)}</h2><p>${h(text)}</p><div class="act"><button type="button" class="btn" data-x>Avbryt</button><button class="btn blk" id="yes">${h(yes)}</button></div>`, (f, close) => { f.onsubmit = e => { e.preventDefault(); run(async () => { await fn(); close(); }, f.querySelector('#yes')); }; });
const FLOORS = ['Kjeller', 'Underetasje', '1.etasje', '2.etasje', '3.etasje', 'Loft', 'Leilighet'];
function projectDialog(p) {
  dialog(`<h2>${p ? 'Endre prosjektet' : 'Nytt prosjekt'}</h2><label class="l">Adresse<input type="text" name="address" required autocomplete="off" value="${h(p?.address)}"></label><div class="sug"></div><div class="g2"><label class="l">Postnr<input type="text" name="postcode" inputmode="numeric" value="${h(p?.postcode)}"></label><label class="l">Sted<input type="text" name="city" value="${h(p?.city)}"></label></div><label class="l">Leilighet (valgfritt)<input type="text" name="unit" placeholder="H0201" value="${h(p?.unit)}"></label><label class="l">Første etasje<select name="first_floor">${FLOORS.map(f => `<option ${f === (p?.first_floor || '1.etasje') ? 'selected' : ''}>${f}</option>`).join('')}</select></label><div class="act"><button type="button" class="btn" data-x>Avbryt</button><button class="btn acc">${p ? 'Lagre' : 'Opprett'}</button></div>`, (f, close) => {
    const a = f.elements.address, s = f.querySelector('.sug'); let t, n = 0;
    a.oninput = () => { clearTimeout(t); const k = ++n; s.innerHTML = ''; if (DEMO || a.value.trim().length < 4) return; t = setTimeout(async () => { try { const r = await (await fetch(`https://ws.geonorge.no/adresser/v1/sok?fuzzy=true&treffPerSide=5&sok=${enc(a.value)}`)).json(); if (k !== n) return; const nice = c => c.toLowerCase().replace(/(^|[\s-])\p{L}/gu, m => m.toUpperCase()); s.innerHTML = r.adresser.map((x, i) => `<button type="button" data-i="${i}">${h(x.adressetekst)} <span class="dim">${h(x.postnummer)} ${h(nice(x.poststed || ''))}</span></button>`).join(''); s.onclick = e => { const x = r.adresser[e.target.closest('button')?.dataset.i]; if (!x) return; n++; a.value = x.adressetekst; f.elements.postcode.value = x.postnummer; f.elements.city.value = nice(x.poststed || ''); s.innerHTML = ''; }; } catch { /* the address can be typed by hand */ } }, 300); };
    f.onsubmit = e => { e.preventDefault(); run(async () => { const r = await api('projects', { method: 'POST', json: { ...(p && { id: p.id }), ...Object.fromEntries(new FormData(f)) } }); close(); location.hash = `#/prosjekt/${r.id}`; route(); }, f.querySelector('.acc')); };
  });
}

/* ---------- pages ---------- */
const NAV = [['', 'home', 'Oversikt'], ['prosjekter', 'list', 'Prosjekter'], ['stiler', 'style', 'Stiler'], ['iphone', 'phone', 'iPhone'], ['innstillinger', 'gear', 'Innstillinger']];
function shell(on, html) {
  const ready = list.filter(p => p.status === 'scanned').length;
  app.innerHTML = `<div class="shell"><aside class="side">${topo}<a class="logo" href="#/" aria-label="Planskann, oversikt">${logo}<span class="madi">portal</span></a><nav aria-label="Hovedmeny">${NAV.map(([k, i, n]) => `<a href="#/${k}" class="${k === on ? 'on' : ''}" ${k === on ? 'aria-current="page"' : ''} title="${n}">${ic(i)}<span>${n}</span>${k === 'prosjekter' && ready ? `<i>${ready}</i>` : ''}</a>`).join('')}</nav><div class="foot"><div>${h(me.user?.name || me.organisation)}<span>${h(me.organisation)}</span></div>${DEMO ? '' : '<button id="out">Logg ut</button>'}</div></aside><div>${DEMO ? '<p class="note">Demo med eksempelboliger. Endringer forsvinner når siden lastes på nytt.</p>' : ''}<main class="page">${html}</main></div></div>`;
  if ($('#out')) $('#out').onclick = () => run(async () => { await api('logout', { method: 'POST' }); me = null; location.hash = '#/'; route(); });
}
const head = (t, p, act = '') => `<div class="ph"><div><h1 class="serif">${t}</h1>${p ? `<p>${p}</p>` : ''}</div><div class="act">${act}</div></div>`;
const card = p => `<a class="pc" href="#/prosjekt/${h(p.id)}"><div class="im">${p.has_plan ? `<img data-pv="${h(p.id)}" alt="Plantegning av ${h(title(p))}">` : 'Ikke skannet ennå'}</div><div class="tx"><strong>${h(title(p))}</strong><span class="dim sm">${h(place(p) || when(p.updated))}</span><span style="margin-top:8px">${chip(p)}</span></div></a>`;
const newBtn = `<button class="btn acc" data-new>${ic('plus')}Nytt prosjekt</button>`, bindNew = () => document.querySelectorAll('[data-new]').forEach(b => { b.onclick = () => projectDialog(); });

function overview() {
  const n = s => list.filter(p => p.status === s).length, todo = list.filter(p => ['scanned', 'draft'].includes(p.status)), wait = list.filter(p => p.status === 'new'), done = list.filter(p => p.status === 'delivered').slice(0, 4);
  const stat = (c, k, t) => `<a class="stat ${c}" href="#/prosjekter/${k}">${c ? topo : ''}<b>${n(k)}</b>${t}</a>`, sec = (t, l) => (l.length ? `<section><h2>${t}</h2><div class="cards">${l.map(card).join('')}</div></section>` : '');
  shell('', head('Plantegninger', todo.length ? `${todo.length} ${todo.length === 1 ? 'bolig' : 'boliger'} ligger til redigering.` : 'Alt er redigert.', newBtn) + `<div class="stats">${stat('dk', 'scanned', 'Klar for redigering')}${stat('', 'draft', 'Under arbeid')}${stat('', 'delivered', 'Levert')}</div>` + (list.length ? sec('Til redigering', todo) + sec('Venter på skann', wait) + sec('Sist levert', done) : `<div class="card empty"><p class="serif">Ingen prosjekter ennå</p><p>Opprett en adresse her, eller koble til iPhonen og skann den første boligen.</p></div>`)); bindNew(); hydrate();
}
function projects(f) {
  filter = f || 'all'; shell('prosjekter', head('Prosjekter', '', newBtn) + `<div class="bar"><input type="search" id="q" placeholder="Søk adresse, sted eller referanse" aria-label="Søk">${[['all', 'Alle'], ...Object.entries(STATUS)].map(([k, n]) => `<a class="f ${k === filter ? 'on' : ''}" style="display:inline-flex;align-items:center;text-decoration:none" href="#/prosjekter/${k}">${n}</a>`).join('')}</div><div id="tb"></div>`); bindNew();
  const show = () => { const q = $('#q').value.toLowerCase(), l = list.filter(p => (filter === 'all' || p.status === filter) && `${title(p)} ${place(p)} ${p.ref || ''}`.toLowerCase().includes(q)); $('#tb').innerHTML = l.length ? `<table class="tbl"><thead><tr><th>Adresse</th><th>Status</th><th class="hide">Sist endret</th></tr></thead><tbody>${l.map(p => `<tr data-id="${h(p.id)}"><td><a href="#/prosjekt/${h(p.id)}">${h(title(p))}</a><div class="dim sm">${h(place(p))}</div></td><td>${chip(p)}</td><td class="hide dim">${when(p.updated)}</td></tr>`).join('')}</tbody></table>` : '<div class="card empty">Ingen prosjekter passer.</div>'; };
  $('#q').oninput = show; $('#tb').onclick = e => { const r = e.target.closest('tr[data-id]'); if (r) location.hash = `#/prosjekt/${r.dataset.id}`; }; show();
}
async function project(id, k) {
  let p = await api('projects/' + id), bad = ''; if (p.needs_draw) try { p = await drawOne(id); const i = list.findIndex(x => x.id === id); if (i >= 0) Object.assign(list[i], { rev: p.rev, needs_draw: 0, has_plan: 1 }); } catch (e) { console.error(e); bad = 'Skannen kunne ikke gjøres om til en tegning. Skann på nytt, eller tegn for hånd.'; } if (k !== seq) return; const fl = p.plan?.floors || []; let i = 0;
  shell('prosjekter', head(h(title(p)), `${h(place(p))}${p.ref && !/^[0-9A-F-]{36}$/i.test(p.ref) ? ` · Referanse ${h(p.ref)}` : ''}`, `<button class="btn" id="edit">Endre adresse</button><a class="btn acc" href="#/rediger/${h(p.id)}">${p.plan ? 'Rediger plantegningen' : 'Tegn for hånd'}</a>`) +
    (bad ? `<div class="warn"><span>${bad}</span></div>` : '') + (p.scan_new ? `<div class="warn"><span><strong>En ny skann er mottatt.</strong> Tegningen din er ikke endret.</span><button class="btn blk" id="rb">Lag tegningen på nytt fra skannen</button></div>` : '') +
    `<div class="two"><div>${fl.length ? `<div class="fl">${fl.map((f, j) => `<button class="f ${j ? '' : 'on'}" data-fl="${j}">${h(f.name)}</button>`).join('')}</div><div class="sheet"><img id="pv" alt="${h(fl[0].name)}"></div>` : `<div class="card empty"><p class="serif">Venter på skann</p><p>Åpne prosjektet i appen på iPhonen, eller last opp en skannfil.</p></div>`}</div>
    <div class="stk"><div class="card stk"><div>${chip(p)}</div><div class="rows sm"><div><span class="dim">Første etasje</span>${h(p.first_floor)}</div><div><span class="dim">Stil</span>${h(p.style || 'Ikke valgt')}</div><div><span class="dim">Skannet</span>${p.scan_at ? when(p.scan_at) : 'Nei'}</div>${p.warnings ? `<div><span class="dim">Å sjekke</span>${p.warnings}</div>` : ''}</div><a class="btn" href="planskann://scan?host=${enc(location.host)}&project=${enc(p.id)}">Åpne i iPhone-appen</a><label class="btn">Last opp skannfil<input type="file" id="sf" accept=".json,application/json" hidden></label></div>
    ${p.files.length ? `<div class="card"><h2>Ferdige filer</h2><div class="rows">${p.files.map(f => `<div><a href="${h(fileURL(p, f))}" download="${h(f.name)}">${h(f.name)}</a></div>`).join('')}</div></div>` : ''}
    ${p.photos.length ? `<div class="card"><h2>Fra skannen</h2><div class="thumbs">${p.photos.filter((_, j) => j % Math.ceil(p.photos.length / 8) === 0).slice(0, 8).map(f => `<img loading="lazy" src="${h(fileURL(p, f, 'photos'))}" alt="Bilde fra skannen">`).join('')}</div></div>` : ''}<button class="btn bad" id="del">Slett prosjektet</button></div></div>`);
  document.querySelectorAll('[data-fl]').forEach(b => { b.onclick = () => { i = +b.dataset.fl; document.querySelectorAll('[data-fl]').forEach(x => x.classList.toggle('on', x === b)); show(); }; });
  const show = () => drawing(p, i).then(u => { if (k === seq) { $('#pv').src = u; $('#pv').alt = fl[i].name; } }); if (fl.length) show();
  $('#edit').onclick = () => projectDialog(p); if ($('#rb')) $('#rb').onclick = () => ask('Lage tegningen på nytt?', 'Endringene i tegningen erstattes av den nye skannen.', 'Lag på nytt', async () => { await api(`projects/${p.id}/rebuild`, { method: 'POST' }); route(); });
  $('#del').onclick = () => ask(`Slette ${title(p)}?`, 'Skann, tegning, bilder og filer slettes for godt.', 'Slett', async () => { await api('projects/' + p.id, { method: 'DELETE' }); location.hash = '#/prosjekter'; });
  $('#sf').onchange = e => run(async () => { let scan; try { scan = JSON.parse(await e.target.files[0].text()); } catch { throw new Error('Filen er ikke en skannfil'); } await api(`projects/${p.id}/scan`, { method: 'PUT', json: { scan } }); toast('Skannen er lest inn'); route(); });
}

/* ---------- editor ---------- */
let chain = Promise.resolve();
async function editor(id, k) {
  let p = await api('projects/' + id); if (p.needs_draw) p = await drawOne(id); const own = await styles(); if (k !== seq) return; let known = new Map(own.map(s => [s.id, JSON.stringify(s)])), stopped = false;
  app.innerHTML = `<div class="ed"><div class="eb"><a href="#/prosjekt/${h(id)}">${ic('back')}<span>Prosjekt</span></a><strong>${h(title(p))}</strong><span class="sm" id="sv" role="status"></span></div><div id="st" style="min-height:0"></div></div>`;
  const state = t => { if ($('#sv')) $('#sv').textContent = t; };
  const savePlan = async m => { if (stopped) return; state('Lagrer …'); try { p.rev = (await api(`projects/${id}/plan`, { method: 'PUT', json: { plan: m.plan, rev: p.rev, style: m.styleId } })).rev; state('Lagret'); } catch (e) { if (e.status === 409) { stopped = true; state('Ikke lagret'); dialog('<h2>Tegningen er endret et annet sted</h2><p>Last inn den nyeste versjonen for å fortsette. De siste endringene her blir ikke lagret.</p><div class="act"><button class="btn blk" id="rl">Last inn nyeste</button></div>', (f, close) => { f.onsubmit = x => { x.preventDefault(); close(); leave = null; route(); }; }); return; } state('Ikke lagret'); throw e; } };
  const saveStyles = async l => { styleCache = null; for (const s of l) { const j = JSON.stringify(s); if (known.get(s.id) !== j && !(E.PRESETS.some(x => x.id === s.id && JSON.stringify(x) === j))) { await api('styles', { method: 'PUT', json: s }); known.set(s.id, j); } } for (const x of [...known.keys()]) if (!l.some(s => s.id === x)) { await api('styles/' + enc(x), { method: 'DELETE' }); known.delete(x); } };
  const deliver = async files => { await api(`projects/${id}/files`, { method: 'DELETE' }); for (const f of files) await api(`projects/${id}/files/${enc(f.name)}`, { method: 'PUT', type: f.mime, body: new Blob([f.data], { type: f.mime }) }); const r = await api(`projects/${id}/deliver`, { method: 'POST' }); toast(r.webhook.error ? `Levert, men: ${r.webhook.error}` : r.webhook.sent ? 'Levert og sendt til portalen' : 'Levert'); };
  const queue = fn => { chain = chain.then(fn).catch(e => toast(e.message)); return chain; };
  const st = mountStudio($('#st'), { html: studioHtml, css: studioCss, send: m => { if (m.type === 'save') queue(() => savePlan(m)); if (m.type === 'styles') queue(() => saveStyles(m.styles)); if (m.type === 'export' && m.deliver) queue(async () => { const f = st.flush(); if (f.dirty) await savePlan(f); if (!stopped) await deliver(m.files); }); } });
  st.load({ project: { address: title(p), firstFloor: p.first_floor }, plan: p.plan, styles: own, styleId: p.style || own[0]?.id || (E.PRESETS[1] || E.PRESETS[0]).id, photos: p.photos.map(f => ({ room: f.name.split('/')[0], url: fileURL(p, f, 'photos') })), host: { deliver: true, demo: DEMO } }); globalThis.planStudio = st;
  leave = async () => { const f = st.flush(); if (f.dirty) queue(() => savePlan(f)); st.destroy(); await chain; };
}
addEventListener('beforeunload', e => { if (globalThis.planStudio?.flush && location.hash.startsWith('#/rediger') && globalThis.planStudio.flush().dirty) e.preventDefault(); });

async function stylesPage(k) {
  const own = await styles(); if (k !== seq) return; const plan = E.importScan(noisyScan()), all = allStyles(own);
  shell('stiler', head('Stiler', 'Farger, skrift, logoer og tekst for hvert meglerkontor eller hver kunde.', '<a class="btn acc" href="#/stil/ny">Ny stil</a>') + `<div class="cards">${all.map(s => `<a class="pc" href="#/stil/${enc(s.id)}"><div class="im"><img alt="" src="data:image/svg+xml,${enc(E.renderPage(plan, 1, s))}"></div><div class="tx"><strong>${h(s.name)}</strong><span class="dim sm">${h(s.font)}</span></div></a>`).join('')}</div>`);
}
async function styleEditor(sid, k) {
  const own = await styles(); if (k !== seq) return; const known = new Map(own.map(s => [s.id, JSON.stringify(s)])); if (sid === 'ny') { const s = E.makeStyle({ id: E.uid(), name: 'Ny stil' }); own.unshift(s); sid = s.id; known.set(s.id, ''); }
  app.innerHTML = `<div class="ed"><div class="eb"><a href="#/stiler">${ic('back')}<span>Stiler</span></a><strong>Stiler</strong><span class="sm">Vises på en eksempelbolig. Lagres automatisk.</span></div><div id="st" style="min-height:0"></div></div>`;
  const save = async l => { styleCache = null; for (const s of l) { const j = JSON.stringify(s); if (known.get(s.id) !== j && !E.PRESETS.some(x => x.id === s.id && JSON.stringify(x) === j)) { await api('styles', { method: 'PUT', json: s }); known.set(s.id, j); } } for (const x of [...known.keys()]) if (!l.some(s => s.id === x)) { await api('styles/' + enc(x), { method: 'DELETE' }); known.delete(x); } };
  const st = mountStudio($('#st'), { html: studioHtml, css: studioCss, send: m => { if (m.type === 'styles') chain = chain.then(() => save(m.styles)).catch(e => toast(e.message)); } }); st.load({ project: { address: 'Eksempelbolig' }, styles: own, styleId: sid, host: { sample: true, tab: 'style' } });
  leave = async () => { const f = st.flush(); chain = chain.then(() => save(f.styles)).catch(e => toast(e.message)); st.destroy(); await chain; };
}
function phone() {
  shell('iphone', head('iPhone', 'Appen skanner boligen og sender den hit. Redigering skjer her på PC-en.') + `<div class="two"><div class="card stk"><h2>Koble til en iPhone</h2><p>1. Åpne Planskann på en iPhone Pro med LiDAR.<br>2. Trykk «Koble til» og skann koden, eller skriv den inn.</p><div id="code"><button class="btn acc">Lag kode</button></div></div><div class="card"><h2>Uten tilkobling</h2><p class="dim">Appen lagrer skanner på telefonen til den er koblet til. Du kan også dele en skannfil fra appen og laste den opp på prosjektet.</p></div></div>`);
  $('#code button').onclick = e => run(async () => { const c = await api('pairing-code', { method: 'POST' }), q = qrcode(0, 'M'); q.addData(`planskann://connect?host=${enc(location.host)}&code=${c.code}`); q.make(); $('#code').innerHTML = `<div style="display:flex;gap:22px;align-items:center;flex-wrap:wrap"><div class="qr">${q.createSvgTag({ scalable: true, margin: 0 })}</div><div><p class="dim sm">Adresse</p><p style="font-weight:700">${h(location.host)}</p><p class="dim sm" style="margin-top:14px">Kode, gyldig i ${c.minutes} minutter</p><p class="big">${h(c.code)}</p></div></div>`; }, e.target);
}
async function settings(k) {
  const s = await api('settings'); if (k !== seq) return;
  shell('innstillinger', head('Innstillinger') + `<div class="two"><div class="stk"><form class="card stk" id="f"><h2>Firma og portal</h2><label class="l">Navn<input type="text" name="name" value="${h(s.name)}" required></label><label class="l">Send ferdige plantegninger til<input type="url" name="webhook" placeholder="https://portal.example.no/webhook" value="${h(s.webhook)}"></label><p class="dim sm">Brukes bare hvis dere har en egen portal. Alt fungerer uten.</p>${s.webhook ? `<label class="l">Hemmelighet for å kontrollere avsenderen<input type="text" readonly value="${h(s.secret)}"></label>` : ''}<div><button class="btn blk">Lagre</button></div></form>
    <div class="card"><h2>Brukere</h2><div class="rows">${s.users.map(u => `<div><span>${h(u.name || u.email)}<br><span class="dim sm">${h(u.email)}</span></span>${u.id === me.user?.id ? '<span class="dim sm">Deg</span>' : `<button class="t" data-u="${h(u.id)}">Fjern</button>`}</div>`).join('')}</div><button class="btn" id="inv" style="margin-top:14px">Inviter en bruker</button></div></div>
    <div class="card"><h2>Telefoner og nøkler</h2><div class="rows">${s.keys.map(x => `<div><span>${h(x.label)}<br><span class="dim sm">${x.kind === 'phone' ? 'iPhone' : 'API-nøkkel'} · ${x.used ? 'brukt ' + when(x.used) : 'ikke brukt'}</span></span><button class="t" data-k="${h(x.id)}">Fjern</button></div>`).join('') || '<p class="dim">Ingen ennå.</p>'}</div><button class="btn" id="nk" style="margin-top:14px">Ny API-nøkkel</button></div></div>`);
  $('#f').onsubmit = e => { e.preventDefault(); run(async () => { await api('settings', { method: 'PUT', json: Object.fromEntries(new FormData(e.target)) }); me = await api('me'); toast('Lagret'); route(); }, e.submitter); };
  const show = (t, text, v) => dialog(`<h2>${t}</h2><p>${text}</p><input type="text" readonly value="${h(v)}"><div class="act"><button type="button" class="btn blk" id="cp">Kopier</button><button type="button" class="btn" data-x>Lukk</button></div>`, f => { f.querySelector('#cp').onclick = async () => { f.querySelector('input').select(); try { await navigator.clipboard.writeText(v); toast('Kopiert'); } catch { toast('Merk teksten og kopier den'); } }; });
  $('#nk').onclick = () => run(async () => { const r = await api('settings/keys', { method: 'POST', json: { label: 'API-nøkkel' } }); await settings(k); show('Ny API-nøkkel', 'Kopier den nå. Den vises ikke igjen.', r.key); });
  $('#inv').onclick = () => dialog(`<h2>Inviter en bruker</h2><label class="l">E-post<input type="email" name="email" required></label><div class="act"><button type="button" class="btn" data-x>Avbryt</button><button class="btn acc">Lag lenke</button></div>`, (f, close) => { f.onsubmit = e => { e.preventDefault(); run(async () => { const r = await api('settings/invite', { method: 'POST', json: { email: f.elements.email.value } }); close(); show('Invitasjonslenke', 'Send lenken til personen. Den virker én gang i 7 dager.', location.origin + r.path); }, e.submitter); }; });
  document.querySelectorAll('[data-u]').forEach(b => { b.onclick = () => ask('Fjerne brukeren?', 'Personen mister tilgangen med en gang.', 'Fjern', async () => { await api('settings/users/' + b.dataset.u, { method: 'DELETE' }); route(); }); });
  document.querySelectorAll('[data-k]').forEach(b => { b.onclick = () => ask('Fjerne nøkkelen?', 'Telefonen eller systemet mister tilgangen med en gang.', 'Fjern', async () => { await api('settings/keys/' + b.dataset.k, { method: 'DELETE' }); route(); }); });
}
function login() { app.innerHTML = `<div class="login">${topo}<form class="dlg"><h2>Logg inn</h2><label class="l">E-post<input type="email" name="email" autocomplete="username" required></label><label class="l">Passord<input type="password" name="password" autocomplete="current-password" required></label><button class="btn acc">Logg inn</button></form></div>`; $('.login form').onsubmit = e => { e.preventDefault(); run(async () => { await api('login', { method: 'POST', json: Object.fromEntries(new FormData(e.target)) }); route(); }, e.submitter); }; }
async function invitation(t) {
  let i; try { i = await api('invite/' + enc(t)); } catch (e) { app.innerHTML = `<div class="login">${topo}<div class="dlg"><h2>${h(e.message)}</h2><p>Be om en ny invitasjon.</p><a class="btn" href="#/">Til innlogging</a></div></div>`; return; }
  app.innerHTML = `<div class="login">${topo}<form class="dlg"><h2>Velkommen til ${h(i.organisation)}</h2><label class="l">Navn<input type="text" name="name" autocomplete="name" required></label><label class="l">E-post<input type="email" name="email" autocomplete="username" required value="${h(i.email)}" ${i.email ? 'readonly' : ''}></label><label class="l">Velg passord (minst 10 tegn)<input type="password" name="password" autocomplete="new-password" minlength="10" maxlength="72" required></label><button class="btn acc">Opprett bruker</button></form></div>`;
  $('.login form').onsubmit = e => { e.preventDefault(); run(async () => { await api('invite/' + enc(t), { method: 'POST', json: Object.fromEntries(new FormData(e.target)) }); location.hash = '#/'; }, e.submitter); };
}
async function setup() {
  const { setup: how } = await api('health'); if (!how) { location.hash = '#/'; return route(); }
  const field = how === 'password' ? '<label class="l">Passordet til databasen<input type="password" name="password" autocomplete="off" required></label>' : '<label class="l">Oppsettsnøkkel<input type="password" name="key" autocomplete="off" required></label>';
  app.innerHTML = `<div class="login">${topo}<form class="dlg"><h2>Sett opp Planskann</h2>${how === 'password' ? '<p>Skriv passordet du valgte da du opprettet databasen hos webhotellet.</p>' : ''}${field}<label class="l">Firmanavn<input type="text" name="name" required></label><button class="btn acc">Fortsett</button></form></div>`;
  $('.login form').onsubmit = e => { e.preventDefault(); run(async () => { const r = await api('setup', { method: 'POST', json: Object.fromEntries(new FormData(e.target)) }); location.hash = r.path.slice(1); }, e.submitter); };
}
async function route() {
  const k = ++seq, [, a = '', b] = location.hash.split('/').map(decodeURIComponent); const l = leave; leave = null; layer.innerHTML = ''; if (l) await l(); if (k !== seq) return;
  if (a === 'invitasjon' && b) return invitation(b); if (a === 'oppsett') return setup();
  try {
    if (!me) { try { me = await api('me'); } catch (e) { if (e.status === 401 && !(await api('health')).setup) return login(); if ([401, 503].includes(e.status)) return setup(); throw e; } }
    if (a === 'rediger') await editor(b, k); else if (a === 'stil') await styleEditor(b, k);
    else { list = await api('projects'); if (!a || a === 'prosjekter') { if (await drawScans(list)) list = await api('projects'); } if (k !== seq) return; if (a === 'prosjekter') projects(b); else if (a === 'prosjekt') await project(b, k); else if (a === 'stiler') await stylesPage(k); else if (a === 'iphone') phone(); else if (a === 'innstillinger') await settings(k); else overview(); }
    if (k === seq && !['rediger', 'stil'].includes(a)) scrollTo(0, 0);
  } catch (e) { if (me && k === seq) { shell('', `<div class="card empty"><p class="serif">${h(e.message)}</p><p><a href="#/">Til oversikten</a></p></div>`); } else if (k === seq) app.innerHTML = `<div class="login">${topo}<div class="dlg"><h2>Får ikke kontakt med serveren</h2><button class="btn acc" onclick="location.reload()">Prøv igjen</button></div></div>`; }
}
addEventListener('hashchange', route); route();
// New scans show up by themselves while someone looks at a list.
setInterval(async () => { const a = location.hash.split('/')[1] || ''; if (DEMO || !me || document.hidden || layer.innerHTML || !['', 'prosjekter'].includes(a) || $('#q')?.value) return; try { let n = await api('projects'); if (await drawScans(n)) n = await api('projects'); if (JSON.stringify(n) !== JSON.stringify(list)) { const y = scrollY; list = n; a ? projects(location.hash.split('/')[2]) : overview(); scrollTo(0, y); } } catch { /* tries again */ } }, 20000);
