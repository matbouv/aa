import { store } from './github-storage.js';
import { todayISO, formatFrenchDateLong } from './markdown-models.js';
import { buildVeilleSummaryForAI } from './agent-veille.js';
import { getISOWeekInfo, buildActualitesSummaryForAI } from './actualites.js';

let genaiModulePromise;
function loadGenAI() {
  genaiModulePromise ??= import('@google/genai');
  return genaiModulePromise;
}

async function getClientAndModel(tier = 'main') {
  const cfg = store.getConfig();
  if (!cfg.geminiKey) {
    throw new Error('Ajoute ta clé API Gemini dans Réglages pour activer le cerveau de Jarvis.');
  }
  const { GoogleGenAI } = await loadGenAI();
  const ai = new GoogleGenAI({ apiKey: cfg.geminiKey.trim() });
  const model = tier === 'fast' ? 'gemini-3.5-flash-lite' : (cfg.geminiModel || 'gemini-4-hydrogen');
  return { ai, model };
}

function safeParseJSON(raw) {
  const text = String(raw || '').trim();
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  return JSON.parse(cleaned || '{}');
}

function buildWorkspaceSystemInstruction() {
  const now = new Date();
  const timeStr = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const geminiRules = store.getFile('GEMINI.md');
  const identite = store.getFile('profil/identite.md');
  const encours = store.getFile('taches/encours.md');
  const inbox = store.getFile('taches/inbox.md');
  const alternance = store.getFile('notes/alternance.md');
  const partiels = store.getFile('notes/partiels.md');
  const veilleSummary = buildVeilleSummaryForAI(5);
  const actualitesSummary = buildActualitesSummaryForAI();

  return `${geminiRules}

---
CONTEXTE TEMPS RÉEL (iPad de Mathis) :
- Date actuelle : ${todayISO()} (${formatFrenchDateLong(now)})
- Heure locale : ${timeStr}

---
PROFIL (profil/identite.md) :
${identite}

---
TÂCHES EN COURS (taches/encours.md) :
${encours}

---
INBOX (taches/inbox.md) :
${inbox}

---
ALTERNANCE (notes/alternance.md) :
${alternance}
${veilleSummary ? `\n---\nVEILLE MATINALE AGENT ALTERNANCE (TOP PISTES) :\n${veilleSummary}\n` : ''}${actualitesSummary ? `\n---\nDERNIÈRE SYNTHÈSE D'ACTUALITÉ HEBDOMADAIRE :\n${actualitesSummary}\n` : ''}
---
PARTIELS (notes/partiels.md) :
${partiels}`;
}

export async function generateMorningBriefing() {
  const { ai, model } = await getClientAndModel('main');
  const skillBriefing = store.getFile('skills/briefing-matinal/SKILL.md');

  const response = await ai.interactions.create({
    model,
    system_instruction: `${buildWorkspaceSystemInstruction()}\n\nPROCÉDURE SKILL :\n${skillBriefing}`,
    input: `Génère mon briefing structuré pour aujourd'hui (${todayISO()}) en tenant compte de l'heure actuelle, de mes tâches en cours, de mon inbox, de mes candidatures d'alternance et de mes partiels à Télécom Paris.`,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          salutationJarvis: { type: 'string', description: 'Phrase d’ouverture concise façon Jarvis (1-2 phrases max)' },
          capDuJour: { type: 'string', description: 'Enjeu stratégique principal de la journée en 1 phrase' },
          top3: {
            type: 'array',
            description: 'Maximum 3 priorités majeures réalistes pour la journée',
            items: {
              type: 'object',
              properties: {
                titre: { type: 'string' },
                echeance: { type: 'string', description: 'YYYY-MM-DD ou vide' },
                creneauSuggere: { type: 'string', description: 'Ex: 08h30–11h00 (Haute densité)' },
              },
              required: ['titre', 'creneauSuggere'],
            },
          },
          quickWins: {
            type: 'array',
            items: { type: 'string' },
            description: 'Actions rapides (< 15 min)',
          },
          vigilance: { type: 'string', description: 'Alerte inbox, relance alternance, partiel proche ou rappel anti-surchauffe' },
        },
        required: ['salutationJarvis', 'capDuJour', 'top3', 'quickWins', 'vigilance'],
      },
    },
  });

  return safeParseJSON(response.output_text);
}

