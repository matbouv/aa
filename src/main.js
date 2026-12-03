import { store } from './lib/github-storage.js';
import {
  todayISO,
  formatFrenchDateLong,
  formatCountdown,
  daysUntil,
  ENCOURS_SECTIONS,
  ALTERNANCE_STATUSES,
  parseEncours,
  parseInbox,
  parseArchive,
  insertTaskIntoEncours,
  appendTaskToInbox,
  completeAndArchiveTask,
  moveTaskLineToEncoursSection,
  parseAlternance,
  writeAlternanceItems,
  parsePartiels,
  writePartielsItems,
} from './lib/markdown-models.js';
import {
  parseICSText,
  getSavedScheduleUrl,
  getCachedICSEvents,
  saveCachedICSEvents,
  fetchAndCacheScheduleFromUrl,
  parseCustomScheduleMarkdown,
  writeScheduleMarkdown,
  getMondayOfWeek,
  addDaysISO,
  getEventVisualStyle,
  extractExamEvents,
  getMonthGridDays,
} from './lib/schedule.js';
import { renderMarkdownInto } from './lib/sanitize.js';
import { downloadICSFile } from './lib/ics.js';
import {
  AGENT_SHEET_URL,
  AGENT_REPO_URL,
  getCachedVeille,
  getDismissedOfferIds,
  toggleDismissOffer,
  setOfferCategoryOverride,
  loadAgentVeille,
  cleanTextSnippet,
  parseConsignesMarkdown,
  serializeConsignesMarkdown,
  syncConsignesWithLocalDisk,
  loadConsignesFromLocalDisk,
} from './lib/agent-veille.js';
import {
  ACTUALITE_FEEDS,
  getISOWeekInfo,
  getFeedConfig,
  getCachedFeed,
  hasCurrentWeekEdition,
  loadActualiteFeed,
  saveEditionToFeed,
  serializeFeedToMarkdown,
} from './lib/actualites.js';
import {
  generateMorningBriefing,
  analyzeQuickCapture,
  generateEveningReview,
  generateApplicationPitch,
  generateInterviewPrep,
  analyzeRecruiterEmail,
  generateRevisionPlan,
  generateFlashQuiz,
  extractZimbraMail,
  generateAgentConfigPatch,
  generateWeeklyNewsSummary,
  chatWithJarvis,
} from './lib/jarvis-ai.js';
import { initNeuralSphere } from './lib/neural-sphere.js';

function setJarvisThinking(active) {
  window.dispatchEvent(new CustomEvent('jarvis:thinking', { detail: { active } }));
}

/* ==========================================================================
   ÉTAT DE L'APPLICATION
   ========================================================================== */

const state = {
  currentView: 'accueil',
  scheduleViewMode: 'semaine',
  weekOffset: 0,
  monthOffset: 0,
  activeNotePath: `journal/${todayISO()}.md`,
  isEditingNote: false,
  alternanceSubTab: 'veille',
  alternanceFilter: 'Tous',
  veilleCategory: 'Toutes',
  veilleQuery: '',
  showDismissedVeille: false,
  veilleData: getCachedVeille(),
  isVeilleBusy: false,
  pendingBriefing: null,
  pendingPitch: null,
  pendingRecruiter: null,
  pendingZimbra: null,
  chatHistory: [
    {
      role: 'jarvis',
      text: 'Bonsoir Mathis. Dis-moi sur quoi on avance : **alternance**, **partiels** ou **emploi du temps**.',
    },
  ],
  lastInteractionId: null,
  isChatBusy: false,
  isBriefingBusy: false,
  isEveningBusy: false,
  isCaptureBusy: false,
  isScheduleBusy: false,
  isPitchBusy: false,
  isRecruiterBusy: false,
  isZimbraBusy: false,
  busyPrepId: null,
  busyPlanId: null,
  isQuizBusy: false,
  isConfigPatchBusy: false,
  actualiteSubTab: ACTUALITE_FEEDS[0].id,
  actualiteSelectedWeek: {},
  actualiteFeedsData: Object.fromEntries(ACTUALITE_FEEDS.map((f) => [f.id, getCachedFeed(f.id)])),
  busyActualiteFeedId: null,
  autoCheckedActualiteKeys: new Set(),
};

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'className') node.className = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (v === true) {
      node.setAttribute(k, '');
    } else {
      node.setAttribute(k, String(v));
    }
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

let toastTimer = null;
function showToast(message) {
  const banner = document.getElementById('toast-banner');
  if (!banner) return;
  banner.textContent = message;
  banner.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    banner.hidden = true;
  }, 3000);
}

function getAllScheduleEvents() {
  const icsEvents = getCachedICSEvents();
  const customEvents = parseCustomScheduleMarkdown(store.getFile('notes/emploi-du-temps.md'));
  return [...icsEvents, ...customEvents].sort(
    (a, b) => a.date.localeCompare(b.date) || (a.sortMinutes ?? 0) - (b.sortMinutes ?? 0)
  );
}

function renderSynapsesLegend(events = []) {
  const seen = new Map();
  for (const ev of events) {
    const st = getEventVisualStyle(ev);
    if (!st.isExam && !seen.has(st.subject)) {
      seen.set(st.subject, st.color);
    }
    if (seen.size >= 6) break;
  }

  return el(
    'div',
    { className: 'synapses-legend', 'aria-label': 'Légende des matières' },
    el('span', { className: 'legend-item' }, el('span', { className: 'legend-dot is-exam' }), 'Partiel / Examen (rouge)'),
    ...Array.from(seen.entries()).map(([subject, color]) =>
      el(
        'span',
        { className: 'legend-item' },
        el('span', { className: 'legend-dot', style: `background:${color}` }),
        subject
      )
    )
  );
}

function renderScheduleSlot(ev) {
  const st = getEventVisualStyle(ev);
  return el(
    'div',
    {
      className: `schedule-slot ${st.isExam ? 'is-exam' : ''}`,
      style: `--subject-color:${st.color};--subject-bg:${st.bg}`,
    },
    el('span', { className: 'slot-time' }, ev.endTime ? `${ev.startTime} – ${ev.endTime}` : ev.startTime),
    el(
      'div',
      { className: 'slot-info' },
      el('span', { className: 'slot-title' }, ev.title),
      ev.location ? el('span', { className: 'slot-room' }, ev.location) : null
    )
  );
}

async function syncDetectedExamsToPartiels(events, { notifyIfEmpty = false } = {}) {
  const today = todayISO();
  const existingAll = parsePartiels(store.getFile('notes/partiels.md'));
  // Retire automatiquement les partiels déjà passés
  const upcoming = existingAll.filter((p) => !p.date || p.date >= today);
  const removedCount = existingAll.length - upcoming.length;

  const detected = extractExamEvents(events, today);
  let addedCount = 0;

  for (const ex of detected) {
    const alreadyExists = upcoming.some(
      (p) =>
        p.date === ex.date &&
        (p.matiere.toLowerCase().includes(ex.matiere.toLowerCase().slice(0, 12)) ||
          ex.matiere.toLowerCase().includes(p.matiere.toLowerCase().slice(0, 12)))
    );
    if (!alreadyExists) {
      upcoming.push({
        matiere: ex.matiere,
        date: ex.date,
        heure: ex.heure,
        salle: ex.salle,
        cours: false,
        td: false,
        annales: false,
        notes: ex.notes,
      });
      addedCount += 1;
    }
  }

  if (addedCount > 0 || removedCount > 0) {
    await store.writeFile(
      'notes/partiels.md',
      writePartielsItems(upcoming),
      `Mise à jour partiels (+${addedCount} détecté(s), -${removedCount} passé(s))`
    );
    if (addedCount > 0) {
      showToast(`${addedCount} partiel(s) à venir ajouté(s) dans Partiels`);
    } else if (removedCount > 0) {
      showToast(`${removedCount} partiel(s) passé(s) retiré(s)`);
    }
  } else if (notifyIfEmpty) {
    showToast(
      detected.length > 0
        ? `${detected.length} partiel(s) à venir déjà à jour`
        : 'Aucun partiel à venir détecté dans l’emploi du temps'
    );
  }
  return addedCount;
}

function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Bonjour, Mathis.';
  if (h < 18) return 'Bon après-midi, Mathis.';
  if (h <= 23) return 'Bonsoir, Mathis.';
  return 'Il est tard, Mathis — pense à recharger les batteries.';
}

function slugify(str) {
  return String(str || 'element')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

async function copyText(text, toastMsg = 'Copié dans le presse-papiers') {
  try {
    await navigator.clipboard.writeText(String(text || ''));
    showToast(toastMsg);
  } catch {
    showToast('Impossible de copier automatiquement');
  }
}

function openResultModal(title, ...nodes) {
  const dialog = document.getElementById('result-dialog');
  const titleEl = document.getElementById('result-dialog-title');
  const bodyEl = document.getElementById('result-dialog-body');
  if (!dialog || !titleEl || !bodyEl) return;
  titleEl.textContent = title;
  bodyEl.replaceChildren(...nodes.flat().filter(Boolean));
  dialog.showModal();
}

/* ==========================================================================
   MODALES & CALENDRIER APPLE (.ICS)
   ========================================================================== */

function setupDialogs() {
  document.querySelectorAll('dialog').forEach((dialog) => {
    dialog.addEventListener('close', () => {
      dialog.returnValue = '';
    });
  });

  if (!('closedBy' in HTMLDialogElement.prototype)) {
    document.querySelectorAll('dialog[closedby="any"]').forEach((dialog) => {
      dialog.addEventListener('click', (event) => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        const inside =
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width;
        if (!inside) dialog.close();
      });
    });
  }
}

function openICSConfirmation({ title = '', date = todayISO(), startTime = '09:00', durationMinutes = 60, location = '', description = '' }) {
  const dialog = document.getElementById('ics-dialog');
  document.getElementById('ics-title').value = title;
  document.getElementById('ics-date').value = date || todayISO();
  document.getElementById('ics-time').value = startTime && startTime.includes(':') ? startTime : '09:00';
  document.getElementById('ics-duration').value = durationMinutes || 60;
  document.getElementById('ics-location').value = location || '';
  document.getElementById('ics-description').value = description || '';
  dialog.showModal();
}

function setupICSModal() {
  const dialog = document.getElementById('ics-dialog');
  const form = document.getElementById('ics-form');
  document.getElementById('btn-cancel-ics').addEventListener('click', () => dialog.close());

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    downloadICSFile({
      title: document.getElementById('ics-title').value.trim(),
      date: document.getElementById('ics-date').value,
      startTime: document.getElementById('ics-time').value,
      durationMinutes: Number(document.getElementById('ics-duration').value) || 60,
      location: document.getElementById('ics-location').value.trim(),
      description: document.getElementById('ics-description').value.trim(),
    });
    dialog.close();
    showToast('Événement prêt pour Calendrier Apple');
  });
}

function setupSettingsModal() {
  const dialog = document.getElementById('settings-dialog');
  const form = document.getElementById('settings-form');

  document.getElementById('btn-open-settings').addEventListener('click', () => {
    const cfg = store.getConfig();
    document.getElementById('cfg-owner').value = cfg.owner || 'matbouv';
    document.getElementById('cfg-repo').value = cfg.repo || 'mon-assistant';
    document.getElementById('cfg-branch').value = cfg.branch || 'main';
    document.getElementById('cfg-gh-token').value = cfg.githubToken || '';
    document.getElementById('cfg-gemini-key').value = cfg.geminiKey || '';
    document.getElementById('cfg-gemini-model').value = cfg.geminiModel || 'gemini-4-hydrogen';
    dialog.showModal();
  });

  document.getElementById('btn-cancel-settings').addEventListener('click', () => dialog.close());

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    store.saveConfig({
      owner: document.getElementById('cfg-owner').value.trim() || 'matbouv',
      repo: document.getElementById('cfg-repo').value.trim() || 'mon-assistant',
      branch: document.getElementById('cfg-branch').value.trim() || 'main',
      githubToken: document.getElementById('cfg-gh-token').value.trim(),
      geminiKey: document.getElementById('cfg-gemini-key').value.trim(),
      geminiModel: document.getElementById('cfg-gemini-model').value,
    });
    dialog.close();

    if (store.isGitHubConfigured()) {
      try {
        await store.pullAllFromGitHub();
        showToast('Synchronisé avec ton dépôt GitHub privé');
      } catch (err) {
        showToast(`Erreur GitHub : ${err.message}`);
      }
    } else {
      showToast('Réglages enregistrés');
    }
  });

  document.getElementById('btn-sync-now').addEventListener('click', async () => {
    if (!store.isGitHubConfigured()) {
      document.getElementById('btn-open-settings').click();
      return;
    }
    try {
      await store.pullAllFromGitHub();
      showToast('Données synchronisées');
    } catch (err) {
      showToast(`Synchronisation impossible : ${err.message}`);
    }
  });
}

/* ==========================================================================
   VUE 1 : ACCUEIL ÉPURÉ
   ========================================================================== */

