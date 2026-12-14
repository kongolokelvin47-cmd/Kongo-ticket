// ============================================
// Kongo-Ticket - Brique 6 - WhatsApp + Concierge
// ============================================

// --- 1. NETTOYER UN NUMÉRO CONGOLAIS ---
export function nettoyerNumero(raw) {
  if (!raw) return null;
  let n = String(raw).replace(/\D/g, '');
  if (n.startsWith('0')) n = '243' + n.slice(1);
  if (n.startsWith('243') && n.length === 12) return n;
  if (n.length === 9) return '243' + n;
  return null;
}

// --- 2. PARSER UNE LISTE D'INVITÉS ---
export function parserListeInvites(texte) {
  const lignes = String(texte || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const invites = [];
  for (const ligne of lignes) {
    const match = ligne.match(/^(.*?)\s*[,;\-|:]*\s*(\+?[0-9][0-9\s.-]{6,})$/);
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
    const nom = (match[1] || '').trim() || 'Invité';
    const numeroRaw = (match[2] || '').trim();
    const numeroWA = nettoyerNumero(numeroRaw);
    invites.push({
      nom,
      numero: numeroRaw,
      numeroWA,
      valide: Boolean(numeroWA),
      erreur: numeroWA ? '' : 'Numéro invalide'
    });
  }
  return invites;
}

// --- 3. CONSTRUIRE LE MESSAGE WHATSAPP ---
export function construireMessageWhatsApp({ nomInvite, nomEvent, date, heure, lieu, qrContenu, typeEvent }) {
  let entete = `Bonjour ${nomInvite},\n`;
  if (typeEvent === 'Anniversaire') {
    entete += `C'est la fête ! Vous êtes invité à : ${nomEvent}\n`;
  } else {
    entete += `Vous êtes cordialement invité au ${nomEvent}\n`;
  }
  return (
    entete +
    `Le ${date} à ${heure}\nLieu : ${lieu}\n\nVotre QR personnel (1 QR = 1 personne = 1 scan) :\n${qrContenu}\n\nPrésentez ce QR à l'entrée.\n✅ Vérifié par Kongo-Ticket`
  );
}

// --- 4. OUVRIR WHATSAPP POUR 1 INVITÉ ---
export function ouvrirWhatsAppInvite(numeroWA, message) {
  const url = `https://wa.me/${numeroWA}?text=${encodeURIComponent(message)}`;
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
  return url;
}

// --- 5. ENVOI EN LOT - MODE AUTO ---
export async function envoyerLotAuto(invites, onProgress, delaiMs = 2500) {
  let envoyes = 0;
  const liens = [];

  for (let i = 0; i < invites.length; i++) {
    const inv = invites[i];
    if (!inv || !inv.valide || !inv.numeroWA) continue;
    const msg =
      inv.messagePreconstruit ||
      `Bonjour ${inv.nom},\nVotre invitation Kongo-Ticket : ${inv.qrContenu || ''}`;
    const url = ouvrirWhatsAppInvite(inv.numeroWA, msg);
    liens.push({ nom: inv.nom, numeroWA: inv.numeroWA, url });
    envoyes++;
    if (onProgress) onProgress(i + 1, invites.length, inv);
    if (i < invites.length - 1 && delaiMs > 0) {
      await new Promise((r) => setTimeout(r, delaiMs));
    }
  }

  return { envoyes, total: invites.length, liens };
}

// --- 6. MODE CONCIERGE ---
export async function demanderConcierge(
  supabase,
  { evenementId, organisateurNom, organisateurTel, listeTexte, nbInvites, prixConcierge = 20 }
) {
  if (!evenementId) {
    throw new Error("L'identifiant de l'événement est requis pour une demande Concierge.");
  }
  const invites = parserListeInvites(listeTexte);
  const valides = invites.filter((i) => i.valide);

  const { data, error } = await supabase
    .from('demandes_concierge')
    .insert([{
      evenement_id: evenementId,
      organisateur_nom: organisateurNom,
      organisateur_tel: organisateurTel,
      liste_texte: listeTexte,
      nb_invites: nbInvites || invites.length,
      nb_valides: valides.length,
      prix: prixConcierge,
      statut: 'en_attente'
    }])
    .select()
    .single();

  if (error) throw error;
  return { demande: data, invites, valides: valides.length };
}

// --- 7. ENREGISTRER UN ENVOI WHATSAPP EN BASE ---
export async function logEnvoiWhatsApp(supabase, { evenementId, billetId, numero, nom, mode }) {
  const { data, error } = await supabase
    .from('envois_whatsapp')
    .insert([{
      evenement_id: evenementId,
      billet_id: billetId || null,
      numero_destinataire: numero,
      nom_destinataire: nom,
      mode,
      statut: 'envoye',
      envoye_a: new Date().toISOString()
    }])
    .select()
    .single();

  if (error) throw error;
  return data;
}
