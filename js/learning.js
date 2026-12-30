// Moteur du matin (V4). La séance du jour se déduit de la position (sourate, dernier verset appris),
// des groupes, des chapitres et de la date de dernière récitation de chaque groupe.
//
// Ordre de priorité chaque matin :
//   1. jour OFF → rien
//   2. sourate fraîche → un chapitre par matin, 7 tours dont les 2 derniers fluides, puis 3 tours du dernier chapitre
//   3. aucune sourate en cours → « starting blocks » : sourate suivante prête, bouton Démarrer
//   4. un groupe appris de la sourate en cours n'a pas été récité depuis plus de 14 jours → rappel de son chapitre
//   5. groupe terminé la veille → ancrage (le groupe, puis G-1)
//   6. chapitre terminé → récitation du chapitre entier
//   7. sinon → apprentissage : G-1, reprise de G, nouveau, accroche

import { moveStatus } from './revision.js';
import { diffDays } from './dates.js';
import { chaptersOf, chapterAt, addToDeck } from './chapters.js';

export const MAX_GAP_DAYS = 14;
export const FRESH_TOURS = 7;
export const FRESH_FLUENT_TOURS = 2;
export const FRESH_EXTRA_LAST = 3;

export function emptyLearning() {
  return { s: null, x: 0, log: [], off: [], linkedObjectiveId: null, lastRec: {}, pendingChapter: null, fresh: null, freshInit: null };
}

export const groupsOf = (rev, s) => rev.groups.filter((g) => g.s === s).sort((a, b) => a.a - b.a);
const groupAt = (rev, s, v) => rev.groups.find((g) => g.s === s && g.a <= v && v <= g.b) || null;
const prevGroup = (rev, g) => groupsOf(rev, g.s).filter((x) => x.b < g.a).pop() || null;
export const isOff = (L, date) => L.off.some((o) => o.d === date);
export const doneToday = (L, date) => L.log.filter((e) => e.d === date && !e.extraChapter && !e.start).pop() || null;

// Sourates qu'on peut commencer : celles dont un groupe est encore « À semer ».
export function candidateSurahs(rev) {
  return [...new Set(rev.groups.filter((g) => g.status === 0).map((g) => g.s))].sort((a, b) => a - b);
}

// Contenu d'un jour de chapitre : jonction de début, chapitre (jusqu'au dernier verset appris), jonction de fin.
export function chapterDay(rev, ch, learnedTo, ayahs) {
  const list = chaptersOf(rev, ch.s, ayahs);
  const i = list.findIndex((c) => c.id === ch.id);
  const prevCh = list[i - 1];
  const nextCh = list[i + 1];
  const b = Math.min(ch.b, learnedTo);
  const before = prevCh ? groupAt(rev, ch.s, prevCh.b) : null;
  const afterG = nextCh ? groupAt(rev, ch.s, nextCh.a) : null;
  const after = afterG && afterG.b <= learnedTo ? afterG : null;
  return { ch, a: ch.a, b, before, after };
}

function learnedTo(rev, s, ayahs) {
  const L = rev.learning;
  if (L.fresh && L.fresh.s === s) return ayahs(s);
  return L.s === s ? L.x : ayahs(s);
}

// Groupes récités pendant un jour de chapitre (pour les dates de dernière récitation).
function groupsOfDay(rev, day) {
  const gs = rev.groups.filter((g) => g.s === day.ch.s && g.a >= day.a && g.b <= day.b);
  if (day.before) gs.push(day.before);
  if (day.after) gs.push(day.after);
  return gs;
}

const surahFinished = (rev, s, ayahs) => rev.learning.x >= ayahs(s) && groupsOf(rev, s).every((g) => g.status >= 2);

