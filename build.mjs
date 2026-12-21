// Bundles the editor into one offline HTML file and copies it to the app and the server.
import esbuild from 'esbuild'; import fs from 'node:fs';
import { FONTS } from './engine/src/styles.js'; import { noisyScan } from './engine/test/house.js';
const font = (n, w) => { const s = n.toLowerCase().replaceAll(' ', '-'), d = `node_modules/@fontsource/${s}/files/`; const f = [`${s}-latin-${w}-normal.woff2`, `${s}-arabic-${w}-normal.woff2`].find(x => fs.existsSync(d + x)); return fs.readFileSync(d + f).toString('base64'); };
const data = Object.fromEntries(FONTS.map(f => [f, { 400: font(f, 400), 700: font(f, 700) }]));
const css = Object.entries(data).map(([n, o]) => Object.entries(o).map(([w, b]) => `@font-face{font-family:'${n}';font-weight:${w};src:url(data:font/woff2;base64,${b}) format('woff2')}`).join('')).join('');
const js = (await esbuild.build({ entryPoints: ['studio/main.js'], bundle: true, format: 'esm', minify: true, write: false, target: 'safari16' })).outputFiles[0].text.replaceAll('</script', '<\\/script');
const meta = h => h.replace(',viewport-fit=cover', '').replace('<title>Planskann</title>', '<title>Planskann demo</title><meta name="claude:search" content="Demo of a floor plan editor with a sample two-floor home. Edit rooms, walls, doors, windows and fixtures by touch, design office styles, and export one JPG per floor.">');
const offices = fs.existsSync('styles/offices.json') ? JSON.parse(fs.readFileSync('styles/offices.json', 'utf8')) : [];
const page = demo => (demo ? meta : h => h)(fs.readFileSync('studio/index.html', 'utf8')).replace('/*FONTS*/', () => css).replace('/*CSS*/', () => fs.readFileSync('studio/style.css', 'utf8')).replace('/*JS*/', () => `globalThis.__PLANSKANN_OFFICES__=${JSON.stringify(offices).replaceAll('<', '\\u003c')};globalThis.__PLANSKANN_FONTS__=${JSON.stringify(data)};${demo ? `globalThis.__DEMO_SCAN__=${JSON.stringify(noisyScan())};` : ''}\n${js}`);
fs.mkdirSync('dist', { recursive: true }); fs.mkdirSync('ios/Planskann/Resources', { recursive: true }); fs.mkdirSync('server/public', { recursive: true });
for (const f of ['ios/Planskann/Resources/studio.html', 'server/public/studio.html']) fs.writeFileSync(f, page(false)); fs.writeFileSync('dist/demo.html', page(true));
console.log('studio.html', (page(false).length / 1024).toFixed(0), 'KB');