function renderAccueilView(stage) {
  const now = new Date();
  const timeStr = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const encours = parseEncours(store.getFile('taches/encours.md'));
  const todayEvents = getAllScheduleEvents().filter((ev) => ev.date === todayISO());
  const savedUrl = getSavedScheduleUrl(store.getFile('notes/emploi-du-temps.md'));

  // 1. En-tête minimaliste devant la sphère bleue
  const hero = el(
    'section',
    { className: 'home-hero' },
    el('div', { className: 'home-clock', id: 'live-clock' }, timeStr),
    el('div', { className: 'home-date', id: 'live-date' }, formatFrenchDateLong(now)),
    el('div', { className: 'home-greeting' }, getGreeting())
  );

  // 2. Barre unique de capture rapide (avec micro optionnel)
  const quickInput = el('input', {
    type: 'text',
    placeholder: 'Note une tâche, une date ou une idée à la volée…',
    'aria-label': 'Capture rapide',
  });

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const micBtn = SpeechRecognition
    ? el(
        'button',
        {
          type: 'button',
          className: 'icon-btn',
          title: 'Dicter en français',
          'aria-label': 'Dicter au microphone',
          onClick: () => {
            const rec = new SpeechRecognition();
            rec.lang = 'fr-FR';
            rec.interimResults = false;
            showToast('Parle maintenant…');
            rec.onresult = (ev) => {
              const t = ev.results?.[0]?.[0]?.transcript || '';
              if (t) quickInput.value = quickInput.value ? `${quickInput.value} ${t}` : t;
            };
            rec.start();
          },
        },
        '🎙'
      )
    : null;

  const captureForm = el(
    'form',
    {
      className: 'quick-capture-bar',
      onSubmit: async (e) => {
        e.preventDefault();
        const raw = quickInput.value.trim();
        if (!raw || state.isCaptureBusy) return;

        if (store.isGeminiConfigured()) {
          state.isCaptureBusy = true;
          setJarvisThinking(true);
          renderCurrentView();
          try {
            const extracted = await analyzeQuickCapture(raw);
            await dispatchExtractedCapture(extracted);
            quickInput.value = '';
            showToast(extracted.syntheseJarvis || 'Classé automatiquement par Jarvis');
          } catch {
            const updated = appendTaskToInbox(store.getFile('taches/inbox.md'), { title: raw, capturedAt: todayISO() });
            await store.writeFile('taches/inbox.md', updated, 'Capture rapide');
            quickInput.value = '';
            showToast('Ajouté dans les tâches à trier');
          } finally {
            state.isCaptureBusy = false;
            setJarvisThinking(false);
            renderCurrentView();
          }
        } else {
          const updated = appendTaskToInbox(store.getFile('taches/inbox.md'), { title: raw, capturedAt: todayISO() });
          quickInput.value = '';
          await store.writeFile('taches/inbox.md', updated, 'Capture rapide');
          showToast('Ajouté dans les tâches à trier');
        }
      },
    },
    quickInput,
    micBtn,
    el(
      'button',
      { type: 'submit', className: 'primary-btn', disabled: state.isCaptureBusy },
      state.isCaptureBusy ? 'Tri…' : 'Ajouter'
    )
  );

  // 3. Seulement 2 cartes épurées : Priorités du jour + Aujourd'hui
  const prioritiesCard = el(
    'section',
    { className: 'panel-card' },
    el(
      'div',
      { className: 'card-head' },
      el('h2', { className: 'card-title' }, 'Priorités du jour'),
      el(
        'div',
        { className: 'row-actions' },
        el(
          'button',
          {
            type: 'button',
            className: 'mini-btn',
            disabled: state.isBriefingBusy,
            onClick: handleRunMorningBriefing,
          },
          state.isBriefingBusy ? 'Préparation…' : 'Briefing IA'
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'mini-btn',
            disabled: state.isEveningBusy,
            onClick: handleEveningClosure,
          },
          state.isEveningBusy ? 'Bilan…' : 'Clôture du soir'
        )
      )
    ),
    state.pendingBriefing
      ? renderBriefingPreview(state.pendingBriefing)
      : encours.top3.length > 0
        ? el('ul', { className: 'task-list' }, ...encours.top3.map((t) => renderCompactTaskRow(t, 'taches/encours.md')))
        : el(
            'div',
            { className: 'stack-form' },
            el('p', { className: 'muted' }, 'Aucune priorité sélectionnée pour aujourd’hui.'),
            el(
              'div',
              { className: 'row-actions' },
              el('button', { type: 'button', className: 'ghost-btn', onClick: () => switchView('taches') }, 'Choisir mes priorités')
            )
          )
  );

  const todayScheduleCard = el(
    'section',
    { className: 'panel-card' },
    el(
      'div',
      { className: 'card-head' },
      el('h2', { className: 'card-title' }, 'Emploi du temps du jour'),
      el(
        'button',
        { type: 'button', className: 'mini-btn', onClick: () => switchView('planning') },
        savedUrl ? 'Voir la semaine' : 'Lier mon planning'
      )
    ),
    todayEvents.length > 0 ? renderSynapsesLegend(todayEvents) : null,
    todayEvents.length > 0
      ? el('div', { className: 'stack-form' }, ...todayEvents.map((ev) => renderScheduleSlot(ev)))
      : el(
          'div',
          { className: 'stack-form' },
          el(
            'p',
            { className: 'muted' },
            savedUrl ? 'Aucun cours prévu aujourd’hui.' : 'Colle le lien de ton emploi du temps Télécom Paris ou Apple pour afficher toute ta journée ici.'
          ),
          !savedUrl
            ? el(
                'div',
                { className: 'row-actions' },
                el(
                  'button',
                  { type: 'button', className: 'ghost-btn', onClick: () => switchView('planning') },
                  'Ajouter le lien de mon emploi du temps'
                )
              )
            : null
        )
  );

  stage.append(hero, captureForm, el('div', { className: 'home-split-grid' }, prioritiesCard, todayScheduleCard));
}

function renderBriefingPreview(b) {
  return el(
    'div',
    { className: 'stack-form' },
    el('p', { className: 'muted' }, b.capDuJour),
    el(
      'ul',
      { className: 'task-list' },
      ...(b.top3 || []).map((item, i) =>
        el(
          'li',
          { className: 'task-row' },
          el('span', { className: 'task-title' }, `${i + 1}. ${item.titre}`),
          el('span', { className: 'tag is-arc' }, item.creneauSuggere)
        )
      )
    ),
    el(
      'div',
      { className: 'row-actions' },
      el('button', { type: 'button', className: 'primary-btn', onClick: () => applyBriefingToWorkspace(b) }, 'Valider ce plan'),
      el(
        'button',
        {
          type: 'button',
          className: 'ghost-btn',
          onClick: () => {
            state.pendingBriefing = null;
            renderCurrentView();
          },
        },
        'Fermer'
      )
    )
  );
}

/* ==========================================================================
   VUE 2 : EMPLOI DU TEMPS (LIEN .ICS / WEBCAL + SEMAINE)
   ========================================================================== */

function renderPlanningView(stage) {
  const scheduleMd = store.getFile('notes/emploi-du-temps.md');
  const savedUrl = getSavedScheduleUrl(scheduleMd);
  const customItems = parseCustomScheduleMarkdown(scheduleMd);

  const urlInput = el('input', {
    type: 'url',
    value: savedUrl,
    placeholder: 'Colle ici le lien de ton emploi du temps (https://... ou webcal://...)',
  });
  urlInput.value = savedUrl;

  const fileInput = el('input', {
    type: 'file',
    accept: '.ics,text/calendar',
    style: 'display:none',
    onChange: async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const events = parseICSText(text);
        saveCachedICSEvents(events);
        showToast(`${events.length} cours importés depuis le fichier .ics`);
        await syncDetectedExamsToPartiels(events);
        renderCurrentView();
      } catch (err) {
        showToast(err.message);
      }
    },
  });

  const linkCard = el(
    'form',
    {
      className: 'panel-card is-highlight',
      onSubmit: async (e) => {
        e.preventDefault();
        const url = urlInput.value.trim();
        if (!url) return;
        state.isScheduleBusy = true;
        renderCurrentView();
        try {
          const events = await fetchAndCacheScheduleFromUrl(url);
          await store.writeFile(
            'notes/emploi-du-temps.md',
            writeScheduleMarkdown(url, customItems),
            'Enregistrement du lien emploi du temps'
          );
          showToast(`Emploi du temps synchronisé (${events.length} événements)`);
          await syncDetectedExamsToPartiels(events);
        } catch (err) {
          await store.writeFile(
            'notes/emploi-du-temps.md',
            writeScheduleMarkdown(url, customItems),
            'Enregistrement du lien emploi du temps'
          );
          showToast(`Lien enregistré. Si le serveur bloque l’accès direct, utilise « Importer un .ics » (${err.message})`);
        } finally {
          state.isScheduleBusy = false;
          renderCurrentView();
        }
      },
    },
    el(
      'div',
      { className: 'card-head' },
      el('h1', { className: 'page-title' }, 'Emploi du temps'),
      renderSynapsesLegend(getAllScheduleEvents())
    ),
    el(
      'p',
      { className: 'muted' },
      'Colle le lien d’abonnement iCal (.ics ou webcal://) de Télécom Paris ou de ton Calendrier Apple.'
    ),
    urlInput,
    el(
      'div',
      { className: 'row-actions' },
      el(
        'button',
        { type: 'submit', className: 'primary-btn', disabled: state.isScheduleBusy },
        state.isScheduleBusy ? 'Synchronisation…' : 'Synchroniser mon lien'
      ),
      el(
        'button',
        { type: 'button', className: 'ghost-btn', onClick: () => fileInput.click() },
        'Importer un fichier .ics'
      ),
      fileInput
    )
  );

  const allEvents = getAllScheduleEvents();
  const today = todayISO();

  const viewToggle = el(
    'div',
    { className: 'subtab-bar', role: 'tablist', 'aria-label': 'Mode d’affichage' },
    el(
      'button',
      {
        type: 'button',
        className: `pill-btn ${state.scheduleViewMode === 'semaine' ? 'is-accent' : ''}`,
        onClick: () => {
          state.scheduleViewMode = 'semaine';
          renderCurrentView();
        },
      },
      'Semaine'
    ),
    el(
      'button',
      {
        type: 'button',
        className: `pill-btn ${state.scheduleViewMode === 'mois' ? 'is-accent' : ''}`,
        onClick: () => {
          state.scheduleViewMode = 'mois';
          renderCurrentView();
        },
      },
      'Mois entier'
    )
  );

  let calendarContent = null;
  let navBar = null;

  if (state.scheduleViewMode === 'semaine') {
    const refDate = new Date();
    refDate.setDate(refDate.getDate() + state.weekOffset * 7);
    const monday = getMondayOfWeek(refDate);
    const sundayISO = addDaysISO(monday, 6);
    const mondayISO = addDaysISO(monday, 0);

    navBar = el(
      'div',
      { className: 'card-head' },
      el(
        'div',
        { className: 'row-actions' },
        viewToggle,
        el(
          'button',
          {
            type: 'button',
            className: 'ghost-btn',
            onClick: () => {
              state.weekOffset -= 1;
              renderCurrentView();
            },
          },
          '← Précédente'
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'ghost-btn',
            onClick: () => {
              state.weekOffset = 0;
              renderCurrentView();
            },
          },
          'Aujourd’hui'
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'ghost-btn',
            onClick: () => {
              state.weekOffset += 1;
              renderCurrentView();
            },
          },
          'Suivante →'
        )
      ),
      el('span', { className: 'muted' }, `Semaine du ${mondayISO} au ${sundayISO}`)
    );

    // Détermine si le samedi / dimanche ont des cours ou si aujourd'hui tombe le week-end
    const satISO = addDaysISO(monday, 5);
    const sunISO = addDaysISO(monday, 6);
    const hasSat = satISO === today || allEvents.some((ev) => ev.date === satISO);
    const hasSun = sunISO === today || allEvents.some((ev) => ev.date === sunISO);
    const dayIndices = [0, 1, 2, 3, 4];
    if (hasSat) dayIndices.push(5);
    if (hasSun) dayIndices.push(6);

    const weekCols = el('div', { className: 'week-columns', style: `--week-cols:${dayIndices.length}` });

    for (const i of dayIndices) {
      const dayDateObj = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
      const iso = addDaysISO(monday, i);
      const dayEvents = allEvents.filter((ev) => ev.date === iso);
      const shortDay = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }).format(dayDateObj);

      weekCols.append(
        el(
          'section',
          { className: `week-col-card ${iso === today ? 'is-today' : ''}` },
          el(
            'div',
            { className: 'week-col-head' },
            el('span', {}, shortDay),
            iso === today ? el('span', { className: 'tag is-arc' }, 'Auj.') : null
          ),
          dayEvents.length > 0
            ? el('div', { className: 'stack-form' }, ...dayEvents.map((ev) => renderScheduleSlot(ev)))
            : el('p', { className: 'muted', style: 'font-size:0.8rem' }, 'Libre')
        )
      );
    }

    calendarContent = weekCols;
  } else {
    const now = new Date();
    const targetMonthDate = new Date(now.getFullYear(), now.getMonth() + state.monthOffset, 1);
    const year = targetMonthDate.getFullYear();
    const monthIndex = targetMonthDate.getMonth();
    const monthLabel = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' }).format(targetMonthDate);

    navBar = el(
      'div',
      { className: 'card-head' },
      el(
        'div',
        { className: 'row-actions' },
        viewToggle,
        el(
          'button',
          {
            type: 'button',
            className: 'ghost-btn',
            onClick: () => {
              state.monthOffset -= 1;
              renderCurrentView();
            },
          },
          '← Mois précédent'
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'ghost-btn',
            onClick: () => {
              state.monthOffset = 0;
              renderCurrentView();
            },
          },
          'Ce mois-ci'
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'ghost-btn',
            onClick: () => {
              state.monthOffset += 1;
              renderCurrentView();
            },
          },
          'Mois suivant →'
        )
      ),
      el('strong', { style: 'text-transform:capitalize' }, monthLabel)
    );

    const weekdaysHeader = el(
      'div',
      { className: 'month-weekdays' },
      ...['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'].map((d) => el('div', {}, d))
    );

    const cells = getMonthGridDays(year, monthIndex).map((day) => {
      const dayEvents = allEvents.filter((ev) => ev.date === day.iso);
      return el(
        'button',
        {
          type: 'button',
          className: `month-cell ${day.inMonth ? '' : 'is-outside'} ${day.iso === today ? 'is-today' : ''}`,
          onClick: () => {
            const fullDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(day.dateObj);
            openResultModal(
              fullDate,
              dayEvents.length > 0
                ? el('div', { className: 'stack-form' }, ...dayEvents.map((ev) => renderScheduleSlot(ev)))
                : el('p', { className: 'muted' }, 'Aucun cours ou événement prévu ce jour-là.')
            );
          },
        },
        el('span', { className: 'month-day-num' }, String(day.dayNumber)),
        ...dayEvents.slice(0, 3).map((ev) => {
          const st = getEventVisualStyle(ev);
          return el(
            'div',
            {
              className: `month-pill ${st.isExam ? 'is-exam' : ''}`,
              style: `--subject-color:${st.color};--subject-bg:${st.bg}`,
            },
            `${ev.startTime} ${ev.title}`
          );
        }),
        dayEvents.length > 3 ? el('span', { className: 'muted', style: 'font-size:0.7rem' }, `+${dayEvents.length - 3} autre(s)`) : null
      );
    });

    calendarContent = el('div', { className: 'stack-form' }, weekdaysHeader, el('div', { className: 'month-grid' }, ...cells));
  }

  // Extraction d'un mail de scolarité Zimbra (#15)
  const zimbraInput = el('textarea', {
    rows: 4,
    placeholder: 'Colle ici un e-mail reçu sur Zimbra (changement d’amphi, rendu de TP, date d’examen)…',
  });

  const zimbraDetails = el(
    'details',
    { className: 'panel-card', open: Boolean(state.pendingZimbra) },
    el('summary', { style: 'cursor:pointer;font-weight:600' }, 'Extraire un mail de scolarité (Zimbra)'),
    el(
      'div',
      { className: 'stack-form', style: 'margin-top:0.85rem' },
      zimbraInput,
      el(
        'div',
        { className: 'row-actions' },
        el(
          'button',
          {
            type: 'button',
            className: 'primary-btn',
            disabled: state.isZimbraBusy,
            onClick: async () => {
              const raw = zimbraInput.value.trim();
              if (!raw) return;
              if (!store.isGeminiConfigured()) {
                document.getElementById('btn-open-settings').click();
                return;
              }
              state.isZimbraBusy = true;
              setJarvisThinking(true);
              renderCurrentView();
              try {
                state.pendingZimbra = await extractZimbraMail(raw);
              } catch (err) {
                showToast(`Erreur extraction Zimbra : ${err.message}`);
              } finally {
                state.isZimbraBusy = false;
                setJarvisThinking(false);
                renderCurrentView();
              }
            },
          },
          state.isZimbraBusy ? 'Extraction en cours…' : 'Extraire dates, salles et rendus'
        )
      ),
      state.pendingZimbra ? renderZimbraPreview(state.pendingZimbra, savedUrl, customItems) : null
    )
  );

  // Petit formulaire discret pour ajouter un créneau manuel
  const cTitle = el('input', { type: 'text', placeholder: 'Intitulé (ex. Révision Probabilités, Entretien)…', required: true });
  const cDate = el('input', { type: 'date', value: today, required: true });
  const cStart = el('input', { type: 'time', value: '14:00', required: true });
  const cEnd = el('input', { type: 'time', value: '16:00' });
  const cRoom = el('input', { type: 'text', placeholder: 'Salle ou lieu (facultatif)' });

  const addSlotDetails = el(
    'details',
    { className: 'panel-card' },
    el('summary', { style: 'cursor:pointer;font-weight:600' }, '+ Ajouter un créneau manuellement'),
    el(
      'form',
      {
        className: 'stack-form',
        style: 'margin-top:0.85rem',
        onSubmit: async (e) => {
          e.preventDefault();
          customItems.push({
            title: cTitle.value.trim(),
            date: cDate.value,
            startTime: cStart.value,
            endTime: cEnd.value,
            location: cRoom.value.trim(),
          });
          await store.writeFile(
            'notes/emploi-du-temps.md',
            writeScheduleMarkdown(savedUrl, customItems),
            `Créneau ajouté : ${cTitle.value.trim()}`
          );
          showToast('Créneau ajouté à ton emploi du temps');
        },
      },
      el('div', { className: 'grid-2' }, cTitle, cRoom),
      el('div', { className: 'grid-3' }, cDate, cStart, cEnd),
      el('div', { className: 'row-actions' }, el('button', { type: 'submit', className: 'primary-btn' }, 'Enregistrer le créneau'))
    )
  );

  stage.append(linkCard, navBar, calendarContent, zimbraDetails, addSlotDetails);
}

