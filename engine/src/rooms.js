// Room types: fill group plus words that identify them.
export const ROOM_TYPES = {
  stue: ['Stue', 'dry'], spisestue: ['Spisestue', 'dry'], kjokken: ['Kjøkken', 'dry'], soverom: ['Soverom', 'dry'],
  gang: ['Gang', 'dry'], entre: ['Entré', 'dry'], kontor: ['Kontor', 'dry'], loftstue: ['Loftstue', 'dry'],
  kjellerstue: ['Kjellerstue', 'dry'], garderobe: ['Garderobe', 'dry'], bod: ['Bod', 'dry'], trapp: ['Trapp', 'dry'],
  bad: ['Bad', 'wet'], wc: ['WC', 'wet'], vaskerom: ['Vaskerom', 'wet'], badstue: ['Badstue', 'wet'],
  teknisk: ['Teknisk rom', 'dry'], garasje: ['Garasje', 'outdoor'], hage: ['Vinterhage', 'dry'],
  balkong: ['Balkong', 'outdoor'], terrasse: ['Terrasse', 'outdoor'], veranda: ['Veranda', 'outdoor'], annet: ['Rom', 'dry'],
};
/** Open outdoor areas have no walls of their own. A garage does. */
export const isOpenAir = t => ['balkong', 'terrasse', 'veranda'].includes(t);
export function typeFromName(name = '') {
  const n = name.toLowerCase();
  for (const [k, w] of [['spisestue', 'spise'], ['loftstue', 'loftstue'], ['kjellerstue', 'kjellerstue'], ['badstue', 'badstue'], ['stue', 'stue'],
    ['kjokken', 'kjøkken'], ['soverom', 'soverom'], ['vaskerom', 'vask'], ['bad', 'bad'], ['wc', 'wc'], ['wc', 'toalett'], ['gang', 'gang'], ['gang', 'hall'],
    ['entre', 'entr'], ['kontor', 'kontor'], ['garderobe', 'garderobe'], ['garderobe', 'walk'], ['bod', 'bod'], ['garasje', 'garasje'], ['balkong', 'balkong'],
    ['terrasse', 'terrasse'], ['veranda', 'veranda'], ['trapp', 'trapp'], ['teknisk', 'teknisk'], ['hage', 'vinterhage']]) if (n.includes(w)) return k;
  return null;
}
