// Bundles the web app into one HTML file and gathers everything the web host needs in dist/site.
import esbuild from 'esbuild'; import fs from 'node:fs'; import { FONTS } from './engine/src/styles.js';
const file = (n, w) => { const s = n.toLowerCase().replaceAll(' ', '-'), d = `node_modules/@fontsource/${s}/files/`, f = [`${s}-latin-${w}-normal.woff2`, `${s}-arabic-${w}-normal.woff2`].find(x => fs.existsSync(d + x)); return fs.readFileSync(d + f).toString('base64'); };
const face = (n, w, b) => `@font-face{font-family:'${n}';font-weight:${w};src:url(data:font/woff2;base64,${b}) format('woff2')}`;
const data = Object.fromEntries(FONTS.map(f => [f, { 400: file(f, 400), 700: file(f, 700) }]));
const css = Object.entries(data).map(([n, o]) => Object.entries(o).map(([w, b]) => face(n, w, b)).join('')).join('') + [['Gloock', 400], ['Ms Madi', 400], ['Hanken Grotesk', 400], ['Hanken Grotesk', 600], ['Hanken Grotesk', 800]].map(([n, w]) => face(n, w, file(n, w))).join('');
const js = (await esbuild.build({ entryPoints: ['web/main.js'], bundle: true, format: 'esm', minify: true, write: false, target: ['chrome109', 'safari16', 'firefox110'], loader: { '.html': 'text', '.css': 'text' } })).outputFiles[0].text.replaceAll('</script', '<\\/script');
const offices = fs.existsSync('styles/offices.json') ? JSON.parse(fs.readFileSync('styles/offices.json', 'utf8')) : [], safe = v => JSON.stringify(v).replaceAll('<', '\\u003c');
// The login page is public, so client styles are only in the local demo and in api/styles.json, which the server keeps private.
const page = (demo, client = demo ? offices : []) => fs.readFileSync('web/index.html', 'utf8').replace('/*FONTS*/', () => css).replace('/*CSS*/', () => fs.readFileSync('web/style.css', 'utf8')).replace('/*TOPO*/', () => fs.readFileSync('web/topo.txt', 'utf8')).replace('/*JS*/', () => `globalThis.__PLANSKANN_OFFICES__=${safe(client)};globalThis.__PLANSKANN_FONTS__=${JSON.stringify(data)};globalThis.__PLANSKANN_DEMO__=${demo};\n${js}`)
  .replace('<title>Planskann</title>', demo ? '<title>Planskann demo</title><meta name="claude:search" content="Demo of a desktop web app for floor plans. Manage homes, edit rooms, walls, doors and fixtures, design client styles, and deliver one JPG per floor. Uses sample homes.">' : '<title>Planskann</title>');
fs.rmSync('dist', { recursive: true, force: true }); fs.mkdirSync('dist/site/api', { recursive: true });
fs.writeFileSync('server/index.html', page(false)); fs.writeFileSync('dist/site/index.html', page(false)); fs.writeFileSync('dist/demo.html', page(true));
for (const f of ['.htaccess', 'api/.htaccess', 'api/index.php', 'api/lib.php', 'api/store.php', 'api/cli.php', 'api/ai.php']) fs.copyFileSync('server/' + f, 'dist/site/' + f);
if (offices.length) fs.writeFileSync('dist/site/api/styles.json', JSON.stringify(offices));
// The iPhone app turns scans into drawings itself, with the same engine, so no browser has to be open.
const phone = (await esbuild.build({ entryPoints: ['engine/src/index.js'], bundle: true, format: 'iife', globalName: 'Planskann', minify: true, write: false, target: ['safari16'], banner: { js: 'var globalThis=this||globalThis;if(!globalThis.structuredClone)globalThis.structuredClone=function(v){return JSON.parse(JSON.stringify(v))};' } })).outputFiles[0].text;
fs.mkdirSync('ios/Planskann/Resources', { recursive: true }); fs.writeFileSync('ios/Planskann/Resources/engine.js', phone);
console.log('web', (page(false).length / 1024).toFixed(0), 'KB');
