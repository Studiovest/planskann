// Fixture symbols, drawn from scratch as generic plan symbols.
// Local frame: origin in the centre, back edge at y=-d/2, front at y=+d/2, metres.
const n = v => +v.toFixed(3);
const R = (x, y, w, h, r = 0, c = 'f') => `<rect class="${c}" x="${n(x)}" y="${n(y)}" width="${n(Math.max(w, 0.001))}" height="${n(Math.max(h, 0.001))}" rx="${n(r)}"/>`;
const L = (x1, y1, x2, y2, c = 'l') => `<line class="${c}" x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}"/>`;
const C = (x, y, r, c = 'l') => `<circle class="${c}" cx="${n(x)}" cy="${n(y)}" r="${n(r)}"/>`;
const E = (x, y, rx, ry, c = 'f') => `<ellipse class="${c}" cx="${n(x)}" cy="${n(y)}" rx="${n(rx)}" ry="${n(ry)}"/>`;
const P = (d, c = 'l') => `<path class="${c}" d="${d}"/>`;
const T = (s, w, d) => `<text class="ft" x="0" y="0" font-size="${n(Math.min(0.17, d * 0.4, w * 0.38))}" text-anchor="middle" dominant-baseline="central">${s}</text>`;
const box = (w, d, r = 0) => R(-w / 2, -d / 2, w, d, r);
const basin = (cx, w, d) => R(cx - w / 2, -d * 0.32, w, d * 0.68, Math.min(w, d) * 0.18) + C(cx, 0, 0.02) + L(cx, -d * 0.45, cx, -d * 0.2);
const arrow = (x, y0, y1) => L(x, y0, x, y1) + P(`M${n(x - 0.09)} ${n(y1 + 0.14)}L${n(x)} ${n(y1)}L${n(x + 0.09)} ${n(y1 + 0.14)}`);
const treads = (x, y, w, h, step = 0.25) => { let s = ''; const k = Math.max(2, Math.round(h / step)); for (let i = 1; i < k; i++) s += L(x, y + (h * i) / k, x + w, y + (h * i) / k); return s; };
const treadsX = (x, y, w, h, step = 0.25) => { let s = ''; const k = Math.max(2, Math.round(w / step)); for (let i = 1; i < k; i++) s += L(x + (w * i) / k, y, x + (w * i) / k, y + h); return s; };

