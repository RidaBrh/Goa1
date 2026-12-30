// Interface GOA1.

import { Store } from './store.js';
import { todayKey, addDays, addMonths, formatLong, formatFull, formatShort, dayShort, diffDays } from './dates.js';
import { versionAt, statusAt, dayView, stats, freqLabel, periodLabel, STATUS_LABEL, FREQ, specialAt, pendingDays, isDayByDay, failedOn } from './engine.js';
import * as Q from './quran.js';
import * as LRN from './learning.js';
import * as CH from './chapters.js';
import { STATUS, statusLabel, currentCard, doneOn, tourProgress, memorizedWords, nextVerseRef, group } from './revision.js';

export const APP_VERSION = '4.0.1';

const $main = document.getElementById('main');
const $title = document.getElementById('title');
const $sheet = document.getElementById('sheet');
const $sheetBody = document.getElementById('sheet-body');
const $toast = document.getElementById('toast');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (r) => (r === null ? '—' : Math.round(r * 100) + ' %');

let store;
const ui = {
  tab: 'today', date: todayKey(), range: '4s', detail: null, showArchived: false,
  // Révision
  rtab: 'apprendre', more: false, focus: null, openSteps: new Set(), hide: false, revealed: new Set(), kbCol: 2, kbFilter: '', surah: 18, qErr: null,
};

// ---------- Démarrage ----------

try {
  store = new Store();
} catch (e) {
  $main.innerHTML = `<div class="empty"><p class="err">Les données n'ont pas pu être lues : ${esc(e.message)}</p>
    <p>Rien n'a été effacé. Si tu as un fichier de sauvegarde, tu peux le réimporter.</p>
    <input type="file" accept="application/json,.json" id="rescue"></div>`;
  document.getElementById('rescue').onchange = async (ev) => {
    const text = await ev.target.files[0].text();
    localStorage.setItem('goa1.data', text);
    location.reload();
  };
  throw e;
}

store.onChange(render);
navigator.storage?.persist?.();
Q.loadQuran().then(render).catch((e) => { ui.qErr = e.message; render(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// Au retour sur l'app un autre jour, on revient sur la date du jour.
let lastToday = todayKey();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && todayKey() !== lastToday) {
    lastToday = todayKey();
    ui.date = lastToday;
    render();
  }
});

// ---------- Rendu ----------

function render() {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === ui.tab));
  const views = { today: viewToday, revision: viewRevision, bilan: viewBilan, objectifs: viewObjectifs, plus: viewPlus };
  $main.innerHTML = views[ui.tab]();
  if (ui.tab === 'revision' && ui.rtab === 'kanban') setupKanban();
}

function domainName(id) {
  return store.domain(id)?.name || 'Sans domaine';
}

function visibleOn(o, d) {
  return d >= o.startDate && statusAt(o, d) !== 'archived';
}

// ----- Aujourd'hui -----

