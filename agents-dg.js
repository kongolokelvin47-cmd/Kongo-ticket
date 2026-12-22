// ============================================
// Kongo-Ticket — Gestion Agents & Habilitations DG
// À placer à la racine sous : agents-dg.js
// ============================================

const STORAGE_AGENTS_CACHE = 'kongoticket_agents_cache_v1';
const STORAGE_AFFECTATIONS_CACHE = 'kongoticket_affectations_cache_v1';

const normaliserCode = (val) =>
  String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

export function genererCodeOrdreAgent(nomComplet = '', index = 1) {
  const clean = String(nomComplet || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z]/g, '')
    .toUpperCase();
  const prefix = (clean.slice(0, 3) || 'AGT').padEnd(3, 'X');
  const lettre = String.fromCharCode(65 + ((Math.max(1, Number(index) || 1) - 1) % 26));
  const num = Math.max(1, Number(index) || 1);
  return `${prefix} ${lettre} ${num}`;
}

export function sauvegarderCacheAgents(agents = [], affectations = []) {
  try {
    localStorage.setItem(STORAGE_AGENTS_CACHE, JSON.stringify(Array.isArray(agents) ? agents : []));
    localStorage.setItem(STORAGE_AFFECTATIONS_CACHE, JSON.stringify(Array.isArray(affectations) ? affectations : []));
  } catch (_) {}
}

export function lireCacheAgents() {
  try {
    const agents = JSON.parse(localStorage.getItem(STORAGE_AGENTS_CACHE) || '[]');
    const affectations = JSON.parse(localStorage.getItem(STORAGE_AFFECTATIONS_CACHE) || '[]');
    return {
      agents: Array.isArray(agents) ? agents : [],
      affectations: Array.isArray(affectations) ? affectations : []
    };
  } catch (_) {
    return { agents: [], affectations: [] };
  }
}

export async function synchroniserAgentsDG(supabase) {
  if (!supabase) return lireCacheAgents();

  const [agentsRes, affRes] = await Promise.all([
    supabase.from('agents_dg').select('*').eq('actif', true),
    supabase.from('affectations_controleurs').select('*').eq('actif', true)
  ]);

  const prev = lireCacheAgents();
  const agents = agentsRes.error ? prev.agents : (agentsRes.data || []);
  const affectations = affRes.error ? prev.affectations : (affRes.data || []);

  if (!agentsRes.error || !affRes.error) {
    sauvegarderCacheAgents(agents, affectations);
  }
  return { agents, affectations };
}

function trouverAgentEtAffectationDansCache(identifiantSaisi, evenementId) {
  const cible = normaliserCode(identifiantSaisi);
  const evId = String(evenementId || '').trim();
  const { agents, affectations } = lireCacheAgents();

  const agent = agents.find((a) => {
    if (a?.actif === false) return false;
    const candidats = [a?.id, a?.code_ordre, a?.numero_ordre, a?.matricule].map(normaliserCode);
    return candidats.includes(cible);
  });

  if (!agent) {
    return { autorise: false, raison: 'AGENT_INCONNU_OU_INACTIF' };
  }

  const aff = affectations.find((x) => {
    if (x?.actif === false) return false;
    const sameEvent = String(x?.evenement_id || '').trim() === evId;
    const sameAgent =
      String(x?.agent_id || '').trim() === String(agent.id || '').trim() ||
      normaliserCode(x?.agent_code_ordre || x?.code_ordre) === normaliserCode(agent.code_ordre);
    return sameEvent && sameAgent;
  });

  if (!aff) {
    return { autorise: false, raison: 'NON_AFFECTE_EVENEMENT' };
  }

  return {
    autorise: true,
    agentId: agent.id,
    porte: aff.porte || 'Entrée principale',
    codeOrdre: agent.code_ordre || identifiantSaisi,
    nomComplet: agent.nom_complet || agent.code_ordre || identifiantSaisi
  };
}

export async function verifierHabilitationControleur({
  supabase,
  agentId,
  evenementId
}) {
  const identifiant = String(agentId || '').trim();
  const evId = String(evenementId || '').trim();

  if (!identifiant || !evId) {
    return { autorise: false, raison: 'AGENT_OU_EVENEMENT_MANQUANT' };
  }

  const cibleNorm = normaliserCode(identifiant);

  // 1. Vérification en ligne si disponible
  if (supabase && typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      const { data: agentsMatch, error: agentErr } = await supabase
        .from('agents_dg')
        .select('id, actif, role, code_ordre, nom_complet')
        .eq('actif', true)
        .limit(200);

      if (!agentErr && Array.isArray(agentsMatch)) {
        const agent = agentsMatch.find((a) => {
          const candidats = [a?.id, a?.code_ordre, a?.numero_ordre, a?.matricule].map(normaliserCode);
          return candidats.includes(cibleNorm);
        });

        if (!agent) {
          return { autorise: false, source: 'serveur', raison: 'AGENT_INCONNU_OU_INACTIF' };
        }

        const { data: aff, error: affErr } = await supabase
          .from('affectations_controleurs')
          .select('id, actif, porte, evenement_id, agent_id')
          .eq('evenement_id', evId)
          .eq('agent_id', agent.id)
          .eq('actif', true)
          .maybeSingle();

        if (!affErr) {
          if (!aff) {
            return { autorise: false, source: 'serveur', raison: 'NON_AFFECTE_EVENEMENT' };
          }
          return {
            autorise: true,
            source: 'serveur',
            agentId: agent.id,
            porte: aff.porte || 'Entrée principale',
            codeOrdre: agent.code_ordre || identifiant,
            nomComplet: agent.nom_complet || agent.code_ordre || identifiant
          };
        }
      }
    } catch (_) {}
  }

  // 2. Repli strict sur le cache local synchronisé
  const cacheMatch = trouverAgentEtAffectationDansCache(identifiant, evId);
  if (cacheMatch.autorise) {
    return { ...cacheMatch, source: 'cache-local' };
  }

  return {
    autorise: false,
    source: 'cache-local',
    raison: cacheMatch.raison || 'NON_HABILITE_HORS_LIGNE'
  };
}

export async function verifierControleurAutorise(params) {
  return verifierHabilitationControleur(params);
}