export async function analyzeQuickCapture(rawText) {
  const { ai, model } = await getClientAndModel('fast');
  const skillCapture = store.getFile('skills/capture-rapide/SKILL.md');

  const response = await ai.interactions.create({
    model,
    system_instruction: `${buildWorkspaceSystemInstruction()}\n\nPROCÉDURE SKILL :\n${skillCapture}\nConvertis toute date relative par rapport à aujourd'hui (${todayISO()}).`,
    input: `Analyse et structure ce texte brut déposé par Mathis :\n\n${rawText}`,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          syntheseJarvis: { type: 'string', description: 'Confirmation courte et nette façon Jarvis' },
          tachesInbox: {
            type: 'array',
            description: 'Tâches actionnables à ajouter dans taches/inbox.md (verbe à l’infinitif)',
            items: {
              type: 'object',
              properties: {
                titre: { type: 'string' },
                echeance: { type: 'string', description: 'Format YYYY-MM-DD ou chaîne vide' },
                contexte: { type: 'string' },
              },
              required: ['titre'],
            },
          },
          idees: {
            type: 'array',
            items: { type: 'string' },
            description: 'Idées courtes isolées pour notes/idees.md',
          },
          candidaturesAlternance: {
            type: 'array',
            description: 'Candidatures ou pistes d’alternance détectées',
            items: {
              type: 'object',
              properties: {
                entreprise: { type: 'string' },
                poste: { type: 'string' },
                statut: { type: 'string', description: 'À postuler | Postulé | Relance | Entretien | Offre' },
                relance: { type: 'string', description: 'YYYY-MM-DD ou vide' },
                notes: { type: 'string' },
              },
              required: ['entreprise', 'statut'],
            },
          },
          partielsDetectes: {
            type: 'array',
            description: 'Dates de partiels ou examens Télécom Paris détectés',
            items: {
              type: 'object',
              properties: {
                matiere: { type: 'string' },
                date: { type: 'string', description: 'YYYY-MM-DD' },
                heure: { type: 'string', description: 'HH:MM' },
                salle: { type: 'string' },
                notes: { type: 'string' },
              },
              required: ['matiere', 'date'],
            },
          },
          noteDetaillee: {
            type: 'object',
            description: 'Remplir uniquement si le texte contient un vrai compte-rendu ou cours à enregistrer dans notes/',
            properties: {
              activer: { type: 'boolean' },
              slug: { type: 'string', description: 'kebab-case sans date ni extension' },
              titre: { type: 'string' },
              contenuMarkdown: { type: 'string' },
            },
            required: ['activer'],
          },
          evenementsCalendrier: {
            type: 'array',
            description: 'Événements pouvant être exportés vers Calendrier Apple après validation',
            items: {
              type: 'object',
              properties: {
                titre: { type: 'string' },
                date: { type: 'string', description: 'YYYY-MM-DD' },
                heure: { type: 'string', description: 'HH:MM' },
                dureeMinutes: { type: 'number' },
                lieu: { type: 'string' },
              },
              required: ['titre', 'date'],
            },
          },
        },
        required: ['syntheseJarvis', 'tachesInbox', 'idees', 'candidaturesAlternance', 'partielsDetectes', 'noteDetaillee', 'evenementsCalendrier'],
      },
    },
  });

  return safeParseJSON(response.output_text);
}

export async function generateEveningReview() {
  const { ai, model } = await getClientAndModel('main');
  const archive = store.getFile('taches/archive.md');

  const response = await ai.interactions.create({
    model,
    system_instruction: `${buildWorkspaceSystemInstruction()}\n\nARCHIVE DES TÂCHES (taches/archive.md) :\n${archive}`,
    input: `Fais la clôture du soir pour aujourd'hui (${todayISO()}). Compare ce qui a été accompli aujourd'hui dans l'archive et ce qui reste en priorité dans encours.md. Sois lucide, concis et bienveillant sur le repos (rythme 08h-23h).`,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          bilanJournee: { type: 'string', description: 'Synthèse nette de la journée (2-3 phrases)' },
          prioriteDemain: { type: 'string', description: 'La priorité n°1 recommandée pour demain matin' },
          conseilRepos: { type: 'string', description: 'Rappel court sur la déconnexion / sommeil' },
        },
        required: ['bilanJournee', 'prioriteDemain', 'conseilRepos'],
      },
    },
  });

  return safeParseJSON(response.output_text);
}