function renderZimbraPreview(z, savedUrl, customItems) {
  return el(
    'div',
    { className: 'stack-form' },
    el('p', {}, el('strong', {}, 'Résumé : '), z.resume),
    (z.changementsCours || []).map((c) =>
      el(
        'div',
        { className: 'task-row' },
        el(
          'div',
          { className: 'task-body' },
          el('span', { className: 'task-title' }, c.titre),
          el('span', { className: 'task-meta' }, `${c.date} · ${c.debut}${c.fin ? `–${c.fin}` : ''}${c.salle ? ` · ${c.salle}` : ''}`)
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'mini-btn',
            onClick: () =>
              openICSConfirmation({
                title: c.titre,
                date: c.date,
                startTime: c.debut || '09:00',
                location: c.salle || 'Télécom Paris',
              }),
          },
          'Calendrier'
        )
      )
    ),
    el(
      'div',
      { className: 'row-actions' },
      el(
        'button',
        {
          type: 'button',
          className: 'primary-btn',
          onClick: async () => {
            const updates = {};
            if ((z.taches || []).length > 0) {
              let inboxMd = store.getFile('taches/inbox.md');
              for (const t of z.taches) {
                inboxMd = appendTaskToInbox(inboxMd, {
                  title: t.titre,
                  due: t.echeance || '',
                  context: t.contexte || 'Zimbra Télécom Paris',
                });
              }
              updates['taches/inbox.md'] = inboxMd;
            }
            if ((z.changementsCours || []).length > 0) {
              const merged = [...customItems];
              for (const c of z.changementsCours) {
                merged.push({
                  title: c.titre,
                  date: c.date,
                  startTime: c.debut || '09:00',
                  endTime: c.fin || '',
                  location: c.salle || '',
                });
              }
              updates['notes/emploi-du-temps.md'] = writeScheduleMarkdown(savedUrl, merged);
            }
            if ((z.partiels || []).length > 0) {
              const exams = parsePartiels(store.getFile('notes/partiels.md'));
              for (const p of z.partiels) {
                exams.push({
                  matiere: p.matiere,
                  date: p.date,
                  heure: p.heure || '09:00',
                  salle: p.salle || '',
                  cours: false,
                  td: false,
                  annales: false,
                  notes: p.notes || '',
                });
              }
              updates['notes/partiels.md'] = writePartielsItems(exams);
            }
            state.pendingZimbra = null;
            if (Object.keys(updates).length > 0) {
              await store.writeMultipleFiles(updates, 'Extraction mail Zimbra');
              showToast('Éléments Zimbra enregistrés dans ton assistant');
            } else {
              renderCurrentView();
            }
          },
        },
        'Tout enregistrer dans mon assistant'
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'ghost-btn',
          onClick: () => {
            state.pendingZimbra = null;
            renderCurrentView();
          },
        },
        'Fermer'
      )
    )
  );
}

/* ==========================================================================
   VUE 3 : TÂCHES & ARCHIVE
   ========================================================================== */

function renderCompactTaskRow(task, sourcePath, showTriage = false) {
  const countdown = task.due ? formatCountdown(task.due) : '';

  return el(
    'li',
    { className: 'task-row' },
    el(
      'label',
      { className: 'task-check-label' },
      el('input', {
        type: 'checkbox',
        checked: false,
        onChange: async () => {
          const { updatedSource, updatedArchive } = completeAndArchiveTask(
            store.getFile(sourcePath),
            store.getFile('taches/archive.md'),
            task.lineIndex,
            todayISO()
          );
          await store.writeMultipleFiles(
            { [sourcePath]: updatedSource, 'taches/archive.md': updatedArchive },
            `Tâche terminée : ${task.title}`
          );
          showToast('Tâche terminée et archivée');
        },
      }),
      el(
        'div',
        { className: 'task-body' },
        el('span', { className: 'task-title' }, task.title),
        task.due || task.context
          ? el(
              'div',
              { className: 'task-meta' },
              task.due ? el('span', { className: 'tag is-due' }, `${task.due} (${countdown})`) : null,
              task.context ? el('span', {}, task.context) : null
            )
          : null
      )
    ),
    el(
      'div',
      { className: 'row-actions' },
      showTriage || task.section !== 'top3'
        ? el(
            'button',
            {
              type: 'button',
              className: 'mini-btn',
              onClick: async () => {
                const sameFile = sourcePath === 'taches/encours.md';
                const { updatedSource, updatedEncours } = moveTaskLineToEncoursSection(
                  store.getFile(sourcePath),
                  store.getFile('taches/encours.md'),
                  task.lineIndex,
                  'top3',
                  sameFile
                );
                const files = sameFile
                  ? { 'taches/encours.md': updatedEncours }
                  : { [sourcePath]: updatedSource, 'taches/encours.md': updatedEncours };
                await store.writeMultipleFiles(files, `Priorité du jour : ${task.title}`);
                showToast('Placée dans les priorités du jour');
              },
            },
            'Priorité'
          )
        : null,
      el(
        'button',
        {
          type: 'button',
          className: 'mini-btn',
          onClick: () =>
            openICSConfirmation({
              title: task.title,
              date: task.due || todayISO(),
              description: task.context || '',
            }),
        },
        'Calendrier'
      )
    )
  );
}

function renderTachesView(stage) {
  const encours = parseEncours(store.getFile('taches/encours.md'));
  const inbox = parseInbox(store.getFile('taches/inbox.md'));
  const archive = parseArchive(store.getFile('taches/archive.md'));

  const titleInput = el('input', { type: 'text', placeholder: 'Nouvelle tâche…', required: true });
  const dueInput = el('input', { type: 'date' });
  const targetSelect = el(
    'select',
    {},
    ...ENCOURS_SECTIONS.map((s) => el('option', { value: s.key }, s.shortLabel)),
    el('option', { value: 'inbox' }, 'À trier')
  );

  stage.append(
    el(
      'form',
      {
        className: 'panel-card',
        onSubmit: async (e) => {
          e.preventDefault();
          const title = titleInput.value.trim();
          if (!title) return;
          if (targetSelect.value === 'inbox') {
            await store.writeFile(
              'taches/inbox.md',
              appendTaskToInbox(store.getFile('taches/inbox.md'), { title, due: dueInput.value }),
              `Ajout : ${title}`
            );
          } else {
            await store.writeFile(
              'taches/encours.md',
              insertTaskIntoEncours(store.getFile('taches/encours.md'), targetSelect.value, { title, due: dueInput.value }),
              `Ajout : ${title}`
            );
          }
          titleInput.value = '';
          showToast('Tâche ajoutée');
        },
      },
      el('h1', { className: 'page-title' }, 'Tâches'),
      el(
        'div',
        { className: 'grid-3' },
        titleInput,
        dueInput,
        targetSelect
      ),
      el('div', { className: 'row-actions' }, el('button', { type: 'submit', className: 'primary-btn' }, 'Ajouter'))
    )
  );

  if (inbox.length > 0) {
    stage.append(
      el(
        'section',
        { className: 'panel-card is-highlight' },
        el('h2', { className: 'card-title' }, `À trier (${inbox.length})`),
        el('ul', { className: 'task-list' }, ...inbox.map((t) => renderCompactTaskRow(t, 'taches/inbox.md', true)))
      )
    );
  }

  for (const sec of ENCOURS_SECTIONS) {
    const items = encours[sec.key] || [];
    if (items.length === 0 && sec.key === 'attente') continue;
    stage.append(
      el(
        'section',
        { className: 'panel-card' },
        el('h2', { className: 'card-title' }, `${sec.shortLabel} (${items.length})`),
        items.length
          ? el('ul', { className: 'task-list' }, ...items.map((t) => renderCompactTaskRow(t, 'taches/encours.md')))
          : el('p', { className: 'muted' }, 'Aucune tâche dans cette liste.')
      )
    );
  }

  if (archive.length > 0) {
    stage.append(
      el(
        'details',
        { className: 'panel-card' },
        el('summary', { style: 'cursor:pointer;font-weight:600' }, `Archive des tâches terminées (${archive.length})`),
        el(
          'ul',
          { className: 'task-list', style: 'margin-top:0.75rem' },
          ...archive.slice(0, 20).map((a) =>
            el('li', { className: 'task-row' }, el('span', { className: 'muted' }, `✓ ${a.title}`))
          )
        )
      )
    );
  }
}

/* ==========================================================================
   VUE 4 : ALTERNANCE (VEILLE AGENT MATINAL + SUIVI PERSONNEL)
   ========================================================================== */

function isOfferTracked(offer, allItems) {
  const ent = String(offer.entreprise || '').trim().toLowerCase();
  const title = String(offer.intitule || '').trim().toLowerCase();
  if (!ent) return false;
  return allItems.some((it) => {
    const itEnt = String(it.entreprise || '').trim().toLowerCase();
    const itPoste = String(it.poste || '').trim().toLowerCase();
    const itContact = String(it.contact || '').trim();
    if (offer.lien && itContact && itContact === offer.lien) return true;
    return itEnt === ent && (!title || !itPoste || itPoste.includes(title.slice(0, 18)) || title.includes(itPoste.slice(0, 18)));
  });
}

async function addOfferToPersonalTracking(offer, allItems) {
  if (isOfferTracked(offer, allItems)) {
    showToast(`${offer.entreprise} est déjà dans ton suivi`);
    return;
  }
  const relanceDate = addDaysISO(new Date(), 7);
  const next = [
    {
      statut: 'À postuler',
      entreprise: offer.entreprise || 'Entreprise',
      poste: offer.intitule || 'Alternance',
      date: todayISO(),
      relance: relanceDate,
      contact: offer.lien || '',
      notes: `[Cat. ${offer.categorie} · ${offer.score}/100] ${offer.action_recommandee || offer.pourquoi_ce_score || ''}`.trim(),
    },
    ...allItems,
  ];
  await store.writeFile(
    'notes/alternance.md',
    writeAlternanceItems(store.getFile('notes/alternance.md'), next),
    `Ajout depuis veille agent : ${offer.entreprise}`
  );
  showToast(`${offer.entreprise} ajoutée à ton suivi (relance le ${relanceDate})`);
}

function buildCategorySwitcher(offer, afterChange = null) {
  return el(
    'div',
    { className: 'cat-switcher', role: 'group', 'aria-label': `Catégorie de ${offer.entreprise}` },
    el('span', { className: 'cat-switcher-label' }, 'Catégorie'),
    ...['A', 'B', 'C'].map((cat) =>
      el(
        'button',
        {
          type: 'button',
          className: `cat-btn ${offer.categorie === cat ? `is-active-${cat.toLowerCase()}` : ''}`,
          title: `Classer en Catégorie ${cat}`,
          onClick: async () => {
            if (offer.categorie === cat) return;
            state.veilleData = await setOfferCategoryOverride(offer.id, cat, state.veilleData);
            showToast(`${offer.entreprise} déplacée en Catégorie ${cat}`);
            if (afterChange) afterChange(cat);
            renderCurrentView();
          },
        },
        cat
      )
    )
  );
}

