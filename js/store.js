// Stockage des données GOA1 sur l'appareil (localStorage), avec copie de secours et migrations.

import { todayKey, isValidKey } from './dates.js';
import { SEED } from './seed.js';
import { emptyRevision, syncDeck, shuffleDeck, applyResult, moveStatus, checkBounds, group } from './revision.js';
import { emptyLearning, recordLearning, anchorGroup, recordChapterDay, startSurah, startFresh, undoToday, setOff, groupsOf } from './learning.js';
import { SEED_CHAPTERS, checkChapter, chapter, reviewEvening } from './chapters.js';
import { ayahCount } from './quran.js';

const KEY = 'goa1.data';
const KEY_PREV = 'goa1.data.prev';
export const SCHEMA = 4;

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const now = () => new Date().toISOString();

export function emptyState() {
  return {
    schema: SCHEMA, domains: [], objectives: [], entries: {}, specials: [],
    revision: initChapters(initLearning(seededRevision(), [])),
    meta: { createdAt: now(), lastExport: null, assessFrom: todayKey() },
  };
}

// Position de départ de l'apprentissage : As Sajda, verset 16 appris (groupe 1 ancré, groupe 3 pas commencé).
function initLearning(rev, objectives) {
  const L = emptyLearning();
  L.linkedObjectiveId = objectives.find((o) => /apprentissage/i.test(o.name))?.id || null;
  const sajda = rev.groups.filter((g) => g.s === 32);
  if (sajda.length) {
    L.s = 32;
    L.x = 16;
    for (const g of sajda) {
      if (g.b <= 16 && g.status === 1) g.status = 2;
      if (g.a > 17 && g.status === 1) g.status = 0;
    }
    syncDeck(rev);
  }
  rev.learning = L;
  return rev;
}

// V4 : chapitres de départ, paquet du soir, dates de dernière récitation, sourate fraîche.
function initChapters(rev, date = todayKey()) {
  const L = rev.learning;
  rev.chapters = SEED_CHAPTERS.map((c) => ({ id: uid(), ...c, last: null, lastSeen: null, streak: 0, due: null, createdAt: now() }));
  rev.chistory = [];
  Object.assign(L, { lastRec: {}, pendingChapter: null, fresh: null, freshInit: null });
  if (L.s) for (const g of groupsOf(rev, L.s)) if (g.b <= L.x) L.lastRec[g.id] = date;
  // As Sajda : 2 récitations complètes faites depuis le 26/12, avec accrocs → reprise au tour 3.
  if (L.s === 32) L.freshInit = { s: 32, done: 2 };
  if (L.s && L.x >= ayahCount(L.s) && groupsOf(rev, L.s).every((g) => g.status >= 2)) startFresh(rev, L.s);
  // Paquet du soir : chapitres des sourates entièrement acquises (hors sourate en cours ou fraîche),
  // ceux dont un groupe avait des accrocs à la dernière révision en premier.
  const busy = new Set([L.s, L.fresh?.s].filter(Boolean));
  const rooted = rev.chapters.filter((c) => !busy.has(c.s) && groupsOf(rev, c.s).length && groupsOf(rev, c.s).every((g) => g.status >= 2));
  const rough = (c) => rev.groups.some((g) => g.s === c.s && g.a >= c.a && g.b <= c.b && g.last === 't');
  rev.cdeck = [...rooted.filter(rough), ...rooted.filter((c) => !rough(c))].map((c) => c.id);
  return rev;
}

// Module Révision pré-rempli avec les cartes de départ, paquet mélangé.
export function seededRevision(date = todayKey()) {
  const rev = emptyRevision();
  rev.groups = SEED.map((g) => ({ id: uid(), ...g, streak: 0, last: null, createdAt: now() }));
  shuffleDeck(rev, date);
  return rev;
}