export function plan(rev, date, ayahs) {
  const L = rev.learning;
  if (isOff(L, date)) return { mode: 'off', s: L.fresh?.s || L.s };

  if (L.fresh) {
    const F = L.fresh;
    const list = chaptersOf(rev, F.s, ayahs);
    const ch = F.extra != null ? list[list.length - 1] : list[F.idx];
    return { mode: 'fresh', s: F.s, day: chapterDay(rev, ch, ayahs(F.s), ayahs), F, total: list.length };
  }

  if (!L.s) return { mode: 'ready', candidates: candidateSurahs(rev) };
  const s = L.s;

  // Écart maximal : le groupe appris resté le plus longtemps sans récitation, s'il dépasse 14 jours.
  const learned = groupsOf(rev, s).filter((g) => g.b <= L.x);
  const late = learned
    .map((g) => ({ g, since: L.lastRec[g.id] ? diffDays(L.lastRec[g.id], date) : Infinity }))
    .filter((o) => o.since > MAX_GAP_DAYS)
    .sort((p, q) => q.since - p.since);
  if (late.length) {
    const ch = chapterAt(rev, s, late[0].g.a, ayahs);
    return { mode: 'rappel', s, day: chapterDay(rev, ch, L.x, ayahs), since: late[0].since };
  }

  const just = groupAt(rev, s, L.x);
  if (just && just.b === L.x && just.status === 1) return { mode: 'ancrage', s, g: just, prev: prevGroup(rev, just) };

  if (L.pendingChapter) {
    const ch = chaptersOf(rev, s, ayahs).find((c) => c.id === L.pendingChapter);
    if (ch) return { mode: 'chapitre', s, day: chapterDay(rev, ch, L.x, ayahs) };
  }

  const g = groupAt(rev, s, L.x + 1);
  if (!g) return { mode: 'decoupe', s, from: L.x + 1, n: ayahs(s) };
  return { mode: 'normal', s, g, prev: prevGroup(rev, g), reprise: L.x >= g.a ? { a: g.a, b: L.x } : null, from: L.x + 1, max: g.b };
}

const entry = (L, e, at) => L.log.push({ ...e, prevX: L.x, prevPending: L.pendingChapter, at });

// Groupe terminé dont le chapitre se termine aussi : récitation du chapitre le lendemain.
function chapterEndCheck(rev, g, ayahs) {
  const ch = chapterAt(rev, g.s, g.b, ayahs);
  if (ch && ch.b === g.b) rev.learning.pendingChapter = ch.id;
}

// Fin de séance d'apprentissage : appris jusqu'au verset y (ou rien de nouveau si y est null).
export function recordLearning(rev, date, y, ayahs, rand, at = new Date().toISOString()) {
  const L = rev.learning;
  const g = groupAt(rev, L.s, L.x + 1);
  const prev = g && prevGroup(rev, g);
  if (prev) L.lastRec[prev.id] = date;
  if (y == null) {
    entry(L, { d: date, s: L.s, none: true }, at);
    return { groupDone: false };
  }
  y = Number(y);
  if (!g || !Number.isInteger(y) || y <= L.x || y > g.b) throw new Error('Verset hors du groupe en cours');
  if (g.status === 0) moveStatus(rev, g.id, 1, date, rand, at);
  entry(L, { d: date, s: L.s, from: L.x + 1, to: y }, at);
  L.x = y;
  const groupDone = y === g.b;
  if (groupDone) {
    L.lastRec[g.id] = date;
    // Groupe déjà passé à enraciner à la main : pas d'ancrage, on enchaîne directement.
    if (g.status >= 2) chapterEndCheck(rev, g, ayahs);
  }
  return { groupDone, needsAnchor: groupDone && g.status === 1 };
}

// Jour d'ancrage fait : le groupe passe À enraciner, le suivant (s'il existe) passe À arroser.
export function anchorGroup(rev, date, ayahs, rand, at = new Date().toISOString()) {
  const L = rev.learning;
  const g = groupAt(rev, L.s, L.x);
  if (!g || g.b !== L.x || g.status !== 1) throw new Error('Aucun groupe à ancrer');
  entry(L, { d: date, s: L.s, anchored: g.id }, at);
  moveStatus(rev, g.id, 1, date, rand, at);
  L.lastRec[g.id] = date;
  const prev = prevGroup(rev, g);
  if (prev) L.lastRec[prev.id] = date;
  const next = groupAt(rev, L.s, L.x + 1);
  if (next && next.status === 0) moveStatus(rev, next.id, 1, date, rand, at);
  chapterEndCheck(rev, g, ayahs);
  return { g, next };
}