function openOfferDetailsModal(offer, allItems, tracked) {
  const catClass = offer.categorie === 'A' ? 'is-cat-a' : offer.categorie === 'B' ? 'is-cat-b' : 'is-cat-c';
  const makeSection = (title, text) => {
    const clean = cleanTextSnippet(text);
    if (!clean) return null;
    return el('div', { className: 'detail-section' }, el('h3', {}, title), el('p', { style: 'margin:0;white-space:pre-line' }, clean));
  };

  const cvSection = offer.tailoredCv
    ? el(
        'div',
        { className: 'detail-section' },
        el('h3', {}, `CV LaTeX adapté prêt (${offer.tailoredCv.folder})`),
        offer.tailoredCv.notes
          ? el('div', { className: 'draft-box', style: 'max-height:220px;overflow:auto' }, offer.tailoredCv.notes)
          : null,
        el(
          'div',
          { className: 'row-actions' },
          el(
            'a',
            {
              href: offer.tailoredCv.githubUrl,
              target: '_blank',
              rel: 'noopener noreferrer',
              className: 'mini-btn',
              style: 'text-decoration:none',
            },
            'Ouvrir le dossier CV sur GitHub ↗'
          )
        )
      )
    : null;

  openResultModal(
    `${offer.entreprise} — ${offer.intitule}`,
    el(
      'div',
      { className: 'card-head' },
      el(
        'div',
        { className: 'row-actions' },
        el('span', { className: `score-pill ${catClass}` }, `${offer.score}/100 · Catégorie ${offer.categorie}`),
        offer.lieu ? el('span', { className: 'tag' }, offer.lieu) : null,
        offer.duree ? el('span', { className: 'tag' }, offer.duree) : null,
        offer.rythme ? el('span', { className: 'tag' }, offer.rythme) : null,
        offer.source ? el('span', { className: 'tag' }, offer.source) : null
      ),
      buildCategorySwitcher(offer, () => {
        document.getElementById('result-dialog')?.close();
      })
    ),
    makeSection('Pourquoi ce score', offer.pourquoi_ce_score),
    makeSection('Action recommandée', offer.action_recommandee),
    makeSection('Points forts', offer.points_forts),
    makeSection('Points de vigilance & à vérifier', [offer.points_de_vigilance, offer.points_a_verifier].filter(Boolean).join('\n')),
    makeSection('Compétences requises', offer.competences_requises),
    makeSection('Compétences à renforcer', offer.competences_manquantes_probables),
    makeSection('Mots-clés CV', offer.mots_cles_cv),
    makeSection('Contact réseau', offer.contact_reseau),
    makeSection('Extrait des missions', offer.missions),
    cvSection,
    el(
      'div',
      { className: 'dialog-actions' },
      offer.lien && /^https?:\/\//i.test(offer.lien)
        ? el(
            'a',
            {
              href: offer.lien,
              target: '_blank',
              rel: 'noopener noreferrer',
              className: 'ghost-btn',
              style: 'text-decoration:none',
            },
            'Ouvrir l’annonce ↗'
          )
        : null,
      el(
        'button',
        {
          type: 'button',
          className: 'primary-btn',
          disabled: tracked,
          onClick: async () => {
            await addOfferToPersonalTracking(offer, allItems);
            document.getElementById('result-dialog')?.close();
          },
        },
        tracked ? 'Déjà dans mon suivi ✓' : '+ Ajouter à mon suivi'
      )
    )
  );
}

function renderOfferCard(offer, allItems) {
  const tracked = isOfferTracked(offer, allItems);
  const catClass = offer.categorie === 'A' ? 'is-cat-a' : offer.categorie === 'B' ? 'is-cat-b' : 'is-cat-c';
  const summaryParts = [];
  if (offer.action_recommandee) summaryParts.push(el('strong', {}, `${offer.action_recommandee} : `));
  summaryParts.push(offer.points_forts || offer.pourquoi_ce_score || 'Offre détectée selon ton profil IASD.');

  const facts = [offer.equipe_metier, offer.duree ? `Durée : ${offer.duree}` : '', offer.rythme ? `Rythme : ${offer.rythme}` : '', offer.source, offer.date_publication]
    .filter(Boolean)
    .join('  ·  ');

  return el(
    'article',
    { className: `offer-card ${catClass}` },
    el(
      'div',
      { className: 'offer-head' },
      el(
        'div',
        {},
        el('h2', { className: 'offer-title' }, offer.intitule || 'Offre sans intitulé'),
        el('div', { className: 'offer-company' }, [offer.entreprise, offer.lieu].filter(Boolean).join(' · '))
      ),
      el('span', { className: `score-pill ${catClass}` }, `${offer.score}/100`)
    ),
    el(
      'div',
      { className: 'offer-facts' },
      el('span', {}, facts),
      offer.tailoredCv ? el('span', { className: 'tag is-ok' }, 'CV LaTeX prêt') : null,
      offer.manualOverride ? el('span', { className: 'tag is-arc' }, 'Reclassée') : null,
      tracked ? el('span', { className: 'tag is-arc' }, 'Dans mon suivi ✓') : null
    ),
    el('div', { className: 'offer-summary' }, ...summaryParts),
    el(
      'div',
      { className: 'offer-actions-bar' },
      buildCategorySwitcher(offer),
      el(
        'div',
        { className: 'row-actions' },
        el(
          'button',
          {
            type: 'button',
            className: 'ghost-btn',
            onClick: () => openOfferDetailsModal(offer, allItems, tracked),
          },
          'Fiche complète'
        ),
        offer.lien && /^https?:\/\//i.test(offer.lien)
          ? el(
              'a',
              {
                href: offer.lien,
                target: '_blank',
                rel: 'noopener noreferrer',
                className: 'ghost-btn',
                style: 'text-decoration:none',
              },
              'Annonce ↗'
            )
          : null,
        el(
          'button',
          {
            type: 'button',
            className: 'primary-btn',
            disabled: tracked,
            onClick: () => addOfferToPersonalTracking(offer, allItems),
          },
          tracked ? 'Suivie ✓' : '+ Suivre'
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'mini-btn',
            onClick: () => {
              toggleDismissOffer(offer.id);
              showToast(state.showDismissedVeille ? 'Offre restaurée' : 'Offre masquée');
              renderCurrentView();
            },
          },
          state.showDismissedVeille ? 'Restaurer' : 'Masquer'
        )
      )
    )
  );
}

function renderVeilleDuMatin(stage, allItems) {
  const veille = state.veilleData || { counts: { A: 0, B: 0, C: 0, total: 0 }, offers: [], sheetUrl: AGENT_SHEET_URL, repoUrl: AGENT_REPO_URL };
  const dismissedSet = new Set(getDismissedOfferIds());
  const allOffers = veille.offers || [];

  const updatedLabel = veille.updatedAt
    ? new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(veille.updatedAt))
    : 'Non synchronisé';

  const searchInput = el('input', {
    type: 'search',
    value: state.veilleQuery,
    placeholder: 'Rechercher une entreprise, un poste, Python, QIS…',
    'aria-label': 'Filtrer les offres détectées',
    onInput: (e) => {
      state.veilleQuery = e.target.value;
      renderCurrentView();
      const inputEl = document.querySelector('input[type="search"]');
      if (inputEl) {
        inputEl.focus();
        inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
      }
    },
  });

  const controlCard = el(
    'section',
    { className: 'veille-control-card' },
    el(
      'div',
      { className: 'card-head' },
      el(
        'div',
        {},
        el('div', { className: 'card-title' }, 'Veille quotidienne — Agent IASD'),
        el(
          'p',
          { className: 'muted' },
          `Synchronisé : ${updatedLabel} · Cat. A (${veille.counts.A}) · Cat. B (${veille.counts.B}) · Cat. C (${veille.counts.C})`
        )
      ),
      el(
        'div',
        { className: 'row-actions' },
        el(
          'button',
          {
            type: 'button',
            className: 'primary-btn',
            disabled: state.isVeilleBusy,
            onClick: async () => {
              state.isVeilleBusy = true;
              renderCurrentView();
              try {
                state.veilleData = await loadAgentVeille({ forceRefresh: true });
                showToast(`Veille actualisée (${state.veilleData.counts.total} offres)`);
              } catch (err) {
                showToast(`Erreur actualisation : ${err.message}`);
              } finally {
                state.isVeilleBusy = false;
                renderCurrentView();
              }
            },
          },
          state.isVeilleBusy ? 'Synchronisation…' : 'Actualiser'
        ),
        ...(veille.sheetUrl
          ? [
              el(
                'a',
                {
                  href: veille.sheetUrl,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  className: 'ghost-btn',
                  style: 'text-decoration:none',
                },
                'Google Sheet ↗'
              ),
            ]
          : []),
        ...(veille.repoUrl
          ? [
              el(
                'a',
                {
                  href: veille.repoUrl,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  className: 'ghost-btn',
                  style: 'text-decoration:none',
                },
                'Agent GitHub ↗'
              ),
            ]
          : [])
      )
    ),
    el(
      'div',
      { className: 'toolbar' },
      ...[
        { key: 'Toutes', label: `Toutes (${allOffers.filter((o) => !dismissedSet.has(o.id) && o.categorie !== 'Exclue').length})` },
        { key: 'A', label: `Catégorie A (${veille.counts.A})` },
        { key: 'B', label: `Catégorie B (${veille.counts.B})` },
        { key: 'C', label: `Catégorie C (${veille.counts.C})` },
      ].map((cat) =>
        el(
          'button',
          {
            type: 'button',
            className: `pill-btn ${!state.showDismissedVeille && state.veilleCategory === cat.key ? 'is-accent' : ''}`,
            onClick: () => {
              state.showDismissedVeille = false;
              state.veilleCategory = cat.key;
              renderCurrentView();
            },
          },
          cat.label
        )
      ),
      dismissedSet.size > 0
        ? el(
            'button',
            {
              type: 'button',
              className: `pill-btn ${state.showDismissedVeille ? 'is-accent' : ''}`,
              onClick: () => {
                state.showDismissedVeille = !state.showDismissedVeille;
                renderCurrentView();
              },
            },
            `Masquées (${dismissedSet.size})`
          )
        : null
    ),
    searchInput
  );

  stage.append(controlCard);

  const q = state.veilleQuery.trim().toLowerCase();
  const filteredOffers = allOffers.filter((o) => {
    const isDismissed = dismissedSet.has(o.id);
    if (state.showDismissedVeille) {
      if (!isDismissed) return false;
    } else {
      if (isDismissed) return false;
      if (state.veilleCategory === 'Toutes') {
        if (o.categorie === 'Exclue') return false;
      } else if (o.categorie !== state.veilleCategory) {
        return false;
      }
    }
    if (!q) return true;
    const haystack = [o.entreprise, o.intitule, o.equipe_metier, o.lieu, o.competences_requises, o.points_forts]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });

  if (filteredOffers.length === 0) {
    stage.append(
      el(
        'section',
        { className: 'veille-control-card' },
        el(
          'p',
          { className: 'muted' },
          allOffers.length === 0
            ? 'Aucune offre chargée pour le moment. Clique sur « Actualiser » pour récupérer les résultats de l’agent.'
            : 'Aucune offre ne correspond à ce filtre.'
        )
      )
    );
    return;
  }

  if (state.veilleCategory === 'Toutes' && !state.showDismissedVeille) {
    const groups = [
      { key: 'A', title: 'Catégorie A — Prioritaires' },
      { key: 'B', title: 'Catégorie B — Bonnes pistes' },
      { key: 'C', title: 'Catégorie C — Secondaires' },
    ];
    for (const grp of groups) {
      const items = filteredOffers.filter((o) => o.categorie === grp.key);
      if (!items.length) continue;
      stage.append(
        el(
          'div',
          { className: 'veille-group-head' },
          el('h2', { className: 'veille-group-title' }, grp.title),
          el('span', { className: `score-pill is-cat-${grp.key.toLowerCase()}` }, `${items.length} offre${items.length > 1 ? 's' : ''}`)
        ),
        el('div', { className: 'stack-form' }, ...items.map((o) => renderOfferCard(o, allItems)))
      );
    }
  } else {
    stage.append(el('div', { className: 'stack-form' }, ...filteredOffers.map((o) => renderOfferCard(o, allItems))));
  }
}

