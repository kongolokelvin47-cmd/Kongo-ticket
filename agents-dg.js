// ============================================
// Kongo-Ticket — Gestion Agents & Habilitations DG
// À placer à la racine sous : agents-dg.js
// ============================================

import { connecterScannerLocal } from './auth-scanner-local.js';

const STORAGE_AGENTS_CACHE = 'kongoticket_agents_cache_v1';
const STORAGE_AFFECTATIONS_CACHE = 'kongoticket_affectations_cache_v1';
const STORAGE_AGENTS_DG_LOCAL = 'kt_agents_dg_local_v1';
const STORAGE_AFF_DG_LOCAL = 'kt_affectations_dg_local_v1';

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

function lireJsonArray(key) {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch (_) {
    return [];
  }
}

function normaliserAgentRow(row) {
  if (!row) return null;
  const nom = String(row.nom ?? row.nom_complet ?? '').trim();
  const pin = String(row.pin_code ?? row.code_pin ?? row.numero_ordre ?? '').trim();
  return {
    ...row,
    nom,
    nom_complet: nom,
    pin_code: pin,
    code_pin: pin,
    numero_ordre: row.numero_ordre || pin,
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
    const cleanAff = Array.isArray(affectations) ? affectations : [];

    localStorage.setItem(STORAGE_AGENTS_CACHE, JSON.stringify(cleanAgents));
    localStorage.setItem(STORAGE_AFFECTATIONS_CACHE, JSON.stringify(cleanAff));
    localStorage.setItem(STORAGE_AGENTS_DG_LOCAL, JSON.stringify(cleanAgents));
    localStorage.setItem(STORAGE_AFF_DG_LOCAL, JSON.stringify(cleanAff));
  } catch (_) {}
}

export function lireCacheAgents() {
  const agentsPrimary = lireJsonArray(STORAGE_AGENTS_CACHE);
  const agentsSecondary = lireJsonArray(STORAGE_AGENTS_DG_LOCAL);
  const affPrimary = lireJsonArray(STORAGE_AFFECTATIONS_CACHE);
  const affSecondary = lireJsonArray(STORAGE_AFF_DG_LOCAL);

  const agentsMap = new Map();
  for (const row of [...agentsSecondary, ...agentsPrimary]) {
    const norm = normaliserAgentRow(row);
    if (!norm) continue;
    const key = String(norm.id || norm.numero_ordre || norm.telephone || norm.nom).trim();
    if (key) agentsMap.set(key, { ...(agentsMap.get(key) || {}), ...norm });
  }

  const affMap = new Map();
  for (const row of [...affSecondary, ...affPrimary]) {
    if (!row || typeof row !== 'object') continue;
    const key = `${String(row.evenement_id || row.evenement_label || row.evenement_nom || '').trim()}::${String(row.agent_id || '').trim()}`;
    affMap.set(key, { ...(affMap.get(key) || {}), ...row });
  }

  return {
    agents: Array.from(agentsMap.values()),
    affectations: Array.from(affMap.values())
  };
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
    numero_ordre: pin,
    actif: true
  });
  const nextAgents = [
    agentEntry,
    ...agents.filter((a) => String(a?.id || '').trim() !== agentId)
  ];

  const affEntry = {
    evenement_id: UUID_RE.test(evId) ? evId : null,
    evenement_label: UUID_RE.test(evId) ? (habilitation.evenementLabel || '') : evId,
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
          String(x?.evenement_id || x?.evenement_label || '').trim() === evId &&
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
  const pinCode = String(payload.pin_code ?? payload.code_pin ?? payload.numero_ordre ?? '').trim();
  const evenementRef = String(payload.evenement_id ?? payload.evenement_label ?? '').trim();
  const evenementId = normaliserUuidOuNull(evenementRef);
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

    if (
      lastError &&
      /42P01|PGRST205|agents/i.test(String(lastError.code || '') + String(lastError.message || ''))
    ) {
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
      numero_ordre: pinCode,
      evenement_id: evenementId,
      evenement_label: evenementId ? '' : evenementRef,
      entree,
      actif
    }
  );

  const { agents, affectations } = lireCacheAgents();
  const nextAgents = [
    agentCache,
    ...agents.filter((a) => String(a.id) !== String(agentCache.id))
  ];
  const nextAffectations = evenementRef
    ? [
        {
          evenement_id: evenementId,
          evenement_label: evenementId ? '' : evenementRef,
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
  const evNorm = normaliserCode(evId);
  const { agents, affectations } = lireCacheAgents();

  const agent = agents.find((a) => {
    if (a?.actif === false) return false;
    const idMatch = String(a?.id || '').trim() === String(identifiantSaisi || '').trim();
    const pinVal = a?.pin_code || a?.code_pin || a?.numero_ordre;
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
    const refEv = String(x?.evenement_id || x?.evenement_label || x?.evenement_nom || '').trim();
    const sameEvent = !evId || refEv === evId || normaliserCode(refEv) === evNorm;
    const sameAgent = String(x?.agent_id || '').trim() === String(agent.id || '').trim();
    const statutOk = statutsActifs.includes(String(x?.statut || 'actif').toLowerCase());
    return sameEvent && sameAgent && statutOk;
  });

  const directEventMatch =
    !aff &&
    (!evId ||
      String(agent?.evenement_id || '').trim() === evId ||
      normaliserCode(agent?.evenement_label || '') === evNorm);

  if (!aff && !directEventMatch) {
    return { autorise: false, raison: 'NON_AFFECTE_EVENEMENT' };
  }

  const pin = agent.pin_code || agent.code_pin || agent.numero_ordre || agent.id;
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

  // 1. Vérification serveur prioritaire via RPC sécurisée (uniquement si UUID valide)
  const evUuid = normaliserUuidOuNull(evId);
  if (
    supabase &&
    evUuid &&
    typeof supabase.rpc === 'function' &&
    (typeof navigator === 'undefined' || navigator.onLine)
  ) {
    try {
      const { data, error } = await supabase.rpc('verifier_habilitation_agent', {
        p_evenement_id: evUuid,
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
            enregistrerHabilitationCache(resultat, evUuid);
            return resultat;
          }
        }
      }
    } catch (_) {}
  }

  // 2. Repli strict sur le cache local synchronisé
  const cacheMatch = trouverAgentEtAffectationDansCache(identifiant, evId);
  if (cacheMatch.autorise) {
    return { ...cacheMatch, source: 'cache-local' };
  }

  // 3. Dernier repli via auth-scanner-local.js (libellé texte / cache DG)
  const localAuth = connecterScannerLocal({
    refEvenement: evId,
    identifiantAgent: identifiant
  });
  if (localAuth?.ok) {
    return {
      autorise: true,
      source: 'auth-scanner-local',
      raison: 'OK_LOCAL',
      agentId: localAuth.agentId,
      codeOrdre: identifiant,
      nomComplet: identifiant,
      porte: 'Entrée 1 - Principale',
      evenementId: localAuth.evenementId,
      evenementLabel: localAuth.evenementLabel
    };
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
