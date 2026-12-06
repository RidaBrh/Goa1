// Logique du module Révision : statuts, paquet, carte du jour, mélange, pourcentage.
// Les fonctions modifient l'objet `rev` passé en paramètre ; le Store se charge d'enregistrer.

export const STATUS = ['À semer', 'À arroser', 'À enraciner', 'À récolter'];
export const STATUS_ICON = ['🌰', '🌱', '🌿', '🌳'];
export const statusLabel = (i) => `${STATUS_ICON[i]} ${STATUS[i]}`;
export const PROPOSE_SOLID_AFTER = 3;

const shuffled = (arr, rand) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

export function emptyRevision() {
  return { groups: [], deck: [], seen: [], history: [], moves: [], linkedObjectiveId: null, lastShuffle: null };
}

// Une carte entre dans le paquet si elle est en consolidation, ou solide sans être entretenue par la prière.
export const eligible = (g) => g.status === 2 || (g.status === 3 && !g.prayer);

export const group = (rev, id) => rev.groups.find((g) => g.id === id);

// Remet le paquet en cohérence avec les statuts : retire ce qui n'y a plus sa place,
// ajoute les nouvelles cartes à un endroit au hasard de la première moitié.
export function syncDeck(rev, rand = Math.random) {
  const ok = new Set(rev.groups.filter(eligible).map((g) => g.id));
  rev.deck = rev.deck.filter((id) => ok.has(id));
  rev.seen = rev.seen.filter((id) => ok.has(id));
  const inDeck = new Set(rev.deck);
  for (const g of rev.groups) {
    if (!ok.has(g.id) || inDeck.has(g.id)) continue;
    const half = Math.ceil(rev.deck.length / 2);
    rev.deck.splice(Math.floor(rand() * (half + 1)), 0, g.id);
  }
  return rev;
}

// Mélange : les cartes dont la dernière révision avait des trous passent dans la première moitié.
export function shuffleDeck(rev, date, rand = Math.random) {
  syncDeck(rev, rand);
  const cards = rev.deck.map((id) => group(rev, id));
  const fragile = cards.filter((g) => g.last === 't').map((g) => g.id);
  const rest = cards.filter((g) => g.last !== 't').map((g) => g.id);
  rev.deck = [...shuffled(fragile, rand), ...shuffled(rest, rand)];
  rev.seen = [];
  rev.lastShuffle = date;
  return rev;
}

export const currentCard = (rev) => (rev.deck.length ? group(rev, rev.deck[0]) : null);

export function tourProgress(rev) {
  const seen = new Set(rev.seen);
  return { seen: rev.deck.filter((id) => seen.has(id)).length, total: rev.deck.length };
}

export const doneOn = (rev, date) => rev.history.filter((h) => h.d === date).length;

// Résultat d'une révision : fluide ('f') → en bas du paquet ; trous ('t') → au milieu.
// Renvoie { proposeSolid, newTour }.
export function applyResult(rev, id, result, date, rand = Math.random, at = new Date().toISOString()) {
  const g = group(rev, id);
  if (!g) throw new Error('Carte introuvable');
  rev.history.push({ d: date, g: id, r: result, at });
  g.last = result;
  g.streak = result === 'f' ? (g.streak || 0) + 1 : 0;

  rev.deck = rev.deck.filter((x) => x !== id);
  if (eligible(g)) {
    if (result === 'f') rev.deck.push(id);
    else rev.deck.splice(Math.floor(rev.deck.length / 2), 0, id);
  }
  if (!rev.seen.includes(id)) rev.seen.push(id);

  let newTour = false;
  if (rev.deck.length && rev.deck.every((x) => rev.seen.includes(x))) {
    shuffleDeck(rev, date, rand);
    newTour = true;
  }
  return { proposeSolid: g.status === 2 && g.streak >= PROPOSE_SOLID_AFTER, newTour };
}

// Déplacement d'une colonne à la colonne voisine uniquement.
export function moveStatus(rev, id, dir, date, rand = Math.random, at = new Date().toISOString()) {
  const g = group(rev, id);
  const to = g.status + dir;
  if (Math.abs(dir) !== 1 || to < 0 || to > 3) throw new Error('Déplacement impossible');
  rev.moves.push({ d: date, g: id, from: g.status, to, at });
  g.status = to;
  g.streak = 0;
  if (to !== 3) g.prayer = false;
  syncDeck(rev, rand);
  return g;
}

export function checkBounds(rev, { id, s, a, b }, ayahs) {
  a = Number(a);
  b = Number(b);
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < a || b > ayahs) {
    throw new Error(`Versets à choisir entre 1 et ${ayahs}, début avant fin`);
  }
  const clash = rev.groups.find((g) => g.id !== id && g.s === s && a <= g.b && g.a <= b);
  if (clash) throw new Error(`Chevauche le groupe ${clash.a}-${clash.b}`);
  return { a, b };
}

// Mots mémorisés : groupes en consolidation et solides.
export function memorizedWords(rev, wordsIn) {
  return rev.groups.filter((g) => g.status >= 2).reduce((n, g) => n + wordsIn(g.s, g.a, g.b), 0);
}

// Premier verset après le groupe (même sourate), pour travailler l'enchaînement.
export function nextVerseRef(g, ayahs) {
  return g.b < ayahs ? { s: g.s, a: g.b + 1 } : null;
}
