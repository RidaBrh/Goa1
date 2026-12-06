// Logique d'apprentissage : la séance du jour se déduit de la position (sourate, dernier verset appris)
// et des groupes déjà définis. Aucune décision à prendre : les règles du process s'appliquent.
//
// Chaque jour de semaine :
//   1. réciter G-1 en entier   2. réciter G de son début à Vx
//   3. apprendre de Vx+1 à Vy  4. réciter G de son début à Vy
// Groupe terminé → le lendemain, jour d'ancrage (groupe terminé + G-1, rien de nouveau), puis À enraciner.
// Week-end → sourate en cours, de tête. Sourate terminée → assemblage le week-end, puis sourate suivante.
// Jour OFF → rien, aucun retard à rattraper.

import { moveStatus } from './revision.js';
import { weekday as dayOfWeek } from './dates.js';

export const ASSEMBLY_SESSIONS = 3;

export function emptyLearning() {
  return { s: null, x: 0, log: [], off: [], linkedObjectiveId: null };
}

export const groupsOf = (rev, s) => rev.groups.filter((g) => g.s === s).sort((a, b) => a.a - b.a);
const groupAt = (rev, s, v) => rev.groups.find((g) => g.s === s && g.a <= v && v <= g.b) || null;
const prevGroup = (rev, g) => groupsOf(rev, g.s).filter((x) => x.b < g.a).pop() || null;
export const isWeekend = (date) => dayOfWeek(date) >= 6;
export const isOff = (L, date) => L.off.some((o) => o.d === date);
export const doneToday = (L, date) => L.log.filter((e) => e.d === date && !e.assembly && !e.weekend).pop() || null;

// Sourates qu'on peut commencer : celles dont un groupe est encore « À semer ».
export function candidateSurahs(rev) {
  return [...new Set(rev.groups.filter((g) => g.status === 0).map((g) => g.s))].sort((a, b) => a - b);
}

// Plan du jour. `ayahs(s)` donne le nombre de versets d'une sourate.
export function plan(rev, date, ayahs) {
  const L = rev.learning;
  if (!L.s) return { mode: 'none', candidates: candidateSurahs(rev) };
  const s = L.s;
  const n = ayahs(s);
  if (isOff(L, date)) return { mode: 'off', s };

  const groups = groupsOf(rev, s);
  const finished = L.x >= n;
  if (finished && groups.every((g) => g.status >= 2)) {
    const sessions = L.log.filter((e) => e.assembly && e.s === s).length;
    return { mode: 'assemblage', s, sessions, weekend: isWeekend(date), candidates: candidateSurahs(rev) };
  }

  if (isWeekend(date)) {
    // Tout ce qui est appris dans la sourate en cours ; le groupe en cours s'arrête au dernier verset appris.
    const items = groups
      .filter((g) => g.status >= 1 && g.a <= L.x)
      .map((g) => ({ id: g.id, a: g.a, b: Math.min(g.b, L.x) }));
    return { mode: 'weekend', s, items, sat: dayOfWeek(date) === 6 };
  }

  // Groupe terminé hier (ou plus tôt) mais pas encore ancré : jour d'ancrage, rien de nouveau.
  const just = groupAt(rev, s, L.x);
  if (just && just.b === L.x && just.status === 1) {
    return { mode: 'ancrage', s, g: just, prev: prevGroup(rev, just) };
  }

  const g = groupAt(rev, s, L.x + 1);
  if (!g) return { mode: 'decoupe', s, from: L.x + 1, n };
  const prev = prevGroup(rev, g);
  return {
    mode: 'normal', s, g, prev,
    reprise: L.x >= g.a ? { a: g.a, b: L.x } : null,
    from: L.x + 1,
    max: g.b,
  };
}

const entry = (L, e, at) => L.log.push({ ...e, prevX: L.x, at });

// Fin de séance : appris jusqu'au verset y (ou rien de nouveau si y est null).
export function recordLearning(rev, date, y, rand, at = new Date().toISOString()) {
  const L = rev.learning;
  const g = groupAt(rev, L.s, L.x + 1);
  if (y == null) {
    entry(L, { d: date, s: L.s, none: true }, at);
    return { groupDone: false };
  }
  y = Number(y);
  if (!g || !Number.isInteger(y) || y <= L.x || y > g.b) throw new Error('Verset hors du groupe en cours');
  if (g.status === 0) moveStatus(rev, g.id, 1, date, rand, at);
  entry(L, { d: date, s: L.s, from: L.x + 1, to: y }, at);
  L.x = y;
  return { groupDone: y === g.b };
}

// Jour d'ancrage fait : le groupe passe À enraciner, le suivant (s'il existe) passe À arroser.
export function anchorGroup(rev, date, rand, at = new Date().toISOString()) {
  const L = rev.learning;
  const g = groupAt(rev, L.s, L.x);
  if (!g || g.b !== L.x || g.status !== 1) throw new Error('Aucun groupe à ancrer');
  entry(L, { d: date, s: L.s, anchored: g.id }, at);
  moveStatus(rev, g.id, 1, date, rand, at);
  const next = groupAt(rev, L.s, L.x + 1);
  if (next && next.status === 0) moveStatus(rev, next.id, 1, date, rand, at);
  return { g, next };
}

// Séance du week-end faite (sourate en cours), ou séance d'assemblage si la sourate est terminée.
export function recordWeekend(rev, date, assembly, at = new Date().toISOString()) {
  const L = rev.learning;
  entry(L, { d: date, s: L.s, weekend: true, assembly: !!assembly }, at);
}

// Commencer une sourate : position au verset 0, premier groupe À arroser.
export function startSurah(rev, s, date, rand, at = new Date().toISOString()) {
  const L = rev.learning;
  entry(L, { d: date, s, start: true }, at);
  L.s = s;
  L.x = 0;
  const first = groupsOf(rev, s)[0];
  if (first && first.status === 0) moveStatus(rev, first.id, 1, date, rand, at);
}

// Annule la dernière saisie du jour (position remise comme avant ; les déplacements de groupes restent visibles dans le Parcours).
export function undoToday(rev, date) {
  const L = rev.learning;
  const last = L.log[L.log.length - 1];
  if (!last || last.d !== date || !(last.none || last.to)) return false;
  L.log.pop();
  L.x = last.prevX;
  return true;
}

export function setOff(L, date, on, specialId = null) {
  L.off = L.off.filter((o) => o.d !== date);
  if (on) L.off.push({ d: date, specialId });
  L.off.sort((a, b) => (a.d < b.d ? -1 : 1));
}
