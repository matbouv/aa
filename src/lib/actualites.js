import { store } from './github-storage.js';

const ACTUALITES_CACHE_PREFIX = 'jarvis_actualites_v1_';

/**
 * Registre extensible des flux d'actualités (sous-onglets de l'onglet « Actualité »).
 * Pour ajouter un nouveau thème plus tard, il suffit d'insérer une entrée dans ce tableau.
 */
export const ACTUALITE_FEEDS = [
  {
    id: 'marches-financiers',
    slug: 'marches',
    label: 'Marchés financiers',
    shortLabel: 'Marchés financiers',
    cadenceLabel: 'Synthèse hebdomadaire',
    storageJsonPath: 'notes/actualites-marches.json',
    storageMarkdownPath: 'notes/actualites-marches.md',
    publicSeedUrl: './actualites-marches-seed.json',
    description:
      'Panorama hebdomadaire complet : banques centrales & taux, actions US/Europe, devises & souverains, matières premières, catalyseurs macro et angles entretiens Front Office / QIS.',
    aiPromptTopic: `l'ensemble de l'actualité des marchés financiers de la semaine écoulée :
1. Banques centrales & Courbes de taux (Fed, BCE, BoJ, BoE, inflation, rendements souverains US 2Y/10Y, Bund, OAT)
2. Marchés Actions US, Europe & Corporate (S&P 500, Nasdaq/IA, CAC 40, Euro Stoxx, publications ou opérations majeures)
3. Devises (FX), Crédit & Risque souverain (DXY, EUR/USD, spreads)
4. Matières premières, Énergie, Or & Géopolitique
5. Catalyseurs clés à surveiller la semaine prochaine (dates exactes YYYY-MM-DD si connues)
6. Angles tactiques pour entretiens en finance de marché (Structuration Produits Structurés, QIS, Commando Quant Front Office)`,
  },
];

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

function toISODateLocal(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getISOWeekInfo(refDate = new Date()) {
  const d = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
  const dayNum = d.getDay() || 7; // Lundi = 1 ... Dimanche = 7

  const monday = new Date(d);
  monday.setDate(d.getDate() - dayNum + 1);

  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);

  const thursday = new Date(monday);
  thursday.setDate(monday.getDate() + 3);

  const yearStart = new Date(thursday.getFullYear(), 0, 1);
  const weekNo = Math.ceil(((thursday - yearStart) / 86400000 + 1) / 7);
  const weekStr = String(weekNo).padStart(2, '0');
  const isoYear = thursday.getFullYear();
  const weekId = `${isoYear}-W${weekStr}`;

  const fmtShort = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
  const fmtEnd = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
  const periodLabel = `Semaine ${weekNo} · ${fmtShort.format(monday)} – ${fmtEnd.format(sunday)}`;

  return {
    weekId,
    weekNumber: weekNo,
    isoYear,
    mondayISO: toISODateLocal(monday),
    sundayISO: toISODateLocal(sunday),
    periodLabel,
  };
}

export function getFeedConfig(feedId) {
  return ACTUALITE_FEEDS.find((f) => f.id === feedId) || ACTUALITE_FEEDS[0];
}

