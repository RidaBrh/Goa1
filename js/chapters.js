// Chapitres (unité de révision) et paquet du soir.
// Un chapitre = 2 à 3 pages de mushaf, coupé là où le sens change, sur des frontières de groupes.

import { addDays } from './dates.js';

export const HARVEST_AFTER = 3;      // fluides d'affilée avant de proposer « À récolter »
export const ACCROC_RETURN_DAYS = 2; // un chapitre à accrocs revient 2 jours plus tard
export const MAX_TOUR_DAYS = 20;     // au-delà, on augmente la charge du soir
export const MAX_PAGES_EVENING = 10; // plafond : un hizb par soir

export const SEED_CHAPTERS = [
  { s: 67, a: 1, b: 30, name: 'Al Mulk' },
  { s: 55, a: 1, b: 78, name: 'Ar Rahman' },
  { s: 36, a: 1, b: 40, name: 'Le message et les gens de la cité' },
  { s: 36, a: 41, b: 83, name: 'Les signes et la résurrection' },
  { s: 18, a: 1, b: 26, name: 'Introduction et gens de la caverne' },
  { s: 18, a: 27, b: 44, name: 'Conseils et les deux jardins' },
  { s: 18, a: 45, b: 59, name: "La vie d'ici-bas, le Jugement, Iblis" },
  { s: 18, a: 60, b: 82, name: 'Moussa et al-Khidr' },
  { s: 18, a: 83, b: 110, name: 'Dhul-Qarnayn et conclusion' },
  { s: 32, a: 1, b: 30, name: 'As Sajda' },
];

export const chapter = (rev, id) => rev.chapters.find((c) => c.id === id) || null;

// Chapitres d'une sourate, dans l'ordre. Sans chapitre défini, la sourate entière compte comme un seul chapitre.
export function chaptersOf(rev, s, ayahs) {
  const list = rev.chapters.filter((c) => c.s === s).sort((x, y) => x.a - y.a);
  if (list.length) return list;
  return [{ id: `v${s}`, s, a: 1, b: ayahs(s), name: 'Sourate entière', virtual: true }];
}

export const chapterAt = (rev, s, v, ayahs) => chaptersOf(rev, s, ayahs).find((c) => c.a <= v && v <= c.b) || null;

// Un chapitre doit commencer au début d'un groupe et finir à la fin d'un groupe, sans chevaucher un autre chapitre.
export function checkChapter(rev, { id, s, a, b }) {
  a = Number(a);
  b = Number(b);
  const gs = rev.groups.filter((g) => g.s === s);
  if (!gs.some((g) => g.a === a)) throw new Error('Le chapitre doit commencer au début d’un groupe');
  if (!gs.some((g) => g.b === b)) throw new Error('Le chapitre doit finir à la fin d’un groupe');
  if (b < a) throw new Error('Début avant fin');
  const clash = rev.chapters.find((c) => c.id !== id && c.s === s && a <= c.b && c.a <= b);
  if (clash) throw new Error(`Chevauche le chapitre ${clash.a}-${clash.b}`);
  return { a, b };
}

// ----- Paquet du soir -----

export const inDeck = (rev) => rev.cdeck.map((id) => chapter(rev, id)).filter(Boolean);

// Charge du soir : 1 chapitre, puis plus quand un tour dépasserait 20 jours, plafonnée à un hizb.
export function perEvening(rev, pagesIn) {
  const cs = inDeck(rev);
  if (!cs.length) return 0;
  const avg = cs.reduce((t, c) => t + (pagesIn(c.s, c.a, c.b) || 2.5), 0) / cs.length;
  let n = 1;
  while (cs.length / n > MAX_TOUR_DAYS && (n + 1) * avg <= MAX_PAGES_EVENING) n++;
  return n;
}

// Prochain chapitre du soir : d'abord ceux à accrocs arrivés à échéance, sinon le dessus du paquet.
export function nextEvening(rev, date) {
  const cs = inDeck(rev);
  const due = cs.filter((c) => c.due && c.due <= date).sort((x, y) => (x.due < y.due ? -1 : 1));
  if (due.length) return due[0];
  return cs.find((c) => !c.due || c.due <= date) || cs[0] || null;
}

export const eveningDoneOn = (rev, date) => rev.chistory.filter((h) => h.d === date && h.k === 'soir').length;

export function reviewEvening(rev, id, result, date, at = new Date().toISOString()) {
  const c = chapter(rev, id);
  rev.chistory.push({ d: date, c: id, r: result, k: 'soir', at });
  c.last = result;
  c.lastSeen = date;
  c.streak = result === 'f' ? (c.streak || 0) + 1 : 0;
  c.due = result === 't' ? addDays(date, ACCROC_RETURN_DAYS) : null;
  rev.cdeck = [...rev.cdeck.filter((x) => x !== id), id];
  return { proposeHarvest: result === 'f' && c.streak >= HARVEST_AFTER };
}

// Ajoute des chapitres au paquet (fin de la phase fraîche).
export function addToDeck(rev, ids) {
  for (const id of ids) if (!rev.cdeck.includes(id)) rev.cdeck.push(id);
}

export function tourInfo(rev, pagesIn) {
  const n = perEvening(rev, pagesIn);
  const size = rev.cdeck.length;
  return { size, n, days: n ? Math.ceil(size / n) : 0 };
}