function viewToday() {
  const today = todayKey();
  const d = ui.date;
  $title.textContent = d === today ? "Assessment du jour" : 'Rattrapage';

  const objs = store.state.objectives;
  if (!objs.length) {
    return `<div class="empty"><p>Aucun objectif pour l'instant.</p>
      <button class="btn primary" data-action="goto" data-tab="objectifs">Créer mes objectifs</button></div>`;
  }

  const groups = { day: [], week: [], month: [], off: [] };
  for (const o of objs) {
    if (!visibleOn(o, d)) continue;
    const v = dayView(store.state, o, d);
    if (!v) continue;
    const item = { o, v };
    if (v.excluded) groups.off.push(item);
    else if (v.version.freq === 'weekly') groups.week.push(item);
    else if (v.version.freq === 'monthly') groups.month.push(item);
    else groups.day.push(item);
  }

  const dayDone = groups.day.filter((x) => x.v.today >= 1).length;
  const weekOk = groups.week.filter((x) => x.v.done >= x.v.expected).length;
  const monthOk = groups.month.filter((x) => x.v.done >= x.v.expected).length;

  let html = `<div class="datebar">
    <button class="icon-btn" data-action="day" data-n="-1" aria-label="Jour précédent">‹</button>
    <label class="d"><b>${esc(formatLong(d))}</b>
      <small>${d === today ? "Aujourd'hui" : `il y a ${diffDays(d, today)} j · <u>revenir à aujourd'hui</u>`}</small>
      <input type="date" id="pick" max="${today}" value="${d}">
    </label>
    <button class="icon-btn" data-action="day" data-n="1" ${d >= today ? 'disabled' : ''} aria-label="Jour suivant">›</button>
  </div>
  <div class="summary">
    <div><b>${dayDone}/${groups.day.length}</b><small>du jour</small></div>
    <div><b>${weekOk}/${groups.week.length}</b><small>semaine</small></div>
    <div><b>${monthOk}/${groups.month.length}</b><small>mois</small></div>
  </div>`;

  if (d === today) html += pendingBlock(today);
  if (groups.day.length) html += `<h2>Du jour</h2><div class="card">${groups.day.map(rowToday).join('')}</div>`;
  if (groups.week.length) html += `<h2>Cette semaine</h2><div class="card">${groups.week.map(rowToday).join('')}</div>`;
  if (groups.month.length) html += `<h2>Ce mois</h2><div class="card">${groups.month.map(rowToday).join('')}</div>`;
  if (groups.off.length) {
    html += `<h2>Suspendus ce jour</h2><div class="card">${groups.off
      .map(({ o, v }) => `<div class="row dim"><div class="main"><div class="name">${esc(o.name)}</div>
        <div class="sub">${v.excluded === 'période' ? esc(specialAt(store.state, o, d)?.reason || 'Période particulière') : 'Objectif suspendu'}</div></div></div>`)
      .join('')}</div>`;
  }
  if (!groups.day.length && !groups.week.length && !groups.month.length && !groups.off.length) {
    html += `<div class="empty"><p>Rien de prévu ce jour-là.</p></div>`;
  }
  return html;
}

// Jours passés sans saisie (check ou croix) : affichés en premier pour être rattrapés.
function pendingBlock(today) {
  const list = pendingDays(store.state, today);
  if (!list.length) return '';
  const shown = list.slice(0, 7);
  return `<h2>À renseigner <span class="count">${list.length} jour${list.length > 1 ? 's' : ''}</span></h2><div class="card pending">${shown
    .map((p) => `<button class="row" data-action="fix" data-date="${p.date}"><div class="main"><div class="name">${esc(formatLong(p.date))}</div>
      <div class="sub">${p.ids.length} objectif${p.ids.length > 1 ? 's' : ''} sans saisie</div></div><span style="color:var(--muted)">›</span></button>`)
    .join('')}${list.length > shown.length ? `<div class="row"><div class="main sub">et ${list.length - shown.length} autre${list.length - shown.length > 1 ? 's' : ''} jour${list.length - shown.length > 1 ? 's' : ''} plus ancien${list.length - shown.length > 1 ? 's' : ''}</div></div>` : ''}</div>`;
}

function rowToday({ o, v }) {
  const max = v.version.maxPerDay || 1;
  const periodic = v.version.freq === 'weekly' || v.version.freq === 'monthly';
  const failed = failedOn(store.state, o.id, ui.date);
  const cross = isDayByDay(v.version) ? `<button class="cross ${failed ? 'on' : ''}" data-action="fail" data-id="${o.id}" aria-pressed="${failed}" aria-label="Pas réussi">✕</button>` : '';
  const sub = [`<span class="tag">${esc(domainName(o.domainId))}</span>`];
  if (periodic) sub.push(`${v.done}/${v.expected} ${v.version.freq === 'weekly' ? 'cette semaine' : 'ce mois'}`);
  const bar = periodic ? `<div class="bar"><i class="${v.done >= v.expected ? 'full' : ''}" style="width:${Math.min(100, (v.done / v.expected) * 100)}%"></i></div>` : '';

  const control =
    max > 1
      ? `${v.today ? '' : cross}<div class="stepper"><button data-action="count" data-id="${o.id}" data-n="-1" aria-label="Moins">−</button>
          <span class="n">${v.today}</span>
          <button data-action="count" data-id="${o.id}" data-n="1" aria-label="Plus">+</button></div>`
      : cross
        ? `${cross}<button class="check ${v.today ? 'on' : ''}" data-action="toggle" data-id="${o.id}" aria-pressed="${!!v.today}" aria-label="Réussi">✓</button>`
        : `<span class="check ${v.today ? 'on' : ''}">✓</span>`;

  const inner = `<div class="main"><div class="name">${esc(o.name)}</div><div class="sub">${sub.join(' ')}</div>${bar}</div>${control}`;
  return max > 1 || cross
    ? `<div class="row">${inner}</div>`
    : `<button class="row" data-action="toggle" data-id="${o.id}" aria-pressed="${!!v.today}">${inner}</button>`;
}

// ----- Bilan -----

const RANGES = { '4s': '4 semaines', '3m': '3 mois', '12m': '12 mois', all: 'Tout' };

function rangeFrom(today) {
  if (ui.range === '4s') return addDays(today, -27);
  if (ui.range === '3m') return addMonths(today, -2);
  if (ui.range === '12m') return addMonths(today, -11);
  return '0000-01-01';
}

function viewBilan() {
  if (ui.detail) return viewDetail();
  $title.textContent = 'Bilan';
  const today = todayKey();
  const from = rangeFrom(today);
  const objs = store.state.objectives.filter((o) => ui.showArchived || statusAt(o, today) !== 'archived');

  let html = `<div class="seg">${Object.entries(RANGES)
    .map(([k, l]) => `<button data-action="range" data-r="${k}" class="${ui.range === k ? 'on' : ''}">${l}</button>`)
    .join('')}</div>
    <div class="legend">
      <span><i class="st-atteint"></i>Atteint</span><span><i class="st-partiel"></i>Partiel</span>
      <span><i class="st-non_atteint"></i>Non atteint</span><span><i class="st-suspendu"></i>Suspendu</span>
      <span><i class="st-incomplet"></i>Non compté</span><span><i class="st-a_renseigner"></i>À renseigner</span><span><i class="st-en_cours"></i>En cours</span>
    </div>`;

  if (!objs.length) return html + `<div class="empty"><p>Pas encore de données.</p></div>`;

  for (const dom of [...store.state.domains, { id: null, name: 'Sans domaine' }]) {
    const list = objs.filter((o) => (o.domainId ?? null) === dom.id || (dom.id === null && !store.domain(o.domainId)));
    if (!list.length) continue;
    html += `<h2>${esc(dom.name)}</h2><div class="card">`;
    for (const o of list) {
      const st = stats(store.state, o, from, today, today);
      const last = st.periods.slice(-21);
      const v = versionAt(o, today) || o.versions[o.versions.length - 1];
      html += `<button class="row" data-action="detail" data-id="${o.id}">
        <div class="main"><div class="name">${esc(o.name)} ${statusAt(o, today) === 'archived' ? '<span class="tag grey">archivé</span>' : ''}</div>
          <div class="sub">${esc(freqLabel(v))} · ${st.atteint} atteint${st.atteint > 1 ? 's' : ''}, ${st.partiel} partiel${st.partiel > 1 ? 's' : ''}, ${st.non_atteint} non atteint${st.non_atteint > 1 ? 's' : ''}</div>
          <div class="strip">${last.map((p) => `<i class="st-${p.status}" title="${esc(periodLabel(p))} : ${STATUS_LABEL[p.status]}"></i>`).join('')}</div>
        </div>
        <div class="rate">${pct(st.rate)}<small>${st.counted} pér.</small></div>
      </button>`;
    }
    html += `</div>`;
  }
  html += `<p class="note">Taux = moyenne des périodes terminées (réalisations / seuil, plafonné à 100 %). Les périodes suspendues, incomplètes ou à renseigner ne comptent pas.</p>
    <button class="btn link" data-action="toggle-archived">${ui.showArchived ? 'Masquer' : 'Afficher'} les objectifs archivés</button>`;
  return html;
}

function viewDetail() {
  const o = store.objective(ui.detail);
  if (!o) { ui.detail = null; return viewBilan(); }
  $title.textContent = 'Historique';
  const today = todayKey();
  const from = rangeFrom(today);
  const st = stats(store.state, o, from, today, today);

  let html = `<button class="btn link back" data-action="back">‹ Bilan</button>
    <div class="card"><div class="detail-head">
      <h3>${esc(o.name)}</h3>
      <p>${esc(domainName(o.domainId))}${o.description ? ' · ' + esc(o.description) : ''}</p>
      <p><b style="color:var(--text);font-size:22px">${pct(st.rate)}</b> sur ${RANGES[ui.range].toLowerCase()} · ${st.counted} période${st.counted > 1 ? 's' : ''} comptée${st.counted > 1 ? 's' : ''}</p>
    </div></div>
    <h2>Périodes</h2><div class="card">`;

  const list = [...st.periods].reverse();
  if (!list.length) html += `<div class="row"><div class="main sub">Aucune période sur cet intervalle.</div></div>`;
  for (const p of list) {
    html += `<button class="row" data-action="fix" data-date="${p.end > today ? today : p.end}">
      <span class="dot st-${p.status}"></span>
      <div class="main"><div class="name">${esc(periodLabel(p))}</div>
        <div class="sub"><span class="c-${p.status}">${STATUS_LABEL[p.status]}</span>${p.amenagee ? ' · période aménagée' : ''}</div></div>
      <div class="rate" style="font-size:15px">${p.done}/${p.expected}<small>${p.status === 'suspendu' ? '' : Math.round(p.rate * 100) + ' %'}</small></div>
    </button>`;
  }
  html += `</div><p class="note">Touche une période pour corriger la saisie de ces jours-là.</p>`;

  html += `<h2>Historique des paramètres</h2><div class="card"><div class="history" style="padding-top:12px">
    ${o.versions.map((v) => `<div>Depuis le ${formatFull(v.from)} : ${esc(FREQ[v.freq])}, ${esc(freqLabel(v))}${v.maxPerDay > 1 ? `, ${v.maxPerDay} max/jour` : ''}</div>`).join('')}
    ${o.statusLog.map((s) => `<div>Depuis le ${formatFull(s.from)} : ${{ active: 'actif', suspended: 'suspendu', archived: 'archivé' }[s.status]}</div>`).join('')}
  </div></div>`;
  return html;
}

// ----- Objectifs -----

function viewObjectifs() {
  $title.textContent = 'Objectifs';
  const today = todayKey();
  const { domains, objectives } = store.state;
  let html = `<div class="btns" style="margin-top:0">
    <button class="btn primary" data-action="new-obj" ${domains.length ? '' : 'disabled'}>+ Objectif</button>
    <button class="btn" data-action="new-domain">+ Domaine</button></div>`;

  if (!domains.length) {
    return html + `<div class="empty"><p>Commence par créer un domaine (ex. Pratique religieuse), puis tes objectifs.</p></div>`;
  }

  const archived = [];
  for (const dom of domains) {
    const list = objectives.filter((o) => o.domainId === dom.id);
    const active = list.filter((o) => statusAt(o, today) !== 'archived');
    archived.push(...list.filter((o) => statusAt(o, today) === 'archived'));
    html += `<h2>${esc(dom.name)} <button class="btn link" data-action="edit-domain" data-id="${dom.id}">Modifier</button></h2><div class="card">`;
    if (!active.length) html += `<div class="row"><div class="main sub">Aucun objectif actif</div></div>`;
    html += active.map(rowObjective).join('');
    html += `</div>`;
  }
  if (archived.length) html += `<h2>Archivés</h2><div class="card">${archived.map(rowObjective).join('')}</div>`;
  return html;
}

function rowObjective(o) {
  const today = todayKey();
  const v = versionAt(o, today) || o.versions[o.versions.length - 1];
  const st = statusAt(o, today);
  const badge = o.startDate > today ? `<span class="tag grey">à partir du ${formatShort(o.startDate)}</span>` : st === 'suspended' ? '<span class="tag grey">suspendu</span>' : '';
  return `<button class="row" data-action="edit-obj" data-id="${o.id}">
    <div class="main"><div class="name">${esc(o.name)} ${badge}</div><div class="sub">${esc(FREQ[v.freq])} · ${esc(freqLabel(v))}</div></div>
    <span style="color:var(--muted)">›</span></button>`;
}

// ----- Plus -----

function viewPlus() {
  $title.textContent = 'Plus';
  const sp = [...store.state.specials].sort((a, b) => (a.start < b.start ? 1 : -1));
  const last = store.state.meta.lastExport;
  let html = `<h2>Périodes particulières <button class="btn link" data-action="new-special" ${store.state.objectives.length ? '' : 'disabled'}>+ Nouvelle</button></h2>
    <div class="card">`;
  if (!sp.length) html += `<div class="row"><div class="main sub">Aucune période. Utile pour suspendre volontairement des objectifs (vacances, déplacement…), sans que ces jours comptent comme des échecs.</div></div>`;
  for (const p of sp) {
    html += `<button class="row" data-action="edit-special" data-id="${p.id}"><div class="main">
      <div class="name">${esc(p.reason || 'Période particulière')}</div>
      <div class="sub">Du ${formatFull(p.start)} au ${formatFull(p.end)} · suspension · ${p.objectiveIds.length} objectif${p.objectiveIds.length > 1 ? 's' : ''}</div>
    </div><span style="color:var(--muted)">›</span></button>`;
  }
  const linkable = store.state.objectives.filter((o) => statusAt(o, todayKey()) !== 'archived');
  html += `</div>
    <h2>Révision</h2>
    <div class="card"><div style="padding:14px">
      <label class="f" style="margin:0">Objectif lié à la révision
        <select id="linkobj"><option value="">Aucun</option>${linkable
          .map((o) => `<option value="${o.id}" ${store.rev.linkedObjectiveId === o.id ? 'selected' : ''}>${esc(o.name)}</option>`)
          .join('')}</select></label>
      <label class="f" style="margin:12px 0 0">Objectif lié à l'apprentissage
        <select id="linklearn"><option value="">Aucun</option>${linkable
          .map((o) => `<option value="${o.id}" ${store.learning.linkedObjectiveId === o.id ? 'selected' : ''}>${esc(o.name)}</option>`)
          .join('')}</select></label>
    </div></div>
    <h2>Sauvegarde</h2>
    <div class="card"><div style="padding:14px">
      <div class="sub" style="color:var(--muted);font-size:14px">Tes données sont uniquement sur cet appareil. Exporte régulièrement un fichier de sauvegarde et garde-le en lieu sûr (Drive, mail…).</div>
      <div style="margin-top:8px;font-size:14px">Dernière sauvegarde : <b>${last ? formatFull(last.slice(0, 10)) : 'jamais'}</b></div>
      <div class="btns">
        <button class="btn primary" data-action="export">Exporter</button>
        <label class="btn">Importer<input type="file" accept="application/json,.json" id="import" hidden></label>
      </div>
    </div></div>
    <p class="note">GOA1 version ${APP_VERSION}</p>
    <p class="note">Texte du Coran : ${esc(Q.quranSource() || 'Hafs, Encyclopédie du Noble Coran (quranenc.com)')}. Police : Amiri Quran (licence SIL OFL).</p>`;
  return html;
}

// ---------- Formulaires ----------

function openSheet(html, bind) {
  $sheetBody.innerHTML = html;
  $sheet.hidden = false;
  bind?.($sheetBody);
}

function closeSheet() {
  $sheet.hidden = true;
  $sheetBody.innerHTML = '';
}

function toast(msg) {
  $toast.textContent = msg;
  $toast.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => ($toast.hidden = true), 2600);
}

function guard(form, fn) {
  try {
    fn();
    return true;
  } catch (e) {
    let err = form.querySelector('.err');
    if (!err) { err = document.createElement('p'); err.className = 'err'; form.prepend(err); }
    err.textContent = e.message;
    return false;
  }
}

function domainForm(dom) {
  openSheet(
    `<form><h3>${dom ? 'Modifier le domaine' : 'Nouveau domaine'}</h3>
      <label class="f">Nom<input name="name" required maxlength="60" value="${esc(dom?.name)}" placeholder="Ex. Pratique religieuse"></label>
      <div class="btns"><button class="btn primary" type="submit">Enregistrer</button>
      <button class="btn" type="button" data-action="close-sheet">Annuler</button>
      ${dom ? '<button class="btn danger" type="button" data-del>Supprimer</button>' : ''}</div></form>`,
    (root) => {
      const form = root.querySelector('form');
      form.name.focus();
      form.onsubmit = (e) => {
        e.preventDefault();
        if (guard(form, () => (dom ? store.renameDomain(dom.id, form.name.value) : store.addDomain(form.name.value)))) closeSheet();
      };
      root.querySelector('[data-del]')?.addEventListener('click', () => {
        if (guard(form, () => store.deleteDomain(dom.id))) closeSheet();
      });
    }
  );
}

function objectiveForm(o) {
  const today = todayKey();
  const v = o ? versionAt(o, today) || o.versions[o.versions.length - 1] : { freq: 'daily', maxPerDay: 1, threshold: 1, days: [] };
  const lastFrom = o ? o.versions[o.versions.length - 1].from : today;
  const startLocked = o && (o.versions.length > 1 || o.statusLog.length > 1);
  const st = o ? statusAt(o, today) : 'active';

  openSheet(
    `<form><h3>${o ? "Modifier l'objectif" : 'Nouvel objectif'}</h3>
      <label class="f">Nom<input name="name" required maxlength="80" value="${esc(o?.name)}" placeholder="Ex. Prier Al Fajr à l'heure"></label>
      <label class="f">Description (facultatif)<textarea name="description" maxlength="300">${esc(o?.description)}</textarea></label>
      <label class="f">Domaine<select name="domainId">${store.state.domains
        .map((d) => `<option value="${d.id}" ${o?.domainId === d.id ? 'selected' : ''}>${esc(d.name)}</option>`)
        .join('')}</select></label>
      <label class="f">Fréquence<select name="freq">${Object.entries(FREQ)
        .map(([k, l]) => `<option value="${k}" ${v.freq === k ? 'selected' : ''}>${l}</option>`)
        .join('')}</select></label>
      <div class="f" data-show="weekdays"><label class="f" style="margin:0">Jours</label><div class="chips">
        ${[1, 2, 3, 4, 5, 6, 7].map((n) => `<label><input type="checkbox" name="days" value="${n}" ${v.days?.includes(n) ? 'checked' : ''}><span>${dayShort(n)}</span></label>`).join('')}
      </div><div class="hint" style="margin-bottom:14px">L'objectif n'apparaît que ces jours-là ; chaque jour compte séparément.</div></div>
      <label class="f" data-show="weekly monthly">Seuil : réalisations attendues par <span data-unit>${v.freq === 'monthly' ? 'mois' : 'semaine'}</span>
        <input name="threshold" type="number" min="1" max="31" value="${v.threshold || 1}" inputmode="numeric"></label>
      <label class="f">Réalisations maximum par jour<input name="maxPerDay" type="number" min="1" max="20" value="${v.maxPerDay || 1}" inputmode="numeric">
        <div class="hint">1 = un appui pour cocher. Au-delà, des boutons + / −.</div></label>
      <label class="f">Date de début<input name="startDate" type="date" value="${o?.startDate || today}" ${startLocked ? 'disabled' : ''} required>
        ${startLocked ? '<div class="hint">Figée : des changements ont déjà été enregistrés.</div>' : ''}</label>
      ${o ? `<label class="f" data-changed hidden>Nouveaux paramètres applicables à partir du
        <input name="from" type="date" value="${today < lastFrom ? lastFrom : today}" min="${lastFrom}">
        <div class="hint">Les anciens paramètres restent appliqués aux périodes passées.</div></label>` : ''}
      <div class="btns"><button class="btn primary" type="submit">Enregistrer</button>
        <button class="btn" type="button" data-action="close-sheet">Annuler</button></div>
      ${o ? `<h2>Statut</h2><div class="btns" style="margin-top:0">
        ${st === 'active' ? '<button class="btn" type="button" data-status="suspended">Suspendre</button>' : '<button class="btn" type="button" data-status="active">Réactiver</button>'}
        ${st !== 'archived' ? '<button class="btn" type="button" data-status="archived">Archiver</button>' : ''}
        <button class="btn danger" type="button" data-del>Supprimer</button></div>
        <div class="hint">Suspendre ou archiver prend effet aujourd'hui ; l'historique est conservé. Supprimer efface aussi l'historique.</div>` : ''}
    </form>`,
    (root) => {
      const form = root.querySelector('form');
      const cfg = () => ({
        freq: form.freq.value,
        days: [...form.querySelectorAll('[name=days]:checked')].map((x) => Number(x.value)),
        threshold: form.threshold.value,
        maxPerDay: form.maxPerDay.value,
      });
      const sameCfg = (a, b) =>
        a.freq === b.freq && String(a.maxPerDay || 1) === String(b.maxPerDay || 1) &&
        (a.freq !== 'weekdays' || [...a.days].sort().join() === [...(b.days || [])].sort().join()) &&
        (!['weekly', 'monthly'].includes(a.freq) || String(a.threshold) === String(b.threshold));
      const sync = () => {
        const f = form.freq.value;
        root.querySelectorAll('[data-show]').forEach((el) => (el.hidden = !el.dataset.show.split(' ').includes(f)));
        root.querySelector('[data-unit]').textContent = f === 'monthly' ? 'mois' : 'semaine';
        const ch = root.querySelector('[data-changed]');
        if (ch) ch.hidden = sameCfg(cfg(), v);
      };
      form.addEventListener('input', sync);
      form.addEventListener('change', sync);
      sync();

      form.onsubmit = (e) => {
        e.preventDefault();
        const ok = guard(form, () => {
          const c = cfg();
          if (c.freq === 'weekdays' && !c.days.length) throw new Error('Choisis au moins un jour');
          if (!o) {
            store.addObjective({ name: form.name.value, description: form.description.value, domainId: form.domainId.value, startDate: form.startDate.value, config: c });
            return;
          }
          store.updateObjectiveInfo(o.id, { name: form.name.value, description: form.description.value, domainId: form.domainId.value });
          if (!startLocked && form.startDate.value !== o.startDate) store.changeStartDate(o.id, form.startDate.value);
          if (!sameCfg(c, v)) store.changeConfig(o.id, c, form.from.value);
        });
        if (ok) { closeSheet(); toast('Enregistré'); }
      };
      root.querySelectorAll('[data-status]').forEach((b) =>
        b.addEventListener('click', () => {
          if (guard(form, () => store.setStatus(o.id, b.dataset.status, today))) { closeSheet(); toast('Statut mis à jour'); }
        })
      );
      root.querySelector('[data-del]')?.addEventListener('click', () => {
        if (confirm(`Supprimer « ${o.name} » et tout son historique ? Pour garder l'historique, utilise plutôt Archiver.`)) {
          store.deleteObjective(o.id);
          closeSheet();
          toast('Objectif supprimé');
        }
      });
    }
  );
}

