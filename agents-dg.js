// =========================================================
// Kongo-Ticket — Gestion des Agents & Contrôleurs par le DG
// - Agents de l'effectif : actifs en permanence, notifiés quand sélectionnés
// - Agents par occasion : désignés pour 1 événement, fin après l'événement
// - Seul un agent sélectionné comme contrôleur peut scanner le QR
// =========================================================

const STORAGE_AGENTS_DG_KEY = 'kongoticket_dg_agents_v1';
const STORAGE_AFFECTATIONS_KEY = 'kongoticket_dg_affectations_v1';
const STORAGE_NOTIFS_AGENT_KEY = 'kongoticket_agent_notifications_v1';

function lireJson(cle, fallback) {
  try {
    return JSON.parse(localStorage.getItem(cle) || JSON.stringify(fallback));
  } catch (_) {
    return fallback;
  }
}

function ecrireJson(cle, val) {
  try {
    localStorage.setItem(cle, JSON.stringify(val));
  } catch (_) {}
}

export function listerAgentsDG() {
  return lireJson(STORAGE_AGENTS_DG_KEY, []);
}

export function listerAffectationsControleurs() {
  return lireJson(STORAGE_AFFECTATIONS_KEY, []);
}

export function lireNotificationsAgent(telephone = '') {
  const all = lireJson(STORAGE_NOTIFS_AGENT_KEY, []);
  if (!telephone) return all;
  const telClean = String(telephone).replace(/\D/g, '');
  return all.filter((n) => !n.telephone || String(n.telephone).replace(/\D/g, '').endsWith(telClean.slice(-9)));
}

/**
 * Le DG crée un agent ('effectif' ou 'occasion').
 * - 'effectif' : reste actif dans l'effectif du DG.
 * - 'occasion' : lié à un événement ponctuel (evenementId).
 */
