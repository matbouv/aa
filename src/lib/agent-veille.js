import { store } from './github-storage.js';

const VEILLE_CACHE_KEY = 'jarvis_agent_veille_v1';
const VEILLE_DISMISSED_KEY = 'jarvis_agent_veille_dismissed_v1';
const VEILLE_OVERRIDES_KEY = 'jarvis_agent_category_overrides_v1';

export const AGENT_SHEET_URL = '';
export const AGENT_REPO_URL = '';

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

function decodeBase64UTF8(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}

export function cleanTextSnippet(raw) {
  return String(raw || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/<[^>]*$/g, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function getCategoryOverrides() {
  const local = readJSON(VEILLE_OVERRIDES_KEY, {});
  let fileOverrides = {};
  const storedFile = store.getFile('notes/veille-overrides.json');
  if (storedFile) {
    try {
      const parsed = JSON.parse(storedFile);
      if (parsed && typeof parsed === 'object') fileOverrides = parsed;
    } catch {}
  }
  return { ...fileOverrides, ...(local && typeof local === 'object' ? local : {}) };
}

function normalizeVeillePayload(data, sourceLabel = 'local') {
  const overrides = getCategoryOverrides();
  const rawOffers = Array.isArray(data?.offers) ? data.offers : [];
  const catRank = { A: 0, B: 1, C: 2, Exclue: 3 };

  const offers = rawOffers
    .map((o, idx) => {
      const id = o.id || `veille-${idx}`;
      const baseCat = o.originalCategorie || o.categorie || 'C';
      const overrideCat = overrides[id];
      const finalCat = overrideCat && ['A', 'B', 'C'].includes(overrideCat) ? overrideCat : o.categorie || 'C';
      return {
        ...o,
        id,
        score: Number.isFinite(Number(o.score)) ? Number(o.score) : 0,
        originalCategorie: baseCat,
        categorie: finalCat,
        manualOverride: Boolean(overrideCat && ['A', 'B', 'C'].includes(overrideCat)) || Boolean(o.manualOverride),
        missions: cleanTextSnippet(o.missions),
      };
    })
    .sort((a, b) => {
      const rA = catRank[a.categorie] ?? 9;
      const rB = catRank[b.categorie] ?? 9;
      if (rA !== rB) return rA - rB;
      if (b.score !== a.score) return b.score - a.score;
      return String(b.date_publication || '').localeCompare(String(a.date_publication || ''));
    });

  const counts = {
    A: offers.filter((o) => o.categorie === 'A').length,
    B: offers.filter((o) => o.categorie === 'B').length,
    C: offers.filter((o) => o.categorie === 'C').length,
    Exclue: offers.filter((o) => o.categorie === 'Exclue').length,
    total: offers.length,
  };

  return {
    updatedAt: data?.updatedAt || null,
    sheetUrl: data?.sheetUrl || AGENT_SHEET_URL,
    repoUrl: data?.repoUrl || AGENT_REPO_URL,
    sourceLabel,
    counts,
    offers,
  };
}

export async function setOfferCategoryOverride(offerId, newCategory, currentVeilleData) {
  const current = getCategoryOverrides();
  if (newCategory && ['A', 'B', 'C'].includes(newCategory)) {
    current[offerId] = newCategory;
  } else {
    delete current[offerId];
  }
  writeJSON(VEILLE_OVERRIDES_KEY, current);

  const updated = normalizeVeillePayload(
    currentVeilleData || getCachedVeille() || { offers: [] },
    currentVeilleData?.sourceLabel || 'local'
  );
  writeJSON(VEILLE_CACHE_KEY, updated);

  // Persistance locale sur disque (serveur Vite PC)
  fetch('./__agent_override', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: offerId, category: newCategory }),
  }).catch(() => {});

  // Persistance GitHub privée si configurée (iPad 24h/24)
  if (store.isGitHubConfigured()) {
    store
      .writeFile(
        'notes/veille-overrides.json',
        JSON.stringify(current, null, 2),
        `Reclassement offre ${offerId} -> Cat. ${newCategory || 'auto'}`
      )
      .catch(() => {});
  }

  return updated;
}

export function getCachedVeille() {
  const cached = readJSON(VEILLE_CACHE_KEY, null);
  return cached ? normalizeVeillePayload(cached, cached.sourceLabel || 'cache') : null;
}

export function getDismissedOfferIds() {
  const list = readJSON(VEILLE_DISMISSED_KEY, []);
  return Array.isArray(list) ? list : [];
}

export function toggleDismissOffer(id) {
  const current = new Set(getDismissedOfferIds());
  if (current.has(id)) current.delete(id);
  else current.add(id);
  const next = Array.from(current);
  writeJSON(VEILLE_DISMISSED_KEY, next);
  return next;
}

