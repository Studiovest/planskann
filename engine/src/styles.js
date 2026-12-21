const DISCLAIMER = ['Tegningen er ikke målestokkholdig', 'Megler/selger tar ikke ansvar for evt. feil.', 'Plassering av møbler er kun tatt med for å illustrere muligheter.'];
export const FONTS = ['Almarai', 'Playfair Display', 'Libre Baskerville', 'Inter', 'Montserrat', 'Lora'];
export const PAGES = { landscape: ['Liggende', 2400, 1800], a4l: ['A4 liggende', 2400, 1697], portrait: ['Stående', 1800, 2400], a4p: ['A4 stående', 1697, 2400], megler: ['Meglermal', 2576, 1821], square: ['Kvadrat', 2000, 2000] };
export const DEFAULT_STYLE = {
  id: 'standard', name: 'Standard', font: 'Almarai', page: 'landscape', labelSize: 30, titleSize: 54, planSize: 100, wallLine: 1,
  colors: { background: '#ffffff', wall: '#101010', text: '#101010', label: '#101010', dry: '#ffffff', wet: '#dcebf3', outdoor: '#ececec', fixture: '#ffffff', line: '#3a3a3a' },
  logos: { topRight: null, bottomLeft: null }, logoWidth: { topRight: 420, bottomLeft: 300 },
  title: true, disclaimer: DISCLAIMER, uppercase: false, showLoose: false, showDims: false, showArea: false,
};
export const makeStyle = (o = {}) => ({ ...structuredClone(DEFAULT_STYLE), ...o, colors: { ...DEFAULT_STYLE.colors, ...o.colors }, logos: { ...DEFAULT_STYLE.logos, ...o.logos }, logoWidth: { ...DEFAULT_STYLE.logoWidth, ...o.logoWidth } });
// Client styles live in styles/offices.json, which is not in the repository. The build adds them when the file exists.
export const PRESETS = [
  makeStyle(),
  makeStyle({ id: 'varm', name: 'Varm', colors: { dry: '#efebe4', wet: '#dcebf3', outdoor: '#dedede' } }),
  ...(globalThis.__PLANSKANN_OFFICES__ || []).map(makeStyle),
];