export async function creerAgentParDG(supabase, {
  nomComplet,
  telephone,
  codePin,
  typeAgent = 'effectif',
  evenementId = null
}) {
  const nom = String(nomComplet || '').trim();
  const tel = String(telephone || '').trim();
  const pin = String(codePin || '').trim();
  const type = typeAgent === 'occasion' ? 'occasion' : 'effectif';

  if (!nom || !tel || pin.length < 4) {
    throw new Error('Nom, téléphone et code PIN (4 caractères min.) sont requis pour créer un agent.');
  }

  const nouvelAgent = {
    id: `ag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    nom_complet: nom,
    telephone: tel,
    code_pin: pin,
    type_agent: type,
    actif: true,
    evenement_occasion_id: type === 'occasion' ? (evenementId || null) : null,
    cree_le: new Date().toISOString()
  };

  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('agents_dg')
        .insert([{
          nom_complet: nom,
          telephone: tel,
          code_pin: pin,
          type_agent: type,
          actif: true,
          evenement_occasion_id: type === 'occasion' ? (evenementId || null) : null
        }])
        .select()
        .single();
      if (!error && data?.id) {
        nouvelAgent.id = data.id;
      }
    } catch (_) {}
  }

  const agents = listerAgentsDG();
  agents.unshift(nouvelAgent);
  ecrireJson(STORAGE_AGENTS_DG_KEY, agents);
  return nouvelAgent;
}

/**
 * Le DG sélectionne un agent comme contrôleur pour un événement précis.
 * - Si l'agent est de l'effectif, il est notifié de sa sélection pour l'événement.
 */
export async function selectionnerControleurPourEvenement(supabase, {
  evenementId,
  evenementNom = 'Événement',
  evenementDate = '',
  agentId,
  estControleur = true
}) {
  if (!evenementId || !agentId) {
    throw new Error('Événement et agent requis pour la sélection comme contrôleur.');
  }

  const agents = listerAgentsDG();
  const agent = agents.find((a) => a.id === agentId);
  if (!agent) {
    throw new Error('Agent introuvable dans la liste créée par le DG.');
  }

  const affectations = listerAffectationsControleurs();
  const existingIdx = affectations.findIndex(
    (af) => af.evenement_id === evenementId && af.agent_id === agentId
  );

  const estEffectif = agent.type_agent === 'effectif';
  const notifMessage = estEffectif && estControleur
    ? `🔔 Vous êtes sélectionné comme contrôleur pour l'événement « ${evenementNom} » (${evenementDate || 'à venir'}).`
    : '';

  const record = {
    id: existingIdx >= 0 ? affectations[existingIdx].id : `aff-${Date.now()}`,
    evenement_id: evenementId,
    evenement_nom: evenementNom,
    evenement_date: evenementDate,
    agent_id: agent.id,
    agent_nom: agent.nom_complet,
    agent_telephone: agent.telephone,
    type_agent: agent.type_agent,
    est_controleur: Boolean(estControleur),
    statut: estControleur ? 'actif' : 'revoque',
    notifie: Boolean(estEffectif && estControleur),
    notification_texte: notifMessage,
    assigne_le: new Date().toISOString()
  };

  if (existingIdx >= 0) {
    affectations[existingIdx] = record;
  } else {
    affectations.unshift(record);
  }
  ecrireJson(STORAGE_AFFECTATIONS_KEY, affectations);

  if (notifMessage) {
    const notifs = lireJson(STORAGE_NOTIFS_AGENT_KEY, []);
    notifs.unshift({
      id: `notif-${Date.now()}`,
      agent_id: agent.id,
      nom_complet: agent.nom_complet,
      telephone: agent.telephone,
      evenement_id: evenementId,
      evenement_nom: evenementNom,
      date: new Date().toISOString(),
      message: notifMessage,
      lu: false
    });
    ecrireJson(STORAGE_NOTIFS_AGENT_KEY, notifs);
  }

  if (supabase) {
    try {
      await supabase
        .from('affectations_controleurs')
        .upsert([{
          evenement_id: evenementId,
          agent_id: agent.id,
          est_controleur: Boolean(estControleur),
          notifie: Boolean(estEffectif && estControleur),
          statut: estControleur ? 'actif' : 'revoque'
        }], { onConflict: 'evenement_id,agent_id' });
    } catch (_) {}
  }

  return record;
}

/**
 * Clôture automatiquement les missions de contrôle des événements passés :
 * - Les agents d'occasion perdent leur habilitation pour cet événement (et sont désactivés sur la mission).
 * - Les agents de l'effectif restent actifs dans l'effectif du DG, mais ne sont plus contrôleurs sur un événement passé.
 */
export function cloreEvenementsPasses(dateReferenceISO = null) {
  const ref = dateReferenceISO ? new Date(dateReferenceISO) : new Date();
  ref.setHours(0, 0, 0, 0);

  const affectations = listerAffectationsControleurs();
  const agents = listerAgentsDG();
  let modifie = false;

  for (const af of affectations) {
    if (!af.evenement_date) continue;
    const dEv = new Date(af.evenement_date);
    if (Number.isNaN(dEv.getTime())) continue;
    dEv.setHours(23, 59, 59, 999);

    if (dEv < ref && af.statut === 'actif') {
      af.statut = 'termine';
      af.est_controleur = false;
      modifie = true;

      const ag = agents.find((a) => a.id === af.agent_id);
      if (ag && ag.type_agent === 'occasion') {
        ag.actif = false;
      }
    }
  }

  if (modifie) {
    ecrireJson(STORAGE_AFFECTATIONS_KEY, affectations);
    ecrireJson(STORAGE_AGENTS_DG_KEY, agents);
  }
}

/**
 * Vérifie si un code PIN est habilité à scanner pour un événement précis.
 * Retourne { autorise, raison, agent }.
 */
export async function verifierControleurAutorise(supabase, evenementId, codePin) {
  cloreEvenementsPasses();

  const evId = String(evenementId || '').trim();
  const pin = String(codePin || '').trim();

  if (!evId) {
    return { autorise: false, raison: 'ID événement requis pour vérifier la sélection du contrôleur.' };
  }
  if (!pin) {
    return { autorise: false, raison: 'Code PIN requis.' };
  }

  if (supabase) {
    try {
      const { data, error } = await supabase.rpc('verifier_habilitation_controleur', {
        p_evenement_id: evId,
        p_code_pin: pin
      });
      if (!error && data && typeof data.autorise === 'boolean') {
        return data;
      }
    } catch (_) {}
  }

  const agents = listerAgentsDG();
  const affectations = listerAffectationsControleurs();

  const agent = agents.find(
    (a) => String(a.code_pin).trim() === pin && (a.type_agent === 'effectif' ? a.actif !== false : true)
  );

  if (!agent) {
    return {
      autorise: false,
      raison: 'Accès refusé : seul un agent créé par le DG et sélectionné comme contrôleur peut scanner.'
    };
  }

  const aff = affectations.find(
    (item) =>
      String(item.evenement_id).trim() === evId &&
      item.agent_id === agent.id &&
      item.est_controleur === true &&
      item.statut === 'actif'
  );

  if (!aff) {
    return {
      autorise: false,
      raison: `Accès refusé : ${agent.nom_complet} n'est pas sélectionné comme contrôleur actif pour cet événement.`
    };
  }

  return {
    autorise: true,
    agent_id: agent.id,
    nom_complet: agent.nom_complet,
    type_agent: agent.type_agent,
    notifie: Boolean(aff.notifie),
    notification_texte: aff.notification_texte || ''
  };
}