export async function generateApplicationPitch(jobText) {
  const { ai, model } = await getClientAndModel('main');

  const response = await ai.interactions.create({
    model,
    system_instruction: buildWorkspaceSystemInstruction(),
    input: `Voici le texte d'une offre d'alternance. Rédige une accroche percutante adaptée au profil d'étudiant 1re année à Télécom Paris de Mathis :\n\n${jobText}`,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          entreprise: { type: 'string' },
          poste: { type: 'string' },
          contact: { type: 'string', description: 'Nom ou email du recruteur si mentionné, sinon vide' },
          messageLinkedIn: { type: 'string', description: 'Message court LinkedIn (< 300 caractères si possible)' },
          objetMail: { type: 'string' },
          corpsMail: { type: 'string' },
          pointsCles: {
            type: 'array',
            items: { type: 'string' },
            description: '3 atouts de Mathis (Télécom Paris 1A) à souligner',
          },
        },
        required: ['entreprise', 'poste', 'messageLinkedIn', 'objetMail', 'corpsMail', 'pointsCles'],
      },
    },
  });

  return safeParseJSON(response.output_text);
}

export async function generateInterviewPrep(candidature) {
  const { ai, model } = await getClientAndModel('main');

  const response = await ai.interactions.create({
    model,
    system_instruction: buildWorkspaceSystemInstruction(),
    input: `Prépare une fiche mémo d'entretien structurée en Markdown (en français) pour cette candidature d'alternance :\n- Entreprise : ${candidature.entreprise}\n- Poste : ${candidature.poste}\n- Contact : ${candidature.contact || 'Non précisé'}\n- Notes : ${candidature.notes || 'Aucune'}\n\nStructure attendue :\n1. Enjeux de l'entreprise & du poste\n2. Pitch de 60 secondes adapté (1A Télécom Paris)\n3. 5 questions techniques et RH probables (avec pistes de réponse)\n4. 3 questions pertinentes à poser au recruteur`,
  });

  return response.output_text || 'Aucune fiche générée.';
}

export async function analyzeRecruiterEmail(emailText) {
  const { ai, model } = await getClientAndModel('main');

  const response = await ai.interactions.create({
    model,
    system_instruction: buildWorkspaceSystemInstruction(),
    input: `Analyse cet e-mail reçu sur Gmail concernant une candidature d'alternance. Ne l'envoie jamais toi-même : prépare uniquement un brouillon de réponse prêt à relire. Convertis les dates relatives par rapport à ${todayISO()}.\n\nE-mail :\n${emailText}`,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          entreprise: { type: 'string' },
          nouveauStatut: { type: 'string', description: 'À postuler | Postulé | Relance | Entretien | Offre | Archivé' },
          resume: { type: 'string', description: 'Résumé en 1-2 phrases de ce que demande le recruteur' },
          objetReponse: { type: 'string' },
          brouillonReponse: { type: 'string', description: 'Brouillon poli, professionnel et concis en français' },
          dateEntretien: { type: 'string', description: 'YYYY-MM-DD si un créneau ou date est proposé, sinon vide' },
          heureEntretien: { type: 'string', description: 'HH:MM ou vide' },
        },
        required: ['entreprise', 'nouveauStatut', 'resume', 'objetReponse', 'brouillonReponse'],
      },
    },
  });

  return safeParseJSON(response.output_text);
}

export async function generateRevisionPlan(exam) {
  const { ai, model } = await getClientAndModel('main');

  const response = await ai.interactions.create({
    model,
    system_instruction: buildWorkspaceSystemInstruction(),
    input: `Établis un rétroplanning réaliste de révision entre aujourd'hui (${todayISO()}) et la date du partiel suivant (sans surcharger l'amplitude 08h-23h) :\n- Matière : ${exam.matiere}\n- Date du partiel : ${exam.date} à ${exam.heure || '09:00'}\n- Avancement actuel : Cours fiché = ${exam.cours ? 'oui' : 'non'}, TD refaits = ${exam.td ? 'oui' : 'non'}, Annales faites = ${exam.annales ? 'oui' : 'non'}\n- Notes : ${exam.notes || 'Aucune'}\n\nEnchaîne logiquement Cours -> TD -> Annales.`,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          strategie: { type: 'string', description: 'Conseil stratégique global en 2 phrases' },
          seances: {
            type: 'array',
            description: 'Liste de 3 à 6 séances concrètes et datées',
            items: {
              type: 'object',
              properties: {
                titre: { type: 'string' },
                date: { type: 'string', description: 'YYYY-MM-DD' },
                heure: { type: 'string', description: 'HH:MM' },
                dureeMinutes: { type: 'number' },
                focus: { type: 'string', description: 'Ex: Ficher chapitres 1-3, Refaire TD 2, Annale 2024' },
              },
              required: ['titre', 'date', 'heure', 'dureeMinutes', 'focus'],
            },
          },
        },
        required: ['strategie', 'seances'],
      },
    },
  });

  return safeParseJSON(response.output_text);
}