function renderConsignesAgent(stage) {
  const md = store.getFile('notes/consignes-agent-alternance.md');
  const parsed = parseConsignesMarkdown(md);

  const newInstructionInput = el('textarea', {
    rows: 3,
    placeholder:
      'Écris une nouvelle directive pour ton agent (ex. « Concentre-toi sur les desks QIS et Commando Front Office à La Défense, et baisse le score des offres purement back-end Java »)…',
  });
  const boostInput = el('input', {
    type: 'text',
    value: parsed.boostKeywords.join(', '),
    placeholder: 'Ex. QIS, Autocall, Structuration, Commando Quant, Python VBA…',
  });
  boostInput.value = parsed.boostKeywords.join(', ');

  const excludeInput = el('input', {
    type: 'text',
    value: parsed.excludeKeywords.join(', '),
    placeholder: 'Ex. Logistique, B2B Operations, Support IT N1, Java Spring…',
  });
  excludeInput.value = parsed.excludeKeywords.join(', ');

  const companiesInput = el('input', {
    type: 'text',
    value: parsed.extraCompanies.join(', '),
    placeholder: 'Ex. Equitim, Hilbert, Marex, Kepler Cheuvreux, Quantilia…',
  });
  companiesInput.value = parsed.extraCompanies.join(', ');

  const splitComma = (val) =>
    String(val || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  const buildUpdatedContent = () => {
    const nextInstructions = [...parsed.instructions];
    const nextHistory = [...parsed.history];
    const added = newInstructionInput.value.trim();
    if (added) {
      nextInstructions.unshift(added);
      nextHistory.unshift(`[${todayISO()}] ${added}`);
    }
    return serializeConsignesMarkdown({
      instructions: nextInstructions,
      boostKeywords: splitComma(boostInput.value),
      excludeKeywords: splitComma(excludeInput.value),
      extraCompanies: splitComma(companiesInput.value),
      history: nextHistory,
    });
  };

  stage.append(
    el(
      'form',
      {
        className: 'veille-control-card',
        onSubmit: async (e) => {
          e.preventDefault();
          const updatedMd = buildUpdatedContent();
          await syncConsignesWithLocalDisk(updatedMd);
          await store.writeFile('notes/consignes-agent-alternance.md', updatedMd, 'Mise à jour consignes agent alternance');
          newInstructionInput.value = '';
          showToast('Consignes enregistrées dans notes/consignes-agent-alternance.md');
          renderCurrentView();
        },
      },
      el('h2', { className: 'card-title' }, 'Donner de nouvelles instructions à l’agent matinal'),
      el(
        'p',
        { className: 'muted' },
        'Précise ici tes préférences pour que ton agent affine ses recherches et son scoring lors des prochains scans.'
      ),
      el('label', { className: 'field' }, el('span', {}, 'Nouvelle instruction libre'), newInstructionInput),
      el(
        'div',
        { className: 'grid-2' },
        el('label', { className: 'field' }, el('span', {}, 'Mots-clés / postes à privilégier'), boostInput),
        el('label', { className: 'field' }, el('span', {}, 'Mots-clés / secteurs à exclure'), excludeInput)
      ),
      el('label', { className: 'field' }, el('span', {}, 'Entreprises prioritaires à ajouter'), companiesInput),
      el(
        'div',
        { className: 'row-actions' },
        el('button', { type: 'submit', className: 'primary-btn' }, 'Enregistrer mes consignes'),
        el(
          'button',
          {
            type: 'button',
            className: 'ghost-btn',
            disabled: state.isConfigPatchBusy,
            onClick: async () => {
              if (!store.isGeminiConfigured()) {
                document.getElementById('btn-open-settings').click();
                return;
              }
              const updatedMd = buildUpdatedContent();
              await syncConsignesWithLocalDisk(updatedMd);
              await store.writeFile('notes/consignes-agent-alternance.md', updatedMd, 'Mise à jour consignes agent');
              newInstructionInput.value = '';

              state.isConfigPatchBusy = true;
              setJarvisThinking(true);
              renderCurrentView();
              try {
                const patchMd = await generateAgentConfigPatch(updatedMd);
                const mdBox = el('div', { className: 'markdown-body' });
                await renderMarkdownInto(mdBox, patchMd);
                openResultModal(
                  'Mise à jour prête pour agent-alternance-iasd',
                  el(
                    'p',
                    { className: 'muted' },
                    'Voici les modifications exactes pour config.yaml et scorer.py. Dis-moi « Applique sur GitHub » dans le chat si tu veux que je les pousse sur ton dépôt.'
                  ),
                  el(
                    'div',
                    { className: 'row-actions' },
                    el('button', { type: 'button', className: 'mini-btn', onClick: () => copyText(patchMd, 'Proposition copiée') }, 'Tout copier')
                  ),
                  mdBox
                );
              } catch (err) {
                showToast(`Erreur IA : ${err.message}`);
              } finally {
                state.isConfigPatchBusy = false;
                setJarvisThinking(false);
                renderCurrentView();
              }
            },
          },
          state.isConfigPatchBusy ? 'Génération…' : 'Préparer la mise à jour config.yaml (IA)'
        )
      )
    )
  );

  const previewBody = el('div', { className: 'markdown-body' });
  renderMarkdownInto(previewBody, md || '*Aucune consigne enregistrée.*');
  stage.append(
    el(
      'section',
      { className: 'veille-control-card' },
      el('h2', { className: 'card-title' }, 'Directives actuellement enregistrées'),
      previewBody
    )
  );
}

function renderAlternanceView(stage) {
  const allItems = parseAlternance(store.getFile('notes/alternance.md'));
  const veille = state.veilleData || { offers: [] };
  const dismissedSet = new Set(getDismissedOfferIds());
  const activeVeilleCount = (veille.offers || []).filter((o) => !dismissedSet.has(o.id) && o.categorie !== 'Exclue').length;

  stage.append(
    el(
      'div',
      { className: 'card-head' },
      el('h1', { className: 'page-title' }, 'Alternance'),
      el(
        'div',
        { className: 'subtab-bar', role: 'tablist', 'aria-label': 'Vues alternance' },
        el(
          'button',
          {
            type: 'button',
            className: `pill-btn ${state.alternanceSubTab === 'veille' ? 'is-accent' : ''}`,
            onClick: () => {
              state.alternanceSubTab = 'veille';
              renderCurrentView();
            },
          },
          `Veille du matin (${activeVeilleCount})`
        ),
        el(
          'button',
          {
            type: 'button',
            className: `pill-btn ${state.alternanceSubTab === 'suivi' ? 'is-accent' : ''}`,
            onClick: () => {
              state.alternanceSubTab = 'suivi';
              renderCurrentView();
            },
          },
          `Mon suivi (${allItems.length})`
        ),
        el(
          'button',
          {
            type: 'button',
            className: `pill-btn ${state.alternanceSubTab === 'consignes' ? 'is-accent' : ''}`,
            onClick: () => {
              state.alternanceSubTab = 'consignes';
              renderCurrentView();
            },
          },
          'Consignes agent'
        )
      )
    )
  );

  if (state.alternanceSubTab === 'veille') {
    renderVeilleDuMatin(stage, allItems);
    return;
  }
  if (state.alternanceSubTab === 'consignes') {
    renderConsignesAgent(stage);
    return;
  }

  const entInput = el('input', { type: 'text', placeholder: 'Entreprise…', required: true });
  const posteInput = el('input', { type: 'text', placeholder: 'Poste visé…', required: true });
  const statutSelect = el('select', {}, ...ALTERNANCE_STATUSES.map((s) => el('option', { value: s }, s)));
  const relanceInput = el('input', { type: 'date', title: 'Date de relance' });

  stage.append(
    el(
      'form',
      {
        className: 'panel-card',
        onSubmit: async (e) => {
          e.preventDefault();
          const next = [
            {
              statut: statutSelect.value,
              entreprise: entInput.value.trim(),
              poste: posteInput.value.trim(),
              date: todayISO(),
              relance: relanceInput.value,
              contact: '',
              notes: '',
            },
            ...allItems,
          ];
          await store.writeFile(
            'notes/alternance.md',
            writeAlternanceItems(store.getFile('notes/alternance.md'), next),
            `Candidature : ${entInput.value.trim()}`
          );
          showToast('Candidature ajoutée');
        },
      },
      el('h2', { className: 'card-title' }, 'Ajouter une candidature manuellement'),
      el('div', { className: 'grid-2' }, entInput, posteInput),
      el(
        'div',
        { className: 'grid-3' },
        statutSelect,
        relanceInput,
        el('button', { type: 'submit', className: 'primary-btn' }, 'Ajouter')
      )
    )
  );

  const visibleItems =
    state.alternanceFilter === 'Tous' ? allItems : allItems.filter((i) => i.statut === state.alternanceFilter);

  stage.append(
    el(
      'section',
      { className: 'panel-card' },
      el(
        'div',
        { className: 'toolbar' },
        ...['Tous', ...ALTERNANCE_STATUSES].map((st) =>
          el(
            'button',
            {
              type: 'button',
              className: `pill-btn ${state.alternanceFilter === st ? 'is-accent' : ''}`,
              onClick: () => {
                state.alternanceFilter = st;
                renderCurrentView();
              },
            },
            st
          )
        )
      ),
      visibleItems.length
        ? el(
            'ul',
            { className: 'task-list' },
            ...visibleItems.map((item) =>
              el(
                'li',
                { className: 'task-row' },
                el(
                  'div',
                  { className: 'task-body' },
                  el('span', { className: 'task-title' }, `${item.entreprise} — ${item.poste}`),
                  item.relance ? el('span', { className: 'task-meta' }, `Relance : ${item.relance}`) : null
                ),
                el(
                  'div',
                  { className: 'row-actions' },
                  el(
                    'select',
                    {
                      'aria-label': `Statut ${item.entreprise}`,
                      onChange: async (ev) => {
                        item.statut = ev.target.value;
                        await store.writeFile(
                          'notes/alternance.md',
                          writeAlternanceItems(store.getFile('notes/alternance.md'), allItems),
                          `Statut ${item.entreprise}`
                        );
                      },
                    },
                    ...ALTERNANCE_STATUSES.map((s) => el('option', { value: s, selected: s === item.statut }, s))
                  ),
                  el(
                    'button',
                    {
                      type: 'button',
                      className: 'mini-btn',
                      disabled: state.busyPrepId === item.id,
                      onClick: () => handlePrepareInterview(item),
                    },
                    state.busyPrepId === item.id ? 'Prépa…' : 'Préparer'
                  ),
                  el(
                    'button',
                    {
                      type: 'button',
                      className: 'mini-btn',
                      onClick: () =>
                        openICSConfirmation({
                          title: `Alternance — ${item.entreprise}`,
                          date: item.relance || todayISO(),
                          description: item.poste,
                        }),
                    },
                    'Calendrier'
                  )
                )
              )
            )
          )
        : el('p', { className: 'muted' }, 'Aucune candidature enregistrée.')
    )
  );

  // #6 Candidature express à partir d'une offre
  const offerInput = el('textarea', {
    rows: 4,
    placeholder: 'Colle ici le texte ou la description d’une offre d’alternance…',
  });

  stage.append(
    el(
      'details',
      { className: 'panel-card', open: Boolean(state.pendingPitch) },
      el('summary', { style: 'cursor:pointer;font-weight:600' }, 'Candidature express (à partir d’une offre)'),
      el(
        'div',
        { className: 'stack-form', style: 'margin-top:0.85rem' },
        offerInput,
        el(
          'div',
          { className: 'row-actions' },
          el(
            'button',
            {
              type: 'button',
              className: 'primary-btn',
              disabled: state.isPitchBusy,
              onClick: async () => {
                const raw = offerInput.value.trim();
                if (!raw) return;
                if (!store.isGeminiConfigured()) {
                  document.getElementById('btn-open-settings').click();
                  return;
                }
                state.isPitchBusy = true;
                setJarvisThinking(true);
                renderCurrentView();
                try {
                  state.pendingPitch = await generateApplicationPitch(raw);
                } catch (err) {
                  showToast(`Erreur IA : ${err.message}`);
                } finally {
                  state.isPitchBusy = false;
                  setJarvisThinking(false);
                  renderCurrentView();
                }
              },
            },
            state.isPitchBusy ? 'Rédaction…' : 'Rédiger l’accroche'
          )
        ),
        state.pendingPitch ? renderPitchPreview(state.pendingPitch, allItems) : null
      )
    )
  );

  // #8 Analyse d'un e-mail recruteur (Gmail) + brouillon sécurisé
  const mailInput = el('textarea', {
    rows: 4,
    placeholder: 'Colle ici la réponse d’un recruteur reçue sur Gmail…',
  });

  stage.append(
    el(
      'details',
      { className: 'panel-card', open: Boolean(state.pendingRecruiter) },
      el('summary', { style: 'cursor:pointer;font-weight:600' }, 'Analyser un mail recruteur (Gmail)'),
      el(
        'div',
        { className: 'stack-form', style: 'margin-top:0.85rem' },
        mailInput,
        el(
          'div',
          { className: 'row-actions' },
          el(
            'button',
            {
              type: 'button',
              className: 'primary-btn',
              disabled: state.isRecruiterBusy,
              onClick: async () => {
                const raw = mailInput.value.trim();
                if (!raw) return;
                if (!store.isGeminiConfigured()) {
                  document.getElementById('btn-open-settings').click();
                  return;
                }
                state.isRecruiterBusy = true;
                setJarvisThinking(true);
                renderCurrentView();
                try {
                  state.pendingRecruiter = await analyzeRecruiterEmail(raw);
                } catch (err) {
                  showToast(`Erreur IA : ${err.message}`);
                } finally {
                  state.isRecruiterBusy = false;
                  setJarvisThinking(false);
                  renderCurrentView();
                }
              },
            },
            state.isRecruiterBusy ? 'Analyse…' : 'Analyser & préparer la réponse'
          )
        ),
        state.pendingRecruiter ? renderRecruiterPreview(state.pendingRecruiter, allItems) : null
      )
    )
  );
}

function renderPitchPreview(p, allItems) {
  return el(
    'div',
    { className: 'stack-form' },
    el('p', {}, el('strong', {}, `${p.entreprise} — ${p.poste}`)),
    (p.pointsCles || []).length > 0
      ? el('ul', { className: 'task-list' }, ...p.pointsCles.map((pt) => el('li', { className: 'task-row' }, pt)))
      : null,
    el('div', { className: 'draft-box' }, `Message LinkedIn :\n${p.messageLinkedIn}`),
    el(
      'div',
      { className: 'row-actions' },
      el('button', { type: 'button', className: 'mini-btn', onClick: () => copyText(p.messageLinkedIn, 'Message LinkedIn copié') }, 'Copier LinkedIn')
    ),
    el('div', { className: 'draft-box' }, `Objet : ${p.objetMail}\n\n${p.corpsMail}`),
    el(
      'div',
      { className: 'row-actions' },
      el('button', { type: 'button', className: 'mini-btn', onClick: () => copyText(`${p.objetMail}\n\n${p.corpsMail}`, 'Brouillon mail copié') }, 'Copier le mail'),
      el(
        'button',
        {
          type: 'button',
          className: 'primary-btn',
          onClick: async () => {
            const relanceDate = addDaysISO(new Date(), 7);
            const next = [
              {
                statut: 'À postuler',
                entreprise: p.entreprise || 'Entreprise',
                poste: p.poste || 'Alternance',
                date: todayISO(),
                relance: relanceDate,
                contact: p.contact || '',
                notes: (p.pointsCles || []).join(' · '),
              },
              ...allItems,
            ];
            state.pendingPitch = null;
            await store.writeFile(
              'notes/alternance.md',
              writeAlternanceItems(store.getFile('notes/alternance.md'), next),
              `Candidature express : ${p.entreprise}`
            );
            showToast(`Ajoutée au suivi (relance prévue le ${relanceDate})`);
          },
        },
        'Ajouter au suivi (relance J+7)'
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'ghost-btn',
          onClick: () => {
            state.pendingPitch = null;
            renderCurrentView();
          },
        },
        'Fermer'
      )
    )
  );
}