// Migrations successives : MIGRATIONS[n] transforme un état du schéma n vers n+1.
const MIGRATIONS = {
  // V1 → V2 : ajout du module Révision. La règle « jour non renseigné = à renseigner »
  // ne s'applique qu'à partir de la mise à jour ; avant, un jour vide reste « non atteint ».
  1: (s) => {
    const revision = seededRevision();
    // Lien automatique avec un objectif de révision existant, s'il y en a un.
    revision.linkedObjectiveId = s.objectives.find((o) => /r[ée]vision/i.test(o.name))?.id || null;
    return { ...s, schema: 2, revision, meta: { ...s.meta, assessFrom: todayKey() } };
  },
  // V2 → V3 : module d'apprentissage (position de départ, objectif lié).
  2: (s) => ({ ...s, schema: 3, revision: initLearning(s.revision, s.objectives) }),
  // V3 → V4 : moteur de révision par chapitres.
  3: (s) => ({ ...s, schema: 4, revision: initChapters(s.revision) }),
};

export function migrate(data) {
  let s = data;
  while (s.schema < SCHEMA) {
    const step = MIGRATIONS[s.schema];
    if (!step) throw new Error(`Migration manquante depuis le schéma ${s.schema}`);
    s = step(s);
  }
  return s;
}

export function validate(s) {
  if (!s || typeof s !== 'object') throw new Error('Fichier illisible');
  if (typeof s.schema !== 'number' || s.schema > SCHEMA) throw new Error("Version de données non reconnue par cette version de l'app");
  for (const k of ['domains', 'objectives', 'specials']) if (!Array.isArray(s[k])) throw new Error(`Champ manquant : ${k}`);
  if (!s.entries || typeof s.entries !== 'object') throw new Error('Champ manquant : entries');
  if (s.schema >= 2) {
    const r = s.revision;
    if (!r || !Array.isArray(r.groups) || !Array.isArray(r.deck) || !Array.isArray(r.history)) throw new Error('Module Révision illisible');
    r.moves ||= [];
    r.seen ||= [];
    if (!isValidKey(s.meta?.assessFrom)) throw new Error('Champ manquant : meta.assessFrom');
  }
  if (s.schema >= 3) {
    const L = s.revision.learning;
    if (!L || !Array.isArray(L.log) || !Array.isArray(L.off)) throw new Error('Module Apprentissage illisible');
  }
  if (s.schema >= 4) {
    const r = s.revision;
    if (!Array.isArray(r.chapters) || !Array.isArray(r.cdeck) || !Array.isArray(r.chistory)) throw new Error('Chapitres illisibles');
    r.learning.lastRec ||= {};
  }
  for (const o of s.objectives) {
    if (!o.id || !isValidKey(o.startDate) || !Array.isArray(o.versions) || !o.versions.length || !Array.isArray(o.statusLog)) {
      throw new Error(`Objectif invalide : ${o.name || o.id}`);
    }
  }
  return s;
}

export class Store {
  constructor(storage = globalThis.localStorage) {
    this.storage = storage;
    this.listeners = [];
    this.state = this.load();
    // Données mises à niveau : on enregistre tout de suite (l'ancienne version reste en copie de secours).
    if (this.migrated) this.save();
  }

  load() {
    const raw = this.storage.getItem(KEY);
    if (!raw) return emptyState();
    try {
      const data = JSON.parse(raw);
      this.migrated = data.schema < SCHEMA;
      return validate(migrate(data));
    } catch (e) {
      const prev = this.storage.getItem(KEY_PREV);
      if (prev) return validate(migrate(JSON.parse(prev)));
      throw e;
    }
  }

  save() {
    const cur = this.storage.getItem(KEY);
    if (cur) this.storage.setItem(KEY_PREV, cur);
    this.storage.setItem(KEY, JSON.stringify(this.state));
    this.listeners.forEach((f) => f());
  }

  onChange(f) {
    this.listeners.push(f);
  }

  // Domaines
  addDomain(name) {
    const d = { id: uid(), name: name.trim(), createdAt: now() };
    this.state.domains.push(d);
    this.save();
    return d;
  }

  renameDomain(id, name) {
    this.domain(id).name = name.trim();
    this.save();
  }

  deleteDomain(id) {
    if (this.state.objectives.some((o) => o.domainId === id)) throw new Error('Ce domaine contient encore des objectifs');
    this.state.domains = this.state.domains.filter((d) => d.id !== id);
    this.save();
  }