export async function generateFlashQuiz(noteTitle, noteContent) {
  const { ai, model } = await getClientAndModel('fast');

  const response = await ai.interactions.create({
    model,
    system_instruction: buildWorkspaceSystemInstruction(),
    input: `Transforme cette note de cours (${noteTitle}) en une fiche mémo express et un quiz éclair de exactement 5 questions de rappel actif (idéales pour réviser vite le soir) :\n\n${noteContent}`,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          ficheSynthese: {
            type: 'array',
            items: { type: 'string' },
            description: '3 à 5 points essentiels à retenir',
          },
          questions: {
            type: 'array',
            description: 'Exactement 5 questions courtes',
            items: {
              type: 'object',
              properties: {
                question: { type: 'string' },
                reponse: { type: 'string' },
                astuce: { type: 'string', description: 'Moyen mnémotechnique ou piège classique à éviter' },
              },
              required: ['question', 'reponse', 'astuce'],
            },
          },
        },
        required: ['ficheSynthese', 'questions'],
      },
    },
  });

  return safeParseJSON(response.output_text);
}

export async function extractZimbraMail(mailText) {
  const { ai, model } = await getClientAndModel('fast');

  const response = await ai.interactions.create({
    model,
    system_instruction: buildWorkspaceSystemInstruction(),
    input: `Extrait toutes les informations pratiques de ce mail académique Télécom Paris (Zimbra). Convertis les dates relatives par rapport à aujourd'hui (${todayISO()}) :\n\n${mailText}`,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          resume: { type: 'string', description: 'Résumé clair en 1-2 phrases' },
          taches: {
            type: 'array',
            description: 'Rendus de TP, devoirs ou démarches administratives à faire',
            items: {
              type: 'object',
              properties: {
                titre: { type: 'string' },
                echeance: { type: 'string', description: 'YYYY-MM-DD ou vide' },
                contexte: { type: 'string' },
              },
              required: ['titre'],
            },
          },
          changementsCours: {
            type: 'array',
            description: 'Cours déplacés, créneaux ajoutés ou changements d’amphi/salle',
            items: {
              type: 'object',
              properties: {
                titre: { type: 'string' },
                date: { type: 'string', description: 'YYYY-MM-DD' },
                debut: { type: 'string', description: 'HH:MM' },
                fin: { type: 'string', description: 'HH:MM' },
                salle: { type: 'string' },
              },
              required: ['titre', 'date', 'debut'],
            },
          },
          partiels: {
            type: 'array',
            description: 'Examens, contrôles ou partiels mentionnés',
            items: {
              type: 'object',
              properties: {
                matiere: { type: 'string' },
                date: { type: 'string', description: 'YYYY-MM-DD' },
                heure: { type: 'string', description: 'HH:MM' },
                salle: { type: 'string' },
                notes: { type: 'string' },
              },
              required: ['matiere', 'date'],
            },
          },
        },
        required: ['resume', 'taches', 'changementsCours', 'partiels'],
      },
    },
  });

  return safeParseJSON(response.output_text);
}

export async function generateAgentConfigPatch(consignesText) {
  const { ai, model } = await getClientAndModel('main');

  const response = await ai.interactions.create({
    model,
    system_instruction: buildWorkspaceSystemInstruction(),
    input: `Mathis souhaite ajuster les recherches et le scoring de son agent matinal Python (dépôt \`matbouv/agent-alternance-iasd\`).\n\nVoici ses consignes actuelles :\n${consignesText}\n\nGénère en français un document Markdown clair contenant :\n1. Les extraits YAML prêts à ajouter dans \`config.yaml\` (\`priority_roles\`, \`priority_companies\`, \`keywords.domains\`, \`keywords.exclusions\`).\n2. Les règles exactes à ajouter dans le prompt système de \`scoring/scorer.py\` pour appliquer ses préférences sans ambiguïté.`,
  });

  return response.output_text || 'Aucune proposition générée.';
}

