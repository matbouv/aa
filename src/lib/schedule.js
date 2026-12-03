const ICS_CACHE_KEY = 'jarvis_ics_events_cache_v1';
const ICS_URL_KEY = 'jarvis_ics_url_v1';

function pad(n) {
  return String(n).padStart(2, '0');
}

function unescapeICS(val) {
  return String(val ?? '')
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function parseICSDateValue(rawVal) {
  const clean = String(rawVal || '').trim();
  // Journée entière : YYYYMMDD
  if (/^\d{8}$/.test(clean)) {
    const y = clean.slice(0, 4);
    const m = clean.slice(4, 6);
    const d = clean.slice(6, 8);
    return {
      date: `${y}-${m}-${d}`,
      time: 'Journée',
      sortMinutes: 0,
      allDay: true,
    };
  }

  // Date-heure : YYYYMMDDTHHMMSS(Z)
  const m = clean.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i);
  if (!m) return null;

  const [, ys, ms, ds, hhs, mms, sss, isUTC] = m;
  let dt;
  if (isUTC) {
    dt = new Date(Date.UTC(Number(ys), Number(ms) - 1, Number(ds), Number(hhs), Number(mms), Number(sss || 0)));
  } else {
    dt = new Date(Number(ys), Number(ms) - 1, Number(ds), Number(hhs), Number(mms), Number(sss || 0));
  }

  const date = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  const time = `${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
  return {
    date,
    time,
    sortMinutes: dt.getHours() * 60 + dt.getMinutes(),
    allDay: false,
  };
}

export function parseICSText(icsText) {
  if (!icsText || !icsText.includes('BEGIN:VCALENDAR')) {
    throw new Error('Ce contenu ne ressemble pas à un calendrier .ics valide.');
  }

  // Dépliage des lignes longues RFC 5545
  const unfolded = icsText.replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);

  const events = [];
  let cur = null;

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      cur = {};
      continue;
    }
    if (line === 'END:VEVENT') {
      if (cur && cur.start && cur.title) {
        events.push({
          title: cur.title,
          date: cur.start.date,
          startTime: cur.start.time,
          endTime: cur.end && !cur.end.allDay ? cur.end.time : '',
          allDay: cur.start.allDay,
          sortMinutes: cur.start.sortMinutes,
          location: cur.location || '',
          description: cur.description || '',
          source: 'ics',
        });
      }
      cur = null;
      continue;
    }
    if (!cur) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;

    const rawKey = line.slice(0, colonIdx).toUpperCase();
    const keyName = rawKey.split(';')[0];
    const value = line.slice(colonIdx + 1);

    if (keyName === 'SUMMARY') cur.title = unescapeICS(value);
    else if (keyName === 'LOCATION') cur.location = unescapeICS(value);
    else if (keyName === 'DESCRIPTION') cur.description = unescapeICS(value);
    else if (keyName === 'DTSTART') cur.start = parseICSDateValue(value);
    else if (keyName === 'DTEND') cur.end = parseICSDateValue(value);
  }

  return events.sort((a, b) => a.date.localeCompare(b.date) || a.sortMinutes - b.sortMinutes);
}

export function getSavedScheduleUrl(markdownContent = '') {
  const mdMatch = String(markdownContent).match(/-\s*\*\*URL\*\*\s*:\s*(\S+)/i);
  if (mdMatch && mdMatch[1]) return mdMatch[1].trim();
  try {
    return localStorage.getItem(ICS_URL_KEY) || '';
  } catch {
    return '';
  }
}

export function saveScheduleUrlLocal(url) {
  try {
    if (url) localStorage.setItem(ICS_URL_KEY, url.trim());
    else localStorage.removeItem(ICS_URL_KEY);
  } catch {}
}

export function getCachedICSEvents() {
  try {
    const raw = localStorage.getItem(ICS_CACHE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveCachedICSEvents(events) {
  try {
    localStorage.setItem(ICS_CACHE_KEY, JSON.stringify(events));
  } catch {}
}

export async function fetchAndCacheScheduleFromUrl(rawUrl) {
  const normalized = String(rawUrl || '').trim().replace(/^webcals?:\/\//i, 'https://');
  if (!normalized) throw new Error('Colle un lien commençant par https:// ou webcal://');

  let icsText = '';

  // 1. Essai via le proxy local Vite (évite les blocages CORS Zimbra / iCloud sur PC)
  try {
    const proxyRes = await fetch(`./__ics_proxy?url=${encodeURIComponent(normalized)}`);
    if (proxyRes.ok) {
      const candidate = await proxyRes.text();
      if (candidate.includes('BEGIN:VCALENDAR')) {
        icsText = candidate;
      }
    }
  } catch {}

  // 2. Essai direct en HTTPS (si hébergé sur GitHub Pages et que le serveur autorise CORS)
  if (!icsText) {
    const directRes = await fetch(normalized);
    if (!directRes.ok) {
      throw new Error(`Impossible de lire ce lien (code ${directRes.status}).`);
    }
    icsText = await directRes.text();
  }

  const events = parseICSText(icsText);
  saveScheduleUrlLocal(rawUrl.trim());
  saveCachedICSEvents(events);
  return events;
}

export function parseCustomScheduleMarkdown(markdown) {
  const lines = String(markdown ?? '').split(/\r?\n/);
  const items = [];
  lines.forEach((line, idx) => {
    const m = line.match(/^\s*-\s*\*\*(.+?)\*\*\s*\|(.*)$/);
    if (!m) return;
    const title = m[1].trim();
    const tail = m[2] || '';
    const getField = (label) => {
      const rx = new RegExp(`${label}\\s*:\\s*([^|]+)`, 'i');
      const fm = tail.match(rx);
      return fm ? fm[1].trim() : '';
    };
    const date = getField('Date');
    const startTime = getField('Début') || '09:00';
    const endTime = getField('Fin') || '';
    const location = getField('Salle');
    if (!date) return;
    const [hh, mm] = startTime.split(':').map(Number);
    items.push({
      id: `custom-${idx}`,
      lineIndex: idx,
      title,
      date,
      startTime,
      endTime,
      location,
      sortMinutes: (hh || 0) * 60 + (mm || 0),
      source: 'custom',
    });
  });
  return items;
}

export function writeScheduleMarkdown(url, customItems) {
  const header = `# Emploi du temps — Télécom Paris

> Fichier synchronisé avec l'onglet **Emploi du temps** de l'application.

## Lien d'abonnement (.ics / webcal)
- **URL** : ${url || ''}

## Créneaux personnalisés
<!-- Format : - **Intitulé** | Date : YYYY-MM-DD | Début : HH:MM | Fin : HH:MM | Salle : ... -->`;

  const body = customItems
    .map((it) => {
      const parts = [`- **${it.title}**`, `Date : ${it.date}`, `Début : ${it.startTime || '09:00'}`];
      if (it.endTime) parts.push(`Fin : ${it.endTime}`);
      if (it.location) parts.push(`Salle : ${it.location}`);
      return parts.join(' | ');
    })
    .join('\n');

  return body ? `${header}\n${body}\n` : `${header}\n`;
}

export function getMondayOfWeek(baseDate = new Date()) {
  const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());
  const day = d.getDay(); // 0 dimanche, 1 lundi...
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

export function addDaysISO(dateObj, offsetDays) {
  const d = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate() + offsetDays);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/* =========================================================================
 * CLASSIFICATION PAR MATIÈRE & DÉTECTION DES PARTIELS (ROUGE)
 * ========================================================================= */

export const SUBJECT_PALETTE = [
  { color: '#38bdf8', bg: 'rgba(14, 34, 62, 0.88)' }, // Bleu cyan
  { color: '#34d399', bg: 'rgba(10, 38, 34, 0.86)' }, // Émeraude
  { color: '#a78bfa', bg: 'rgba(30, 22, 58, 0.86)' }, // Violet
  { color: '#fbbf24', bg: 'rgba(48, 34, 10, 0.86)' }, // Ambre doré
  { color: '#f472b6', bg: 'rgba(52, 18, 42, 0.86)' }, // Rose
  { color: '#2dd4bf', bg: 'rgba(10, 40, 42, 0.86)' }, // Turquoise
  { color: '#fb923c', bg: 'rgba(52, 26, 12, 0.86)' }, // Orange
  { color: '#818cf8', bg: 'rgba(22, 26, 58, 0.86)' }, // Indigo
];

export const EXAM_STYLE = {
  color: '#f87171',
  bg: 'rgba(68, 18, 28, 0.90)',
};

export function isExamEvent(event) {
  const text = `${event?.title || ''} ${event?.description || ''}`.toLowerCase();
  return /\b(partiel|examen|exam|contr[oô]le|[eé]preuve|ds|rattrapage|soutenance|midterm|final|[eé]valuation)\b/i.test(text);
}

export function extractSubjectName(title) {
  let s = String(title || '').trim();
  // Retire le type de séance (CM, TD, TP, etc.) et les numéros de groupe
  s = s
    .replace(/\b(cm|td|tp|cours\s+magistral|travaux\s+dirig[eé]s|travaux\s+pratiques|petites?\s+classes?|amphi|pc|tutorat|groupe\s*\w*|gr\s*\d+)\b/gi, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s*[-–:|/]+\s*$/g, '')
    .replace(/^\s*[-–:|/]+\s*/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return s || String(title || 'Cours').trim();
}

export function getEventVisualStyle(event) {
  if (isExamEvent(event)) {
    return { isExam: true, subject: 'Partiel / Examen', ...EXAM_STYLE };
  }
  const subject = extractSubjectName(event?.title);
  const key = subject.toLowerCase();
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  const paletteEntry = SUBJECT_PALETTE[hash % SUBJECT_PALETTE.length];
  return { isExam: false, subject, ...paletteEntry };
}

export function extractExamEvents(events, minDateISO = '') {
  const now = new Date();
  const today = minDateISO || `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  return (events || [])
    .filter((ev) => isExamEvent(ev) && (!ev.date || ev.date >= today))
    .map((ev) => ({
      matiere: ev.title.replace(/^\s*(partiel|examen|exam|contr[oô]le)\s*[:-]?\s*/i, '').trim() || ev.title,
      rawTitle: ev.title,
      date: ev.date,
      heure: ev.startTime && ev.startTime.includes(':') ? ev.startTime : '09:00',
      salle: ev.location || '',
      notes: 'Détecté depuis l’emploi du temps',
    }));
}

export function getMonthGridDays(year, monthIndex) {
  const firstDay = new Date(year, monthIndex, 1);
  const startOffset = (firstDay.getDay() + 6) % 7; // Lundi = 0
  const gridStart = new Date(year, monthIndex, 1 - startOffset);
  const days = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    days.push({
      dateObj: d,
      iso: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
      inMonth: d.getMonth() === monthIndex,
      dayNumber: d.getDate(),
    });
  }
  // Coupe la dernière semaine si entièrement hors du mois
  const lastWeek = days.slice(35);
  if (lastWeek.every((d) => !d.inMonth)) {
    return days.slice(0, 35);
  }
  return days;
}