// Jour de chapitre fait (rappel, fin de chapitre ou sourate fraîche), avec son évaluation.
export function recordChapterDay(rev, date, result, ayahs, at = new Date().toISOString()) {
  const L = rev.learning;
  const p = plan(rev, date, ayahs);
  if (!['rappel', 'chapitre', 'fresh'].includes(p.mode)) throw new Error('Pas de chapitre prévu aujourd’hui');
  for (const g of groupsOfDay(rev, p.day)) L.lastRec[g.id] = date;
  rev.chistory.push({ d: date, c: p.day.ch.id, r: result, k: p.mode, at });
  entry(L, { d: date, s: p.s, chapter: p.day.ch.id, mode: p.mode, r: result }, at);
  let finished = null;

  if (p.mode === 'chapitre') {
    L.pendingChapter = null;
    if (surahFinished(rev, p.s, ayahs)) startFresh(rev, p.s);
  }
  if (p.mode === 'fresh') finished = advanceFresh(rev, result, ayahs);
  return { mode: p.mode, finished };
}

export function startFresh(rev, s) {
  const L = rev.learning;
  const init = L.freshInit && L.freshInit.s === s ? L.freshInit : null;
  L.fresh = { s, done: init ? init.done : 0, streakF: 0, accInTour: false, idx: 0, extra: null };
  L.freshInit = null;
  L.s = null;
  L.pendingChapter = null;
}

// Avance d'un chapitre dans la phase fraîche ; renvoie la sourate quand la phase se termine.
function advanceFresh(rev, result, ayahs) {
  const L = rev.learning;
  const F = L.fresh;
  const list = chaptersOf(rev, F.s, ayahs);
  if (F.extra != null) {
    F.extra--;
    if (F.extra <= 0) {
      addToDeck(rev, list.filter((c) => !c.virtual).map((c) => c.id));
      const s = F.s;
      L.fresh = null;
      return s;
    }
    return null;
  }
  if (result === 't') F.accInTour = true;
  F.idx++;
  if (F.idx >= list.length) {
    F.done++;
    F.streakF = F.accInTour ? 0 : F.streakF + 1;
    F.accInTour = false;
    F.idx = 0;
    if (F.done >= FRESH_TOURS && F.streakF >= FRESH_FLUENT_TOURS) F.extra = FRESH_EXTRA_LAST;
  }
  return null;
}

// Commencer une sourate : position au verset 0, premier groupe À arroser.
export function startSurah(rev, s, date, rand, at = new Date().toISOString()) {
  const L = rev.learning;
  entry(L, { d: date, s, start: true }, at);
  L.s = s;
  L.x = 0;
  L.pendingChapter = null;
  const first = groupsOf(rev, s)[0];
  if (first && first.status === 0) moveStatus(rev, first.id, 1, date, rand, at);
}

// Annule la dernière saisie d'apprentissage du jour (position et fin de chapitre remises comme avant).
// Annulable seulement si la saisie vient de la V4 et que l'état n'a pas changé depuis (sourate en cours, pas de phase fraîche).
export function canUndo(rev, date) {
  const L = rev.learning;
  const last = L.log[L.log.length - 1];
  return !!(last && last.d === date && (last.none || last.to) && 'prevX' in last && L.s != null && !L.fresh && last.s === L.s);
}

export function undoToday(rev, date) {
  const L = rev.learning;
  const last = L.log[L.log.length - 1];
  if (!canUndo(rev, date)) return false;
  L.log.pop();
  L.x = last.prevX;
  L.pendingChapter = last.prevPending ?? null;
  return true;
}

export function setOff(L, date, on, specialId = null) {
  L.off = L.off.filter((o) => o.d !== date);
  if (on) L.off.push({ d: date, specialId });
  L.off.sort((a, b) => (a.d < b.d ? -1 : 1));
}