function specialForm(p) {
  const today = todayKey();
  const { domains, objectives } = store.state;
  const chosen = new Set(p?.objectiveIds || []);
  const list = objectives.filter((o) => statusAt(o, today) !== 'archived' || chosen.has(o.id));
  openSheet(
    `<form><h3>${p ? 'Modifier la période' : 'Nouvelle période particulière'}</h3>
      <label class="f">Du<input name="start" type="date" required value="${p?.start || today}"></label>
      <label class="f">Au<input name="end" type="date" required value="${p?.end || addDays(today, 13)}"></label>
      <label class="f">Motif (facultatif)<input name="reason" list="motifs" maxlength="60" value="${esc(p?.reason)}" placeholder="Vacances, déplacement…">
        <datalist id="motifs"><option>Vacances</option><option>Déplacement</option><option>Période chargée</option><option>Maladie</option></datalist></label>
      <div class="f">Mode : <b style="color:var(--text)">Suspension</b> des objectifs cochés sur toute la période</div>
      <div class="f" style="margin-bottom:6px">Objectifs concernés <button class="btn link" type="button" data-all>Tout cocher</button></div>
      <div class="checklist">${domains
        .map((d) => {
          const items = list.filter((o) => o.domainId === d.id);
          if (!items.length) return '';
          return `<div class="grp">${esc(d.name)}</div>` + items.map((o) => `<label><input type="checkbox" name="obj" value="${o.id}" ${chosen.has(o.id) ? 'checked' : ''}>${esc(o.name)}</label>`).join('');
        })
        .join('')}</div>
      <div class="btns"><button class="btn primary" type="submit">Enregistrer</button>
        <button class="btn" type="button" data-action="close-sheet">Annuler</button>
        ${p ? '<button class="btn danger" type="button" data-del>Supprimer</button>' : ''}</div>
    </form>`,
    (root) => {
      const form = root.querySelector('form');
      root.querySelector('[data-all]').onclick = () => form.querySelectorAll('[name=obj]').forEach((c) => (c.checked = true));
      form.onsubmit = (e) => {
        e.preventDefault();
        const ok = guard(form, () => {
          const data = {
            start: form.start.value,
            end: form.end.value,
            reason: form.reason.value,
            objectiveIds: [...form.querySelectorAll('[name=obj]:checked')].map((c) => c.value),
          };
          if (data.end < data.start) throw new Error('La date de fin doit être après la date de début');
          if (!data.objectiveIds.length) throw new Error('Coche au moins un objectif');
          p ? store.updateSpecial(p.id, data) : store.addSpecial(data);
        });
        if (ok) { closeSheet(); toast('Période enregistrée'); }
      };
      root.querySelector('[data-del]')?.addEventListener('click', () => {
        if (confirm('Supprimer cette période ? Les jours concernés seront à nouveau comptés normalement.')) {
          store.deleteSpecial(p.id);
          closeSheet();
        }
      });
    }
  );
}

