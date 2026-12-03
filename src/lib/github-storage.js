const STORAGE_FILES_KEY = 'jarvis_workspace_files_v1';
const STORAGE_SHAS_KEY = 'jarvis_workspace_shas_v1';
const STORAGE_QUEUE_KEY = 'jarvis_offline_queue_v1';
const STORAGE_CONFIG_KEY = 'jarvis_cloud_config_v1';

export const DEFAULT_FILES = {
  'GEMINI.md': `# Règles Maîtres — Assistant Personnel Centralisé

## 1. Rôle, Posture et Style (« Jarvis »)
Tu es l'assistant personnel centralisé de Mathis (étudiant en 1re année à Télécom Paris).
- Tutoiement & Esprit « Jarvis » : calme, vif, analytique, loyal, flegme léger sans sacrifier la concision.
- Proactif & Stratège : priorise 1) Décrocher son alternance et 2) Réussir ses partiels à Télécom Paris.
- Gestionnaire d'énergie lucide : amplitude 08h00–23h00, 7j/7. Travail lourd en journée, tâches plus légères en fin de soirée.
- Garde-fous : validation explicite obligatoire avant tout envoi externe, modification d'agenda ou suppression. Archiver les tâches terminées sans jamais les effacer.`,

  'profil/identite.md': `# Profil & Identité

## Identité & Activité
- **Prénom** : Mathis
- **Métier / Rôle** : Étudiant ingénieur en 1re année (1A) à **Télécom Paris**
- **Horaires** : 7j/7, de **08h00 à 23h00**
- **Outils** : Gmail, Zimbra Télécom Paris, Calendrier Apple
- **Objectifs prioritaires** : 1) Décrocher une alternance | 2) Réussir les partiels de 1A`,

  'taches/inbox.md': `# Inbox — Capture rapide

> Zone de dépôt brut. Les éléments capturés à la volée arrivent ici avant d'être triés vers \`encours.md\`, \`notes/\` ou planifiés.
> **Convention** : \`- [ ] **Action** — Échéance : YYYY-MM-DD | Contexte : ... *(capturé le YYYY-MM-DD)*\`

## À trier
<!-- Les nouvelles captures rapides s'ajoutent ci-dessous -->
`,

  'taches/encours.md': `# Tâches en cours

> Priorités actives et engagements validés. Lorsqu'une tâche est terminée, la cocher (\`[x]\`), noter sa date de fin et la déplacer vers \`archive.md\` (ne jamais l'effacer).

## Priorités du jour (Top 3)
<!-- Maximum 3 tâches clés pour aujourd'hui -->

## Cette semaine
<!-- Tâches planifiées pour les prochains jours -->

## En attente / Suivi
<!-- Relances, réponses attendues, éléments délégués -->

## Projets & Backlog actif
<!-- Actions importantes à moyen terme non encore planifiées sur la semaine -->

### Axe 1 — Recherche d'alternance
- [ ] **Définir les postes cibles, le rythme d'alternance Télécom Paris et la liste d'entreprises prioritaires**
- [ ] **Mettre à jour et valider le CV + message d'approche type**

### Axe 2 — Partiels 1A Télécom Paris
- [ ] **Recenser les dates et matières des prochains partiels afin d'établir le rétroplanning de révision**
`,

  'taches/archive.md': `# Archive des tâches terminées

> Historique complet des réalisations. Aucune tâche accomplie n'est supprimée : elles sont déplacées ici avec leur date d'achèvement.

## Décembre 2026
<!-- Les tâches terminées s'ajoutent ci-dessous -->
`,

  'notes/alternance.md': `# Suivi des Candidatures — Alternance

> Pipeline synchronisé entre le workspace PC et l'application iPad.
> **Statuts reconnus** : \`À postuler\` | \`Postulé\` | \`Relance\` | \`Entretien\` | \`Offre\` | \`Archivé\`

## Candidatures
<!-- Format : - [Statut] **Entreprise** — Poste | Date : YYYY-MM-DD | Relance : YYYY-MM-DD | Contact : ... | Notes : ... -->
`,

  'notes/partiels.md': `# Radar Partiels — 1A Télécom Paris

> Suivi des examens et progression des révisions synchronisé avec l'application iPad.

## Examens & Échéances
<!-- Format : - **Matière** | Date : YYYY-MM-DD | Heure : HH:MM | Salle : ... | Cours : non | TD : non | Annales : non | Notes : ... -->
`,

  'notes/idees.md': `# Boîte à idées\n\n`,
  'notes/emploi-du-temps.md': `# Emploi du temps — Télécom Paris\n\n## Lien d'abonnement (.ics / webcal)\n- **URL** : \n\n## Créneaux personnalisés\n`,
  'notes/consignes-agent-alternance.md': `# Consignes pour l'Agent Matinal Alternance (IASD)

> Directives personnalisées utilisées pour affiner le ciblage et le scoring de \`matbouv/agent-alternance-iasd\`.

## Instructions libres
- Privilégier les postes en Structuration QIS, Commando Quant Front Office et Boutiques Produits Structurés.
- Exclure les offres de logistique, opérations B2B ou support client même si le mot « structuration » apparaît dans le texte.

## Mots-clés et postes à privilégier
- 

## Mots-clés ou secteurs à exclure
- 

## Entreprises prioritaires à ajouter
- 

## Historique des directives
<!-- Les nouvelles directives datées s'ajoutent ci-dessous -->
`,
};