export async function loadAgentVeille({ forceRefresh = false } = {}) {
  // 1. Pont local Vite (direct Google Sheet + GitHub candidatures via PC)
  try {
    const res = await fetch(`./__agent_veille${forceRefresh ? '?refresh=1' : ''}`, { cache: 'no-store' });
    if (res.ok) {
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const data = await res.json();
        if (!data?.error && Array.isArray(data?.offers)) {
          const normalized = normalizeVeillePayload(data, 'Google Sheet & Agent GitHub');
          writeJSON(VEILLE_CACHE_KEY, normalized);
          return normalized;
        }
      }
    }
  } catch {}

  // 2. Lecture directe du feed sur le dépôt privé agent-alternance-iasd (mode Cloud iPad 24h/24)
  if (store.isGitHubConfigured() && navigator.onLine) {
    const cfg = store.getConfig();
    try {
      const apiUrl = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/agent-alternance-iasd/contents/storage/offers_feed.json`;
      const ghRes = await fetch(apiUrl, {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${cfg.githubToken.trim()}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
      });
      if (ghRes.ok) {
        const meta = await ghRes.json();
        const parsed = JSON.parse(decodeBase64UTF8(meta.content));
        const normalized = normalizeVeillePayload(parsed, 'GitHub agent-alternance-iasd');
        writeJSON(VEILLE_CACHE_KEY, normalized);
        return normalized;
      }
    } catch {}
  }

  // 3. Fichier synchronisé via le dépôt privé mon-assistant (notes/veille-agent.json)
  const storedJson = store.getFile('notes/veille-agent.json');
  if (storedJson) {
    try {
      const parsed = JSON.parse(storedJson);
      const normalized = normalizeVeillePayload(parsed, 'Workspace GitHub');
      writeJSON(VEILLE_CACHE_KEY, normalized);
      return normalized;
    } catch {}
  }

  // 4. Snapshot embarqué au build (./veille-agent-seed.json)
  try {
    const seedRes = await fetch('./veille-agent-seed.json', { cache: 'no-store' });
    if (seedRes.ok) {
      const parsed = await seedRes.json();
      const normalized = normalizeVeillePayload(parsed, 'Instantané embarqué');
      writeJSON(VEILLE_CACHE_KEY, normalized);
      return normalized;
    }
  } catch {}

  return getCachedVeille() || normalizeVeillePayload({ offers: [] }, 'Aucune source');
}

export function buildVeilleSummaryForAI(limit = 5) {
  const veille = getCachedVeille();
  if (!veille || !veille.offers.length) return '';
  const dismissed = new Set(getDismissedOfferIds());
  const top = veille.offers
    .filter((o) => !dismissed.has(o.id) && (o.categorie === 'A' || o.categorie === 'B'))
    .slice(0, limit);
  if (!top.length) return '';

  return top
    .map(
      (o) =>
        `- [Cat. ${o.categorie} - ${o.score}/100] ${o.entreprise} — ${o.intitule} (${o.lieu || 'IDF'}) | Action : ${o.action_recommandee || 'À examiner'}`
    )
    .join('\n');
}

/* ==========================================================================
 * CONSIGNES POUR L'AGENT MATINAL (notes/consignes-agent-alternance.md)
 * ========================================================================== */

function extractBulletValues(sectionBody) {
  return String(sectionBody || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*-\s*/, '').trim())
    .filter((l) => l && !l.startsWith('<!--'));
}

export function parseConsignesMarkdown(markdown) {
  const text = String(markdown || '');
  const sections = {
    instructions: [],
    boostKeywords: [],
    excludeKeywords: [],
    extraCompanies: [],
    history: [],
  };

  let current = '';
  const buckets = {
    instructions: [],
    boost: [],
    exclude: [],
    companies: [],
    history: [],
  };

  for (const line of text.split(/\r?\n/)) {
    const h2 = line.match(/^##\s+(.+)$/);
    if (h2) {
      const title = h2[1].trim().toLowerCase();
      if (title.includes('instruction')) current = 'instructions';
      else if (title.includes('privilégier') || title.includes('privilegier')) current = 'boost';
      else if (title.includes('exclure')) current = 'exclude';
      else if (title.includes('entreprise')) current = 'companies';
      else if (title.includes('historique')) current = 'history';
      else current = '';
      continue;
    }
    if (current) buckets[current].push(line);
  }

  sections.instructions = extractBulletValues(buckets.instructions.join('\n'));
  sections.boostKeywords = extractBulletValues(buckets.boost.join('\n'));
  sections.excludeKeywords = extractBulletValues(buckets.exclude.join('\n'));
  sections.extraCompanies = extractBulletValues(buckets.companies.join('\n'));
  sections.history = extractBulletValues(buckets.history.join('\n'));
  return sections;
}

export function serializeConsignesMarkdown({ instructions = [], boostKeywords = [], excludeKeywords = [], extraCompanies = [], history = [] }) {
  const fmtList = (arr) => (arr.length ? arr.map((x) => `- ${x}`).join('\n') : '- ');
  return `# Consignes pour l'Agent Matinal Alternance (IASD)

> Directives personnalisées utilisées pour affiner le ciblage et le scoring de \`matbouv/agent-alternance-iasd\`.

## Instructions libres
${fmtList(instructions)}

## Mots-clés et postes à privilégier
${fmtList(boostKeywords)}

## Mots-clés ou secteurs à exclure
${fmtList(excludeKeywords)}

## Entreprises prioritaires à ajouter
${fmtList(extraCompanies)}

## Historique des directives
<!-- Les nouvelles directives datées s'ajoutent ci-dessous -->
${history.length ? history.map((x) => `- ${x}`).join('\n') : ''}
`;
}

export async function syncConsignesWithLocalDisk(content) {
  try {
    await fetch('./__save_consignes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
    });
  } catch {}
}

export async function loadConsignesFromLocalDisk() {
  try {
    const res = await fetch('./__save_consignes', { cache: 'no-store' });
    if (res.ok) {
      const text = await res.text();
      if (text && text.includes('# Consignes')) {
        store.files['notes/consignes-agent-alternance.md'] = text;
        store.persistLocal();
        return text;
      }
    }
  } catch {}
  return store.getFile('notes/consignes-agent-alternance.md');
}
