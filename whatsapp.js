// ============================================
// KongoTicket - Brique 6 - WhatsApp + Concierge
// Mode Auto : organisateur envoie lui-même
// Mode Concierge : équipe KongoTicket envoie (+20$)
// ============================================

// --- 1. NETTOYER UN NUMÉRO CONGOLAIS ---
// Accepte : 0900..., +243900..., 243900..., 0900... avec espaces
// Retour : 243900000000 (format 【entity-WhatsApp¦canonical_name=WhatsApp】) ou null si invalide
export function nettoyerNumero(raw){
  if(!raw) return null;
  let n = raw.replace(/\D/g,''); // enlève tout sauf chiffres
  if(n.startsWith('0')) n = '243' + n.slice(1);
  if(n.startsWith('243') && n.length === 12) return n;
  if(n.length === 9) return '243' + n;
  return null;
}

// --- 2. PARSER UNE LISTE D'INVITÉS ---
// L'organisateur colle :
// Aline - 0900000001
// Kevin, 0900000002
// Sarah 0900000003
// Retour : [{ nom, numero, numeroWA, valide }]
export function parserListeInvites(texte){
  const lignes = texte.split('\n').map(l=>l.trim()).filter(l=>l.length>0);
  const invites = [];
  for(const ligne of lignes){
    // On sépare nom et numéro : on cherche le dernier bloc de chiffres
    const match = ligne.match(/(.+?)[\s,;\-|:]+([+0-9][0-9\s]+)$/);
    if(!match){ invites.push({ nom: ligne, numero: '', numeroWA: null, valide: false, erreur: 'Pas de numéro trouvé' }); continue; }
    const nom = match[1].trim();
    const numeroRaw = match[2].trim();
    const numeroWA = nettoyerNumero(numeroRaw);
    invites.push({ nom, numero: numeroRaw, numeroWA, valide: !!numeroWA, erreur: numeroWA ? '' : 'Numéro invalide' });
  }
  return invites;
}

// --- 3. CONSTRUIRE LE MESSAGE WHATSAPP ---
export function construireMessageWhatsApp({ nomInvite, nomEvent, date, heure, lieu, qrContenu, typeEvent }){
  let entete = `Bonjour ${nomInvite},\n`;
  if(typeEvent === 'Anniversaire') entete += `C'est la fête ! Vous êtes invité à : ${nomEvent}\n`;
  else entete += `Vous êtes cordialement invité au ${nomEvent}\n`;
  return entete + `Le ${date} à ${heure}\nLieu : ${lieu}\n\nVotre QR personnel (1 QR = 1 personne = 1 scan) :\n${qrContenu}\n\nPrésentez ce QR à l'entrée.\n✅ Vérifié par KongoTicket`;
}

// --- 4. OUVRIR WHATSAPP POUR 1 INVITÉ ---
export function ouvrirWhatsAppInvite(numeroWA, message){
  const url = 'https://wa.me/' + numeroWA + '?text=' + encodeURIComponent(message);
  window.open(url, '_blank');
  return url;
}

// --- 5. ENVOI EN LOT - MODE AUTO ---
// On ouvre 【entity-WhatsApp¦canonical_name=WhatsApp】 1 par 1, avec pause, pour ne pas être bloqué par 【entity-WhatsApp¦canonical_name=WhatsApp】
// invites = [{ nom, numeroWA, qrContenu }]
// onProgress = (index, total, invite) => {}
export async function envoyerLotAuto(invites, onProgress){
  let envoyes = 0;
  for(let i=0;i<invites.length;i++){
    const inv = invites[i];
    if(!inv.valide || !inv.numeroWA) continue;
    const msg = inv.messagePreconstruit || ('Bonjour ' + inv.nom + ',\nVotre invitation KongoTicket : ' + (inv.qrContenu || ''));
    ouvrirWhatsAppInvite(inv.numeroWA, msg);
    envoyes++;
    if(onProgress) onProgress(i+1, invites.length, inv);
    // Pause 2,5s entre chaque ouverture, pour que WhatsApp ne bloque pas
    if(i < invites.length - 1) await new Promise(r=>setTimeout(r, 2500));
  }
  return { envoyes, total: invites.length };
}

// --- 6. MODE CONCIERGE ---
// L'organisateur n'envoie rien. Il envoie sa liste à KongoTicket.
// On enregistre la demande en base, l'équipe la traite.
// Retour : demande à traiter
export async function demanderConcierge(supabase, { evenementId, organisateurNom, organisateurTel, listeTexte, nbInvites, prixConcierge = 20 }){
  const invites = parserListeInvites(listeTexte);
  const valides = invites.filter(i=>i.valide);
  const { data, error } = await supabase.from('demandes_concierge').insert([{
    evenement_id: evenementId,
    organisateur_nom: organisateurNom,
    organisateur_tel: organisateurTel,
    liste_texte: listeTexte,
    nb_invites: invites.length,
    nb_valides: valides.length,
    prix: prixConcierge,
    statut: 'en_attente' // en_attente / en_cours / termine
  }]).select().single();
  if(error) throw error;
  return { demande: data, invites, valides: valides.length };
}

// --- 7. ENREGISTRER UN ENVOI WHATSAPP EN BASE ---
export async function logEnvoiWhatsApp(supabase, { evenementId, billetId, numero, nom, mode }){
  await supabase.from('envois_whatsapp').insert([{
    evenement_id: evenementId,
    billet_id: billetId,
    numero_destinataire: numero,
    nom_destinataire: nom,
    mode: mode, // auto / concierge
    statut: 'envoye',
    envoye_a: new Date().toISOString()
  }]);
}