// [label, category, width, depth, stands against a wall, draw]
const F = {
  benk: ['Kjøkkenbenk', 'kjokken', 1.8, 0.6, 1, (w, d) => box(w, d)],
  overskap: ['Overskap', 'kjokken', 1.2, 0.35, 1, (w, d) => R(-w / 2, -d / 2, w, d, 0, 'dash')],
  kjokkenoy: ['Kjøkkenøy', 'kjokken', 2.0, 0.9, 0, (w, d) => box(w, d) + L(-w / 2, d / 2 - 0.25, w / 2, d / 2 - 0.25)],
  oppvaskkum: ['Oppvaskkum', 'kjokken', 0.8, 0.5, 1, (w, d) => box(w, d, 0.03) + R(-w * 0.44, -d * 0.3, w * 0.4, d * 0.68, 0.05) + R(w * 0.04, -d * 0.3, w * 0.4, d * 0.68, 0.05) + L(0, -d * 0.44, 0, -d * 0.1)],
  platetopp: ['Platetopp', 'kjokken', 0.6, 0.52, 1, (w, d) => box(w, d, 0.02) + [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => C((a * w) / 4, (b * d) / 4, Math.min(w, d) * 0.16)).join('')],
  komfyr: ['Komfyr', 'kjokken', 0.6, 0.6, 1, (w, d) => box(w, d) + [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => C((a * w) / 4, (b * d) / 4 - 0.02, Math.min(w, d) * 0.15)).join('') + L(-w / 2, d / 2 - 0.06, w / 2, d / 2 - 0.06)],
  stekeovn: ['Stekeovn', 'kjokken', 0.6, 0.6, 1, (w, d) => box(w, d) + R(-w * 0.36, -d * 0.3, w * 0.72, d * 0.5, 0.03, 'l') + L(-w * 0.36, d * 0.36, w * 0.36, d * 0.36)],
  kjoleskap: ['Kjøleskap', 'kjokken', 0.6, 0.62, 1, (w, d) => box(w, d) + L(-w / 2, d / 2 - 0.07, w / 2, d / 2 - 0.07) + P(`M0 ${n(-d * 0.3)}V${n(d * 0.2)}M${n(-d * 0.2)} ${n(-d * 0.17)}L${n(d * 0.2)} ${n(d * 0.07)}M${n(d * 0.2)} ${n(-d * 0.17)}L${n(-d * 0.2)} ${n(d * 0.07)}`)],
  oppvaskmaskin: ['Oppvaskmaskin', 'kjokken', 0.6, 0.6, 1, (w, d) => box(w, d) + T('OM', w, d)],
  toalett: ['Toalett', 'bad', 0.4, 0.65, 1, (w, d) => R(-w / 2, -d / 2, w, d * 0.27, 0.03) + E(0, d * 0.14, w * 0.44, d * 0.36) + E(0, d * 0.16, w * 0.29, d * 0.25, 'l')],
  servant: ['Servant', 'bad', 0.6, 0.45, 1, (w, d) => box(w, d, 0.04) + basin(0, w * 0.68, d)],
  dobbelservant: ['Dobbel servant', 'bad', 1.2, 0.48, 1, (w, d) => box(w, d, 0.03) + basin(-w / 4, w * 0.36, d) + basin(w / 4, w * 0.36, d)],
  dusj: ['Dusj', 'bad', 0.9, 0.9, 1, (w, d) => box(w, d) + L(-w / 2, -d / 2, w / 2, d / 2) + L(w / 2, -d / 2, -w / 2, d / 2) + C(0, 0, 0.05, 'f')],
  dusjhjorne: ['Dusj, buet', 'bad', 0.9, 0.9, 1, (w, d) => P(`M${n(-w / 2)} ${n(-d / 2)}H${n(w / 2)}V0A${n(w / 2)} ${n(d / 2)} 0 0 1 0 ${n(d / 2)}H${n(-w / 2)}Z`, 'f') + C(-w * 0.12, -d * 0.12, 0.05)],
  badekar: ['Badekar', 'bad', 1.7, 0.75, 1, (w, d) => box(w, d, 0.03) + R(-w / 2 + 0.07, -d / 2 + 0.07, w - 0.14, d - 0.14, d * 0.32, 'l') + C(-w / 2 + 0.25, 0, 0.03)],
  bidet: ['Bidet', 'bad', 0.38, 0.56, 1, (w, d) => R(-w / 2, -d / 2, w, d, w * 0.42) + E(0, d * 0.06, w * 0.28, d * 0.3, 'l') + C(0, -d * 0.12, 0.02)],
  boblebad: ['Boblebad', 'bad', 2.0, 2.0, 0, (w, d) => box(w, d, 0.15) + R(-w / 2 + 0.18, -d / 2 + 0.18, w - 0.36, d - 0.36, Math.min(w, d) * 0.3, 'l') + [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => C(a * w * 0.2, b * d * 0.2, 0.05)).join('')],
  badstuebenk: ['Badstuebenk', 'bad', 1.8, 0.6, 1, (w, d) => box(w, d) + [1, 2, 3, 4].map(i => L(-w / 2, -d / 2 + (d * i) / 5, w / 2, -d / 2 + (d * i) / 5)).join('')],
  vaskemaskin: ['Vaskemaskin', 'vask', 0.6, 0.6, 1, (w, d) => box(w, d) + C(0, 0.03, Math.min(w, d) * 0.33) + T('VM', w, d)],
  torketrommel: ['Tørketrommel', 'vask', 0.6, 0.6, 1, (w, d) => box(w, d) + C(0, 0.03, Math.min(w, d) * 0.33) + T('TT', w, d)],
  utslagsvask: ['Utslagsvask', 'vask', 0.55, 0.45, 1, (w, d) => box(w, d, 0.02) + R(-w * 0.38, -d * 0.3, w * 0.76, d * 0.68, 0.03, 'l') + C(0, 0.02, 0.025)],
  varmtvann: ['Varmtvannsbereder', 'vask', 0.6, 0.6, 1, (w, d) => E(0, 0, w / 2, d / 2) + T('VVB', w, d)],
  garderobe: ['Garderobeskap', 'oppbevaring', 2.0, 0.6, 1, (w, d) => { let s = box(w, d) + L(-w / 2, 0, w / 2, 0); for (let x = -w / 2 + 0.12; x < w / 2 - 0.05; x += 0.16) s += L(x - 0.02, -d * 0.32, x + 0.03, d * 0.32); return s; }],
  skyvedorsskap: ['Skyvedørsgarderobe', 'oppbevaring', 2.0, 0.65, 1, (w, d) => box(w, d) + L(-w / 2, -0.03, w / 2, -0.03) + R(-w / 2, d / 2 - 0.09, w * 0.52, 0.04) + R(0 - w * 0.02, d / 2 - 0.045, w * 0.52, 0.04)],
  skap: ['Skap', 'oppbevaring', 1.0, 0.5, 1, (w, d) => box(w, d) + L(-w / 2, -d / 2, w / 2, d / 2)],
  hylle: ['Hylle', 'oppbevaring', 1.0, 0.3, 1, (w, d) => box(w, d) + L(0, -d / 2, 0, d / 2)],
  trapp: ['Trapp, rett', 'trapp', 1.0, 3.0, 0, (w, d) => box(w, d) + treads(-w / 2, -d / 2, w, d) + arrow(0, d / 2 - 0.12, -d / 2 + 0.12)],
  trapp_l: ['Trapp, L-form', 'trapp', 2.2, 2.4, 0, (w, d) => { const b = Math.min(1, w / 2, d / 2), x = -w / 2, y = -d / 2; return P(`M${n(x)} ${n(d / 2)}V${n(y)}H${n(w / 2)}V${n(y + b)}H${n(x + b)}V${n(d / 2)}Z`, 'f') + treads(x, y + b, b, d - b) + treadsX(x + b, y, w - b, b) + L(x, y + b, x + b, y + b) + L(x + b, y, x + b, y + b) + L(x + b, y + b, x, y) + P(`M${n(x + b / 2)} ${n(d / 2 - 0.12)}V${n(y + b / 2)}H${n(w / 2 - 0.12)}M${n(w / 2 - 0.26)} ${n(y + b / 2 - 0.09)}L${n(w / 2 - 0.12)} ${n(y + b / 2)}L${n(w / 2 - 0.26)} ${n(y + b / 2 + 0.09)}`); }],
  trapp_u: ['Trapp, U-form', 'trapp', 2.1, 2.6, 0, (w, d) => { const b = w / 2, x = -w / 2, y = -d / 2; return box(w, d) + L(0, y + b, 0, d / 2) + L(x, y + b, w / 2, y + b) + L(0, y, 0, y + b) + L(0, y + b, x, y) + L(0, y + b, w / 2, y) + treads(x, y + b, b, d - b) + treads(0, y + b, b, d - b) + P(`M${n(x + b / 2)} ${n(d / 2 - 0.12)}V${n(y + b / 2)}H${n(b / 2)}V${n(d / 2 - 0.12)}M${n(b / 2 - 0.09)} ${n(d / 2 - 0.26)}L${n(b / 2)} ${n(d / 2 - 0.12)}L${n(b / 2 + 0.09)} ${n(d / 2 - 0.26)}`); }],
  trapp_spiral: ['Spiraltrapp', 'trapp', 1.6, 1.6, 0, (w, d) => { let s = E(0, 0, w / 2, d / 2); for (let i = 0; i < 14; i++) { const a = (i / 14) * 2 * Math.PI; s += L(0.09 * Math.cos(a), 0.09 * Math.sin(a), (w / 2) * Math.cos(a), (d / 2) * Math.sin(a)); } return s + C(0, 0, 0.09, 'f'); }],
  loftsluke: ['Loftsluke', 'trapp', 0.7, 1.2, 0, (w, d) => R(-w / 2, -d / 2, w, d, 0, 'dash') + L(-w / 2, -d / 2, w / 2, d / 2, 'dash')],
  peis: ['Peis', 'varme', 1.2, 0.6, 1, (w, d) => box(w, d) + P(`M${n(-w * 0.32)} ${n(d / 2)}L${n(-w * 0.22)} ${n(-d * 0.15)}H${n(w * 0.22)}L${n(w * 0.32)} ${n(d / 2)}`) + P(`M0 ${n(d * 0.32)}C${n(-w * 0.13)} ${n(d * 0.2)} ${n(-w * 0.02)} ${n(d * 0.1)} 0 ${n(-d * 0.05)}C${n(w * 0.05)} ${n(d * 0.08)} ${n(w * 0.12)} ${n(d * 0.2)} 0 ${n(d * 0.32)}Z`)],
  vedovn: ['Vedovn', 'varme', 0.5, 0.45, 1, (w, d) => box(w, d, 0.04) + R(-w * 0.32, d * 0.12, w * 0.64, d * 0.26, 0.02, 'l') + C(0, -d * 0.17, 0.07)],
  hjornepeis: ['Hjørnepeis', 'varme', 1.0, 1.0, 1, (w, d) => P(`M${n(-w / 2)} ${n(-d / 2)}H${n(w / 2)}V${n(-d * 0.15)}L${n(-w * 0.15)} ${n(d / 2)}H${n(-w / 2)}Z`, 'f') + L(w * 0.3, -d * 0.1, -w * 0.1, d * 0.3)],
  varmepumpe: ['Varmepumpe', 'varme', 0.85, 0.22, 1, (w, d) => box(w, d, 0.03) + L(-w * 0.42, d * 0.22, w * 0.42, d * 0.22)],
  pipe: ['Pipe', 'bygg', 0.5, 0.5, 0, (w, d) => R(-w / 2, -d / 2, w, d, 0, 'w') + R(-w / 4, -d / 4, w / 2, d / 2)],
  soyle: ['Søyle', 'bygg', 0.25, 0.25, 0, (w, d) => R(-w / 2, -d / 2, w, d, 0, 'w')],
  skratak: ['Skråtak', 'bygg', 3.0, 1.0, 1, (w, d) => R(-w / 2, -d / 2, w, d, 0, 'dash')],
  takvindu: ['Takvindu', 'bygg', 0.8, 1.1, 0, (w, d) => R(-w / 2, -d / 2, w, d, 0, 'dash') + L(-w / 2, -d / 2, w / 2, d / 2, 'dash') + L(w / 2, -d / 2, -w / 2, d / 2, 'dash')],
  rekkverk: ['Rekkverk', 'bygg', 2.0, 0.06, 0, (w, d) => box(w, d)],
  heis: ['Heis', 'bygg', 1.6, 1.6, 0, (w, d) => box(w, d) + L(-w / 2, -d / 2, w / 2, d / 2) + L(w / 2, -d / 2, -w / 2, d / 2)],
  elskap: ['Sikringsskap', 'bygg', 0.6, 0.15, 1, (w, d) => box(w, d) + L(-w / 2, d / 2, w / 2, -d / 2)],
  dobbelseng: ['Dobbeltseng', 'mobler', 1.8, 2.05, 1, (w, d) => box(w, d, 0.04) + R(-w * 0.45, -d * 0.45, w * 0.41, 0.42, 0.08, 'l') + R(w * 0.04, -d * 0.45, w * 0.41, 0.42, 0.08, 'l') + L(-w / 2, -d * 0.2, w / 2, -d * 0.2)],
  enkelseng: ['Enkeltseng', 'mobler', 0.95, 2.05, 1, (w, d) => box(w, d, 0.04) + R(-w * 0.36, -d * 0.45, w * 0.72, 0.4, 0.08, 'l') + L(-w / 2, -d * 0.2, w / 2, -d * 0.2)],
  sofa: ['Sofa', 'mobler', 2.2, 0.95, 1, (w, d) => box(w, d, 0.08) + L(-w / 2 + 0.17, -d / 2 + 0.22, w / 2 - 0.17, -d / 2 + 0.22) + L(-w / 2 + 0.17, -d / 2 + 0.22, -w / 2 + 0.17, d / 2) + L(w / 2 - 0.17, -d / 2 + 0.22, w / 2 - 0.17, d / 2) + L(0, -d / 2 + 0.22, 0, d / 2)],
  hjornesofa: ['Hjørnesofa', 'mobler', 2.7, 2.1, 1, (w, d) => { const t = 0.95, x = -w / 2, y = -d / 2; return P(`M${n(x)} ${n(y)}H${n(w / 2)}V${n(y + t)}H${n(x + t)}V${n(d / 2)}H${n(x)}Z`, 'f') + P(`M${n(w / 2 - 0.17)} ${n(y + t)}V${n(y + 0.22)}H${n(x + 0.22)}V${n(d / 2)}`); }],
  lenestol: ['Lenestol', 'mobler', 0.85, 0.85, 0, (w, d) => box(w, d, 0.1) + P(`M${n(-w * 0.3)} ${n(d / 2)}V${n(-d * 0.22)}H${n(w * 0.3)}V${n(d / 2)}`)],
  stol: ['Stol', 'mobler', 0.45, 0.45, 0, (w, d) => box(w, d, 0.06) + L(-w / 2, -d * 0.34, w / 2, -d * 0.34)],
  spisebord: ['Spisebord', 'mobler', 1.8, 0.9, 0, (w, d) => { let s = ''; const k = Math.max(1, Math.round(w / 0.65)); for (let i = 0; i < k; i++) { const x = -w / 2 + (w * (i + 0.5)) / k - 0.21; s += R(x, -d / 2 - 0.3, 0.42, 0.4, 0.05) + R(x, d / 2 - 0.1, 0.42, 0.4, 0.05); } return s + box(w, d, 0.03); }],
  rundbord: ['Rundt bord', 'mobler', 1.1, 1.1, 0, (w, d) => [0, 1, 2, 3].map(i => { const a = (i * Math.PI) / 2 + Math.PI / 4; return C(Math.cos(a) * (w / 2 + 0.08), Math.sin(a) * (d / 2 + 0.08), 0.21, 'f'); }).join('') + E(0, 0, w / 2, d / 2)],
  salongbord: ['Salongbord', 'mobler', 1.1, 0.6, 0, (w, d) => box(w, d, 0.04)],
  skrivebord: ['Skrivebord', 'mobler', 1.4, 0.7, 1, (w, d) => R(-0.23, d / 2 - 0.14, 0.46, 0.44, 0.08) + box(w, d, 0.02)],
  tvbenk: ['TV-benk', 'mobler', 1.6, 0.4, 1, (w, d) => box(w, d) + R(-w * 0.38, -d * 0.12, w * 0.76, 0.06, 0, 'w')],
  bil: ['Bil', 'mobler', 1.8, 4.4, 0, (w, d) => box(w, d, 0.35) + R(-w * 0.4, -d * 0.2, w * 0.8, d * 0.45, 0.2, 'l')],
  plante: ['Plante', 'mobler', 0.5, 0.5, 0, w => [0, 1, 2, 3, 4].map(i => { const a = (i / 5) * 2 * Math.PI; return C(Math.cos(a) * w * 0.25, Math.sin(a) * w * 0.25, w * 0.23, 'f'); }).join('') + C(0, 0, w * 0.12, 'f')],
};
export const FIXTURES = Object.fromEntries(Object.entries(F).map(([k, [name, cat, w, d, wall, draw]]) => [k, { name, cat, w, d, wall: !!wall, loose: cat === 'mobler', draw }]));
export const FIXTURE_CATS = { kjokken: 'Kjøkken', bad: 'Bad', vask: 'Vask', oppbevaring: 'Skap', trapp: 'Trapp', varme: 'Peis og varme', bygg: 'Bygg', mobler: 'Møbler' };
/** Paint order: worktops below the things that sit on them. */
export const fixtureZ = t => (['benk', 'kjokkenoy', 'skratak'].includes(t) ? 0 : t === 'overskap' ? 2 : 1);