// ---------- Actions ----------

document.addEventListener('click', (e) => {
  const tabBtn = e.target.closest('#tabs button');
  if (tabBtn) {
    ui.tab = tabBtn.dataset.tab;
    ui.detail = null;
    if (ui.tab === 'today') ui.date = todayKey();
    if (ui.tab === 'revision') ui.more = false;
    window.scrollTo(0, 0);
    return render();
  }
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const id = el.dataset.id;
  const today = todayKey();

  switch (el.dataset.action) {
    case 'goto':
      ui.tab = el.dataset.tab;
      return render();
    case 'day': {
      const d = addDays(ui.date, Number(el.dataset.n));
      ui.date = d > today ? today : d;
      return render();
    }
    case 'toggle': {
      const c = store.state.entries[id]?.[ui.date]?.c || 0;
      return store.setCount(id, ui.date, c ? 0 : 1);
    }
    case 'fail':
      return store.setFail(id, ui.date, !failedOn(store.state, id, ui.date));
    case 'count': {
      const o = store.objective(id);
      const max = versionAt(o, ui.date)?.maxPerDay || 1;
      const c = store.state.entries[id]?.[ui.date]?.c || 0;
      return store.setCount(id, ui.date, Math.max(0, Math.min(max, c + Number(el.dataset.n))));
    }
    case 'range':
      ui.range = el.dataset.r;
      return render();
    case 'detail':
      ui.detail = id;
      window.scrollTo(0, 0);
      return render();
    case 'back':
      ui.detail = null;
      return render();
    case 'fix':
      ui.tab = 'today';
      ui.date = el.dataset.date;
      ui.detail = null;
      window.scrollTo(0, 0);
      return render();
    case 'toggle-archived':
      ui.showArchived = !ui.showArchived;
      return render();
    case 'new-domain':
      return domainForm(null);
    case 'edit-domain':
      return domainForm(store.domain(id));
    case 'new-obj':
      return objectiveForm(null);
    case 'edit-obj':
      return objectiveForm(store.objective(id));
    case 'new-special':
      return specialForm(null);
    case 'edit-special':
      return specialForm(store.state.specials.find((p) => p.id === id));
    case 'close-sheet':
      return closeSheet();
    case 'export':
      return doExport();
    default:
      return revisionAction(el, e);
  }
});

document.addEventListener('click', (e) => {
  // Toucher la date ouvre le calendrier ; toucher « revenir à aujourd'hui » y revient.
  if (e.target.closest('.datebar u')) { ui.date = todayKey(); e.preventDefault(); return render(); }
  const d = e.target.closest('.datebar .d');
  if (d) { e.preventDefault(); const pick = document.getElementById('pick'); pick.showPicker ? pick.showPicker() : pick.click(); }
});

document.addEventListener('change', async (e) => {
  if (e.target.id === 'pick' && e.target.value) {
    const t = todayKey();
    ui.date = e.target.value > t ? t : e.target.value;
    render();
  }
  if (e.target.id === 'linkobj') {
    store.linkObjective(e.target.value);
    toast('Enregistré');
  }
  if (e.target.id === 'linklearn') {
    store.linkLearnObjective(e.target.value);
    toast('Enregistré');
  }
  if (e.target.id === 'offdate' && e.target.value) {
    store.setOffDay(e.target.value, true);
    toast(`Jour OFF prévu : ${formatLong(e.target.value)}`);
  }
  if (e.target.id === 'kbfilter') { ui.kbFilter = e.target.value; render(); }
  if (e.target.id === 'surahsel') { ui.surah = Number(e.target.value); render(); }
  if (e.target.id === 'import' && e.target.files[0]) {
    const text = await e.target.files[0].text();
    if (!confirm('Importer ce fichier remplace toutes les données actuelles de GOA1. Continuer ?')) return;
    try {
      store.importJSON(text);
      toast('Données importées');
    } catch (err) {
      alert('Import impossible : ' + err.message);
    }
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$sheet.hidden) closeSheet();
});

// ---------- Révision ----------
// (voir section plus bas)