function renderRecruiterPreview(r, allItems) {
  const mailtoHref = `mailto:?subject=${encodeURIComponent(r.objetReponse || '')}&body=${encodeURIComponent(r.brouillonReponse || '')}`;
  return el(
    'div',
    { className: 'stack-form' },
    el('p', {}, el('strong', {}, `${r.entreprise} (${r.nouveauStatut}) : `), r.resume),
    el('div', { className: 'draft-box' }, `Objet : ${r.objetReponse}\n\n${r.brouillonReponse}`),
    el(
      'div',
      { className: 'row-actions' },
      el('button', { type: 'button', className: 'mini-btn', onClick: () => copyText(r.brouillonReponse, 'Réponse copiée') }, 'Copier le brouillon'),
      el('a', { href: mailtoHref, className: 'mini-btn', style: 'text-decoration:none' }, 'Ouvrir dans Mail'),
      r.dateEntretien
        ? el(
            'button',
            {
              type: 'button',
              className: 'mini-btn',
              onClick: () =>
                openICSConfirmation({
                  title: `Entretien Alternance — ${r.entreprise}`,
                  date: r.dateEntretien,
                  startTime: r.heureEntretien || '10:00',
                  durationMinutes: 60,
                  description: r.resume,
                }),
            },
            'Ajouter l’entretien au Calendrier'
          )
        : null,
      el(
        'button',
        {
          type: 'button',
          className: 'primary-btn',
          onClick: async () => {
            const target = allItems.find((it) => it.entreprise.toLowerCase() === (r.entreprise || '').toLowerCase());
            const validStatus = ALTERNANCE_STATUSES.includes(r.nouveauStatut) ? r.nouveauStatut : 'Entretien';
            if (target) {
              target.statut = validStatus;
              if (r.dateEntretien) target.relance = r.dateEntretien;
            } else {
              allItems.unshift({
                statut: validStatus,
                entreprise: r.entreprise || 'Entreprise',
                poste: 'Alternance',
                date: todayISO(),
                relance: r.dateEntretien || '',
                contact: '',
                notes: r.resume || '',
              });
            }
            state.pendingRecruiter = null;
            await store.writeFile(
              'notes/alternance.md',
              writeAlternanceItems(store.getFile('notes/alternance.md'), allItems),
              `Mise à jour recruteur : ${r.entreprise}`
            );
            showToast('Pipeline alternance mis à jour');
          },
        },
        'Mettre à jour le suivi'
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'ghost-btn',
          onClick: () => {
            state.pendingRecruiter = null;
            renderCurrentView();
          },
        },
        'Fermer'
      )
    )
  );
}

async function handlePrepareInterview(item) {
  if (!store.isGeminiConfigured()) {
    document.getElementById('btn-open-settings').click();
    return;
  }
  state.busyPrepId = item.id;
  setJarvisThinking(true);
  renderCurrentView();
  try {
    const md = await generateInterviewPrep(item);
    const notePath = `notes/${todayISO()}-entretien-${slugify(item.entreprise)}.md`;
    await store.writeFile(notePath, `# Préparation Entretien — ${item.entreprise}\n\n${md}\n`, `Préparation entretien ${item.entreprise}`);
    const mdBox = el('div', { className: 'markdown-body' });
    await renderMarkdownInto(mdBox, md);
    openResultModal(
      `Préparation d’entretien — ${item.entreprise}`,
      el('p', { className: 'muted' }, `Fiche enregistrée dans ${notePath}`),
      mdBox
    );
  } catch (err) {
    showToast(`Erreur IA : ${err.message}`);
  } finally {
    state.busyPrepId = null;
    setJarvisThinking(false);
    renderCurrentView();
  }
}

/* ==========================================================================
   VUE 5 : PARTIELS TÉLÉCOM PARIS
   ========================================================================== */

function renderPartielsView(stage) {
  const today = todayISO();
  const allExams = parsePartiels(store.getFile('notes/partiels.md'));
  const exams = allExams.filter((ex) => !ex.date || ex.date >= today);

  const matInput = el('input', { type: 'text', placeholder: 'Matière…', required: true });
  const dateInput = el('input', { type: 'date', required: true });
  const timeInput = el('input', { type: 'time', value: '09:00' });
  const salleInput = el('input', { type: 'text', placeholder: 'Salle ou amphi…' });

  stage.append(
    el(
      'form',
      {
        className: 'panel-card',
        onSubmit: async (e) => {
          e.preventDefault();
          exams.push({
            matiere: matInput.value.trim(),
            date: dateInput.value,
            heure: timeInput.value || '09:00',
            salle: salleInput.value.trim(),
            cours: false,
            td: false,
            annales: false,
            notes: '',
          });
          await store.writeFile('notes/partiels.md', writePartielsItems(exams), `Partiel : ${matInput.value.trim()}`);
          showToast('Partiel ajouté');
        },
      },
      el(
        'div',
        { className: 'card-head' },
        el('h1', { className: 'page-title' }, 'Partiels Télécom Paris'),
        el(
          'button',
          {
            type: 'button',
            className: 'ghost-btn',
            onClick: async () => {
              await syncDetectedExamsToPartiels(getAllScheduleEvents(), { notifyIfEmpty: true });
            },
          },
          'Analyser l’emploi du temps'
        )
      ),
      el('div', { className: 'grid-2' }, matInput, salleInput),
      el(
        'div',
        { className: 'grid-3' },
        dateInput,
        timeInput,
        el('button', { type: 'submit', className: 'primary-btn' }, 'Ajouter')
      )
    )
  );

  if (exams.length > 0) {
    const grid = el('div', { className: 'stage-grid-2' });
    exams.forEach((exam) => {
      const doneSteps = [exam.cours, exam.td, exam.annales].filter(Boolean).length;
      const pct = Math.round((doneSteps / 3) * 100);
      const toggleStep = async (key) => {
        exam[key] = !exam[key];
        await store.writeFile('notes/partiels.md', writePartielsItems(exams), `Révision ${exam.matiere}`);
      };

      grid.append(
        el(
          'section',
          { className: 'panel-card' },
          el(
            'div',
            { className: 'card-head' },
            el('h2', { className: 'card-title' }, exam.matiere),
            el('span', { className: 'tag is-arc' }, formatCountdown(exam.date))
          ),
          el('p', { className: 'muted' }, `${exam.date} à ${exam.heure}${exam.salle ? ` · ${exam.salle}` : ''}`),
          el('div', { className: 'progress-bar' }, el('div', { className: 'progress-fill', style: `inline-size:${pct}%` })),
          el(
            'div',
            { className: 'exam-checks' },
            el('label', { className: 'exam-pill-check' }, el('input', { type: 'checkbox', checked: exam.cours, onChange: () => toggleStep('cours') }), 'Cours'),
            el('label', { className: 'exam-pill-check' }, el('input', { type: 'checkbox', checked: exam.td, onChange: () => toggleStep('td') }), 'TD'),
            el('label', { className: 'exam-pill-check' }, el('input', { type: 'checkbox', checked: exam.annales, onChange: () => toggleStep('annales') }), 'Annales')
          ),
          el(
            'div',
            { className: 'row-actions' },
            el(
              'button',
              {
                type: 'button',
                className: 'mini-btn',
                disabled: state.busyPlanId === exam.id,
                onClick: () => handleGenerateRevisionPlan(exam),
              },
              state.busyPlanId === exam.id ? 'Planification…' : 'Rétroplanning IA'
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'mini-btn',
                onClick: () =>
                  openICSConfirmation({
                    title: `Partiel ${exam.matiere} — Télécom Paris`,
                    date: exam.date,
                    startTime: exam.heure || '09:00',
                    durationMinutes: 120,
                    location: exam.salle || 'Télécom Paris',
                  }),
              },
              'Calendrier'
            )
          )
        )
      );
    });
    stage.append(grid);
  }
}

async function handleGenerateRevisionPlan(exam) {
  if (!store.isGeminiConfigured()) {
    document.getElementById('btn-open-settings').click();
    return;
  }
  state.busyPlanId = exam.id;
  setJarvisThinking(true);
  renderCurrentView();
  try {
    const plan = await generateRevisionPlan(exam);
    const seances = plan.seances || [];
    openResultModal(
      `Rétroplanning — ${exam.matiere}`,
      el('p', { className: 'muted' }, plan.strategie),
      el(
        'ul',
        { className: 'task-list' },
        ...seances.map((s) =>
          el(
            'li',
            { className: 'task-row' },
            el(
              'div',
              { className: 'task-body' },
              el('span', { className: 'task-title' }, s.titre),
              el('span', { className: 'task-meta' }, `${s.date} à ${s.heure} (${s.dureeMinutes} min) · ${s.focus}`)
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'mini-btn',
                onClick: () =>
                  openICSConfirmation({
                    title: `Révision ${exam.matiere} — ${s.titre}`,
                    date: s.date,
                    startTime: s.heure || '14:00',
                    durationMinutes: s.dureeMinutes || 90,
                    description: s.focus,
                  }),
              },
              'Calendrier'
            )
          )
        )
      ),
      seances.length > 0
        ? el(
            'div',
            { className: 'dialog-actions' },
            el(
              'button',
              {
                type: 'button',
                className: 'primary-btn',
                onClick: async () => {
                  let encoursMd = store.getFile('taches/encours.md');
                  for (const s of seances) {
                    const diff = daysUntil(s.date);
                    const sec = diff !== null && diff <= 7 ? 'semaine' : 'backlog';
                    encoursMd = insertTaskIntoEncours(encoursMd, sec, {
                      title: `${exam.matiere} : ${s.titre}`,
                      due: s.date,
                      context: `${s.heure} (${s.dureeMinutes} min) — ${s.focus}`,
                    });
                  }
                  await store.writeFile('taches/encours.md', encoursMd, `Rétroplanning ${exam.matiere}`);
                  document.getElementById('result-dialog')?.close();
                  showToast('Séances ajoutées dans tes tâches');
                },
              },
              'Ajouter toutes les séances dans mes tâches'
            )
          )
        : null
    );
  } catch (err) {
    showToast(`Erreur IA : ${err.message}`);
  } finally {
    state.busyPlanId = null;
    setJarvisThinking(false);
    renderCurrentView();
  }
}

/* ==========================================================================
   VUE 5B : ACTUALITÉ (ARCHITECTURE MULTI-SOUS-ONGLETS ÉVOLUTIVE)
   ========================================================================== */

const SENTIMENT_LABELS = {
  haussier: 'Tendance haussière',
  baissier: 'Sous pression',
  volatil: 'Forte volatilité',
  'neutre-prudent': 'Prudence & sélectivité',
};

async function handleGenerateWeeklyNews(feedConfig, { silentAuto = false } = {}) {
  if (state.busyActualiteFeedId) return;
  if (!store.isGeminiConfigured()) {
    if (!silentAuto) {
      showToast('Configure ta clé API Gemini dans Réglages pour générer la synthèse web');
      document.getElementById('btn-open-settings')?.click();
    }
    return;
  }

  state.busyActualiteFeedId = feedConfig.id;
  setJarvisThinking(true);
  renderCurrentView();

  try {
    const edition = await generateWeeklyNewsSummary(feedConfig);
    const updatedFeed = await saveEditionToFeed(feedConfig.id, edition);
    state.actualiteFeedsData[feedConfig.id] = updatedFeed;
    state.actualiteSelectedWeek[feedConfig.id] = edition.weekId;
    showToast(`Synthèse ${feedConfig.label} (${edition.weekId}) mise à jour`);
  } catch (err) {
    if (!silentAuto) {
      showToast(`Erreur synthèse IA : ${err.message}`);
    }
  } finally {
    state.busyActualiteFeedId = null;
    setJarvisThinking(false);
    renderCurrentView();
  }
}