  domain(id) {
    return this.state.domains.find((d) => d.id === id);
  }

  // Objectifs
  objective(id) {
    return this.state.objectives.find((o) => o.id === id);
  }

  addObjective({ name, description = '', domainId, startDate, config }) {
    const o = {
      id: uid(),
      name: name.trim(),
      description: description.trim(),
      domainId,
      startDate,
      createdAt: now(),
      versions: [{ ...cleanConfig(config), from: startDate, at: now() }],
      statusLog: [{ from: startDate, status: 'active', at: now() }],
    };
    this.state.objectives.push(o);
    this.save();
    return o;
  }

  updateObjectiveInfo(id, { name, description, domainId }) {
    const o = this.objective(id);
    o.name = name.trim();
    o.description = (description || '').trim();
    o.domainId = domainId;
    this.save();
  }

  // Modifie la date de début : seulement tant qu'aucun changement de paramètres n'a eu lieu.
  changeStartDate(id, startDate) {
    const o = this.objective(id);
    if (o.versions.length > 1 || o.statusLog.length > 1) throw new Error('Date de début figée : des changements ont déjà été enregistrés');
    o.startDate = startDate;
    o.versions[0].from = startDate;
    o.statusLog[0].from = startDate;
    this.save();
  }

  // Nouveaux paramètres applicables à partir de `from`. Les versions antérieures sont conservées.
  changeConfig(id, config, from = todayKey()) {
    const o = this.objective(id);
    const last = o.versions[o.versions.length - 1];
    if (from < last.from) throw new Error(`La date d'application doit être au plus tôt le ${last.from}`);
    const v = { ...cleanConfig(config), from, at: now() };
    if (from === last.from) o.versions[o.versions.length - 1] = v;
    else o.versions.push(v);
    this.save();
  }

  setStatus(id, status, from = todayKey()) {
    const o = this.objective(id);
    const log = o.statusLog;
    const last = log[log.length - 1];
    if (last.status === status) return;
    const at = from < o.startDate ? o.startDate : from;
    if (at < last.from) throw new Error(`La date doit être au plus tôt le ${last.from}`);
    if (at === last.from) log[log.length - 1] = { from: at, status, at: now() };
    else log.push({ from: at, status, at: now() });
    this.save();
  }

  deleteObjective(id) {
    this.state.objectives = this.state.objectives.filter((o) => o.id !== id);
    delete this.state.entries[id];
    this.state.specials.forEach((p) => (p.objectiveIds = p.objectiveIds.filter((x) => x !== id)));
    if (this.state.revision?.linkedObjectiveId === id) this.state.revision.linkedObjectiveId = null;
    this.save();
  }

  // Réalisations : nombre de réalisations d'un objectif un jour donné.
  // Une saisie positive efface une éventuelle croix ; 0 remet le jour « non renseigné ».
  setCount(objId, date, count) {
    const o = this.objective(objId);
    const byDay = (this.state.entries[objId] ||= {});
    const prev = byDay[date];
    if (count <= 0) {
      if (prev) byDay[date] = { c: 0, created: prev.created, at: now() };
    } else {
      byDay[date] = { c: count, created: prev?.created || now(), at: now() };
    }
    if (o && count === 0 && !prev) return;
    this.save();
  }

  // Croix : pas réussi ce jour-là (saisie explicite). Un deuxième appui l'enlève.
  setFail(objId, date, on) {
    const byDay = (this.state.entries[objId] ||= {});
    const prev = byDay[date];
    byDay[date] = on ? { c: 0, x: true, created: prev?.created || now(), at: now() } : { c: 0, created: prev?.created || now(), at: now() };
    this.save();
  }

  // ----- Révision -----
  get rev() {
    return this.state.revision;
  }

  linkObjective(id) {
    this.rev.linkedObjectiveId = id || null;
    this.save();
  }

