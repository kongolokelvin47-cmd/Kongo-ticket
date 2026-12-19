// ============================================
// Kongo-Ticket — Gestion Agents & Habilitations DG
// À placer à la racine sous : agents-dg.js
// ============================================

const STORAGE_AGENTS_CACHE = 'kongoticket_agents_cache_v1';
const STORAGE_AFFECTATIONS_CACHE = 'kongoticket_affectations_cache_v1';

export function genererCodeOrdreAgent(nomComplet = '', index = 1) {
  const clean = String(nomComplet || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z]/g, '')
    .toUpperCase();
  const prefix = (clean.slice(0, 3) || 'AGT').padEnd(3, 'X');
  const lettre = String.fromCharCode(65 + (Math.max(1, Number(index) || 1) - 1) % 26);
  const num = Math.max(1, Number(index) || 1);
  return `${prefix} ${lettre} ${num}`;
}

export function sauvegarderCacheAgents(agents = [], affectations = []) {
  try {
    localStorage.setItem(STORAGE_AGENTS_CACHE, JSON.stringify(agents));
    localStorage.setItem(STORAGE_AFFECTATIONS_CACHE, JSON.stringify(affectations));
  } catch (_) {}
}

export function lireCacheAgents() {
  try {
    return {
      agents: JSON.parse(localStorage.getItem(STORAGE_AGENTS_CACHE) || '[]'),
      affectations: JSON.parse(localStorage.getItem(STORAGE_AFFECTATIONS_CACHE) || '[]')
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

  const agents = agentsRes.error ? [] : (agentsRes.data || []);
  const affectations = affRes.error ? [] : (affRes.data || []);

  if (!agentsRes.error || !affRes.error) {
    sauvegarderCacheAgents(agents, affectations);
  }
  return { agents, affectations };
}

export async function verifierHabilitationControleur({
  supabase,
  agentId,
  evenementId
}) {
  if (!agentId || !evenementId) {
    return { autorise: false, raison: 'AGENT_OU_EVENEMENT_MANQUANT' };
  }

  // 1. Vérification en ligne si disponible
  if (supabase && typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      const { data, error } = await supabase
        .from('affectations_controleurs')
        .select('id, actif, porte, agents_dg!inner(id, actif, role, code_ordre)')
        .eq('evenement_id', evenementId)
        .eq('agent_id', agentId)
        .eq('actif', true)
        .maybeSingle();

      if (!error && data && data.agents_dg?.actif) {
        return {
          autorise: true,
          source: 'serveur',
          porte: data.porte || 'Entrée principale',
          codeOrdre: data.agents_dg.code_ordre
        };
      }
      if (!error && !data) {
        return { autorise: false, source: 'serveur', raison: 'NON_AFFECTE' };
      }
    } catch (_) {}
  }

  // 2. Repli strict sur le cache local synchronisé
  const { agents, affectations } = lireCacheAgents();
  const agent = agents.find((a) => a.id === agentId && a.actif !== false);
  const aff = affectations.find(
    (x) => x.evenement_id === evenementId && x.agent_id === agentId && x.actif !== false
  );

  if (agent && aff) {
    return {
      autorise: true,
      source: 'cache-local',
      porte: aff.porte || 'Entrée principale',
      codeOrdre: agent.code_ordre
    };
  }

  return { autorise: false, source: 'cache-local', raison: 'NON_HABILITE_HORS_LIGNE' };
}