function doExport() {
  const blob = new Blob([store.exportJSON()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `goa1-sauvegarde-${todayKey()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('Sauvegarde téléchargée');
}


// ---------- Révision ----------

const vibrate = (p) => navigator.vibrate?.(p);
const pctWords = (w) => (Q.ready() ? ((w / Q.totalWordCount()) * 100).toFixed(2).replace('.', ',') + ' %' : '…');
const memorized = () => (Q.ready() ? memorizedWords(store.rev, Q.wordsIn) : 0);
const ref = (g) => `${esc(Q.surahName(g.s))} · v. ${g.a === g.b ? g.a : `${g.a}–${g.b}`}`;
const RTABS = { apprendre: 'Apprendre', carte: 'Réviser', kanban: 'Parcours', decoupage: 'Sourates' };

function viewRevision() {
  $title.textContent = 'Hifz';
  if (ui.qErr) return `<div class="empty"><p class="err">${esc(ui.qErr)}</p><p>Ouvre l'app une fois avec une connexion pour charger le texte.</p></div>`;
  if (!Q.ready()) return `<div class="empty"><p>Chargement du texte…</p></div>`;
  const w = memorized();
  let html = `<div class="seg">${Object.entries(RTABS)
    .map(([k, l]) => `<button data-action="rtab" data-t="${k}" class="${ui.rtab === k ? 'on' : ''}">${l}</button>`)
    .join('')}</div>
    <div class="progress"><div class="bar"><i style="width:${Math.max(0.5, (w / Q.totalWordCount()) * 100)}%"></i></div>
      <div class="pnum"><b>${pctWords(w)}</b><small>du Coran mémorisé</small></div></div>`;
  if (ui.rtab === 'kanban') return html + viewKanban();
  if (ui.rtab === 'decoupage') return html + viewDecoupage();
  if (ui.rtab === 'apprendre') return html + viewLearn();
  return html + viewCard();
}

// ----- Carte du jour -----

// ----- Soir : paquet de chapitres -----

function chLabel(rev, ch) {
  const list = CH.chaptersOf(rev, ch.s, Q.ayahCount(ch.s));
  const i = list.findIndex((c) => c.id === ch.id);
  const norm = (t) => (t || '').toLowerCase().replace(/[^a-z]/g, '');
  const named = ch.name && norm(ch.name) !== norm(Q.surahName(ch.s)) ? ` · ${esc(ch.name)}` : '';
  return list.length > 1 ? `Chapitre ${i + 1} sur ${list.length}${named}` : `Chapitre unique${named}`;
}

function viewEvening() {
  const rev = store.rev;
  const today = todayKey();
  const ti = CH.tourInfo(rev, Q.pagesIn);
  const done = CH.eveningDoneOn(rev, today);
  const ch = CH.nextEvening(rev, today);
  if (!ch) return `<div class="empty"><p>Le paquet du soir est vide.</p><p>Les chapitres y entrent à la fin de la phase « sourate fraîche ».</p></div>`;
  const dueCount = CH.inDeck(rev).filter((c) => c.due && c.due <= today).length;
  const info = `Paquet : ${ti.size} chapitre${ti.size > 1 ? 's' : ''} · ${ti.n} par soir · un tour en ${ti.days} jours environ${dueCount ? ` · ${dueCount} à reprendre (accrocs)` : ''}`;
  if (done >= ti.n && !ui.more) {
    return `<div class="donecard"><div class="big">✓</div><h3>Révision du soir faite</h3>
      <p>${done} chapitre${done > 1 ? 's' : ''} ce soir</p>
      <button class="btn" data-action="more">Continuer</button></div><p class="note center">${info}</p>`;
  }
  const n = Q.ayahCount(ch.s);
  const pg = Q.pagesIn(ch.s, ch.a, ch.b);
  let lines = '';
  for (let a = ch.a; a <= ch.b; a++) {
    lines += `<div class="v ${ui.revealed.has(a) ? 'shown' : ''}" data-action="reveal" data-a="${a}"><span class="vn">${Q.arabicNum(a)}</span><span class="vt">${esc(Q.verse(ch.s, a))}</span></div>`;
  }
  const edge = (a, label) => `<div class="next"><small>${label}</small><div class="v shown" dir="rtl" lang="ar"><span class="vn">${Q.arabicNum(a)}</span><span class="vt">${esc(Q.verse(ch.s, a))}</span></div></div>`;
  const banner = ui.more && done ? `<div class="session"><span>Session · ${done} chapitre${done > 1 ? 's' : ''} ce soir</span><button class="btn link" data-action="end-session">Terminer</button></div>` : '';
  return `${banner}<div class="qcard">
      <div class="theme">${chLabel(rev, ch)}${ch.due && ch.due <= today ? ' · à reprendre' : ''}</div>
      <div class="qhead"><div><b>${esc(Q.surahName(ch.s))}</b><small>versets ${ch.a} à ${ch.b}${pg ? ` · ${pg.toFixed(1).replace('.', ',')} pages` : ''}</small></div><span class="ar">${esc(Q.surahNameAr(ch.s))}</span></div>
      ${ch.a > 1 ? edge(ch.a - 1, 'Avant') : ''}
      <div class="verses ${ui.hide ? 'hide' : ''}" dir="rtl" lang="ar">${lines}</div>
      ${ch.b < n ? edge(ch.b + 1, 'Après') : ''}
    </div>
    <div class="btns center"><button class="btn link" data-action="hide">${ui.hide ? 'Afficher le texte' : 'Masquer le texte'}</button></div>
    <div class="answer">
      <button class="btn big good" data-action="eve" data-r="f" data-id="${ch.id}">Fluide</button>
      <button class="btn big holes" data-action="eve" data-r="t" data-id="${ch.id}">Accrocs</button>
    </div>
    <p class="note center">${info}</p>`;
}

function afterEvening(ch, out) {
  vibrate(15);
  ui.hide = false;
  ui.revealed = new Set();
  if (CH.eveningDoneOn(store.rev, todayKey()) > 1) ui.more = true;
  render();
  if (out.proposeHarvest) {
    openSheet(
      `<h3>Passer à 🌳 À récolter ?</h3>
      <p>${esc(ch.name || Q.surahName(ch.s))} : ${ch.streak} révisions fluides d'affilée.</p>
      <div class="btns"><button class="btn primary" data-solid="yes">Oui, à récolter</button><button class="btn" data-solid="no">Pas encore</button></div>`,
      (root) => {
        root.querySelector('[data-solid=yes]').onclick = () => { const k = store.harvestChapter(ch.id); closeSheet(); vibrate([12, 40, 28]); toast(`🌳 ${k} groupe${k > 1 ? 's' : ''} à récolter`); };
        root.querySelector('[data-solid=no]').onclick = () => { store.declineHarvest(ch.id); closeSheet(); };
      }
    );
  } else toast(out && ch.due ? 'Revient dans 2 jours' : 'En fin de paquet');
}

// ----- Révision d'une sourate choisie (groupes à la suite) -----

function viewCard() {
  if (!ui.focus) return viewEvening();
  const rev = store.rev;
  const today = todayKey();
  const done = doneOn(rev, today);
  const tp = tourProgress(rev);
  // Révision d'une sourate choisie : ses groupes à la suite, dans l'ordre des versets.
  const f = ui.focus;
  const item = f ? f.queue[f.i] : null;
  const card = f ? group(rev, item.id) : currentCard(rev);
  if (!card) {
    return `<div class="empty"><p>Le paquet est vide.</p><p>Fais glisser des groupes vers « À enraciner » dans le Parcours pour les réviser.</p>
      <button class="btn primary" data-action="rtab" data-t="kanban">Ouvrir le Parcours</button></div>`;
  }
  if (done && !ui.more && !f) {
    return `<div class="donecard"><div class="big">✓</div><h3>Révision du jour faite</h3>
      <p>${done} carte${done > 1 ? 's' : ''} aujourd'hui · cycle : ${tp.seen} / ${tp.total}</p>
      <button class="btn" data-action="more">Continuer</button></div>`;
  }
  const ayahs = Q.ayahCount(card.s);
  const A = item ? item.a : card.a;
  const B = item ? item.b : card.b;
  const nxt = nextVerseRef({ s: card.s, b: B }, ayahs);
  let lines = '';
  for (let a = A; a <= B; a++) {
    lines += `<div class="v ${ui.revealed.has(a) ? 'shown' : ''}" data-action="reveal" data-a="${a}"><span class="vn">${Q.arabicNum(a)}</span><span class="vt">${esc(Q.verse(card.s, a))}</span></div>`;
  }
  const banner = f
    ? `<div class="session"><span>${f.label ? `${esc(f.label)} · ` : ''}<b>${esc(Q.surahName(f.s))}</b> · groupe ${f.i + 1} / ${f.queue.length}</span><button class="btn link" data-action="end-focus">Quitter</button></div>`
    : ui.more
      ? `<div class="session"><span>Session · ${done} carte${done > 1 ? 's' : ''} aujourd'hui</span><button class="btn link" data-action="end-session">Terminer</button></div>`
      : '';
  return `${banner}<div class="qcard">
      ${card.theme ? `<div class="theme">${esc(card.theme)}</div>` : ''}
      <div class="qhead"><div><b>${esc(Q.surahName(card.s))}</b><small>versets ${A} à ${B}</small></div><span class="ar">${esc(Q.surahNameAr(card.s))}</span></div>
      <div class="verses ${ui.hide ? 'hide' : ''}" dir="rtl" lang="ar">${lines}</div>
      ${nxt ? `<div class="next"><small>Enchaînement</small><div class="v shown" dir="rtl" lang="ar"><span class="vn">${Q.arabicNum(nxt.a)}</span><span class="vt">${esc(Q.verse(nxt.s, nxt.a))}</span></div></div>` : ''}
    </div>
    <div class="btns center"><button class="btn link" data-action="hide">${ui.hide ? 'Afficher le texte' : 'Masquer le texte'}</button></div>
    <div class="answer">
      <button class="btn big good" data-action="review" data-r="f" data-id="${card.id}">Fluide</button>
      <button class="btn big holes" data-action="review" data-r="t" data-id="${card.id}">Accrocs</button>
    </div>
    ${f ? '' : `<p class="note center">Cycle : ${tp.seen} / ${tp.total} cartes vues · <button class="btn link" data-action="shuffle">Mélanger le paquet</button></p>`}`;
}

function afterReview(g, out) {
  vibrate(15);
  // Après la première carte du jour, on reste en session : les cartes s'enchaînent jusqu'à « Terminer ».
  if (ui.focus) {
    ui.focus.i++;
    if (ui.focus.i >= ui.focus.queue.length) {
      const f = ui.focus;
      ui.focus = null;
      ui.more = false;
      toast(`${Q.surahName(f.s)} révisée en entier`);
    }
  } else ui.more = doneOn(store.rev, todayKey()) > 1 || ui.more;
  ui.hide = false;
  ui.revealed = new Set();
  render();
  if (out.newTour) toast('Cycle terminé · paquet mélangé');
  if (out.proposeSolid) {
    openSheet(
      `<h3>Passer à 🌳 À récolter ?</h3>
      <p>${ref(g)} : ${g.streak} révisions fluides d'affilée.</p>
      <div class="btns"><button class="btn primary" data-solid="yes">Oui, à récolter</button><button class="btn" data-solid="no">Pas encore</button></div>`,
      (root) => {
        root.querySelector('[data-solid=yes]').onclick = () => { closeSheet(); moveWithFeedback(g.id, 1); };
        root.querySelector('[data-solid=no]').onclick = () => { store.declineSolid(g.id); closeSheet(); };
      }
    );
  }
}

// ----- Kanban -----

function viewKanban() {
  const rev = store.rev;
  const surahs = [...new Set(rev.groups.map((g) => g.s))].sort((a, b) => a - b);
  const list = rev.groups.filter((g) => !ui.kbFilter || g.s === Number(ui.kbFilter)).sort((a, b) => a.s - b.s || a.a - b.a);
  let html = `<label class="f kbf">Sourate<select id="kbfilter"><option value="">Toutes</option>${surahs
    .map((s) => `<option value="${s}" ${Number(ui.kbFilter) === s ? 'selected' : ''}>${s} · ${esc(Q.surahName(s))}</option>`)
    .join('')}</select></label><div class="kb" id="kb">`;
  STATUS.forEach((label, i) => {
    const cards = list.filter((g) => g.status === i);
    html += `<section class="kcol" data-col="${i}"><header><span>${statusLabel(i)}</span><span class="count">${cards.length}</span></header><div class="klist">
      ${cards.map(kcard).join('') || '<div class="kempty">Vide</div>'}</div></section>`;
  });
  const fs = Number(ui.kbFilter);
  const learned = fs ? rev.groups.filter((g) => g.s === fs && g.status >= 1).length : 0;
  if (learned) html = html.replace('<div class="kb" id="kb">', `<div class="btns" style="margin-top:0"><button class="btn primary" data-action="focus-surah" data-s="${fs}">Réviser ${esc(Q.surahName(fs))} (${learned} groupe${learned > 1 ? 's' : ''})</button></div><div class="kb" id="kb">`);
  return html + `</div><p class="note center">Fais glisser une carte vers la droite pour la faire progresser, vers la gauche pour la faire reculer. Touche-la pour la modifier.</p>`;
}

function kcard(g) {
  return `<div class="kcard" data-gid="${g.id}"><div class="kt"><b>${esc(Q.surahName(g.s))}</b><span>${g.a === g.b ? g.a : `${g.a}–${g.b}`}</span></div>
    ${g.theme ? `<small>${esc(g.theme)}</small>` : ''}${g.status === 3 && g.prayer ? '<span class="tag">prière</span>' : ''}${g.last === 't' ? '<span class="tag warn">accrocs</span>' : ''}</div>`;
}

function colLeft(kb, i) {
  const col = kb.children[i];
  return col.offsetLeft - (kb.clientWidth - col.offsetWidth) / 2;
}

function setupKanban() {
  const kb = document.getElementById('kb');
  if (!kb) return;
  kb.scrollLeft = colLeft(kb, ui.kbCol);
  let t;
  kb.addEventListener('scroll', () => {
    clearTimeout(t);
    t = setTimeout(() => {
      const mid = kb.scrollLeft + kb.clientWidth / 2;
      let best = 0;
      [...kb.children].forEach((c, i) => { if (Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid) < Math.abs(kb.children[best].offsetLeft + kb.children[best].offsetWidth / 2 - mid)) best = i; });
      ui.kbCol = best;
    }, 120);
  });
  // Toucher une colonne voisine la ramène au centre.
  kb.addEventListener('click', (e) => {
    const col = e.target.closest('.kcol');
    if (!col || e.target.closest('.kcard')) return;
    const i = Number(col.dataset.col);
    if (i !== ui.kbCol) { ui.kbCol = i; kb.scrollTo({ left: colLeft(kb, i), behavior: 'smooth' }); }
  });
  kb.querySelectorAll('.kcard').forEach(bindDrag);
}

function bindDrag(el) {
  let st = null;
  el.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    st = { x: e.clientX, y: e.clientY, dx: 0, mode: null, id: e.pointerId };
  });
  el.addEventListener('pointermove', (e) => {
    if (!st || e.pointerId !== st.id) return;
    const dx = e.clientX - st.x;
    const dy = e.clientY - st.y;
    if (!st.mode) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) { st.mode = 'drag'; el.setPointerCapture(e.pointerId); el.classList.add('dragging'); el.closest('.kcol').classList.add('lift'); }
      else if (Math.abs(dy) > 10) { st = null; return; }
    }
    if (st.mode === 'drag') {
      st.dx = dx;
      const g = group(store.rev, el.dataset.gid);
      const to = g.status + (dx > 0 ? 1 : -1);
      const blocked = to < 0 || to > 3;
      const eff = blocked ? dx / 4 : dx;
      el.style.transform = `translateX(${eff}px) rotate(${eff / 40}deg)`;
      el.classList.toggle('ready', !blocked && Math.abs(dx) > 70);
    }
  });
  const end = (e) => {
    if (!st) return;
    const s0 = st;
    st = null;
    el.classList.remove('dragging', 'ready');
    el.closest('.kcol')?.classList.remove('lift');
    if (s0.mode !== 'drag') { if (e.type === 'pointerup') groupForm(group(store.rev, el.dataset.gid)); return; }
    const g = group(store.rev, el.dataset.gid);
    const dir = s0.dx > 0 ? 1 : -1;
    if (Math.abs(s0.dx) > 70 && g.status + dir >= 0 && g.status + dir <= 3) {
      el.style.transition = 'transform .18s ease-in, opacity .18s';
      el.style.transform = `translateX(${dir * window.innerWidth * 0.5}px) rotate(${dir * 6}deg)`;
      el.style.opacity = '0';
      setTimeout(() => moveWithFeedback(g.id, dir), 170);
    } else {
      el.style.transition = 'transform .2s';
      el.style.transform = '';
      setTimeout(() => (el.style.transition = ''), 200);
    }
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

// Déplacement d'une colonne, avec le retour visuel : la colonne d'arrivée vient au centre, la carte s'y pose.
function moveWithFeedback(id, dir) {
  const before = memorized();
  const g = store.moveGroup(id, dir);
  const gained = memorized() - before;
  ui.kbCol = g.status;
  if (ui.tab === 'revision' && ui.rtab === 'kanban') {
    const kb = document.getElementById('kb');
    if (kb) kb.scrollTo({ left: colLeft(kb, g.status), behavior: 'smooth' });
    const card = document.querySelector(`.kcard[data-gid="${id}"]`);
    if (card) {
      card.classList.add('arrive');
      const r = card.getBoundingClientRect();
      if (r.top < 120 || r.bottom > innerHeight - 90) window.scrollTo({ top: scrollY + r.top - 200, behavior: 'smooth' });
    }
  }
  vibrate(dir > 0 ? [12, 40, 28] : 12);
  if (gained > 0) toast(`${statusLabel(g.status)} · +${pctWords(gained)} · total ${pctWords(memorized())}`);
  else if (gained < 0) toast(`${statusLabel(g.status)} · total ${pctWords(memorized())}`);
  else toast(statusLabel(g.status));
}

// ----- Découpage -----

function viewDecoupage() {
  const rev = store.rev;
  const s = ui.surah;
  const n = Q.ayahCount(s);
  const withGroups = new Set(rev.groups.map((g) => g.s));
  const groups = rev.groups.filter((g) => g.s === s).sort((a, b) => a.a - b.a);
  const covered = groups.reduce((k, g) => k + g.b - g.a + 1, 0);
  let html = `<label class="f">Sourate<select id="surahsel">${Array.from({ length: 114 }, (_, i) => i + 1)
    .map((k) => `<option value="${k}" ${k === s ? 'selected' : ''}>${withGroups.has(k) ? '● ' : ''}${k} · ${esc(Q.surahName(k))} (${Q.ayahCount(k)} v.)</option>`)
    .join('')}</select></label>
    <div class="cover"><div class="bar"><i style="width:${(covered / n) * 100}%"></i></div><small>${covered} / ${n} versets découpés en groupes</small></div>
    <div class="card">`;
  if (!groups.length) html += `<div class="row"><div class="main sub">Aucun groupe pour cette sourate.</div></div>`;
  for (const g of groups) {
    html += `<button class="row" data-action="edit-group" data-id="${g.id}"><div class="main">
      <div class="name">Versets ${g.a} à ${g.b} <span class="tag ${g.status < 2 ? 'grey' : ''}">${statusLabel(g.status)}</span></div>
      ${g.theme ? `<div class="sub">${esc(g.theme)}</div>` : ''}</div><span style="color:var(--muted)">›</span></button>`;
  }
  const learned = groups.filter((g) => g.status >= 1).length;
  html += `</div><div class="btns"><button class="btn primary" data-action="new-group">+ Groupe</button>
    ${learned ? `<button class="btn" data-action="focus-surah" data-s="${s}">Réviser cette sourate (${learned})</button>` : ''}
    ${groups.length ? '' : `<button class="btn" data-action="whole-surah">Sourate entière</button>`}</div>
    <p class="note">Un groupe = des versets qui se suivent et vont ensemble par le sens. Deux groupes d'une même sourate ne peuvent pas se chevaucher.</p>`;

  // Chapitres : unité de révision, 2 à 3 pages, sur des frontières de groupes.
  const chs = rev.chapters.filter((c) => c.s === s).sort((a, b) => a.a - b.a);
  const tot = Q.pagesIn(s, 1, n);
  html += `<h2>Chapitres <span class="count">${tot ? `${tot.toFixed(1).replace('.', ',')} pages au total` : ''}</span></h2><div class="card">`;
  if (!chs.length) html += `<div class="row"><div class="main sub">Aucun chapitre : la sourate entière compte comme un seul chapitre.</div></div>`;
  for (const c of chs) {
    const pg = Q.pagesIn(s, c.a, c.b);
    const off = pg && (pg < 2 || pg > 3) ? ' warn' : '';
    html += `<button class="row" data-action="edit-chapter" data-id="${c.id}"><div class="main">
      <div class="name">Versets ${c.a} à ${c.b} <span class="tag${off}">${pg ? pg.toFixed(1).replace('.', ',') : '?'} p.</span>${store.rev.cdeck.includes(c.id) ? ' <span class="tag grey">paquet du soir</span>' : ''}</div>
      ${c.name ? `<div class="sub">${esc(c.name)}</div>` : ''}</div><span style="color:var(--muted)">›</span></button>`;
  }
  html += `</div><div class="btns">${groups.length ? '<button class="btn" data-action="new-chapter">+ Chapitre</button>' : ''}</div>
    <p class="note">Un chapitre = 2 à 3 pages de mushaf, coupé là où le sens change, au début et à la fin d'un groupe. Un nombre de pages en dehors de cette fourchette est signalé.</p>`;
  return html;
}

function chapterForm(c) {
  const s = c ? c.s : ui.surah;
  const groups = store.rev.groups.filter((g) => g.s === s).sort((a, b) => a.a - b.a);
  const starts = groups.map((g) => g.a);
  const ends = groups.map((g) => g.b);
  const others = store.rev.chapters.filter((x) => x.s === s && x !== c);
  const a0 = c ? c.a : (starts.find((v) => !others.some((o) => o.a <= v && v <= o.b)) ?? starts[0]);
  const b0 = c ? c.b : (ends.find((v) => v >= a0) ?? ends[ends.length - 1]);
  openSheet(
    `<form><h3>${esc(Q.surahName(s))} · ${c ? 'chapitre' : 'nouveau chapitre'}</h3>
      <div class="two"><label class="f">Du verset<select name="a">${starts.map((v) => `<option value="${v}" ${v === a0 ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="f">Au verset<select name="b">${ends.map((v) => `<option value="${v}" ${v === b0 ? 'selected' : ''}>${v}</option>`).join('')}</select></label></div>
      <p class="note pgnote" style="margin:-4px 0 10px"></p>
      <label class="f">Nom (facultatif)<input name="name" maxlength="80" value="${esc(c?.name)}" placeholder="Ex. Moussa et al-Khidr"></label>
      <div class="btns"><button class="btn primary" type="submit">Enregistrer</button>
        <button class="btn" type="button" data-action="close-sheet">Annuler</button>
        ${c ? '<button class="btn danger" type="button" data-del>Supprimer</button>' : ''}</div>
    </form>`,
    (root) => {
      const form = root.querySelector('form');
      const note = root.querySelector('.pgnote');
      const upd = () => {
        const a = Number(form.a.value), b = Number(form.b.value);
        const pg = b >= a ? Q.pagesIn(s, a, b) : null;
        note.textContent = pg ? `${pg.toFixed(1).replace('.', ',')} pages${pg < 2 || pg > 3 ? ' · en dehors de la fourchette de 2 à 3 pages' : ''}` : '';
      };
      form.addEventListener('change', upd);
      upd();
      form.onsubmit = (e) => {
        e.preventDefault();
        const ok = guard(form, () => {
          if (c) store.updateChapter(c.id, { a: form.a.value, b: form.b.value, name: form.name.value });
          else store.addChapter({ s, a: form.a.value, b: form.b.value, name: form.name.value });
        });
        if (ok) { closeSheet(); toast('Enregistré'); }
      };
      root.querySelector('[data-del]')?.addEventListener('click', () => {
        if (confirm(`Supprimer le chapitre ${c.a}-${c.b} ?${store.rev.cdeck.includes(c.id) ? ' Il sortira du paquet du soir.' : ''}`)) { store.deleteChapter(c.id); closeSheet(); toast('Chapitre supprimé'); }
      });
    }
  );
}

function groupForm(g) {
  const s = g ? g.s : ui.surah;
  const n = Q.ayahCount(s);
  const others = store.rev.groups.filter((x) => x.s === s && x !== g);
  const nextStart = g ? g.a : Math.min(n, others.reduce((m, x) => Math.max(m, x.b), 0) + 1);
  const a0 = g ? g.a : nextStart;
  const b0 = g ? g.b : Math.min(n, nextStart + 9);
  openSheet(
    `<form><h3>${esc(Q.surahName(s))} · ${g ? 'groupe' : 'nouveau groupe'}</h3>
      <div class="two"><label class="f">Premier verset<input name="a" type="number" min="1" max="${n}" value="${a0}" inputmode="numeric" required></label>
      <label class="f">Dernier verset<input name="b" type="number" min="1" max="${n}" value="${b0}" inputmode="numeric" required></label></div>
      <label class="f">Thème (facultatif)<textarea name="theme" maxlength="300" placeholder="Le fil du passage, en une phrase">${esc(g?.theme)}</textarea></label>
      ${g
        ? `<div class="f">Statut : <b style="color:var(--text)">${statusLabel(g.status)}</b></div>
           <div class="btns" style="margin-top:-6px">
             ${g.status > 0 ? `<button class="btn" type="button" data-move="-1">‹ ${statusLabel(g.status - 1)}</button>` : ''}
             ${g.status < 3 ? `<button class="btn" type="button" data-move="1">${statusLabel(g.status + 1)} ›</button>` : ''}</div>
           ${g.status === 3 ? `<label class="chk"><input type="checkbox" name="prayer" ${g.prayer ? 'checked' : ''}> Récitée en prière (hors du paquet)</label>` : ''}`
        : `<label class="f">Statut<select name="status">${STATUS.map((l, i) => `<option value="${i}">${statusLabel(i)}</option>`).join('')}</select></label>`}
      <div class="btns"><button class="btn primary" type="submit">Enregistrer</button>
        <button class="btn" type="button" data-action="close-sheet">Annuler</button>
        ${g && g.b > g.a ? '<button class="btn" type="button" data-split>Couper en deux</button>' : ''}
        ${g ? '<button class="btn danger" type="button" data-del>Supprimer</button>' : ''}</div>
      <div class="preview" dir="rtl" lang="ar"></div>
    </form>`,
    (root) => {
      const form = root.querySelector('form');
      const prev = root.querySelector('.preview');
      const showPrev = () => {
        const a = Number(form.a.value), b = Number(form.b.value);
        if (!(a >= 1 && b >= a && b <= n)) { prev.innerHTML = ''; return; }
        const k = Math.min(b, a + 1);
        prev.innerHTML = `<div class="v shown"><span class="vn">${Q.arabicNum(a)}</span><span class="vt">${esc(Q.verse(s, a))}</span></div>` +
          (b > a ? `${b > k ? '<div class="dots">…</div>' : ''}<div class="v shown"><span class="vn">${Q.arabicNum(b)}</span><span class="vt">${esc(Q.verse(s, b))}</span></div>` : '');
      };
      form.addEventListener('input', showPrev);
      showPrev();
      form.onsubmit = (e) => {
        e.preventDefault();
        const ok = guard(form, () => {
          if (g) store.updateGroup(g.id, { a: form.a.value, b: form.b.value, theme: form.theme.value, prayer: form.prayer?.checked }, n);
          else store.addGroup({ s, a: form.a.value, b: form.b.value, theme: form.theme.value, status: form.status.value }, n);
        });
        if (ok) { closeSheet(); toast('Enregistré'); }
      };
      root.querySelectorAll('[data-move]').forEach((b) => b.addEventListener('click', () => { closeSheet(); moveWithFeedback(g.id, Number(b.dataset.move)); }));
      root.querySelector('[data-split]')?.addEventListener('click', () => {
        const k = prompt(`Couper après quel verset ? (entre ${g.a} et ${g.b - 1})`, String(Math.floor((g.a + g.b) / 2)));
        if (k === null) return;
        if (guard(form, () => store.splitGroup(g.id, k))) { closeSheet(); toast(`Coupé : ${g.a}-${g.b} et ${g.b + 1}-…`); }
      });
      root.querySelector('[data-del]')?.addEventListener('click', () => {
        if (confirm(`Supprimer le groupe ${g.a}-${g.b} de ${Q.surahName(s)} ?`)) { store.deleteGroup(g.id); closeSheet(); toast('Groupe supprimé'); }
      });
    }
  );
}

// ----- Apprendre -----

function textLines(sn, a, b) {
  let h = '';
  for (let v = a; v <= b; v++) h += `<div class="v shown"><span class="vn">${Q.arabicNum(v)}</span><span class="vt">${esc(Q.verse(sn, v))}</span></div>`;
  return `<div class="verses" dir="rtl" lang="ar">${h}</div>`;
}

// Une étape de la séance : titre, consigne, plage de versets et texte à déplier.
function step(key, n, title, hint, sn, range, openByDefault = false) {
  const open = ui.openSteps.has(key) !== openByDefault;
  return `<div class="step"><div class="sn">${n}</div><div class="sb">
    <div class="st">${title}</div><div class="sh">${hint}</div>
    ${range ? `<div class="sr"><b>${esc(Q.surahName(sn))}</b> · versets ${range.a} à ${range.b}
      <button class="btn link" data-action="step" data-k="${key}">${open ? 'Masquer le texte' : 'Voir le texte'}</button></div>
      ${open ? textLines(sn, range.a, range.b) : ''}` : ''}
  </div></div>`;
}

function offBlock(today) {
  const L = store.learning;
  const upcoming = L.off.filter((o) => o.d > today);
  return `<h2>Jours OFF</h2><div class="card"><div style="padding:12px 14px">
    <label class="f" style="margin:0">Prévoir un jour OFF<input type="date" id="offdate" min="${today}"></label>
    ${upcoming.length ? `<div class="offlist">${upcoming.map((o) => `<span class="tag">${esc(formatLong(o.d))} <button class="x" data-action="off-cancel" data-d="${o.d}" aria-label="Retirer">✕</button></span>`).join('')}</div>` : ''}
    <p class="note" style="margin:8px 0 0">Un jour OFF ne crée aucun retard : tu reprends là où tu t'es arrêté.</p>
  </div></div>`;
}

function viewLearn() {
  const rev = store.rev;
  const L = rev.learning;
  const today = todayKey();
  const p = LRN.plan(rev, today, Q.ayahCount);

  // Starting blocks : sourate suivante prête, rien ne se lance tout seul.
  if (p.mode === 'ready') {
    return `<div class="donecard"><div class="big">🌱</div><h3>Prêt pour la suite</h3>
      <p>Aucune sourate en cours. La prochaine attend ton signal.</p></div>
      ${startSurahBlock(p.candidates)}
      <div class="btns center"><button class="btn link" data-action="extra-evening">Réviser un chapitre du paquet en attendant</button></div>` + offBlock(today);
  }

  const n = Q.ayahCount(p.s);
  const x = p.mode === 'fresh' ? n : Math.min(L.x, n);
  let html = `<div class="lhead"><div><b>${p.mode === 'fresh' ? '🌿' : '🌱'} ${esc(Q.surahName(p.s))}</b><small>${p.mode === 'fresh' ? 'sourate fraîche' : `${x} / ${n} versets appris`}</small></div>
    <span class="ar">${esc(Q.surahNameAr(p.s))}</span></div>
    <div class="bar thin"><i style="width:${(x / n) * 100}%"></i></div>`;

  if (p.mode === 'off') {
    return html + `<div class="donecard"><div class="big off">💤</div><h3>Jour OFF</h3><p>Rien à faire aujourd'hui, et rien à rattraper.</p>
      <button class="btn" data-action="off-cancel" data-d="${today}">Finalement, je travaille</button></div>` + offBlock(today);
  }

  const done = LRN.doneToday(L, today);
  if (done) {
    const what = done.none ? 'Séance faite, sans nouveau'
      : done.anchored ? 'Groupe ancré 🌿'
      : done.chapter ? `Chapitre récité · ${done.r === 'f' ? 'fluide' : 'avec accrocs'}`
      : done.start ? 'Sourate démarrée'
      : done.from === done.to ? `Appris : verset ${done.to}` : `Appris : versets ${done.from} à ${done.to}`;
    return html + `<div class="donecard"><div class="big">✓</div><h3>Séance du matin faite</h3><p>${what}</p>
      ${LRN.canUndo(store.rev, today) ? '<button class="btn link" data-action="learn-undo">Annuler la saisie</button>' : ''}</div>` + offBlock(today);
  }

  if (p.mode === 'normal') {
    html += `<div class="steps">
      ${step('s1', 1, 'Échauffement', p.prev ? 'Réciter de tête le groupe précédent, en entier' : 'Pas de groupe précédent dans cette sourate : passe à l’étape 2', p.s, p.prev && { a: p.prev.a, b: p.prev.b })}
      ${step('s2', 2, 'Reprise', p.reprise ? 'Réciter de tête le groupe en cours, jusqu’à hier' : 'Premier jour du groupe : rien à reprendre', p.s, p.reprise)}
      ${step('s3', 3, 'Nouveau', 'Apprendre ce qui tient dans tes 15 minutes', p.s, { a: p.from, b: p.max }, true)}
      ${step('s4', 4, 'Accroche', `Réciter le groupe en cours, du verset ${p.g.a} jusqu’aux nouveaux versets`, p.s, null)}
    </div>
    <div class="card endcard"><div style="padding:14px">
      <label class="f" style="margin:0">Appris jusqu'au verset
        <select id="learnto">${Array.from({ length: p.max - p.from + 1 }, (_, i) => p.from + i).map((v) => `<option value="${v}">${v}${v === p.max ? ' (fin du groupe)' : ''}</option>`).join('')}</select></label>
      <div class="btns"><button class="btn primary" data-action="learn-done">Valider la séance</button>
        <button class="btn" data-action="learn-none">Pas de nouveau aujourd'hui</button></div>
      <button class="btn link" data-action="off-today">Aujourd'hui, jour OFF</button>
    </div></div>`;
    return html + offBlock(today);
  }

  if (p.mode === 'ancrage') {
    html += `<div class="banner">Groupe terminé ! Aujourd'hui, rien de nouveau : on l'ancre.</div><div class="steps">
      ${step('a1', 1, 'Groupe terminé', 'Le réciter de tête en entier', p.s, { a: p.g.a, b: p.g.b })}
      ${step('a2', 2, 'Groupe précédent', p.prev ? 'Le réciter de tête en entier' : 'Pas de groupe précédent : c’est fini pour aujourd’hui', p.s, p.prev && { a: p.prev.a, b: p.prev.b })}
    </div>
    <div class="btns"><button class="btn primary" data-action="anchor">C'est fait : 🌿 À enraciner</button>
      <button class="btn link" data-action="off-today">Aujourd'hui, jour OFF</button></div>`;
    return html + offBlock(today);
  }

  if (p.mode === 'rappel' || p.mode === 'chapitre' || p.mode === 'fresh') {
    const d = p.day;
    const banner = p.mode === 'rappel'
      ? `Rappel : ce chapitre n'a pas été récité depuis ${p.since === Infinity ? 'longtemps' : `${p.since} jours`}. Rien de nouveau aujourd'hui.`
      : p.mode === 'chapitre'
        ? 'Chapitre terminé ! Aujourd’hui, on le récite en entier, sans rien de nouveau.'
        : p.F.extra != null
          ? `Tours terminés. Encore ${p.F.extra} récitation${p.F.extra > 1 ? 's' : ''} du dernier chapitre, le moins revu.`
          : `Tour ${p.F.done + 1} sur ${LRN.FRESH_TOURS} · chapitre ${p.F.idx + 1} sur ${p.total}${p.F.done + 1 > LRN.FRESH_TOURS ? ' (tour supplémentaire : les 2 derniers doivent être fluides)' : ''}`;
    const pg = Q.pagesIn(d.ch.s, d.a, d.b);
    html += `<div class="banner">${banner}</div>
      <div class="chtitle"><b>${esc(d.ch.name || 'Chapitre')}</b><small>versets ${d.a} à ${d.b}${pg ? ` · ${pg.toFixed(1).replace('.', ',')} page${pg >= 2 ? 's' : ''}` : ''}</small></div>
      <div class="steps">
      ${d.before ? step('c0', '↑', 'Jonction', 'Le dernier groupe du chapitre précédent', p.s, { a: d.before.a, b: d.before.b }) : ''}
      ${step('c1', '●', 'Le chapitre', 'Le réciter de tête, d’une traite', p.s, { a: d.a, b: d.b })}
      ${d.after ? step('c2', '↓', 'Jonction', 'Le premier groupe du chapitre suivant', p.s, { a: d.after.a, b: d.after.b }) : ''}
      </div>
      <div class="answer">
        <button class="btn big good" data-action="chday" data-r="f">Fluide</button>
        <button class="btn big holes" data-action="chday" data-r="t">Accrocs</button>
      </div>
      <div class="btns center"><button class="btn link" data-action="off-today">Aujourd'hui, jour OFF</button></div>`;
    return html + offBlock(today);
  }

  if (p.mode === 'decoupe') {
    return html + `<div class="empty"><p>La suite d'${esc(Q.surahName(p.s))}, à partir du verset ${p.from}, n'est pas encore découpée en groupes.</p>
      <button class="btn primary" data-action="goto-decoupe" data-s="${p.s}">Découper la suite</button></div>`;
  }
  return html;
}

function startSurahBlock(candidates) {
  if (!candidates.length) return `<div class="empty"><p>Aucune sourate « À semer » : ajoute-en une dans Sourates.</p></div>`;
  return `<div class="card"><div style="padding:14px">
    <label class="f" style="margin:0">Sourate suivante<select id="nextsurah">${candidates.map((k) => `<option value="${k}">${k} · ${esc(Q.surahName(k))}</option>`).join('')}</select></label>
    <div class="btns"><button class="btn primary" data-action="start-surah">Démarrer</button></div></div></div>`;
}

function learnAction(el) {
  const today = todayKey();
  switch (el.dataset.action) {
    case 'step': {
      const k = el.dataset.k;
      ui.openSteps.has(k) ? ui.openSteps.delete(k) : ui.openSteps.add(k);
      return render();
    }
    case 'learn-done': {
      const y = Number(document.getElementById('learnto').value);
      const out = store.learn(y);
      vibrate([12, 40, 28]);
      ui.openSteps = new Set();
      return toast(out.needsAnchor ? 'Groupe terminé ! Demain : jour d’ancrage' : out.groupDone ? 'Groupe terminé' : `Appris jusqu’au verset ${y}`);
    }
    case 'learn-none':
      store.learn(null);
      return toast('Séance faite, sans nouveau');
    case 'learn-undo':
      if (store.undoLearning()) toast('Saisie annulée');
      return;
    case 'anchor': {
      const before = memorized();
      const { g, next } = store.anchor();
      vibrate([12, 40, 28]);
      const gained = memorized() - before;
      return toast(`🌿 Versets ${g.a}-${g.b} à enraciner · +${pctWords(gained)}${next ? ` · groupe suivant : ${next.a}-${next.b}` : ''}`);
    }
    case 'chday': {
      const out = store.chapterDay(el.dataset.r);
      vibrate(el.dataset.r === 'f' ? [12, 40, 28] : 15);
      ui.openSteps = new Set();
      if (out.finished) return toast(`${Q.surahName(out.finished)} rejoint le paquet du soir`);
      return toast(el.dataset.r === 'f' ? 'Chapitre fluide' : 'Noté : accrocs');
    }
    case 'extra-evening':
      ui.rtab = 'carte';
      ui.more = true;
      return render();
    case 'start-surah': {
      const sn = Number(document.getElementById('nextsurah').value);
      store.startSurah(sn);
      return toast(`Bismillah : ${Q.surahName(sn)}`);
    }
    case 'off-today':
      store.setOffDay(today, true);
      return toast('Jour OFF');
    case 'off-cancel':
      store.setOffDay(el.dataset.d, false);
      return toast('Jour OFF retiré');
    case 'goto-decoupe':
      ui.surah = Number(el.dataset.s);
      ui.rtab = 'decoupage';
      return render();
  }
}

function revisionAction(el) {
  const id = el.dataset.id;
  switch (el.dataset.action) {
    case 'rtab':
      ui.rtab = el.dataset.t;
      ui.more = false;
      window.scrollTo(0, 0);
      return render();
    case 'more':
      ui.more = true;
      return render();
    case 'end-session':
      ui.more = false;
      return render();
    case 'end-focus':
      ui.focus = null;
      ui.hide = false;
      ui.revealed = new Set();
      return render();
    case 'focus-surah': {
      const sn = Number(el.dataset.s);
      const queue = store.rev.groups.filter((g) => g.s === sn && g.status >= 1).sort((a, b) => a.a - b.a).map((g) => ({ id: g.id, a: g.a, b: g.b }));
      if (!queue.length) return toast('Aucun groupe appris dans cette sourate');
      ui.focus = { s: sn, queue, i: 0 };
      ui.rtab = 'carte';
      ui.hide = false;
      ui.revealed = new Set();
      window.scrollTo(0, 0);
      return render();
    }
    case 'hide':
      ui.hide = !ui.hide;
      ui.revealed = new Set();
      return render();
    case 'reveal': {
      if (!ui.hide) return;
      const a = Number(el.dataset.a);
      ui.revealed.has(a) ? ui.revealed.delete(a) : ui.revealed.add(a);
      return el.classList.toggle('shown');
    }
    case 'eve': {
      const ch = CH.chapter(store.rev, id);
      const out = store.eveningReview(id, el.dataset.r);
      window.scrollTo(0, 0);
      return afterEvening(ch, out);
    }
    case 'review': {
      const g = group(store.rev, id);
      const out = store.reviewCard(id, el.dataset.r);
      window.scrollTo(0, 0);
      return afterReview(g, out);
    }
    case 'shuffle':
      if (confirm('Mélanger le paquet ? Les cartes à accrocs passeront dans la première moitié, et un nouveau cycle commence.')) {
        store.shuffle();
        toast('Paquet mélangé');
      }
      return;
    case 'new-group':
      return groupForm(null);
    case 'new-chapter':
      return chapterForm(null);
    case 'edit-chapter':
      return chapterForm(CH.chapter(store.rev, id));
    case 'edit-group':
      return groupForm(group(store.rev, id));
    case 'step': case 'learn-done': case 'learn-none': case 'learn-undo': case 'anchor': case 'chday': case 'extra-evening':
    case 'start-surah': case 'off-today': case 'off-cancel': case 'goto-decoupe':
      return learnAction(el);
    case 'whole-surah':
      store.addGroup({ s: ui.surah, a: 1, b: Q.ayahCount(ui.surah), theme: '', status: 0 }, Q.ayahCount(ui.surah));
      return toast('Sourate ajoutée en entier');
  }
}

render();