  // Résultat de la carte du jour, avec coche automatique de l'objectif lié.
  reviewCard(id, result, date = todayKey()) {
    const out = applyResult(this.rev, id, result, date);
    const o = this.objective(this.rev.linkedObjectiveId);
    if (o) {
      const prev = this.state.entries[o.id]?.[date];
      const max = o.versions.filter((v) => v.from <= date).pop()?.maxPerDay || 1;
      const byDay = (this.state.entries[o.id] ||= {});
      byDay[date] = { c: Math.min(max, (prev?.c || 0) + 1), created: prev?.created || now(), at: now() };
    }
    this.save();
    return out;
  }

  // ----- Apprentissage -----
  get learning() {
    return this.rev.learning;
  }

  linkLearnObjective(id) {
    this.learning.linkedObjectiveId = id || null;
    this.save();
  }

  // Coche l'objectif lié (une réalisation par jour suffit).
  tickLinked(objId, date) {
    const o = this.objective(objId);
    if (!o) return;
    const prev = this.state.entries[o.id]?.[date];
    if (prev?.c) return;
    (this.state.entries[o.id] ||= {})[date] = { c: 1, created: prev?.created || now(), at: now() };
  }

  learn(y, date = todayKey()) {
    const out = recordLearning(this.rev, date, y, ayahCount);
    this.tickLinked(this.learning.linkedObjectiveId, date);
    this.save();
    return out;
  }

  anchor(date = todayKey()) {
    const out = anchorGroup(this.rev, date, ayahCount);
    this.tickLinked(this.learning.linkedObjectiveId, date);
    this.save();
    return out;
  }

  // Jour de chapitre du matin (rappel, fin de chapitre, sourate fraîche), évalué fluide ou accrocs.
  chapterDay(result, date = todayKey()) {
    const out = recordChapterDay(this.rev, date, result, ayahCount);
    this.tickLinked(this.learning.linkedObjectiveId, date);
    this.save();
    return out;
  }

  // ----- Paquet du soir (chapitres) -----
  eveningReview(id, result, date = todayKey()) {
    const out = reviewEvening(this.rev, id, result, date);
    const o = this.objective(this.rev.linkedObjectiveId);
    if (o) this.tickLinked(o.id, date);
    this.save();
    return out;
  }

  declineHarvest(id) {
    chapter(this.rev, id).streak = 0;
    this.save();
  }

  // Chapitre fluide plusieurs fois de suite : ses groupes À enraciner passent À récolter.
  harvestChapter(id, date = todayKey()) {
    const c = chapter(this.rev, id);
    const gs = this.rev.groups.filter((g) => g.s === c.s && g.a >= c.a && g.b <= c.b && g.status === 2);
    for (const g of gs) moveStatus(this.rev, g.id, 1, date);
    c.streak = 0;
    this.save();
    return gs.length;
  }

  addChapter({ s, a, b, name }) {
    const r = checkChapter(this.rev, { s: Number(s), a, b });
    const c = { id: uid(), s: Number(s), ...r, name: (name || '').trim(), last: null, lastSeen: null, streak: 0, due: null, createdAt: now() };
    this.rev.chapters.push(c);
    this.save();
    return c;
  }

  updateChapter(id, { a, b, name }) {
    const c = chapter(this.rev, id);
    const r = checkChapter(this.rev, { id, s: c.s, a, b });
    Object.assign(c, r, { name: (name || '').trim(), updatedAt: now() });
    this.save();
  }

  deleteChapter(id) {
    this.rev.chapters = this.rev.chapters.filter((c) => c.id !== id);
    this.rev.cdeck = this.rev.cdeck.filter((x) => x !== id);
    this.save();
  }

  startSurah(sn, date = todayKey()) {
    startSurah(this.rev, Number(sn), date);
    this.save();
  }

  undoLearning(date = todayKey()) {
    const ok = undoToday(this.rev, date);
    if (ok) this.save();
    return ok;
  }

