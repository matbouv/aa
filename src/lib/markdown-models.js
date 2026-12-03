const FRENCH_MONTHS = [
  'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
  'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre',
];

export function todayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatFrenchDateLong(date = new Date()) {
  return new Intl.DateTimeFormat('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

export function frenchMonthHeader(isoDate = todayISO()) {
  const [y, m] = isoDate.split('-').map(Number);
  return `${FRENCH_MONTHS[(m || 1) - 1]} ${y}`;
}

export function daysUntil(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const [ty, tm, td] = todayISO().split('-').map(Number);
  const [y, m, d] = isoDate.split('-').map(Number);
  const t0 = Date.UTC(ty, tm - 1, td);
  const t1 = Date.UTC(y, m - 1, d);
  return Math.round((t1 - t0) / 86400000);
}

export function formatCountdown(isoDate) {
  const diff = daysUntil(isoDate);
  if (diff === null) return '';
  if (diff === 0) return 'JOUR J';
  if (diff > 0) return `J-${diff}`;
  return `J+${Math.abs(diff)}`;
}

/**
 * Parse a Markdown task line:
 * - [ ] **Title** — Échéance : 2026-12-15 | Contexte : ... *(capturé le 2026-12-02)*
 */
export function parseTaskLine(line, lineIndex, section = '') {
  const m = line.match(/^\s*-\s*\[([ xX])\]\s+(.+)$/);
  if (!m) return null;
  const done = m[1].toLowerCase() === 'x';
  let rest = m[2].trim();

  let capturedAt = '';
  const capMatch = rest.match(/\*\((?:capturé|terminée?)\s+le\s+(\d{4}-\d{2}-\d{2})\)\*\s*$/i);
  if (capMatch) {
    capturedAt = capMatch[1];
    rest = rest.slice(0, capMatch.index).trim();
  }

  let due = '';
  let context = '';

  const dueMatch = rest.match(/Échéance\s*:\s*(\d{4}-\d{2}-\d{2})/i);
  if (dueMatch) due = dueMatch[1];

  const ctxMatch = rest.match(/Contexte\s*:\s*([^|]+?)(?:\s*\||\s*$)/i);
  if (ctxMatch) context = ctxMatch[1].trim();

  let title = rest
    .split(/\s+—\s+|\s+\|\s+/)[0]
    .replace(/^\*\*(.+)\*\*$/, '$1')
    .trim();

  return {
    id: `${section}:${lineIndex}`,
    lineIndex,
    raw: line,
    done,
    title,
    due,
    context,
    capturedAt,
    section,
  };
}

export function formatTaskLine({ title, due = '', context = '', capturedAt = todayISO(), done = false, completedAt = '' }) {
  const cleanTitle = String(title || '').trim().replace(/^\*\*|\*\*$/g, '');
  const metaParts = [];
  if (due) metaParts.push(`Échéance : ${due}`);
  if (context) metaParts.push(`Contexte : ${context.trim()}`);
  const metaSuffix = metaParts.length ? ` — ${metaParts.join(' | ')}` : '';
  if (done) {
    const endDate = completedAt || todayISO();
    return `- [x] **${cleanTitle}**${metaSuffix} *(terminée le ${endDate})*`;
  }
  const capSuffix = capturedAt ? ` *(capturé le ${capturedAt})*` : '';
  return `- [ ] **${cleanTitle}**${metaSuffix}${capSuffix}`;
}

export const ENCOURS_SECTIONS = [
  { key: 'top3', heading: 'Priorités du jour (Top 3)', shortLabel: 'Priorités du jour' },
  { key: 'semaine', heading: 'Cette semaine', shortLabel: 'Cette semaine' },
  { key: 'attente', heading: 'En attente / Suivi', shortLabel: 'En attente' },
  { key: 'backlog', heading: 'Projets & Backlog actif', shortLabel: 'Projets de fond' },
];

export function parseEncours(markdown) {
  const lines = String(markdown ?? '').split(/\r?\n/);
  const result = {
    top3: [],
    semaine: [],
    attente: [],
    backlog: [],
  };

  let currentKey = 'backlog';
  let currentSubgroup = '';

  lines.forEach((line, idx) => {
    const h2 = line.match(/^##\s+(.+)$/);
    if (h2) {
      const title = h2[1].trim().toLowerCase();
      currentSubgroup = '';
      if (title.includes('priorité')) currentKey = 'top3';
      else if (title.includes('semaine')) currentKey = 'semaine';
      else if (title.includes('attente') || title.includes('suivi')) currentKey = 'attente';
      else currentKey = 'backlog';
      return;
    }
    const h3 = line.match(/^###\s+(.+)$/);
    if (h3) {
      currentSubgroup = h3[1].trim();
      return;
    }
    const task = parseTaskLine(line, idx, currentKey);
    if (task && !task.done) {
      task.subgroup = currentSubgroup;
      result[currentKey].push(task);
    }
  });

  return result;
}

export function parseInbox(markdown) {
  const lines = String(markdown ?? '').split(/\r?\n/);
  const items = [];
  lines.forEach((line, idx) => {
    const task = parseTaskLine(line, idx, 'inbox');
    if (task && !task.done) items.push(task);
  });
  return items;
}

export function parseArchive(markdown) {
  const lines = String(markdown ?? '').split(/\r?\n/);
  const items = [];
  let month = '';
  lines.forEach((line, idx) => {
    const h2 = line.match(/^##\s+(.+)$/);
    if (h2) {
      month = h2[1].trim();
      return;
    }
    const task = parseTaskLine(line, idx, 'archive');
    if (task) {
      task.month = month;
      items.push(task);
    }
  });
  return items;
}

export function insertTaskIntoEncours(markdown, sectionKey, taskObj) {
  const targetMeta = ENCOURS_SECTIONS.find((s) => s.key === sectionKey) || ENCOURS_SECTIONS[0];
  const lines = String(markdown ?? '').split(/\r?\n/);
  const newLine = formatTaskLine(taskObj);

  let sectionIdx = lines.findIndex((l) => l.startsWith('## ') && l.toLowerCase().includes(targetMeta.heading.slice(0, 10).toLowerCase()));
  if (sectionIdx === -1) {
    lines.push('', `## ${targetMeta.heading}`, newLine);
    return lines.join('\n');
  }

  let insertAt = sectionIdx + 1;
  while (insertAt < lines.length && lines[insertAt].trim().startsWith('<!--')) {
    insertAt++;
  }
  lines.splice(insertAt, 0, newLine);
  return lines.join('\n');
}

export function appendTaskToInbox(markdown, taskObj) {
  const lines = String(markdown ?? '').split(/\r?\n/);
  const newLine = formatTaskLine(taskObj);
  let sectionIdx = lines.findIndex((l) => /^##\s+/.test(l));
  if (sectionIdx === -1) {
    lines.push('', '## À trier', newLine);
    return lines.join('\n');
  }
  let insertAt = lines.length;
  while (insertAt > sectionIdx + 1 && lines[insertAt - 1].trim() === '') {
    insertAt--;
  }
  lines.splice(insertAt, 0, newLine);
  return lines.join('\n');
}

/**
 * Rule #3 GEMINI.md: Never delete completed tasks!
 * Remove active line from source file and archive it with completion date in archive.md.
 */
export function completeAndArchiveTask(sourceMarkdown, archiveMarkdown, lineIndex, completionDate = todayISO()) {
  const srcLines = String(sourceMarkdown ?? '').split(/\r?\n/);
  const rawLine = srcLines[lineIndex];
  const parsed = parseTaskLine(rawLine || '', lineIndex, 'src');
  if (!parsed) {
    return { updatedSource: sourceMarkdown, updatedArchive: archiveMarkdown };
  }

  srcLines.splice(lineIndex, 1);
  const archivedLine = formatTaskLine({
    title: parsed.title,
    due: parsed.due,
    context: parsed.context,
    done: true,
    completedAt: completionDate,
  });

  const archLines = String(archiveMarkdown ?? '').split(/\r?\n/);
  const monthTitle = frenchMonthHeader(completionDate);
  let monthIdx = archLines.findIndex((l) => l.trim().toLowerCase() === `## ${monthTitle.toLowerCase()}`);

  if (monthIdx === -1) {
    let firstH2 = archLines.findIndex((l) => l.startsWith('## '));
    if (firstH2 === -1) {
      archLines.push('', `## ${monthTitle}`, archivedLine);
    } else {
      archLines.splice(firstH2, 0, `## ${monthTitle}`, archivedLine, '');
    }
  } else {
    let insertAt = monthIdx + 1;
    while (insertAt < archLines.length && archLines[insertAt].trim().startsWith('<!--')) {
      insertAt++;
    }
    archLines.splice(insertAt, 0, archivedLine);
  }

  return {
    updatedSource: srcLines.join('\n'),
    updatedArchive: archLines.join('\n'),
    completedTask: parsed,
  };
}

export function moveTaskLineToEncoursSection(sourceMarkdown, encoursMarkdown, lineIndex, targetSectionKey, sameFile = false) {
  const srcLines = String(sourceMarkdown ?? '').split(/\r?\n/);
  const parsed = parseTaskLine(srcLines[lineIndex] || '', lineIndex, 'move');
  if (!parsed) return { updatedSource: sourceMarkdown, updatedEncours: encoursMarkdown };

  srcLines.splice(lineIndex, 1);
  const trimmedSource = srcLines.join('\n');
  const baseEncours = sameFile ? trimmedSource : encoursMarkdown;
  const updatedEncours = insertTaskIntoEncours(baseEncours, targetSectionKey, {
    title: parsed.title,
    due: parsed.due,
    context: parsed.context,
    capturedAt: parsed.capturedAt || todayISO(),
  });

  return {
    updatedSource: sameFile ? updatedEncours : trimmedSource,
    updatedEncours,
  };
}

/* =========================================================================
 * TRACKER ALTERNANCE (notes/alternance.md)
 * Format: - [Statut] **Entreprise** — Poste | Date : YYYY-MM-DD | Relance : YYYY-MM-DD | Contact : ... | Notes : ...
 * ========================================================================= */
export const ALTERNANCE_STATUSES = ['À postuler', 'Postulé', 'Relance', 'Entretien', 'Offre', 'Archivé'];

export function parseAlternance(markdown) {
  const lines = String(markdown ?? '').split(/\r?\n/);
  const items = [];
  lines.forEach((line, idx) => {
    const m = line.match(/^\s*-\s*\[([^\]]+)\]\s+\*\*(.+?)\*\*\s*(?:—\s*([^|]+))?(.*)$/);
    if (!m) return;
    const statut = m[1].trim();
    const entreprise = m[2].trim();
    const poste = (m[3] || '').trim();
    const tail = m[4] || '';

    const getField = (label) => {
      const rx = new RegExp(`${label}\\s*:\\s*([^|]+)`, 'i');
      const fm = tail.match(rx);
      return fm ? fm[1].trim() : '';
    };

    items.push({
      id: `alt-${idx}`,
      lineIndex: idx,
      statut: ALTERNANCE_STATUSES.includes(statut) ? statut : 'À postuler',
      entreprise,
      poste,
      date: getField('Date'),
      relance: getField('Relance'),
      contact: getField('Contact'),
      notes: getField('Notes'),
    });
  });
  return items;
}

export function serializeAlternanceItem(item) {
  const parts = [`- [${item.statut || 'À postuler'}] **${item.entreprise.trim()}** — ${(item.poste || 'Alternance').trim()}`];
  if (item.date) parts.push(`Date : ${item.date}`);
  if (item.relance) parts.push(`Relance : ${item.relance}`);
  if (item.contact) parts.push(`Contact : ${item.contact.trim()}`);
  if (item.notes) parts.push(`Notes : ${item.notes.trim()}`);
  return parts.join(' | ');
}

export function writeAlternanceItems(existingMarkdown, items) {
  const header = `# Suivi des Candidatures — Alternance

> Pipeline synchronisé entre le workspace PC et l'application iPad.
> **Statuts reconnus** : \`À postuler\` | \`Postulé\` | \`Relance\` | \`Entretien\` | \`Offre\` | \`Archivé\`

## Candidatures
<!-- Format : - [Statut] **Entreprise** — Poste | Date : YYYY-MM-DD | Relance : YYYY-MM-DD | Contact : ... | Notes : ... -->`;

  const body = items.map(serializeAlternanceItem).join('\n');
  return body ? `${header}\n${body}\n` : `${header}\n`;
}

/* =========================================================================
 * RADAR PARTIELS (notes/partiels.md)
 * Format: - **Matière** | Date : YYYY-MM-DD | Heure : HH:MM | Salle : ... | Cours : oui/non | TD : oui/non | Annales : oui/non | Notes : ...
 * ========================================================================= */
export function parsePartiels(markdown) {
  const lines = String(markdown ?? '').split(/\r?\n/);
  const items = [];
  lines.forEach((line, idx) => {
    const m = line.match(/^\s*-\s*\*\*(.+?)\*\*\s*(?:\|(.*)$|$)/);
    if (!m) return;
    const matiere = m[1].trim();
    const tail = m[2] || '';
    const getField = (label) => {
      const rx = new RegExp(`${label}\\s*:\\s*([^|]+)`, 'i');
      const fm = tail.match(rx);
      return fm ? fm[1].trim() : '';
    };
    const toBool = (val) => /^(oui|1|true|ok|x)$/i.test(val);

    items.push({
      id: `exam-${idx}`,
      lineIndex: idx,
      matiere,
      date: getField('Date'),
      heure: getField('Heure') || '09:00',
      salle: getField('Salle'),
      cours: toBool(getField('Cours')),
      td: toBool(getField('TD')),
      annales: toBool(getField('Annales')),
      notes: getField('Notes'),
    });
  });
  return items.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
}

export function serializePartielItem(item) {
  const parts = [`- **${item.matiere.trim()}**`];
  if (item.date) parts.push(`Date : ${item.date}`);
  if (item.heure) parts.push(`Heure : ${item.heure}`);
  if (item.salle) parts.push(`Salle : ${item.salle.trim()}`);
  parts.push(`Cours : ${item.cours ? 'oui' : 'non'}`);
  parts.push(`TD : ${item.td ? 'oui' : 'non'}`);
  parts.push(`Annales : ${item.annales ? 'oui' : 'non'}`);
  if (item.notes) parts.push(`Notes : ${item.notes.trim()}`);
  return parts.join(' | ');
}

export function writePartielsItems(items) {
  const header = `# Radar Partiels — 1A Télécom Paris

> Suivi des examens et progression des révisions synchronisé avec l'application iPad.

## Examens & Échéances
<!-- Format : - **Matière** | Date : YYYY-MM-DD | Heure : HH:MM | Salle : ... | Cours : non | TD : non | Annales : non | Notes : ... -->`;

  const body = items.map(serializePartielItem).join('\n');
  return body ? `${header}\n${body}\n` : `${header}\n`;
}
