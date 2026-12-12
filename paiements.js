// ============================================
// KongoTicket - Brique 5 - Mobile Money + Séquestre
// M-Pesa / Orange Money / 【entity-Airtel¦canonical_name=Airtel】 Money
// 1. Client paie -> argent en SEQUESTRE
// 2. 30% avant event -> organisateur
// 3. 70% après event - commission 10% - technique 2,5%
// ============================================

// --- CONFIG ---
// En production, tu mets ici ton vrai provider :
// "mpesa" = 【entity-Vodacom¦canonical_name=Vodacom】 M-Pesa API
// "orange" = Orange Money API
// "【entity-airtel¦canonical_name=Airtel】" = 【entity-Airtel¦canonical_name=Airtel】 Money API
// "demo" = simulation, pour tester sans vrai argent
export const PROVIDER_ACTIF = 'demo';

// Frais fixes - ne pas changer sans décision DG
export const FRAIS_SERVICE_PAR_BILLET = 1000; // CDF, payé par le client
export const COMMISSION_POURCENT = 0.10;      // 10% sur revenu billets
export const FRAIS_TECHNIQUE_POURCENT = 0.025; // 2,5% sur revenu billets
export const SEQUESTRE_AVANT_POURCENT = 0.30;  // 30% avant event
export const SEQUESTRE_APRES_POURCENT = 0.70;  // 70% après event

// --- 1. CALCULER LE TOTAL QUE LE CLIENT PAIE ---
// prixBillet = prix Standard ou VIP
// Retour : { prixBillet, fraisService, totalAPayer }
export function calculerTotalClient(prixBillet){
  const fraisService = FRAIS_SERVICE_PAR_BILLET;
  return { prixBillet, fraisService, totalAPayer: prixBillet + fraisService };
}

// --- 2. CALCULER LE SÉQUESTRE + CE QUE L'ORGANISATEUR TOUCHE ---
// revenuBillets = somme des billets vendus (sans frais service)
// fraisServiceTotal = 1 000 x nb billets (ça, c'est pour KongoTicket, pas pour l'organisateur)
// Retour : { revenuBillets, commission, technique, netOrganisateur, avant30, apres70, totalKongoTicket }
export function calculerSequestre(revenuBillets, nbBillets){
  const commission = Math.round(revenuBillets * COMMISSION_POURCENT);
  const technique = Math.round(revenuBillets * FRAIS_TECHNIQUE_POURCENT);
  const netOrganisateur = revenuBillets - commission - technique;
  const avant30 = Math.round(netOrganisateur * SEQUESTRE_AVANT_POURCENT);
  const apres70 = netOrganisateur - avant30;
  const fraisServiceTotal = nbBillets * FRAIS_SERVICE_PAR_BILLET;
  const totalKongoTicket = commission + technique + fraisServiceTotal;
  return { revenuBillets, nbBillets, commission, technique, netOrganisateur, avant30, apres70, fraisServiceTotal, totalKongoTicket };
}

// --- 3. DEMANDER LE PAIEMENT MOBILE MONEY ---
// numeroTel = +243... du client
// montant = totalAPayer en CDF
// operateur = 'mpesa' | 'orange' | '【entity-airtel¦canonical_name=Airtel】'
// Retour : { ok, transactionId, message }
export async function demanderPaiement({ numeroTel, montant, operateur, evenementId, billetId, nomClient }){
  // Validation de base
  if(!numeroTel || numeroTel.replace(/\D/g,'').length < 9) return { ok:false, message:'Numéro invalide. Ex: +243 900 000 000' };
  if(!montant || montant <= 0) return { ok:false, message:'Montant invalide' };

  // --- MODE DÉMO : pour tester sans vrai argent ---
  if(PROVIDER_ACTIF === 'demo'){
    // On simule : le client reçoit un SMS, il tape son PIN, ça passe
    await new Promise(r=>setTimeout(r, 1200));
    const transactionId = 'DEMO-' + Date.now().toString().slice(-8);
    return { ok:true, transactionId, message:'Paiement démo validé. En production, ce sera un vrai SMS '+operateur+'.' };
  }

  // --- MODE PRODUCTION : à brancher quand tu as ton compte marchand ---
  // Ici tu appelles ton API Mobile Money.
  // Exemple M-Pesa (【entity-Vodacom¦canonical_name=Vodacom】) :
  // const res = await fetch('https://api.mpesa.vodacom.cd/v1/payment', {...})
  // Pour l'instant, on ne fait rien de réel, pour ne pas perdre d'argent par erreur.
  return { ok:false, message:'Provider '+PROVIDER_ACTIF+' non branché. Passe PROVIDER_ACTIF = "demo" pour tester, ou branche ton API marchand.' };
}