function encodeUTF8Base64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function decodeUTF8Base64(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch (err) {
    console.warn('Stockage local saturé ou indisponible :', err);
  }
}

class WorkspaceStore {
  constructor() {
    const savedFiles = readJSON(STORAGE_FILES_KEY, null);
    this.files = savedFiles ? { ...DEFAULT_FILES, ...savedFiles } : { ...DEFAULT_FILES };
    this.shas = readJSON(STORAGE_SHAS_KEY, {});
    this.queue = readJSON(STORAGE_QUEUE_KEY, {});
    this.config = readJSON(STORAGE_CONFIG_KEY, {
      owner: 'matbouv',
      repo: 'mon-assistant',
      branch: 'main',
      githubToken: '',
      geminiKey: '',
      geminiModel: 'gemini-4-hydrogen',
    });
    this.syncState = 'idle'; // 'idle' | 'syncing' | 'synced' | 'offline' | 'error'
    this.lastSyncAt = null;
    this.lastError = '';
    this.listeners = new Set();

    window.addEventListener('online', () => {
      if (this.isGitHubConfigured()) this.flushQueue();
    });
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify() {
    for (const fn of this.listeners) fn(this);
  }

  getConfig() {
    return { ...this.config };
  }

  saveConfig(partial) {
    this.config = { ...this.config, ...partial };
    writeJSON(STORAGE_CONFIG_KEY, this.config);
    this.notify();
  }

  isGitHubConfigured() {
    return Boolean(this.config.owner && this.config.repo && this.config.githubToken);
  }

  isGeminiConfigured() {
    return Boolean(this.config.geminiKey);
  }

  getFile(path) {
    return this.files[path] ?? '';
  }

  listFiles(prefix = '') {
    return Object.keys(this.files)
      .filter((p) => !prefix || p.startsWith(prefix))
      .sort();
  }

  persistLocal() {
    writeJSON(STORAGE_FILES_KEY, this.files);
    writeJSON(STORAGE_SHAS_KEY, this.shas);
    writeJSON(STORAGE_QUEUE_KEY, this.queue);
  }

  async writeFile(path, content, commitMessage = `Mise à jour ${path} (iPad)`) {
    this.files[path] = content;
    this.queue[path] = { content, commitMessage, updatedAt: Date.now() };
    this.persistLocal();
    this.notify();

    if (this.isGitHubConfigured() && navigator.onLine) {
      await this.pushSingleFile(path, content, commitMessage);
    }
  }

  async writeMultipleFiles(entries, commitPrefix = 'Mise à jour Jarvis iPad') {
    for (const [path, content] of Object.entries(entries)) {
      this.files[path] = content;
      this.queue[path] = { content, commitMessage: `${commitPrefix} (${path})`, updatedAt: Date.now() };
    }
    this.persistLocal();
    this.notify();

    if (this.isGitHubConfigured() && navigator.onLine) {
      await this.flushQueue();
    }
  }

  ghHeaders() {
    return {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${this.config.githubToken.trim()}`,
      'X-GitHub-Api-Version': '2022-11-28',
    };
  }

  encodeRepoPath(path) {
    return path.split('/').map(encodeURIComponent).join('/');
  }

  async pushSingleFile(path, content, message) {
    const { owner, repo, branch } = this.config;
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${this.encodeRepoPath(path)}`;
    this.syncState = 'syncing';
    this.notify();

    try {
      let sha = this.shas[path];
      if (!sha) {
        const probe = await fetch(`${url}?ref=${encodeURIComponent(branch)}`, { headers: this.ghHeaders() });
        if (probe.ok) {
          const meta = await probe.json();
          sha = meta.sha;
        }
      }

      const body = {
        message,
        content: encodeUTF8Base64(content),
        branch,
      };
      if (sha) body.sha = sha;

      let res = await fetch(url, {
        method: 'PUT',
        headers: { ...this.ghHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      // Resolve SHA conflict automatically by fetching latest SHA
      if (res.status === 409) {
        const probe = await fetch(`${url}?ref=${encodeURIComponent(branch)}`, { headers: this.ghHeaders() });
        if (probe.ok) {
          const meta = await probe.json();
          body.sha = meta.sha;
          res = await fetch(url, {
            method: 'PUT',
            headers: { ...this.ghHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
        }
      }

      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.message || `Erreur GitHub HTTP ${res.status}`);
      }

      const data = await res.json();
      if (data?.content?.sha) {
        this.shas[path] = data.content.sha;
      }
      delete this.queue[path];
      this.syncState = 'synced';
      this.lastSyncAt = new Date();
      this.lastError = '';
      this.persistLocal();
      this.notify();
    } catch (err) {
      this.syncState = navigator.onLine ? 'error' : 'offline';
      this.lastError = err.message || 'Échec de synchronisation GitHub';
      this.persistLocal();
      this.notify();
    }
  }

  async flushQueue() {
    const pendingPaths = Object.keys(this.queue);
    for (const path of pendingPaths) {
      const item = this.queue[path];
      if (item) {
        await this.pushSingleFile(path, item.content, item.commitMessage);
      }
    }
  }

  async pullAllFromGitHub() {
    if (!this.isGitHubConfigured()) return;
    if (!navigator.onLine) {
      this.syncState = 'offline';
      this.notify();
      return;
    }

    this.syncState = 'syncing';
    this.lastError = '';
    this.notify();

    try {
      await this.flushQueue();

      const { owner, repo, branch } = this.config;
      const treeUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`;
      const treeRes = await fetch(treeUrl, { headers: this.ghHeaders() });

      if (!treeRes.ok) {
        const errData = await treeRes.json().catch(() => ({}));
        throw new Error(errData.message || `Impossible de lire le dépôt ${owner}/${repo} (${treeRes.status})`);
      }

      const treeData = await treeRes.json();
      const allowedPrefixes = ['profil/', 'taches/', 'notes/', 'journal/', 'skills/'];
      const mdEntries = (treeData.tree || []).filter(
        (node) =>
          node.type === 'blob' &&
          (node.path.endsWith('.md') ||
            node.path === 'notes/veille-agent.json' ||
            node.path === 'notes/veille-overrides.json' ||
            (node.path.startsWith('notes/actualites-') && node.path.endsWith('.json'))) &&
          (node.path === 'GEMINI.md' || allowedPrefixes.some((p) => node.path.startsWith(p)))
      );

      for (const node of mdEntries) {
        if (this.queue[node.path]) continue; // Keep unsynced local edit safe
        if (this.shas[node.path] === node.sha && this.files[node.path] !== undefined) continue;

        const blobUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${encodeURIComponent(node.sha)}`;
        const blobRes = await fetch(blobUrl, { headers: this.ghHeaders() });
        if (blobRes.ok) {
          const blob = await blobRes.json();
          this.files[node.path] = decodeUTF8Base64(blob.content);
          this.shas[node.path] = node.sha;
        }
      }

      this.syncState = 'synced';
      this.lastSyncAt = new Date();
      this.persistLocal();
      this.notify();
    } catch (err) {
      this.syncState = 'error';
      this.lastError = err.message || 'Erreur de synchronisation';
      this.notify();
      throw err;
    }
  }

  pendingCount() {
    return Object.keys(this.queue).length;
  }
}

export const store = new WorkspaceStore();
