// ============================================
// Kongo-Ticket — Authentification Scanner Locale (Cache DG)
// À placer à la racine sous : auth-scanner-local.js
// ============================================

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AGENTS_KEY = 'kt_agents_dg_local_v1';
const AFF_KEY = 'kt_affectations_dg_local_v1';

const STATUTS_INACTIFS = Object.freeze(
  new Set(['inactif', 'inactive', 'suspendu', 'revoque', 'annule', 'refuse'])
);

const normTexte = (v) =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const normOrdre = (v) => normTexte(v).toUpperCase();

function lireListe(key) {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch (_) {
    return [];
  }
}

function estAffectationActive(aff) {
  if (!aff || typeof aff !== 'object') return false;
  if (aff.actif === false || aff.est_controleur === false) return false;
  const statut = normTexte(aff.statut || 'actif');
  return !STATUTS_INACTIFS.has(statut);
}

function correspondEvenement(item, ref, refNorm, isUuidRef) {
  if (!item || typeof item !== 'object') return false;
  const evId = String(item.evenement_id || '').trim();
  if (isUuidRef && evId && evId === ref) return true;

  const labelNorm = normTexte(item.evenement_label);
  const nomNorm = normTexte(item.evenement_nom);
  return Boolean(
    refNorm &&
      ((labelNorm && labelNorm === refNorm) || (nomNorm && nomNorm === refNorm))
  );
}

export function connecterScannerLocal({ refEvenement, numeroOrdre, identifiantAgent } = {}) {
  const ref = String(refEvenement || '').trim();
  const ordre = normOrdre(numeroOrdre ?? identifiantAgent);

  if (!ref || !ordre) {
    return {
      ok: false,
      raison: 'CHAMPS_MANQUANTS',
      message: "ID de l'événement et numéro d'ordre requis."
    };
  }

  const agents = lireListe(AGENTS_KEY);
  const affs = lireListe(AFF_KEY);
  const refNorm = normTexte(ref);
  const isUuidRef = UUID_RE.test(ref);

  const agent = agents.find((a) => {
    if (!a || a.actif === false) return false;
    const ordreAgent = normOrdre(
      a.numero_ordre || a.code_ordre || a.code_pin || a.pin_code
    );
    return ordreAgent && ordreAgent === ordre;
  });

  if (!agent) {
    return {
      ok: false,
      raison: 'AGENT_INTROUVABLE',
      message: "Numéro d'ordre introuvable dans le cache local."
    };
  }

  const agentId = String(agent.id || '').trim();
  const aff = affs.find((x) => {
    if (!estAffectationActive(x)) return false;
    const affAgentId = String(x.agent_id || '').trim();
    const affOrdre = normOrdre(x.numero_ordre || x.code_ordre || x.pin_code);
    const memeAgent =
      (agentId && affAgentId === agentId) || (affOrdre && affOrdre === ordre);
    return memeAgent && correspondEvenement(x, ref, refNorm, isUuidRef);
  });

  const agentLieDirectement = correspondEvenement(agent, ref, refNorm, isUuidRef);

  if (!aff && !agentLieDirectement) {
    return {
      ok: false,
      raison: 'NON_AFFECTE_EVENEMENT',
      message: "Agent non affecté à cet événement dans le cache local."
    };
  }

  const evenementId =
    String(aff?.evenement_id || agent?.evenement_id || '').trim() ||
    (isUuidRef ? ref : null);

  return {
    ok: true,
    mode: 'local',
    agentId: agentId || ordre,
    numeroOrdre: ordre,
    nomComplet: String(agent.nom_complet || agent.nom || ordre).trim(),
    porte: String(aff?.porte || agent.entree || 'Entrée 1 - Principale').trim(),
    evenementId,
    evenementLabel:
      aff?.evenement_nom || aff?.evenement_label || agent?.evenement_label || ref
  };
}