// --- 4. ENREGISTRER LE PAIEMENT DANS SUPABASE + CRÉER LE BILLET EN SÉQUESTRE ---
// À appeler APRÈS que demanderPaiement() a retourné ok:true
export async function enregistrerPaiementSequestre(supabase, { evenementId, billetId, transactionId, montantBillet, montantTotal, operateur, numeroTel }){
  // 1. On enregistre le paiement
  const { data: paiement, error: errPaiement } = await supabase.from('paiements').insert([{
    evenement_id: evenementId,
    billet_id: billetId,
    montant_billet: montantBillet,
    frais_service: FRAIS_SERVICE_PAR_BILLET,
    montant_total: montantTotal,
    operateur: operateur,
    numero_payeur: numeroTel,
    transaction_id: transactionId,
    statut: 'sequestre', // sequestre | verse_avant | verse_apres | rembourse
    paye_a: new Date().toISOString()
  }]).select().single();
  if(errPaiement) throw errPaiement;

  // 2. On marque le billet comme payé + en séquestre
  await supabase.from('billets').update({ statut: 'paye', paiement_id: paiement.id }).eq('id', billetId);
  return paiement;
}

// --- 5. DG : VERSER 30% AVANT L'ÉVÉNEMENT ---
// À appeler 3 jours avant l'événement, après vérification DG
export async function verser30Avant(supabase, evenementId){
  // On récupère tous les paiements en séquestre pour cet événement
  const { data: paiements, error } = await supabase.from('paiements').select('montant_billet').eq('evenement_id', evenementId).eq('statut','sequestre');
  if(error) throw error;
  const revenu = paiements.reduce((s,p)=>s+p.montant_billet,0);
  const calc = calculerSequestre(revenu, paiements.length);

  // On passe les paiements en "verse_avant" pour tracer
  // En production, ici tu appelles l'API Mobile Money pour envoyer calc.avant30 à l'organisateur
  await supabase.from('paiements').update({ statut: 'verse_avant' }).eq('evenement_id', evenementId).eq('statut','sequestre');
  // On log le versement
  await supabase.from('versements').insert([{ evenement_id: evenementId, type: 'avant_30', montant: calc.avant30, verse_a: new Date().toISOString() }]);
  return calc;
}

// --- 6. DG : VERSER 70% APRÈS L'ÉVÉNEMENT - COMMISSIONS DÉDUITES ---
export async function verser70Apres(supabase, evenementId){
  const { data: paiements, error } = await supabase.from('paiements').select('montant_billet').eq('evenement_id', evenementId).eq('statut','verse_avant');
  if(error) throw error;
  const revenu = paiements.reduce((s,p)=>s+p.montant_billet,0);
  const calc = calculerSequestre(revenu, paiements.length);
  await supabase.from('paiements').update({ statut: 'verse_apres' }).eq('evenement_id', evenementId).eq('statut','verse_avant');
  await supabase.from('versements').insert([{ evenement_id: evenementId, type: 'apres_70', montant: calc.apres70, commission_retenue: calc.commission, technique_retenue: calc.technique, verse_a: new Date().toISOString() }]);
  return calc;
}

// --- 7. DG : REMBOURSER SI ANNULATION ---
// Rembourse chaque client depuis le séquestre, billet par billet
export async function rembourserAnnulation(supabase, evenementId){
  const { data: paiements } = await supabase.from('paiements').select('*').eq('evenement_id', evenementId).in('statut',['sequestre','verse_avant']);
  if(!paiements) return { rembourses:0 };
  // En production, ici tu appelles l'API Mobile Money pour rembourser chaque numero_payeur
  // Pour l'instant, on marque juste en base
  await supabase.from('paiements').update({ statut: 'rembourse' }).eq('evenement_id', evenementId).in('statut',['sequestre','verse_avant']);
  await supabase.from('billets').update({ statut: 'rembourse' }).eq('evenement_id', evenementId).in('statut',['paye','scanne']);
  return { rembourses: paiements.length, montantTotal: paiements.reduce((s,p)=>s+p.montant_total,0) };
}

// --- 8. CRÉDIT INVITATION PRIVÉE ---
// Organisateur achète du crédit, non remboursable, valable 6 mois
export function calculerCreditInvitation(nbInvitations){
  let pack = { nom:'Pack 100 = 30$', prix:30, max:100 };
  if(nbInvitations > 100) pack = { nom:'Pack 300 = 50$', prix:50, max:300 };
  if(nbInvitations > 300) pack = { nom:'Pack 1000 = 100$', prix:100, max:1000 };
  const expireLe = new Date(); expireLe.setMonth(expireLe.getMonth() + 6);
  return { ...pack, nbDemande: nbInvitations, expireLe: expireLe.toISOString().slice(0,10), remboursable:false, note:'Crédit non remboursable, valable 6 mois' };
}