  // Jour OFF : aussi une période suspendue d'un jour pour les objectifs liés (apprentissage, révision).
  setOffDay(date, on) {
    const L = this.learning;
    const prev = L.off.find((o) => o.d === date);
    if (prev?.specialId) this.state.specials = this.state.specials.filter((p) => p.id !== prev.specialId);
    let specialId = null;
    if (on) {
      const ids = [L.linkedObjectiveId, this.rev.linkedObjectiveId].filter((id) => id && this.objective(id));
      if (ids.length) {
        specialId = uid();
        this.state.specials.push({ id: specialId, start: date, end: date, reason: 'Jour OFF', objectiveIds: [...new Set(ids)], mode: 'suspension', createdAt: now() });
      }
    }
    setOff(L, date, on, specialId);
    this.save();
  }

  declineSolid(id) {
    group(this.rev, id).streak = 0;
    this.save();
  }

  moveGroup(id, dir, date = todayKey()) {
    const g = moveStatus(this.rev, id, dir, date);
    this.save();
    return g;
  }

  shuffle(date = todayKey()) {
    shuffleDeck(this.rev, date);
    this.save();
  }

  addGroup({ s, a, b, theme, status }, ayahs) {
    const r = checkBounds(this.rev, { s, a, b }, ayahs);
    const g = { id: uid(), s: Number(s), ...r, theme: (theme || '').trim(), status: Number(status) || 0, prayer: false, streak: 0, last: null, createdAt: now() };
    this.rev.groups.push(g);
    syncDeck(this.rev);
    this.save();
    return g;
  }

  updateGroup(id, { a, b, theme, prayer }, ayahs) {
    const g = group(this.rev, id);
    const r = checkBounds(this.rev, { id, s: g.s, a, b }, ayahs);
    Object.assign(g, r, { theme: (theme || '').trim(), prayer: g.status === 3 && !!prayer, updatedAt: now() });
    syncDeck(this.rev);
    this.save();
  }

  // Coupe un groupe en deux après le verset k : a..k garde la carte, k+1..b devient une nouvelle carte au même statut.
  splitGroup(id, k) {
    const g = group(this.rev, id);
    k = Number(k);
    if (!Number.isInteger(k) || k < g.a || k >= g.b) throw new Error(`Choisis un verset entre ${g.a} et ${g.b - 1}`);
    const tail = { id: uid(), s: g.s, a: k + 1, b: g.b, theme: '', status: g.status, prayer: g.prayer, streak: 0, last: null, createdAt: now() };
    g.b = k;
    this.rev.groups.push(tail);
    syncDeck(this.rev);
    this.save();
    return tail;
  }

  deleteGroup(id) {
    this.rev.groups = this.rev.groups.filter((g) => g.id !== id);
    syncDeck(this.rev);
    this.save();
  }

  // Périodes particulières
  addSpecial({ start, end, reason, objectiveIds }) {
    const p = { id: uid(), start, end, reason: (reason || '').trim(), mode: 'suspension', objectiveIds: [...objectiveIds], createdAt: now() };
    this.state.specials.push(p);
    this.save();
    return p;
  }

  updateSpecial(id, { start, end, reason, objectiveIds }) {
    const p = this.state.specials.find((x) => x.id === id);
    Object.assign(p, { start, end, reason: (reason || '').trim(), objectiveIds: [...objectiveIds], updatedAt: now() });
    this.save();
  }

  deleteSpecial(id) {
    this.state.specials = this.state.specials.filter((p) => p.id !== id);
    this.save();
  }

  // Sauvegarde
  exportJSON() {
    this.state.meta.lastExport = now();
    this.save();
    return JSON.stringify(this.state, null, 1);
  }

  importJSON(text) {
    const s = validate(migrate(JSON.parse(text)));
    this.state = s;
    this.save();
  }
}

function cleanConfig(c) {
  const freq = c.freq;
  const out = { freq, maxPerDay: Math.max(1, parseInt(c.maxPerDay, 10) || 1) };
  if (freq === 'weekdays') out.days = [...new Set(c.days)].map(Number).sort();
  if (freq === 'weekly' || freq === 'monthly') out.threshold = Math.max(1, parseInt(c.threshold, 10) || 1);
  if (freq === 'weekdays' && !out.days.length) throw new Error('Choisis au moins un jour');
  return out;
}
