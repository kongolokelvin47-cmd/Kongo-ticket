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

const normaliserTelephone = (val) => String(val || '').replace(/\D/g, '');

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

export function enregistrerHabilitationCache(habilitation, evenementId) {
  if (!habilitation?.autorise || !habilitation?.agentId || !evenementId) return;
  const { agents, affectations } = lireCacheAgents();
  const agentId = String(habilitation.agentId).trim();
  const evId = String(evenementId).trim();

  const agentEntry = {
    id: agentId,
    nom_complet: habilitation.nomComplet || habilitation.codeOrdre || agentId,
    code_pin: habilitation.codeOrdre || '',
    actif: true
  };
  const nextAgents = [
    agentEntry,
    ...agents.filter((a) => String(a?.id || '').trim() !== agentId)
  ];

  const affEntry = {
    evenement_id: evId,
    agent_id: agentId,
    porte: habilitation.porte || 'Entrée principale',
    est_controleur: true,
    statut: 'actif',
    actif: true
  };
  const nextAffectations = [
    affEntry,
    ...affectations.filter(
      (x) =>
        !(
          String(x?.evenement_id || '').trim() === evId &&
          String(x?.agent_id || '').trim() === agentId
        )
    )
  ];

  sauvegarderCacheAgents(nextAgents, nextAffectations);
}

export async function synchroniserAgentsDG(supabase) {
  const prev = lireCacheAgents();
  if (!supabase || typeof supabase.from !== 'function') return prev;

  try {
    const [agentsRes, affRes] = await Promise.all([
      supabase.from('agents_dg').select('id, nom_complet, telephone, code_pin, type_agent, actif').eq('actif', true),
      supabase.from('affectations_controleurs').select('id, evenement_id, agent_id, est_controleur, statut')
    ]);

    const agents = agentsRes.error ? prev.agents : (agentsRes.data || []);
    const affectations = affRes.error ? prev.affectations : (affRes.data || []);

    if (!agentsRes.error || !affRes.error) {
      sauvegarderCacheAgents(agents, affectations);
    }
    return { agents, affectations };
  } catch (_) {
    return prev;
  }
}

function trouverAgentEtAffectationDansCache(identifiantSaisi, evenementId) {
  const cible = normaliserCode(identifiantSaisi);
  const digits = normaliserTelephone(identifiantSaisi);
  const evId = String(evenementId || '').trim();
  const { agents, affectations } = lireCacheAgents();

  const agent = agents.find((a) => {
    if (a?.actif === false) return false;
    const idMatch = String(a?.id || '').trim() === String(identifiantSaisi || '').trim();
    const pinMatch = a?.code_pin && normaliserCode(a.code_pin) === cible;
    const telDigits = normaliserTelephone(a?.telephone);
    const telMatch = Boolean(digits && telDigits && telDigits === digits);
    return idMatch || pinMatch || telMatch;
  });

  if (!agent) {
    return { autorise: false, raison: 'AGENT_INCONNU_OU_INACTIF' };
  }

  const statutsActifs = ['actif', 'active', 'valide', 'affecte', 'assigne'];
  const aff = affectations.find((x) => {
    if (x?.actif === false || x?.est_controleur === false) return false;
    const sameEvent = String(x?.evenement_id || '').trim() === evId;
    const sameAgent = String(x?.agent_id || '').trim() === String(agent.id || '').trim();
    const statutOk = statutsActifs.includes(String(x?.statut || 'actif').toLowerCase());
    return sameEvent && sameAgent && statutOk;
  });

  if (!aff) {
    return { autorise: false, raison: 'NON_AFFECTE_EVENEMENT' };
  }

  return {
    autorise: true,
    agentId: agent.id,
    porte: aff.porte || 'Entrée principale',
    codeOrdre: agent.code_pin || agent.id,
    nomComplet: agent.nom_complet || agent.code_pin || identifiantSaisi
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

  // 1. Vérification serveur prioritaire via RPC sécurisée
  if (supabase && typeof supabase.rpc === 'function' && (typeof navigator === 'undefined' || navigator.onLine)) {
    try {
      const { data, error } = await supabase.rpc('verifier_habilitation_agent', {
        p_evenement_id: evId,
        p_identifiant: identifiant
      });

      if (!error) {
        const row = Array.isArray(data) ? data[0] : data;
        if (row) {
          const resultat = {
            autorise: Boolean(row.autorise),
            source: 'rpc',
            raison: row.raison || (row.autorise ? 'OK' : 'REFUSE'),
            agentId: row.agent_id || null,
            codeOrdre: row.code_ordre || identifiant,
            nomComplet: row.nom_complet || row.code_ordre || identifiant,
            porte: row.porte || 'Entrée principale'
          };
          if (resultat.autorise) {
            enregistrerHabilitationCache(resultat, evId);
          }
          return resultat;
        }
      }
    } catch (_) {
      // Repli contrôlé sur le cache local en cas d'erreur réseau
    }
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