function renderFeedPanelContent(feed) {
  const feedData = state.actualiteFeedsData[feed.id] || getCachedFeed(feed.id);
  const editions = feedData.editions || [];
  const currentWeek = getISOWeekInfo(new Date());
  const isUpToDate = hasCurrentWeekEdition(feedData);
  const isBusy = state.busyActualiteFeedId === feed.id;

  // Déclenchement hebdomadaire automatique si une nouvelle semaine commence et que Gemini est prêt
  const autoKey = `${feed.id}:${currentWeek.weekId}`;
  if (
    state.currentView === 'actualite' &&
    state.actualiteSubTab === feed.id &&
    !isUpToDate &&
    !isBusy &&
    store.isGeminiConfigured() &&
    navigator.onLine &&
    !state.autoCheckedActualiteKeys.has(autoKey)
  ) {
    state.autoCheckedActualiteKeys.add(autoKey);
    queueMicrotask(() => handleGenerateWeeklyNews(feed, { silentAuto: true }));
  }

  const selectedWeekId =
    state.actualiteSelectedWeek[feed.id] && editions.some((e) => e.weekId === state.actualiteSelectedWeek[feed.id])
      ? state.actualiteSelectedWeek[feed.id]
      : editions[0]?.weekId || '';
  const activeEdition = editions.find((e) => e.weekId === selectedWeekId) || editions[0] || null;

  const selectId = `week-select-${feed.id}`;
  const weekSelector =
    editions.length > 0
      ? el(
          'div',
          { className: 'news-week-select-wrap' },
          el('label', { for: selectId }, 'Édition :'),
          el(
            'select',
            {
              id: selectId,
              onChange: (ev) => {
                state.actualiteSelectedWeek[feed.id] = ev.target.value;
                renderCurrentView();
              },
            },
            ...editions.map((ed) =>
              el(
                'option',
                { value: ed.weekId, selected: ed.weekId === selectedWeekId },
                `${ed.weekId} — ${ed.periodLabel}`
              )
            )
          )
        )
      : null;

  const updatedLabel = activeEdition?.generatedAt
    ? new Intl.DateTimeFormat('fr-FR', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(activeEdition.generatedAt))
    : 'Aucune édition générée';

  const controlBar = el(
    'section',
    { className: 'news-control-bar' },
    el(
      'div',
      { className: 'stack-form', style: 'gap:0.25rem' },
      el(
        'div',
        { className: 'row-actions' },
        el('strong', { style: 'font-size:0.95rem' }, `${feed.label} · ${feed.cadenceLabel}`),
        isUpToDate
          ? el('span', { className: 'tag is-ok' }, `${currentWeek.weekId} à jour ✓`)
          : el('span', { className: 'tag is-due' }, `Nouvelle semaine (${currentWeek.weekId}) à générer`)
      ),
      el('p', { className: 'muted' }, `Dernière mise à jour : ${updatedLabel}`)
    ),
    el(
      'div',
      { className: 'row-actions' },
      weekSelector,
      el(
        'button',
        {
          type: 'button',
          className: 'primary-btn',
          disabled: Boolean(state.busyActualiteFeedId),
          onClick: () => handleGenerateWeeklyNews(feed),
        },
        isBusy ? 'Recherche web & synthèse…' : isUpToDate ? 'Actualiser la semaine (IA + Web)' : 'Générer le résumé de la semaine'
      ),
      activeEdition
        ? el(
            'button',
            {
              type: 'button',
              className: 'ghost-btn',
              onClick: () => {
                const singleMd = serializeFeedToMarkdown(feed, { editions: [activeEdition] });
                copyText(singleMd, 'Résumé hebdomadaire copié en Markdown');
              },
            },
            'Copier'
          )
        : null,
      store.getFile(feed.storageMarkdownPath)
        ? el(
            'button',
            {
              type: 'button',
              className: 'ghost-btn',
              onClick: () => {
                state.activeNotePath = feed.storageMarkdownPath;
                state.isEditingNote = false;
                switchView('notes');
              },
            },
            'Voir dans Notes'
          )
        : null
    )
  );

  if (!activeEdition) {
    return el(
      'div',
      { className: 'news-panel-inner' },
      controlBar,
      el(
        'section',
        { className: 'panel-card' },
        el('h2', { className: 'card-title' }, `Aucun résumé enregistré pour ${currentWeek.periodLabel}`),
        el(
          'p',
          { className: 'muted' },
          isBusy
            ? 'Jarvis parcourt actuellement les sources financières de la semaine via Google Search pour rédiger ta synthèse…'
            : 'Clique sur « Générer le résumé de la semaine » pour lancer l’analyse complète par Jarvis.'
        )
      )
    );
  }

  const sentimentClass = `is-${activeEdition.sentiment || 'neutre-prudent'}`;
  const sentimentLabel = SENTIMENT_LABELS[activeEdition.sentiment] || 'Prudence & sélectivité';

  const heroCard = el(
    'article',
    { className: 'news-hero-card' },
    el(
      'div',
      { className: 'row-actions' },
      el('span', { className: 'tag is-arc' }, activeEdition.periodLabel),
      el('span', { className: `sentiment-pill ${sentimentClass}` }, sentimentLabel),
      activeEdition.regime ? el('span', { className: 'tag' }, activeEdition.regime) : null
    ),
    el('h2', { className: 'news-headline' }, activeEdition.headline),
    el('p', { className: 'news-exec-summary' }, activeEdition.executiveSummary)
  );

  const metricsGrid =
    activeEdition.keyMetrics?.length > 0
      ? el(
          'div',
          { className: 'news-metrics-grid', role: 'list', 'aria-label': 'Repères clés de la semaine' },
          ...activeEdition.keyMetrics.map((m) => {
            const arrow = m.tone === 'up' ? '▲ ' : m.tone === 'down' ? '▼ ' : '• ';
            const trendTone = m.tone === 'up' ? 'is-up' : m.tone === 'down' ? 'is-down' : '';
            return el(
              'div',
              { className: 'news-metric-card', role: 'listitem' },
              el('span', { className: 'news-metric-label' }, m.label),
              el('span', { className: 'news-metric-value' }, m.value),
              m.trend ? el('span', { className: `news-metric-trend ${trendTone}` }, `${arrow}${m.trend}`) : null
            );
          })
        )
      : null;

  const sectionsGrid =
    activeEdition.sections?.length > 0
      ? el(
          'div',
          { className: 'news-sections-grid' },
          ...activeEdition.sections.map((sec) =>
            el(
              'section',
              { className: 'news-section-card' },
              el('h3', { className: 'card-title' }, sec.category),
              sec.summary ? el('p', { className: 'news-section-summary' }, sec.summary) : null,
              sec.highlights?.length > 0
                ? el('ul', { className: 'news-highlights-list' }, ...sec.highlights.map((pt) => el('li', {}, pt)))
                : null
            )
          )
        )
      : null;

  const catalystsCard =
    activeEdition.catalysts?.length > 0
      ? el(
          'section',
          { className: 'panel-card' },
          el('h3', { className: 'card-title' }, 'Catalyseurs & rendez-vous à surveiller'),
          el(
            'ul',
            { className: 'task-list' },
            ...activeEdition.catalysts.map((cat) =>
              el(
                'li',
                { className: 'task-row' },
                el(
                  'div',
                  { className: 'task-body' },
                  el(
                    'div',
                    { className: 'row-actions' },
                    cat.date ? el('span', { className: 'tag is-due' }, cat.date) : null,
                    el('span', { className: 'task-title' }, cat.title)
                  ),
                  cat.impact ? el('span', { className: 'task-meta' }, cat.impact) : null
                ),
                /^\d{4}-\d{2}-\d{2}$/.test(cat.date)
                  ? el(
                      'button',
                      {
                        type: 'button',
                        className: 'mini-btn',
                        onClick: () =>
                          openICSConfirmation({
                            title: `Marchés — ${cat.title}`,
                            date: cat.date,
                            startTime: '14:00',
                            durationMinutes: 45,
                            description: cat.impact,
                          }),
                      },
                      '+ Calendrier'
                    )
                  : null
              )
            )
          )
        )
      : null;

  const interviewCard =
    activeEdition.interviewAngles?.length > 0
      ? el(
          'section',
          { className: 'news-interview-card' },
          el('h3', { className: 'card-title' }, 'Angle Entretiens Alternance (Structuration · QIS · Front Office)'),
          el(
            'ul',
            { className: 'news-highlights-list' },
            ...activeEdition.interviewAngles.map((angle) => el('li', {}, angle))
          )
        )
      : null;

  const bottomRow =
    catalystsCard && interviewCard
      ? el('div', { className: 'stage-grid-2' }, catalystsCard, interviewCard)
      : catalystsCard || interviewCard;

  const sourcesBar =
    activeEdition.sources?.length > 0
      ? el(
          'div',
          { className: 'news-sources-bar' },
          el('span', {}, 'Sources consultées :'),
          ...activeEdition.sources.map((src) =>
            src.url && /^https?:\/\//i.test(src.url)
              ? el(
                  'a',
                  {
                    href: src.url,
                    target: '_blank',
                    rel: 'noopener noreferrer',
                    className: 'tag',
                    style: 'text-decoration:none;color:var(--ink-primary)',
                  },
                  `${src.title || src.domain} ↗`
                )
              : el('span', { className: 'tag' }, src.domain ? `${src.title} (${src.domain})` : src.title)
          )
        )
      : null;

  return el('div', { className: 'news-panel-inner' }, controlBar, heroCard, metricsGrid, sectionsGrid, bottomRow, sourcesBar);
}

function renderActualiteView(stage) {
  if (!ACTUALITE_FEEDS.some((f) => f.id === state.actualiteSubTab)) {
    state.actualiteSubTab = ACTUALITE_FEEDS[0].id;
  }

  const selectSubTab = (feedId, focusAfter = false) => {
    if (state.actualiteSubTab === feedId && !focusAfter) return;
    state.actualiteSubTab = feedId;
    renderCurrentView();
    if (focusAfter) {
      const activeBtn = document.getElementById(`news-tab-${feedId}`);
      activeBtn?.focus();
      activeBtn?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  };

  const tabButtons = ACTUALITE_FEEDS.map((feed) => {
    const isSelected = feed.id === state.actualiteSubTab;
    const btn = el(
      'button',
      {
        type: 'button',
        role: 'tab',
        id: `news-tab-${feed.id}`,
        className: 'news-tab',
        'aria-selected': isSelected ? 'true' : 'false',
        tabindex: isSelected ? '0' : '-1',
        focusgroupstart: isSelected,
        onClick: (ev) => {
          selectSubTab(feed.id, false);
          ev.currentTarget?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        },
      },
      feed.label
    );
    return btn;
  });

  const tablist = el(
    'div',
    {
      className: 'news-tablist-scroller',
      focusgroup: 'tablist nomemory',
      role: 'tablist',
      'aria-label': 'Rubriques d’actualité',
      onKeydown: (ev) => {
        // Fallback clavier universel (Safari/iPadOS & navigateurs sans focusgroup natif)
        if ('focusGroup' in HTMLElement.prototype) return;
        const idx = ACTUALITE_FEEDS.findIndex((f) => f.id === state.actualiteSubTab);
        if (idx === -1) return;
        let nextIdx = -1;
        if (ev.key === 'ArrowRight') nextIdx = (idx + 1) % ACTUALITE_FEEDS.length;
        else if (ev.key === 'ArrowLeft') nextIdx = (idx - 1 + ACTUALITE_FEEDS.length) % ACTUALITE_FEEDS.length;
        else if (ev.key === 'Home') nextIdx = 0;
        else if (ev.key === 'End') nextIdx = ACTUALITE_FEEDS.length - 1;
        if (nextIdx !== -1) {
          ev.preventDefault();
          selectSubTab(ACTUALITE_FEEDS[nextIdx].id, true);
        }
      },
    },
    ...tabButtons
  );

  const headerRow = el('div', { className: 'news-header-row' }, el('h1', { className: 'page-title' }, 'Actualité'), tablist);

  const panelsStack = el(
    'div',
    { className: 'news-panels-stack' },
    ...ACTUALITE_FEEDS.map((feed) => {
      const isSelected = feed.id === state.actualiteSubTab;
      const panel = el(
        'div',
        {
          role: 'tabpanel',
          id: `news-panel-${feed.id}`,
          'aria-labelledby': `news-tab-${feed.id}`,
        },
        renderFeedPanelContent(feed)
      );
      if (!isSelected) {
        panel.setAttribute('hidden', 'until-found');
        panel.addEventListener('beforematch', () => {
          state.actualiteSubTab = feed.id;
          renderCurrentView();
        });
      }
      return panel;
    })
  );

  stage.append(headerRow, panelsStack);
}

/* ==========================================================================
   VUE 6 : NOTES & JOURNAL
   ========================================================================== */

function renderNotesView(stage) {
  const todayJournal = `journal/${todayISO()}.md`;
  if (!store.getFile(todayJournal)) {
    store.files[todayJournal] = `# Journal du ${todayISO()}\n\n`;
  }

  const allDocPaths = store
    .listFiles()
    .filter((p) => (p.startsWith('notes/') || p.startsWith('journal/') || p === 'profil/identite.md') && p.endsWith('.md'));

  if (!allDocPaths.includes(state.activeNotePath)) {
    state.activeNotePath = todayJournal;
  }

  const fileSelect = el(
    'select',
    {
      'aria-label': 'Choisir une note',
      onChange: (e) => {
        state.activeNotePath = e.target.value;
        state.isEditingNote = false;
        renderCurrentView();
      },
    },
    ...allDocPaths.map((p) => el('option', { value: p, selected: p === state.activeNotePath }, p))
  );

  const newTitleInput = el('input', { type: 'text', placeholder: 'Titre d’une nouvelle note…' });

  stage.append(
    el(
      'section',
      { className: 'panel-card' },
      el('h1', { className: 'page-title' }, 'Notes & Journal'),
      el(
        'div',
        { className: 'grid-2' },
        fileSelect,
        el(
          'form',
          {
            className: 'row-actions',
            onSubmit: async (e) => {
              e.preventDefault();
              const rawName = newTitleInput.value.trim();
              if (!rawName) return;
              const slug = rawName
                .toLowerCase()
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-|-$/g, '');
              const path = `notes/${todayISO()}-${slug || 'note'}.md`;
              if (!store.getFile(path)) {
                await store.writeFile(path, `# ${rawName}\n\n`, `Nouvelle note : ${rawName}`);
              }
              state.activeNotePath = path;
              state.isEditingNote = true;
              renderCurrentView();
            },
          },
          newTitleInput,
          el('button', { type: 'submit', className: 'ghost-btn' }, 'Créer')
        )
      )
    )
  );

  const content = store.getFile(state.activeNotePath);
  const viewerCard = el(
    'section',
    { className: 'panel-card' },
    el(
      'div',
      { className: 'card-head' },
      el('span', { className: 'muted' }, state.activeNotePath),
      el(
        'div',
        { className: 'row-actions' },
        el(
          'button',
          {
            type: 'button',
            className: 'ghost-btn',
            disabled: state.isQuizBusy,
            onClick: () => handleGenerateFlashQuiz(state.activeNotePath, content),
          },
          state.isQuizBusy ? 'Génération…' : 'Quiz éclair (5 questions)'
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'ghost-btn',
            onClick: () => {
              state.isEditingNote = !state.isEditingNote;
              renderCurrentView();
            },
          },
          state.isEditingNote ? 'Terminer l’aperçu' : 'Modifier'
        )
      )
    )
  );

  if (state.isEditingNote) {
    const editor = el('textarea', { rows: 14, value: content });
    editor.value = content;
    viewerCard.append(
      editor,
      el(
        'div',
        { className: 'row-actions' },
        el(
          'button',
          {
            type: 'button',
            className: 'primary-btn',
            onClick: async () => {
              await store.writeFile(state.activeNotePath, editor.value, `Mise à jour ${state.activeNotePath}`);
              state.isEditingNote = false;
              showToast('Note enregistrée');
            },
          },
          'Enregistrer'
        )
      )
    );
  } else {
    const mdBox = el('div', { className: 'markdown-body' });
    renderMarkdownInto(mdBox, content || '*Note vide.*');
    viewerCard.append(mdBox);
  }

  stage.append(viewerCard);
}

async function handleGenerateFlashQuiz(notePath, noteContent) {
  if (!String(noteContent || '').trim()) {
    showToast('Ajoute d’abord du contenu dans cette note');
    return;
  }
  if (!store.isGeminiConfigured()) {
    document.getElementById('btn-open-settings').click();
    return;
  }
  state.isQuizBusy = true;
  setJarvisThinking(true);
  renderCurrentView();
  try {
    const quiz = await generateFlashQuiz(notePath, noteContent);
    const questions = (quiz.questions || []).slice(0, 5);
    const mastered = new Set();
    const scoreTag = el('span', { className: 'tag is-arc' }, `0/${questions.length} maîtrisées`);

    const synthBlock =
      (quiz.ficheSynthese || []).length > 0
        ? el(
            'div',
            { className: 'stack-form' },
            el('strong', {}, 'À retenir :'),
            el('ul', { className: 'task-list' }, ...quiz.ficheSynthese.map((pt) => el('li', { className: 'task-row' }, pt)))
          )
        : null;

    const cards = questions.map((q, idx) =>
      el(
        'details',
        { className: 'quiz-card' },
        el('summary', {}, `${idx + 1}. ${q.question}`),
        el(
          'div',
          { className: 'quiz-answer' },
          el('div', {}, el('strong', {}, 'Réponse : '), q.reponse),
          q.astuce ? el('div', { className: 'muted' }, `Astuce : ${q.astuce}`) : null,
          el(
            'label',
            { className: 'exam-pill-check', style: 'align-self:flex-start' },
            el('input', {
              type: 'checkbox',
              onChange: (ev) => {
                if (ev.target.checked) mastered.add(idx);
                else mastered.delete(idx);
                scoreTag.textContent = `${mastered.size}/${questions.length} maîtrisées`;
              },
            }),
            'Maîtrisé'
          )
        )
      )
    );

    openResultModal('Quiz éclair & Fiche mémo', scoreTag, synthBlock, ...cards);
  } catch (err) {
    showToast(`Erreur Quiz IA : ${err.message}`);
  } finally {
    state.isQuizBusy = false;
    setJarvisThinking(false);
    renderCurrentView();
  }
}

