// Texte du Coran (lecture Hafs), chargé une fois depuis data/quran.json puis gardé hors connexion.

let Q = null;
let wordsBySurah = null;
let totalWords = 0;
let pageOf = null;      // pageOf[s-1][a-1] = numéro de page du mushaf de Médine
let wordsOnPage = null; // mots par page, pour compter les pages au prorata

const LETTER = /[ء-يٱ-ۓۺ-ۼ]/;
const countWords = (v) => v.split(/\s+/).filter((t) => LETTER.test(t)).length;

export async function loadQuran(url = 'data/quran.json', pagesUrl = 'data/pages.json') {
  if (Q) return Q;
  const [res, pres] = await Promise.all([fetch(url), fetch(pagesUrl)]);
  if (!res.ok || !pres.ok) throw new Error('Texte du Coran introuvable');
  setQuran(await res.json(), await pres.json());
  return Q;
}

// Utilisé aussi par les tests (Node), qui lisent le fichier directement.
export function setQuran(data, pages = null) {
  Q = data;
  wordsBySurah = Q.s.map(([, , verses]) => verses.map(countWords));
  totalWords = wordsBySurah.reduce((n, ws) => n + ws.reduce((a, b) => a + b, 0), 0);
  if (pages) {
    pageOf = pages.pg;
    wordsOnPage = {};
    pageOf.forEach((ps, i) => ps.forEach((p, j) => (wordsOnPage[p] = (wordsOnPage[p] || 0) + wordsBySurah[i][j])));
  }
}

// Nombre de pages de mushaf d'une plage de versets (au prorata des mots sur chaque page).
export function pagesIn(s, a, b) {
  if (!pageOf) return null;
  let t = 0;
  for (let i = a; i <= b; i++) t += wordsBySurah[s - 1][i - 1] / wordsOnPage[pageOf[s - 1][i - 1]];
  return t;
}
export const pageAt = (s, a) => (pageOf ? pageOf[s - 1][a - 1] : null);

export const ready = () => !!Q;
export const surahCount = () => 114;
// Nombre de versets par sourate, disponible avant le chargement du texte (migrations au démarrage).
const AYAHS = [7,286,200,176,120,165,206,75,129,109,123,111,43,52,99,128,111,110,98,135,112,78,118,64,77,227,93,88,69,60,34,30,73,54,45,83,182,88,75,85,54,53,89,59,37,35,38,29,18,45,60,49,62,55,78,96,29,22,24,13,14,11,11,18,12,12,30,52,52,44,28,28,20,56,40,31,50,40,46,42,29,19,36,25,22,17,19,26,30,20,15,21,11,8,8,19,5,8,8,11,11,8,3,9,5,4,7,3,6,3,5,4,5,6];
export const ayahCount = (s) => AYAHS[s - 1];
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
