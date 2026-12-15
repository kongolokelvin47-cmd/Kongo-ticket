// ============================================
// Kongo-Ticket - Brique 6 - WhatsApp + Concierge
// ============================================

// --- 1. NETTOYER UN NUMÉRO CONGOLAIS ---
export function nettoyerNumero(raw) {
  if (!raw) return null;
  let n = String(raw).replace(/\D/g, '');
  if (n.startsWith('00243')) {
    n = n.slice(2);
  } else if (n.startsWith('0') && n.length === 10) {
    n = '243' + n.slice(1);
  } else if (n.length === 9 && !n.startsWith('243')) {
    n = '243' + n;
  }
  if (n.startsWith('243') && n.length === 12) {
    return n;
  }
  return null;
}

function eclaterLignesInvites(texte) {
  const lignesBrutes = String(texte || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const eclatees = [];
  for (const ligne of lignesBrutes) {
    // Si plusieurs paires "Nom + numéro" sont séparées par un point-virgule ou un pipe
    const segments = ligne.split(/\s*[;|]\s*/).filter(Boolean);
    for (const seg of segments) {
      eclatees.push(seg.trim());
    }
  }
  return eclatees;
}

// --- 2. PARSER UNE LISTE D'INVITÉS ---
export function parserListeInvites(texte) {
  const lignes = eclaterLignesInvites(texte);
  const invites = [];

  for (const ligne of lignes) {
    // Capture le bloc téléphonique en fin de ligne (ex: +243 825 888 889 ou 0825888889)
    const match = ligne.match(/^(.*?)\s*(?:[,:\t-]+\s*|\s+)(\+?[0-9][0-9\s.-]{6,})$/);
    if (!match) {
      invites.push({
        nom: ligne,
        numero: '',
        numeroWA: null,
        valide: false,
        erreur: 'Numéro introuvable'
      });
      continue;
    }

    const nom = (match[1] || '').replace(/[,;:|]+$/g, '').trim() || 'Invité';
    const numeroRaw = (match[2] || '').trim();
    const numeroWA = nettoyerNumero(numeroRaw);

    invites.push({
      nom,
      numero: numeroRaw,
      numeroWA,
      valide: Boolean(numeroWA),
      erreur: numeroWA ? '' : 'Numéro RDC invalide'
    });
  }

  return invites;
}

// --- 3. CONSTRUIRE LE MESSAGE WHATSAPP ---
export function construireMessageWhatsApp({ nomInvite, nomEvent, date, heure, lieu, qrContenu, typeEvent }) {
  const inviteNom = nomInvite || 'Invité';
  const eventNom = nomEvent || 'Événement';
  const dateTxt = date || 'Date à confirmer';
  const heureTxt = heure || '';
  const lieuTxt = lieu || 'Lieu à confirmer';
  const quand = heureTxt ? `Le ${dateTxt} à ${heureTxt}` : `Le ${dateTxt}`;

  let entete = `Bonjour ${inviteNom},\n`;
  if (String(typeEvent || '').toLowerCase() === 'anniversaire') {
    entete += `C'est la fête ! Vous êtes invité à : ${eventNom}\n`;
  } else {
    entete += `Vous êtes cordialement invité au ${eventNom}\n`;
  }

  return (
    entete +
    `${quand}\nLieu : ${lieuTxt}\n\nVotre QR personnel (1 QR = 1 personne = 1 scan) :\n${qrContenu || ''}\n\nPrésentez ce QR à l'entrée.\n✅ Vérifié par Kongo-Ticket`
  );
}

// --- 4. OUVRIR WHATSAPP POUR 1 INVITÉ ---
export function ouvrirWhatsAppInvite(numeroWA, message) {
  const propre = nettoyerNumero(numeroWA) || String(numeroWA || '').replace(/\D/g, '');
  const url = `https://wa.me/${propre}?text=${encodeURIComponent(String(message || ''))}`;

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const popup = window.open(url, '_blank', 'noopener,noreferrer');
    if (!popup) {
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
  }
  return url;
}

// --- 5. ENVOI EN LOT - MODE AUTO ---
export async function envoyerLotAuto(invites, onProgress, delaiMs = 2500) {
  const liste = Array.isArray(invites) ? invites : [];
  let envoyes = 0;
  const liens = [];

  for (let i = 0; i < liste.length; i++) {
    const inv = liste[i];
    const num = inv?.numeroWA || nettoyerNumero(inv?.numero);
    if (!inv || !num) continue;

    const msg =
      inv.messagePreconstruit ||
      `Bonjour ${inv.nom || 'Invité'},\nVotre invitation Kongo-Ticket : ${inv.qrContenu || ''}`;
    const url = ouvrirWhatsAppInvite(num, msg);

    liens.push({ nom: inv.nom || 'Invité', numeroWA: num, url });
    envoyes++;

    if (typeof onProgress === 'function') {
      onProgress(i + 1, liste.length, inv);
    }

    if (i < liste.length - 1 && Number(delaiMs) > 0) {
      await new Promise((r) => setTimeout(r, Number(delaiMs)));
    }
  }

  return { envoyes, total: liste.length, liens };
}

async function resoudreSupabase(clientFourni) {
  if (clientFourni) return clientFourni;
  try {
    const mod = await import('./supabase.js');
    return mod.supabase || null;
  } catch (_) {
    return null;
  }
}

// --- 6. MODE CONCIERGE ---
export async function demanderConcierge(
  supabaseClient,
  { evenementId, organisateurNom, organisateurTel, listeTexte, nbInvites, prixConcierge = 20 }
) {
  if (!evenementId) {
    throw new Error("L'identifiant de l'événement est requis pour une demande Concierge.");
  }

  const client = await resoudreSupabase(supabaseClient);
  if (!client) {
    throw new Error('Client Supabase indisponible pour enregistrer la demande Concierge.');
  }

  const invites = parserListeInvites(listeTexte);
  const valides = invites.filter((i) => i.valide);

  const { data, error } = await client
    .from('demandes_concierge')
    .insert([{
      evenement_id: evenementId,
      organisateur_nom: organisateurNom || '',
      organisateur_tel: organisateurTel || '',
      liste_texte: listeTexte || '',
      nb_invites: Number(nbInvites || invites.length || 0),
      nb_valides: valides.length,
      prix: Number(prixConcierge || 0),
      statut: 'en_attente'
    }])
    .select()
    .single();

  if (error) throw error;
  return { demande: data, invites, valides: valides.length };
}

// --- 7. ENREGISTRER UN ENVOI WHATSAPP EN BASE ---
export async function logEnvoiWhatsApp(
  supabaseClient,
  { evenementId, billetId, numero, nom, mode = 'manuel' }
) {
  const client = await resoudreSupabase(supabaseClient);
  if (!client) {
    throw new Error('Client Supabase indisponible pour enregistrer l’envoi WhatsApp.');
  }

  const numClean = nettoyerNumero(numero) || String(numero || '').trim();

  const { data, error } = await client
    .from('envois_whatsapp')
    .insert([{
      evenement_id: evenementId || null,
      billet_id: billetId || null,
      telephone: numClean,
      numero_wa: numClean,
      numero_destinataire: numClean,
      nom_destinataire: nom || 'Invité',
      mode,
      statut: 'envoye',
      envoye_a: new Date().toISOString()
    }])
    .select()
    .single();

  if (error) throw error;
  return data;
}