async function handleEveningClosure() {
  const today = todayISO();
  const encours = parseEncours(store.getFile('taches/encours.md'));
  const doneToday = parseArchive(store.getFile('taches/archive.md')).filter((a) => a.capturedAt === today);

  let review = {
    bilanJournee: `${doneToday.length} tâche(s) terminée(s) et archivée(s) aujourd’hui. ${encours.top3.length} priorité(s) restante(s) dans le Top 3.`,
    prioriteDemain: encours.top3[0]?.title || encours.semaine[0]?.title || 'Lancer le Briefing Matinal à 08h00.',
    conseilRepos: 'Coupe les écrans avant 23h00 pour aborder demain avec un esprit frais.',
  };

  if (store.isGeminiConfigured()) {
    state.isEveningBusy = true;
    setJarvisThinking(true);
    renderCurrentView();
    try {
      review = await generateEveningReview();
    } catch (err) {
      showToast(`Mode local pour la clôture (${err.message})`);
    } finally {
      state.isEveningBusy = false;
      setJarvisThinking(false);
      renderCurrentView();
    }
  }

  openResultModal(
    `Clôture du soir — ${today}`,
    el('p', {}, el('strong', {}, 'Bilan : '), review.bilanJournee),
    el('p', {}, el('strong', {}, 'Cap pour demain : '), review.prioriteDemain),
    el('p', { className: 'muted' }, review.conseilRepos),
    el(
      'div',
      { className: 'dialog-actions' },
      el(
        'button',
        {
          type: 'button',
          className: 'primary-btn',
          onClick: async () => {
            let encoursMd = store.getFile('taches/encours.md');
            // Déplace les tâches restantes du Top 3 vers "Cette semaine" sans rien effacer
            while (true) {
              const cur = parseEncours(encoursMd);
              if (cur.top3.length === 0) break;
              const res = moveTaskLineToEncoursSection(encoursMd, encoursMd, cur.top3[0].lineIndex, 'semaine', true);
              encoursMd = res.updatedEncours;
            }
            const journalPath = `journal/${today}.md`;
            const existingJournal = store.getFile(journalPath) || `# Journal du ${today}\n`;
            const closureBlock = [
              existingJournal.trimEnd(),
              '',
              '## Clôture du soir',
              `- **Accomplissements** : ${doneToday.length} tâche(s) archivée(s)`,
              `- **Bilan** : ${review.bilanJournee}`,
              `- **Priorité n°1 demain** : ${review.prioriteDemain}`,
              '',
            ].join('\n');

            await store.writeMultipleFiles(
              { 'taches/encours.md': encoursMd, [journalPath]: closureBlock },
              `Clôture du soir ${today}`
            );
            document.getElementById('result-dialog')?.close();
            showToast('Journée clôturée et journal mis à jour');
          },
        },
        'Reporter les tâches restantes & écrire dans le journal'
      )
    )
  );
}

/* ==========================================================================
   LOGIQUE IA (BRIEFING, CAPTURE & DISCUSSION JARVIS)
   ========================================================================== */

async function handleRunMorningBriefing() {
  if (!store.isGeminiConfigured()) {
    document.getElementById('btn-open-settings').click();
    return;
  }
  state.isBriefingBusy = true;
  setJarvisThinking(true);
  renderCurrentView();
  try {
    state.pendingBriefing = await generateMorningBriefing();
  } catch (err) {
    showToast(`Erreur IA : ${err.message}`);
  } finally {
    state.isBriefingBusy = false;
    setJarvisThinking(false);
    renderCurrentView();
  }
}

async function applyBriefingToWorkspace(briefing) {
  let encoursMd = store.getFile('taches/encours.md');
  for (const item of [...(briefing.top3 || [])].reverse()) {
    encoursMd = insertTaskIntoEncours(encoursMd, 'top3', {
      title: item.titre,
      due: item.echeance || '',
      context: item.creneauSuggere || '',
    });
  }
  state.pendingBriefing = null;
  await store.writeFile('taches/encours.md', encoursMd, `Briefing du ${todayISO()}`);
  showToast('Priorités du jour mises à jour');
}

async function dispatchExtractedCapture(result) {
  const updates = {};

  if ((result.tachesInbox || []).length > 0) {
    let inboxMd = store.getFile('taches/inbox.md');
    for (const t of result.tachesInbox) {
      inboxMd = appendTaskToInbox(inboxMd, {
        title: t.titre,
        due: t.echeance || '',
        context: t.contexte || '',
        capturedAt: todayISO(),
      });
    }
    updates['taches/inbox.md'] = inboxMd;
  }

  if ((result.idees || []).length > 0) {
    const curIdees = store.getFile('notes/idees.md') || '# Boîte à idées\n\n';
    const added = result.idees.map((id) => `- **[${todayISO()}]** — ${id}`).join('\n');
    updates['notes/idees.md'] = `${curIdees.trimEnd()}\n${added}\n`;
  }

  if ((result.candidaturesAlternance || []).length > 0) {
    const curAlt = parseAlternance(store.getFile('notes/alternance.md'));
    for (const c of result.candidaturesAlternance) {
      curAlt.unshift({
        statut: ALTERNANCE_STATUSES.includes(c.statut) ? c.statut : 'À postuler',
        entreprise: c.entreprise,
        poste: c.poste || 'Alternance',
        date: todayISO(),
        relance: c.relance || '',
        contact: '',
        notes: c.notes || '',
      });
    }
    updates['notes/alternance.md'] = writeAlternanceItems(store.getFile('notes/alternance.md'), curAlt);
  }

  if ((result.partielsDetectes || []).length > 0) {
    const curExams = parsePartiels(store.getFile('notes/partiels.md'));
    for (const p of result.partielsDetectes) {
      curExams.push({
        matiere: p.matiere,
        date: p.date,
        heure: p.heure || '09:00',
        salle: p.salle || '',
        cours: false,
        td: false,
        annales: false,
        notes: p.notes || '',
      });
    }
    updates['notes/partiels.md'] = writePartielsItems(curExams);
  }

  if (Object.keys(updates).length > 0) {
    await store.writeMultipleFiles(updates, 'Capture rapide IA');
  }
}

function renderChatMessages() {
  const box = document.getElementById('jarvis-messages-modal');
  if (!box) return;
  box.replaceChildren();
  state.chatHistory.forEach((msg) => {
    const bubble = el('div', { className: `chat-bubble ${msg.role === 'user' ? 'is-user' : 'is-jarvis'}` });
    if (msg.role === 'jarvis') renderMarkdownInto(bubble, msg.text);
    else bubble.textContent = msg.text;
    box.append(bubble);
  });
  if (state.isChatBusy) {
    box.append(el('div', { className: 'chat-bubble is-jarvis muted' }, 'Jarvis réfléchit…'));
  }
  box.scrollTop = box.scrollHeight;
}

function setupChatModal() {
  const form = document.getElementById('jarvis-form-modal');
  const input = document.getElementById('jarvis-input-modal');

  document.getElementById('btn-open-jarvis-modal')?.addEventListener('click', () => {
    document.getElementById('jarvis-modal')?.showModal();
  });

  document.getElementById('btn-reset-chat')?.addEventListener('click', () => {
    state.lastInteractionId = null;
    state.chatHistory = [{ role: 'jarvis', text: 'Conversation réinitialisée, Mathis. Je t’écoute.' }];
    renderChatMessages();
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const prompt = input.value.trim();
    if (!prompt || state.isChatBusy) return;
    if (!store.isGeminiConfigured()) {
      document.getElementById('jarvis-modal')?.close();
      document.getElementById('btn-open-settings').click();
      return;
    }

    input.value = '';
    state.chatHistory.push({ role: 'user', text: prompt });
    state.isChatBusy = true;
    setJarvisThinking(true);
    renderChatMessages();

    try {
      const reply = await chatWithJarvis(prompt, state.lastInteractionId);
      state.lastInteractionId = reply.interactionId;
      state.chatHistory.push({ role: 'jarvis', text: reply.text });
    } catch (err) {
      state.chatHistory.push({ role: 'jarvis', text: `Erreur Gemini : \`${err.message}\`.` });
    } finally {
      state.isChatBusy = false;
      setJarvisThinking(false);
      renderChatMessages();
    }
  });
}

/* ==========================================================================
   NAVIGATION & STATUT DE SYNCHRONISATION
   ========================================================================== */

function updateSyncAndBadges() {
  const dot = document.getElementById('sync-dot');
  const label = document.getElementById('sync-label');
  const pending = store.pendingCount();

  if (!store.isGitHubConfigured()) {
    dot.className = 'sync-indicator';
    label.textContent = 'Connecter GitHub';
  } else if (store.syncState === 'syncing') {
    dot.className = 'sync-indicator is-syncing';
    label.textContent = 'Synchronisation…';
  } else if (store.syncState === 'error') {
    dot.className = 'sync-indicator is-error';
    label.textContent = 'Erreur synchro';
  } else {
    dot.className = 'sync-indicator is-synced';
    label.textContent = pending ? `En attente (${pending})` : 'Synchronisé';
  }

  const inboxCount = parseInbox(store.getFile('taches/inbox.md')).length;
  const inboxBadge = document.getElementById('badge-inbox-rail');
  if (inboxBadge) {
    inboxBadge.hidden = inboxCount === 0;
    inboxBadge.textContent = String(inboxCount);
  }

  const altRelances = parseAlternance(store.getFile('notes/alternance.md')).filter((a) => {
    if (a.statut === 'Archivé' || a.statut === 'Offre') return false;
    const d = daysUntil(a.relance);
    return a.statut === 'Relance' || (d !== null && d <= 0);
  }).length;
  const altBadge = document.getElementById('badge-alt-rail');
  if (altBadge) {
    altBadge.hidden = altRelances === 0;
    altBadge.textContent = String(altRelances);
  }

  const missingWeeklyFeeds = ACTUALITE_FEEDS.filter(
    (f) => !hasCurrentWeekEdition(state.actualiteFeedsData[f.id] || getCachedFeed(f.id))
  ).length;
  const actuBadge = document.getElementById('badge-actu-rail');
  if (actuBadge) {
    actuBadge.hidden = missingWeeklyFeeds === 0;
    actuBadge.textContent = missingWeeklyFeeds > 1 ? `${missingWeeklyFeeds} sem.` : 'Hebdo';
  }
}

const VIEW_TITLES = {
  accueil: 'Accueil — Jarvis',
  planning: 'Emploi du temps — Jarvis',
  taches: 'Tâches — Jarvis',
  alternance: 'Alternance — Jarvis',
  partiels: 'Partiels — Jarvis',
  actualite: 'Actualité — Jarvis',
  notes: 'Notes & Journal — Jarvis',
};

function switchView(viewName) {
  state.currentView = viewName;
  document.title = VIEW_TITLES[viewName] || 'Jarvis — Assistant de Mathis';
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.view === viewName);
  });
  renderCurrentView();
}

function renderCurrentView() {
  const stage = document.getElementById('main-stage');
  if (!stage) return;
  stage.classList.toggle(
    'is-wide',
    state.currentView === 'planning' || state.currentView === 'accueil' || state.currentView === 'actualite'
  );
  stage.replaceChildren();

  switch (state.currentView) {
    case 'accueil':
      renderAccueilView(stage);
      break;
    case 'planning':
      renderPlanningView(stage);
      break;
    case 'taches':
      renderTachesView(stage);
      break;
    case 'alternance':
      renderAlternanceView(stage);
      break;
    case 'partiels':
      renderPartielsView(stage);
      break;
    case 'actualite':
      renderActualiteView(stage);
      break;
    case 'notes':
      renderNotesView(stage);
      break;
    default:
      renderAccueilView(stage);
  }

  updateSyncAndBadges();
}

function boot() {
  initNeuralSphere(document.getElementById('neural-sphere-bg'));

  setInterval(() => {
    const clock = document.getElementById('live-clock');
    if (clock) {
      clock.textContent = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    }
  }, 15000);

  setupDialogs();
  setupICSModal();
  setupSettingsModal();
  setupChatModal();

  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  store.subscribe(() => renderCurrentView());

  renderCurrentView();
  renderChatMessages();

  // Rafraîchit automatiquement l'emploi du temps au démarrage si un lien est déjà enregistré
  const savedUrl = getSavedScheduleUrl(store.getFile('notes/emploi-du-temps.md'));
  if (savedUrl) {
    fetchAndCacheScheduleFromUrl(savedUrl)
      .then(async (events) => {
        await syncDetectedExamsToPartiels(events);
        renderCurrentView();
      })
      .catch(() => {});
  } else {
    const cached = getCachedICSEvents();
    if (cached.length > 0) {
      syncDetectedExamsToPartiels(cached).catch(() => {});
    }
  }

  if (store.isGitHubConfigured()) {
    store.pullAllFromGitHub().catch(() => {});
  }

  loadAgentVeille({ forceRefresh: false })
    .then((data) => {
      state.veilleData = data;
      renderCurrentView();
    })
    .catch(() => {});

  for (const feed of ACTUALITE_FEEDS) {
    loadActualiteFeed(feed.id, { forceRefresh: false })
      .then((data) => {
        state.actualiteFeedsData[feed.id] = data;
        renderCurrentView();
      })
      .catch(() => {});
  }

  loadConsignesFromLocalDisk().catch(() => {});

  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

boot();
