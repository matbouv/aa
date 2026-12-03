import { defineConfig } from 'vite';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const NOTES_DIR = path.resolve(__dirname, '..', 'notes');
const WORKSPACE_NOTES_VEILLE = path.join(NOTES_DIR, 'veille-agent.json');
const PUBLIC_SEED_VEILLE = path.resolve(__dirname, 'public', 'veille-agent-seed.json');
const OVERRIDES_FILE = path.join(NOTES_DIR, 'veille-overrides.json');
const CONSIGNES_FILE = path.join(NOTES_DIR, 'consignes-agent-alternance.md');
const SYNC_SCRIPT = path.resolve(__dirname, 'scripts', 'sync-agent-veille.mjs');

function runSyncScript() {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [SYNC_SCRIPT], { cwd: __dirname, timeout: 45000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(stderr || err.message));
      else resolve(stdout);
    });
  });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw || '{}'));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function jarvisBridgePlugin() {
  return {
    name: 'jarvis-local-bridges',
    configureServer(server) {
      server.middlewares.use('/__ics_proxy', async (req, res) => {
        try {
          const reqUrl = new URL(req.url, 'http://localhost');
          const rawTarget = reqUrl.searchParams.get('url') || '';
          const normalized = rawTarget.trim().replace(/^webcals?:\/\//i, 'https://');
          const parsed = new URL(normalized);
          if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
            res.statusCode = 400;
            res.end('Protocole non pris en charge');
            return;
          }
          const upstream = await fetch(parsed.toString(), {
            headers: { Accept: 'text/calendar, text/plain, */*' },
          });
          if (!upstream.ok) {
            res.statusCode = upstream.status;
            res.end(`Erreur distante HTTP ${upstream.status}`);
            return;
          }
          const text = await upstream.text();
          res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
          res.statusCode = 200;
          res.end(text);
        } catch (err) {
          res.statusCode = 502;
          res.end(err.message || 'Impossible de récupérer le calendrier');
        }
      });

      server.middlewares.use('/__agent_veille', async (req, res) => {
        try {
          const reqUrl = new URL(req.url, 'http://localhost');
          const forceRefresh = reqUrl.searchParams.get('refresh') === '1';

          if (forceRefresh || !fs.existsSync(WORKSPACE_NOTES_VEILLE)) {
            await runSyncScript();
          }

          const raw = fs.readFileSync(WORKSPACE_NOTES_VEILLE, 'utf8');
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.statusCode = 200;
          res.end(raw);
        } catch (err) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.statusCode = 500;
          res.end(JSON.stringify({ error: err.message || 'Erreur lors de la synchronisation avec l’agent' }));
        }
      });

      server.middlewares.use('/__agent_override', async (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method not allowed');
          return;
        }
        try {
          const { id, category } = await readJsonBody(req);
          fs.mkdirSync(NOTES_DIR, { recursive: true });
          let overrides = {};
          if (fs.existsSync(OVERRIDES_FILE)) {
            try {
              overrides = JSON.parse(fs.readFileSync(OVERRIDES_FILE, 'utf8')) || {};
            } catch {}
          }
          if (id) {
            if (category && ['A', 'B', 'C'].includes(category)) {
              overrides[id] = category;
            } else {
              delete overrides[id];
            }
          }
          fs.writeFileSync(OVERRIDES_FILE, JSON.stringify(overrides, null, 2), 'utf8');

          let updatedPayload = null;
          if (fs.existsSync(WORKSPACE_NOTES_VEILLE)) {
            const data = JSON.parse(fs.readFileSync(WORKSPACE_NOTES_VEILLE, 'utf8'));
            const catRank = { A: 0, B: 1, C: 2, Exclue: 3 };
            data.offers = (data.offers || []).map((o) => {
              if (o.id !== id) return o;
              const orig = o.originalCategorie || o.categorie;
              if (category && ['A', 'B', 'C'].includes(category)) {
                return { ...o, originalCategorie: orig, categorie: category, manualOverride: true };
              }
              return { ...o, categorie: orig, manualOverride: false };
            }).sort((a, b) => {
              const rA = catRank[a.categorie] ?? 9;
              const rB = catRank[b.categorie] ?? 9;
              if (rA !== rB) return rA - rB;
              return (b.score || 0) - (a.score || 0);
            });
            data.counts = {
              A: data.offers.filter((o) => o.categorie === 'A').length,
              B: data.offers.filter((o) => o.categorie === 'B').length,
              C: data.offers.filter((o) => o.categorie === 'C').length,
              Exclue: data.offers.filter((o) => o.categorie === 'Exclue').length,
              total: data.offers.length,
            };
            const jsonStr = JSON.stringify(data, null, 2);
            fs.writeFileSync(WORKSPACE_NOTES_VEILLE, jsonStr, 'utf8');
            fs.writeFileSync(PUBLIC_SEED_VEILLE, jsonStr, 'utf8');
            updatedPayload = data;
          }

          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.statusCode = 200;
          res.end(JSON.stringify({ ok: true, overrides, payload: updatedPayload }));
        } catch (err) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.statusCode = 500;
          res.end(JSON.stringify({ error: err.message }));
        }
      });

      server.middlewares.use('/__save_consignes', async (req, res) => {
        try {
          if (req.method === 'GET') {
            const text = fs.existsSync(CONSIGNES_FILE) ? fs.readFileSync(CONSIGNES_FILE, 'utf8') : '';
            res.setHeader('Content-Type', 'text/plain; charset=utf-8');
            res.statusCode = 200;
            res.end(text);
            return;
          }
          if (req.method === 'POST') {
            const { content } = await readJsonBody(req);
            fs.mkdirSync(NOTES_DIR, { recursive: true });
            fs.writeFileSync(CONSIGNES_FILE, String(content || ''), 'utf8');
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.statusCode = 200;
            res.end(JSON.stringify({ ok: true }));
            return;
          }
          res.statusCode = 405;
          res.end('Method not allowed');
        } catch (err) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.statusCode = 500;
          res.end(JSON.stringify({ error: err.message }));
        }
      });

      server.middlewares.use('/__actualites', async (req, res) => {
        try {
          const reqUrl = new URL(req.url, 'http://localhost');
          if (req.method === 'GET') {
            const rawSlug = (reqUrl.searchParams.get('slug') || 'marches').replace(/[^a-z0-9-]/gi, '');
            const jsonPath = path.join(NOTES_DIR, `actualites-${rawSlug}.json`);
            if (!fs.existsSync(jsonPath)) {
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.statusCode = 404;
              res.end(JSON.stringify({ error: 'Not found' }));
              return;
            }
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.statusCode = 200;
            res.end(fs.readFileSync(jsonPath, 'utf8'));
            return;
          }

          if (req.method === 'POST') {
            const { slug, jsonContent, mdContent } = await readJsonBody(req);
            const safeSlug = String(slug || 'marches').replace(/[^a-z0-9-]/gi, '') || 'marches';
            fs.mkdirSync(NOTES_DIR, { recursive: true });
            const jsonPath = path.join(NOTES_DIR, `actualites-${safeSlug}.json`);
            const mdPath = path.join(NOTES_DIR, `actualites-${safeSlug}.md`);
            const seedPath = path.resolve(__dirname, 'public', `actualites-${safeSlug}-seed.json`);

            if (jsonContent) {
              fs.writeFileSync(jsonPath, String(jsonContent), 'utf8');
              fs.writeFileSync(seedPath, String(jsonContent), 'utf8');
            }
            if (mdContent) {
              fs.writeFileSync(mdPath, String(mdContent), 'utf8');
            }

            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.statusCode = 200;
            res.end(JSON.stringify({ ok: true }));
            return;
          }

          res.statusCode = 405;
          res.end('Method not allowed');
        } catch (err) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.statusCode = 500;
          res.end(JSON.stringify({ error: err.message }));
        }
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [jarvisBridgePlugin()],
  build: {
    target: 'esnext',
    outDir: 'dist',
    assetsDir: 'assets',
  },
  server: {
    port: 5173,
    host: true,
    allowedHosts: true,
  },
});
