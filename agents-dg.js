// ============================================
// Kongo-Ticket — Gestion Agents & Habilitations DG
// À placer à la racine sous : agents-dg.js
// ============================================

const STORAGE_AGENTS_CACHE = 'kongoticket_agents_cache_v1';
const STORAGE_AFFECTATIONS_CACHE = 'kongoticket_affectations_cache_v1';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const normaliserCode = (val) =>
  String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

const normaliserTelephone = (val) => {
  let d = String(val || '').replace(/\D/g, '');
  if (d.startsWith('0')) d = '243' + d.slice(1);
  if (d.length === 9) d = '243' + d;
  return d;
};

const normaliserUuidOuNull = (val) => {
  const s = String(val || '').trim();
  return UUID_RE.test(s) ? s : null;
};

function normaliserAgentRow(row) {
  if (!row) return null;
  const nom = String(row.nom ?? row.nom_complet ?? '').trim();
  const pin = String(row.pin_code ?? row.code_pin ?? '').trim();
  return {
    ...row,
    nom,
    nom_complet: nom,
    pin_code: pin,
    code_pin: pin,
    telephone: normaliserTelephone(row.telephone),
    actif: row.actif !== false
  };
}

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
    const cleanAgents = (Array.isArray(agents) ? agents : [])
      .map(normaliserAgentRow)
      .filter(Boolean);
    localStorage.setItem(STORAGE_AGENTS_CACHE, JSON.stringify(cleanAgents));
    localStorage.setItem(
      STORAGE_AFFECTATIONS_CACHE,
      JSON.stringify(Array.isArray(affectations) ? affectations : [])
    );
  } catch (_) {}
}

export function lireCacheAgents() {
  try {
    const agentsRaw = JSON.parse(localStorage.getItem(STORAGE_AGENTS_CACHE) || '[]');
    const affectations = JSON.parse(localStorage.getItem(STORAGE_AFFECTATIONS_CACHE) || '[]');
    return {
      agents: (Array.isArray(agentsRaw) ? agentsRaw : []).map(normaliserAgentRow).filter(Boolean),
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
  const nom = habilitation.nomComplet || habilitation.codeOrdre || agentId;
  const pin = habilitation.codeOrdre || '';

  const agentEntry = normaliserAgentRow({
    id: agentId,
    nom,
    nom_complet: nom,
    pin_code: pin,
    code_pin: pin,
    actif: true
  });
  const nextAgents = [
    agentEntry,
    ...agents.filter((a) => String(a?.id || '').trim() !== agentId)
  ];

  const affEntry = {
    evenement_id: evId,
    agent_id: agentId,
    porte: habilitation.porte || 'Entrée 1 - Principale',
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

async function insererAvecRepliColonnes(supabase, table, baseRow) {
  let row = { ...baseRow };
  for (let i = 0; i < 6; i++) {
    const { data, error } = await supabase
      .from(table)
      .insert([row])
      .select()
      .maybeSingle();

    if (!error) return { data, error: null };

    const msg = String(error.message || '');
    const missingCol = msg.match(/Could not find the '([^']+)' column/);
    if (missingCol && missingCol[1] in row) {
      const { [missingCol[1]]: _drop, ...rest } = row;
      row = rest;
      continue;
    }
    return { data: null, error };
  }
  return { data: null, error: new Error('Insertion impossible après repli de colonnes.') };
}

export async function creerAgentDG(supabase, payload = {}) {
  const nom = String(payload.nom ?? payload.nom_complet ?? '').trim();
  const telephone = normaliserTelephone(payload.telephone);
  const pinCode = String(payload.pin_code ?? payload.code_pin ?? '').trim();
  const evenementId = normaliserUuidOuNull(payload.evenement_id);
  const entree = String(payload.entree || payload.porte || 'Entrée 1 - Principale').trim();
  const actif = payload.actif !== false;

  if (!nom || !telephone || !pinCode) {
    return {
      data: null,
      error: new Error('Nom, téléphone et code PIN sont obligatoires.')
    };
  }

  const rowAgents = {
    nom,
    telephone,
    pin_code: pinCode,
    evenement_id: evenementId,
    entree,
    actif
  };

  let created = null;
  let lastError = null;

  if (supabase && typeof supabase.from === 'function') {
    const res = await insererAvecRepliColonnes(supabase, 'agents', rowAgents);
    created = res.data;
    lastError = res.error;

    // Repli éventuel sur agents_dg uniquement si la table agents n'existe pas (PGRST205 / 42P01)
    if (lastError && /42P01|PGRST205|agents/i.test(String(lastError.code || '') + String(lastError.message || ''))) {
      const fallbackRes = await insererAvecRepliColonnes(supabase, 'agents_dg', {
        nom_complet: nom,
        telephone,
        code_pin: pinCode,
        evenement_id: evenementId,
        type_agent: payload.type_agent || 'controleur',
        actif
      });
      if (!fallbackRes.error) {
        created = fallbackRes.data;
        lastError = null;
      }
    }
  }

  const agentCache = normaliserAgentRow(
    created || {
      id: `LOCAL-AGT-${Date.now()}`,
      nom,
      telephone,
      pin_code: pinCode,
      evenement_id: evenementId,
      entree,
      actif
    }
  );

  const { agents, affectations } = lireCacheAgents();
  const nextAgents = [
    agentCache,
    ...agents.filter((a) => String(a.id) !== String(agentCache.id))
  ];
  const nextAffectations = evenementId
    ? [
        {
          evenement_id: evenementId,
          agent_id: agentCache.id,
          porte: entree,
          est_controleur: true,
          statut: 'actif',
          actif
        },
        ...affectations
      ]
    : affectations;
  sauvegarderCacheAgents(nextAgents, nextAffectations);

  return { data: agentCache, error: lastError };
}

export async function synchroniserAgentsDG(supabase) {
  const prev = lireCacheAgents();
  if (!supabase || typeof supabase.from !== 'function') return prev;

  try {
    let agentsRes = await supabase
      .from('agents')
      .select('id, nom, telephone, pin_code, evenement_id, entree, actif, created_at')
      .eq('actif', true);

    if (agentsRes.error) {
      agentsRes = await supabase
        .from('agents_dg')
        .select('id, nom_complet, telephone, code_pin, type_agent, actif')
        .eq('actif', true);
    }

    const affRes = await supabase
      .from('affectations_controleurs')
      .select('id, evenement_id, agent_id, est_controleur, statut');

    const agents = agentsRes.error
      ? prev.agents
      : (agentsRes.data || []).map(normaliserAgentRow).filter(Boolean);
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
    const pinVal = a?.pin_code || a?.code_pin;
    const pinMatch = pinVal && normaliserCode(pinVal) === cible;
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

  const directEventMatch =
    !aff && evId && String(agent?.evenement_id || '').trim() === evId;

  if (!aff && !directEventMatch) {
    return { autorise: false, raison: 'NON_AFFECTE_EVENEMENT' };
  }

  const pin = agent.pin_code || agent.code_pin || agent.id;
  const nom = agent.nom || agent.nom_complet || pin || identifiantSaisi;

  return {
    autorise: true,
    agentId: agent.id,
    porte: aff?.porte || agent.entree || 'Entrée 1 - Principale',
    codeOrdre: pin,
    nomComplet: nom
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
            porte: row.porte || 'Entrée 1 - Principale'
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