function normalizeEdition(ed) {
  if (!ed || typeof ed !== 'object') return null;
  return {
    weekId: String(ed.weekId || '').trim() || getISOWeekInfo().weekId,
    periodLabel: String(ed.periodLabel || '').trim() || getISOWeekInfo().periodLabel,
    mondayISO: String(ed.mondayISO || '').trim(),
    sundayISO: String(ed.sundayISO || '').trim(),
    generatedAt: ed.generatedAt || new Date().toISOString(),
    headline: String(ed.headline || 'Synthèse hebdomadaire').trim(),
    regime: String(ed.regime || '').trim(),
    sentiment: ['haussier', 'baissier', 'neutre-prudent', 'volatil'].includes(ed.sentiment)
      ? ed.sentiment
      : 'neutre-prudent',
    executiveSummary: String(ed.executiveSummary || '').trim(),
    keyMetrics: Array.isArray(ed.keyMetrics)
      ? ed.keyMetrics
          .filter((m) => m && m.label && m.value)
          .map((m) => ({
            label: String(m.label).trim(),
            value: String(m.value).trim(),
            trend: String(m.trend || '').trim(),
            tone: ['up', 'down', 'neutral'].includes(m.tone) ? m.tone : 'neutral',
          }))
      : [],
    sections: Array.isArray(ed.sections)
      ? ed.sections
          .filter((s) => s && s.category)
          .map((s) => ({
            category: String(s.category).trim(),
            summary: String(s.summary || '').trim(),
            highlights: Array.isArray(s.highlights) ? s.highlights.map((h) => String(h).trim()).filter(Boolean) : [],
          }))
      : [],
    catalysts: Array.isArray(ed.catalysts)
      ? ed.catalysts
          .filter((c) => c && c.title)
          .map((c) => ({
            date: String(c.date || '').trim(),
            title: String(c.title).trim(),
            impact: String(c.impact || '').trim(),
          }))
      : [],
    interviewAngles: Array.isArray(ed.interviewAngles)
      ? ed.interviewAngles.map((a) => String(a).trim()).filter(Boolean)
      : [],
    sources: Array.isArray(ed.sources)
      ? ed.sources
          .filter((src) => src && (src.title || src.domain || src.url))
          .map((src) => ({
            title: String(src.title || src.domain || 'Source marché').trim(),
            domain: String(src.domain || '').trim(),
            url: String(src.url || '').trim(),
          }))
      : [],
  };
}

export function normalizeFeedPayload(feedId, raw, sourceLabel = 'local') {
  const feed = getFeedConfig(feedId);
  const editionsMap = new Map();
  const rawEditions = Array.isArray(raw?.editions) ? raw.editions : [];

  for (const item of rawEditions) {
    const norm = normalizeEdition(item);
    if (norm && !editionsMap.has(norm.weekId)) {
      editionsMap.set(norm.weekId, norm);
    }
  }

  const editions = Array.from(editionsMap.values()).sort((a, b) => b.weekId.localeCompare(a.weekId));
  return {
    feedId: feed.id,
    updatedAt: raw?.updatedAt || editions[0]?.generatedAt || null,
    sourceLabel,
    editions,
  };
}

