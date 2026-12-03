// Texte du Coran (lecture Hafs), chargé une fois depuis data/quran.json puis gardé hors connexion.

let Q = null;
let wordsBySurah = null;
let totalWords = 0;

const LETTER = /[ء-يٱ-ۓۺ-ۼ]/;
const countWords = (v) => v.split(/\s+/).filter((t) => LETTER.test(t)).length;

export async function loadQuran(url = 'data/quran.json') {
  if (Q) return Q;
  const res = await fetch(url);
  if (!res.ok) throw new Error('Texte du Coran introuvable');
  setQuran(await res.json());
  return Q;
}

// Utilisé aussi par les tests (Node), qui lisent le fichier directement.
export function setQuran(data) {
  Q = data;
  wordsBySurah = Q.s.map(([, , verses]) => verses.map(countWords));
  totalWords = wordsBySurah.reduce((n, ws) => n + ws.reduce((a, b) => a + b, 0), 0);
}

export const ready = () => !!Q;
export const surahCount = () => 114;
export const ayahCount = (s) => Q.s[s - 1][2].length;
export const surahName = (s) => Q.s[s - 1][1];
export const surahNameAr = (s) => Q.s[s - 1][0];
export const verse = (s, a) => Q.s[s - 1][2][a - 1];
export const quranSource = () => Q?.source || '';
export const totalWordCount = () => totalWords;

export function wordsIn(s, a, b) {
  let n = 0;
  for (let i = a; i <= b; i++) n += wordsBySurah[s - 1][i - 1];
  return n;
}

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
export const arabicNum = (n) => String(n).replace(/\d/g, (d) => AR_DIGITS[d]);
