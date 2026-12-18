// =========================================================
// Kongo-Ticket — Gestion des Agents & Contrôleurs par le DG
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

export function normaliserNumeroOrdre(valeur) {
  return String(valeur || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function genererNumeroOrdreAgent(nomComplet, typeAgent = 'effectif', agentsExistants = null) {
  const liste = Array.isArray(agentsExistants) ? agentsExistants : listerAgentsDG();

  const propre = String(nomComplet || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z]/g, '')
    .toUpperCase();

  const prefixe = (propre.slice(0, 3) || 'AGT').padEnd(3, 'X');
  const lettreType = typeAgent === 'occasion' ? 'O' : 'A';
  const baseCode = `${prefixe} ${lettreType}`;

  const existantsNormalises = new Set(
    liste.map((a) => normaliserNumeroOrdre(a.numero_ordre || a.code_pin))
  );

  let rang = liste.filter((a) =>
    normaliserNumeroOrdre(a.numero_ordre || a.code_pin).startsWith(`${baseCode} `)
  ).length + 1;

  let candidat = `${baseCode} ${rang}`;
  while (existantsNormalises.has(normaliserNumeroOrdre(candidat))) {
    rang += 1;
    candidat = `${baseCode} ${rang}`;
  }
  return candidat;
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

export async function creerAgentParDG(supabase, {
  nomComplet,
  telephone,
  codePin = '',
  typeAgent = 'effectif',
  evenementId = null
}) {
  const nom = String(nomComplet || '').trim();
  const tel = String(telephone || '').trim();
  const type = typeAgent === 'occasion' ? 'occasion' : 'effectif';

  if (!nom || !tel) {
    throw new Error('Nom complet et téléphone sont requis pour créer un agent.');
  }

  const agentsExistants = listerAgentsDG();
  const numeroOrdre = String(codePin || '').trim()
    ? normaliserNumeroOrdre(codePin)
    : genererNumeroOrdreAgent(nom, type, agentsExistants);

  const doublon = agentsExistants.some(
    (a) => normaliserNumeroOrdre(a.numero_ordre || a.code_pin) === normaliserNumeroOrdre(numeroOrdre)
  );
  const identifiantFinal = doublon
    ? genererNumeroOrdreAgent(nom, type, agentsExistants)
    : numeroOrdre;

  const nouvelAgent = {
    id: `ag-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    nom_complet: nom,
    telephone: tel,
    numero_ordre: identifiantFinal,
    code_pin: identifiantFinal,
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
          code_pin: identifiantFinal,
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

  agentsExistants.unshift(nouvelAgent);
  ecrireJson(STORAGE_AGENTS_DG_KEY, agentsExistants);
  return nouvelAgent;
}

export async function basculerActifAgentEffectif(supabase, agentId, actif) {
  const agents = listerAgentsDG();
  const ag = agents.find((a) => a.id === agentId);
  if (!ag) throw new Error('Agent introuvable.');

  ag.actif = Boolean(actif);
  ecrireJson(STORAGE_AGENTS_DG_KEY, agents);

  if (supabase) {
    try {
      await supabase
        .from('agents_dg')
        .update({ actif: ag.actif })
        .eq('id', agentId);
    } catch (_) {}
  }
  return ag;
}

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
    (af) => String(af.evenement_id) === String(evenementId) && String(af.agent_id) === String(agentId)
  );

  const numOrdre = agent.numero_ordre || agent.code_pin;
  const estEffectif = agent.type_agent === 'effectif';
  const notifMessage = estEffectif && estControleur
    ? `🔔 Vous êtes sélectionné comme contrôleur pour l'événement « ${evenementNom} » (${evenementDate || 'à venir'}). Votre numéro d'ordre : ${numOrdre}.`
    : '';

  const prev = existingIdx >= 0 ? affectations[existingIdx] : null;
  const record = {
    id: prev ? prev.id : `aff-${Date.now()}`,
    evenement_id: String(evenementId),
    evenement_nom: evenementNom || prev?.evenement_nom || 'Événement',
    evenement_date: evenementDate || prev?.evenement_date || '',
    agent_id: agent.id,
    agent_nom: agent.nom_complet,
    agent_telephone: agent.telephone,
    numero_ordre: numOrdre,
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
      numero_ordre: numOrdre,
      evenement_id: String(evenementId),
      evenement_nom: record.evenement_nom,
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

export async function retirerControleurPourEvenement(supabase, evenementId, agentId) {
  return selectionnerControleurPourEvenement(supabase, {
    evenementId,
    agentId,
    estControleur: false
  });
}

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

export async function verifierControleurAutorise(supabase, evenementId, identifiantOrdre) {
  cloreEvenementsPasses();

  const evId = String(evenementId || '').trim();
  const ordreNormalise = normaliserNumeroOrdre(identifiantOrdre);

  if (!evId) {
    return { autorise: false, raison: 'ID événement requis pour vérifier la sélection du contrôleur.' };
  }
  if (!ordreNormalise) {
    return { autorise: false, raison: 'Numéro d’ordre requis (ex : NGA A 2).' };
  }

  if (supabase) {
    try {
      const { data, error } = await supabase.rpc('verifier_habilitation_controleur', {
        p_evenement_id: evId,
        p_code_pin: ordreNormalise
      });
      if (!error && data && typeof data.autorise === 'boolean') {
        return data;
      }
    } catch (_) {}
  }

  const agents = listerAgentsDG();
  const affectations = listerAffectationsControleurs();

  const agent = agents.find(
    (a) =>
      normaliserNumeroOrdre(a.numero_ordre || a.code_pin) === ordreNormalise &&
      a.actif !== false
  );

  if (!agent) {
    return {
      autorise: false,
      raison: 'Accès refusé : aucun agent actif créé par le DG ne correspond à ce numéro d’ordre.'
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
      raison: `Accès refusé : ${agent.nom_complet} (${agent.numero_ordre || agent.code_pin}) n'est pas sélectionné comme contrôleur actif pour cet événement.`
    };
  }

  return {
    autorise: true,
    agent_id: agent.id,
    nom_complet: agent.nom_complet,
    numero_ordre: agent.numero_ordre || agent.code_pin,
    type_agent: agent.type_agent,
    notifie: Boolean(aff.notifie),
    notification_texte: aff.notification_texte || ''
  };
}