export function serializeFeedToMarkdown(feedConfig, payload) {
  const lines = [
    `# Actualités — ${feedConfig.label}`,
    '',
    `> ${feedConfig.description}`,
    '',
  ];

  for (const ed of payload.editions || []) {
    lines.push(`## ${ed.weekId} — ${ed.headline}`);
    lines.push(`- **Période** : ${ed.periodLabel}`);
    if (ed.regime) lines.push(`- **Régime de marché** : ${ed.regime}`);
    lines.push('');
    if (ed.executiveSummary) {
      lines.push(ed.executiveSummary);
      lines.push('');
    }
    if (ed.keyMetrics?.length) {
      lines.push('### Repères clés');
      for (const m of ed.keyMetrics) {
        lines.push(`- **${m.label}** : ${m.value}${m.trend ? ` *(${m.trend})*` : ''}`);
      }
      lines.push('');
    }
    for (const sec of ed.sections || []) {
      lines.push(`### ${sec.category}`);
      if (sec.summary) lines.push(sec.summary);
      for (const h of sec.highlights || []) {
        lines.push(`- ${h}`);
      }
      lines.push('');
    }
    if (ed.catalysts?.length) {
      lines.push('### Catalyseurs à surveiller');
      for (const c of ed.catalysts) {
        lines.push(`- ${c.date ? `**[${c.date}]** ` : ''}${c.title}${c.impact ? ` — ${c.impact}` : ''}`);
      }
      lines.push('');
    }
    if (ed.interviewAngles?.length) {
      lines.push('### Angle Entretiens (Structuration / QIS / Front Office)');
      for (const angle of ed.interviewAngles) {
        lines.push(`- ${angle}`);
      }
      lines.push('');
    }
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

export function getCachedFeed(feedId) {
  const cached = readJSON(`${ACTUALITES_CACHE_PREFIX}${feedId}`, null);
  if (cached) return normalizeFeedPayload(feedId, cached, cached.sourceLabel || 'cache');

  const feed = getFeedConfig(feedId);
  const storedJson = store.getFile(feed.storageJsonPath);
  if (storedJson) {
    try {
      return normalizeFeedPayload(feedId, JSON.parse(storedJson), 'Workspace');
    } catch {}
  }
  return normalizeFeedPayload(feedId, { editions: [] }, 'vide');
}

export function hasCurrentWeekEdition(payload, refDate = new Date()) {
  const { weekId } = getISOWeekInfo(refDate);
  return Boolean(payload?.editions?.some((e) => e.weekId === weekId));
}

export async function loadActualiteFeed(feedId, { forceRefresh = false } = {}) {
  const feed = getFeedConfig(feedId);
  const cacheKey = `${ACTUALITES_CACHE_PREFIX}${feed.id}`;

  // 1. Pont local Vite (disque PC)
  try {
    const res = await fetch(`./__actualites?slug=${encodeURIComponent(feed.slug)}${forceRefresh ? '&t=' + Date.now() : ''}`, {
      cache: 'no-store',
    });
    if (res.ok) {
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const parsed = await res.json();
        if (parsed && Array.isArray(parsed.editions)) {
          const normalized = normalizeFeedPayload(feed.id, parsed, 'Disque local PC');
          store.files[feed.storageJsonPath] = JSON.stringify(normalized, null, 2);
          store.persistLocal();
          writeJSON(cacheKey, normalized);
          return normalized;
        }
      }
    }
  } catch {}

  // 2. Fichier synchronisé via GitHub privé dans le store (notes/actualites-*.json)
  const storedJson = store.getFile(feed.storageJsonPath);
  if (storedJson) {
    try {
      const parsed = JSON.parse(storedJson);
      if (Array.isArray(parsed?.editions) && parsed.editions.length > 0) {
        const normalized = normalizeFeedPayload(feed.id, parsed, 'Workspace GitHub');
        writeJSON(cacheKey, normalized);
        return normalized;
      }
    } catch {}
  }

  // 3. Seed statique embarqué au build (./actualites-*-seed.json)
  try {
    const seedRes = await fetch(feed.publicSeedUrl, { cache: 'no-store' });
    if (seedRes.ok) {
      const ct = seedRes.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const parsed = await seedRes.json();
        const normalized = normalizeFeedPayload(feed.id, parsed, 'Édition embarquée');
        writeJSON(cacheKey, normalized);
        return normalized;
      }
    }
  } catch {}

  return getCachedFeed(feed.id);
}

export async function saveEditionToFeed(feedId, newEdition) {
  const feed = getFeedConfig(feedId);
  const current = getCachedFeed(feed.id);
  const normalizedEdition = normalizeEdition(newEdition);

  const remaining = (current.editions || []).filter((e) => e.weekId !== normalizedEdition.weekId);
  const merged = normalizeFeedPayload(
    feed.id,
    {
      feedId: feed.id,
      updatedAt: new Date().toISOString(),
      editions: [normalizedEdition, ...remaining],
    },
    'Synchronisé'
  );

  const jsonContent = JSON.stringify(merged, null, 2);
  const mdContent = serializeFeedToMarkdown(feed, merged);

  writeJSON(`${ACTUALITES_CACHE_PREFIX}${feed.id}`, merged);

  // Persistance disque local PC (si serveur Vite actif)
  fetch('./__actualites', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      slug: feed.slug,
      jsonContent,
      mdContent,
    }),
  }).catch(() => {});

  // Persistance Workspace + GitHub privé (sans écraser l'historique des semaines précédentes)
  await store.writeMultipleFiles(
    {
      [feed.storageJsonPath]: jsonContent,
      [feed.storageMarkdownPath]: mdContent,
    },
    `Actualités ${feed.label} (${normalizedEdition.weekId})`
  );

  return merged;
}

export function buildActualitesSummaryForAI() {
  const lines = [];
  for (const feed of ACTUALITE_FEEDS) {
    const data = getCachedFeed(feed.id);
    const latest = data?.editions?.[0];
    if (!latest) continue;
    lines.push(`[${feed.label} — ${latest.weekId}] ${latest.headline} : ${latest.executiveSummary}`);
  }
  return lines.join('\n');
}