export async function generateWeeklyNewsSummary(feedConfig) {
  const { ai, model } = await getClientAndModel('main');
  const weekInfo = getISOWeekInfo(new Date());

  const response = await ai.interactions.create({
    model,
    system_instruction: `${buildWorkspaceSystemInstruction()}

RÈGLES DE RÉDACTION (SYNTHÈSE HEBDOMADAIRE D'ACTUALITÉ) :
- Utilise impérativement Google Search pour rechercher les faits réels, chiffres, niveaux d'indices, taux et événements des 7 derniers jours (autour du ${todayISO()}, ${weekInfo.periodLabel}).
- Rédige exclusivement en français, avec une rigueur analytique digne d'un morning/weekly desk note de salle des marchés : précis, chiffré, concis, zéro remplissage.
- Convertis toutes les dates de catalyseurs à venir au format explicite YYYY-MM-DD.`,
    input: `Produis l'édition hebdomadaire complète (${weekInfo.weekId} — ${weekInfo.periodLabel}) sur ${feedConfig.aiPromptTopic}.`,
    tools: [{ type: 'google_search' }],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          headline: {
            type: 'string',
            description: 'Titre analytique percutant résumant le thème dominant de la semaine',
          },
          regime: {
            type: 'string',
            description: 'Régime ou climat de marché en 4 à 8 mots (ex: Attente banques centrales & rotation sectorielle)',
          },
          sentiment: {
            type: 'string',
            description: 'haussier | baissier | neutre-prudent | volatil',
          },
          executiveSummary: {
            type: 'string',
            description: 'Synthèse exécutive dense en 3 à 4 phrases couvrant la dynamique globale de la semaine',
          },
          keyMetrics: {
            type: 'array',
            description: '4 à 6 indicateurs ou niveaux de marché clés de la semaine',
            items: {
              type: 'object',
              properties: {
                label: { type: 'string', description: 'Ex: CAC 40, S&P 500, Taux BCE / US 10Y, EUR/USD, Brent / Or' },
                value: { type: 'string', description: 'Niveau ou chiffre clé observé cette semaine' },
                trend: { type: 'string', description: 'Variation ou dynamique courte sur la semaine' },
                tone: { type: 'string', description: 'up | down | neutral' },
              },
              required: ['label', 'value', 'trend', 'tone'],
            },
          },
          sections: {
            type: 'array',
            description: '4 grandes rubriques thématiques couvrant toute la semaine',
            items: {
              type: 'object',
              properties: {
                category: { type: 'string' },
                summary: { type: 'string', description: 'Analyse synthétique de la rubrique en 1-2 phrases' },
                highlights: {
                  type: 'array',
                  items: { type: 'string' },
                  description: '2 à 4 points factuels précis et chiffrés',
                },
              },
              required: ['category', 'summary', 'highlights'],
            },
          },
          catalysts: {
            type: 'array',
            description: '2 à 5 rendez-vous macro, banques centrales ou publications à surveiller prochainement',
            items: {
              type: 'object',
              properties: {
                date: { type: 'string', description: 'Format YYYY-MM-DD ou chaîne vide si date non fixée' },
                title: { type: 'string' },
                impact: { type: 'string', description: 'Enjeu concret pour les marchés' },
              },
              required: ['title', 'impact'],
            },
          },
          interviewAngles: {
            type: 'array',
            items: { type: 'string' },
            description: '2 à 3 angles concrets reliant cette actualité aux entretiens d’alternance de Mathis (Structuration, QIS, Front Office)',
          },
          sources: {
            type: 'array',
            description: 'Principales sources consultées',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                domain: { type: 'string' },
                url: { type: 'string' },
              },
              required: ['title', 'domain'],
            },
          },
        },
        required: [
          'headline',
          'regime',
          'sentiment',
          'executiveSummary',
          'keyMetrics',
          'sections',
          'catalysts',
          'interviewAngles',
          'sources',
        ],
      },
    },
  });

  const parsed = safeParseJSON(response.output_text);
  return {
    ...parsed,
    weekId: weekInfo.weekId,
    periodLabel: weekInfo.periodLabel,
    mondayISO: weekInfo.mondayISO,
    sundayISO: weekInfo.sundayISO,
    generatedAt: new Date().toISOString(),
  };
}

export async function chatWithJarvis(userPrompt, previousInteractionId = null) {
  const { ai, model } = await getClientAndModel('main');
  const params = {
    model,
    system_instruction: buildWorkspaceSystemInstruction(),
    input: userPrompt,
  };
  if (previousInteractionId) {
    params.previous_interaction_id = previousInteractionId;
  }
  const interaction = await ai.interactions.create(params);
  return {
    text: interaction.output_text || 'Aucun signal reçu.',
    interactionId: interaction.id || null,
  };
}
