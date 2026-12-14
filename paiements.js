// ============================================
// Kongo-Ticket - Brique 5 - Mobile Money + Séquestre
// M-Pesa (Vodacom) / Orange Money / Airtel Money
// ============================================

export const PROVIDER_ACTIF = 'demo'; // 'demo' | 'mpesa' | 'orange' | 'airtel'

export const FRAIS_SERVICE_PAR_BILLET = 1000; // CDF, payé par le client
export const COMMISSION_POURCENT = 0.10;       // 10% sur revenu billets
export const FRAIS_TECHNIQUE_POURCENT = 0.025; // 2,5% sur revenu billets
export const SEQUESTRE_AVANT_POURCENT = 0.30;  // 30% avant event
export const SEQUESTRE_APRES_POURCENT = 0.70;  // 70% après event

// --- 1. CALCULER LE TOTAL QUE LE CLIENT PAIE ---
export function calculerTotalClient(prixBillet) {
  const prix = Math.max(0, Number(prixBillet || 0));
  const fraisService = FRAIS_SERVICE_PAR_BILLET;
  return {
    prixBillet: prix,
    fraisService,
    totalAPayer: prix + fraisService
  };
}

// --- 2. CALCULER LE SÉQUESTRE + CE QUE L'ORGANISATEUR TOUCHE ---
export function calculerSequestre(revenuBillets, nbBillets) {
  const rev = Math.max(0, Number(revenuBillets || 0));
  const qty = Math.max(0, Number(nbBillets || 0));

  const commission = Math.round(rev * COMMISSION_POURCENT);
  const technique = Math.round(rev * FRAIS_TECHNIQUE_POURCENT);
  const netOrganisateur = Math.max(0, rev - commission - technique);
  const avant30 = Math.round(netOrganisateur * SEQUESTRE_AVANT_POURCENT);
  const apres70 = Math.max(0, netOrganisateur - avant30);
  const fraisServiceTotal = qty * FRAIS_SERVICE_PAR_BILLET;
  const totalKongoTicket = commission + technique + fraisServiceTotal;

  return {
    revenuBillets: rev,
    nbBillets: qty,
    commission,
    technique,
    netOrganisateur,
    avant30,
    apres70,
    fraisServiceTotal,
    totalKongoTicket
  };
}

// --- 3. DEMANDER LE PAIEMENT MOBILE MONEY ---
export async function demanderPaiement({ numeroTel, montant, operateur, evenementId, billetId, nomClient }) {
  const digits = String(numeroTel || '').replace(/\D/g, '');
  if (!digits || digits.length < 9) {
    return { ok: false, message: 'Numéro invalide. Ex: +243 900 000 000' };
  }
  if (!montant || Number(montant) <= 0) {
    return { ok: false, message: 'Montant invalide.' };
  }

  if (PROVIDER_ACTIF === 'demo') {
    await new Promise((r) => setTimeout(r, 1000));
    const transactionId = 'DEMO-' + Date.now().toString().slice(-8);
    return {
      ok: true,
      transactionId,
      message: `Paiement démo validé (${operateur || 'mobile money'}).`
    };
  }

  return {
    ok: false,
    message: `Provider ${PROVIDER_ACTIF} non branché en production.`
  };
}

// --- 4. ENREGISTRER LE PAIEMENT DANS SUPABASE ---
export async function enregistrerPaiementSequestre(
  supabase,
  { evenementId, billetId, transactionId, montantBillet, montantTotal, operateur, numeroTel }
) {
  if (!evenementId || !transactionId) {
    throw new Error('evenementId et transactionId sont requis pour enregistrer le paiement.');
  }

  const { data: paiement, error: errPaiement } = await supabase
    .from('paiements')
    .insert([{
      evenement_id: evenementId,
      billet_id: billetId || null,
      montant_billet: Number(montantBillet || 0),
      frais_service: FRAIS_SERVICE_PAR_BILLET,
      montant_total: Number(montantTotal || 0),
      operateur,
      numero_payeur: numeroTel,
      transaction_id: transactionId,
      statut: 'sequestre',
      paye_a: new Date().toISOString()
    }])
    .select()
    .single();

  if (errPaiement) throw errPaiement;

  if (billetId) {
    const { error: errBillet } = await supabase
      .from('billets')
      .update({ statut: 'paye', paiement_id: paiement.id })
      .eq('id', billetId);
    if (errBillet) throw errBillet;
  }

  return paiement;
}

// --- 5. DG : VERSER 30% AVANT L'ÉVÉNEMENT ---
export async function verser30Avant(supabase, evenementId) {
  if (!evenementId) throw new Error('ID événement requis.');

  const { data: paiements, error } = await supabase
    .from('paiements')
    .select('montant_billet')
    .eq('evenement_id', evenementId)
    .eq('statut', 'sequestre');

  if (error) throw error;

  const liste = paiements || [];
  const revenu = liste.reduce((s, p) => s + Number(p.montant_billet || 0), 0);
  const calc = calculerSequestre(revenu, liste.length);

  if (liste.length > 0) {
    const { error: updErr } = await supabase
      .from('paiements')
      .update({ statut: 'verse_avant' })
      .eq('evenement_id', evenementId)
      .eq('statut', 'sequestre');
    if (updErr) throw updErr;
  }

  const { error: insErr } = await supabase
    .from('versements')
    .insert([{
      evenement_id: evenementId,
      type: 'avant_30',
      montant: calc.avant30,
      verse_a: new Date().toISOString()
    }]);
  if (insErr) throw insErr;

  return calc;
}

// --- 6. DG : VERSER 70% APRÈS L'ÉVÉNEMENT ---
export async function verser70Apres(supabase, evenementId) {
  if (!evenementId) throw new Error('ID événement requis.');

  const { data: paiements, error } = await supabase
    .from('paiements')
    .select('montant_billet')
    .eq('evenement_id', evenementId)
    .in('statut', ['sequestre', 'verse_avant']);

  if (error) throw error;

  const liste = paiements || [];
  const revenu = liste.reduce((s, p) => s + Number(p.montant_billet || 0), 0);
  const calc = calculerSequestre(revenu, liste.length);

  if (liste.length > 0) {
    const { error: updErr } = await supabase
      .from('paiements')
      .update({ statut: 'verse_apres' })
      .eq('evenement_id', evenementId)
      .in('statut', ['sequestre', 'verse_avant']);
    if (updErr) throw updErr;
  }

  const { error: insErr } = await supabase
    .from('versements')
    .insert([{
      evenement_id: evenementId,
      type: 'apres_70',
      montant: calc.apres70,
      commission_retenue: calc.commission,
      technique_retenue: calc.technique,
      verse_a: new Date().toISOString()
    }]);
  if (insErr) throw insErr;

  return calc;
}

// --- 7. DG : REMBOURSER SI ANNULATION ---
export async function rembourserAnnulation(supabase, evenementId) {
  if (!evenementId) throw new Error('ID événement requis.');

  const { data: paiements, error } = await supabase
    .from('paiements')
    .select('*')
    .eq('evenement_id', evenementId)
    .in('statut', ['sequestre', 'verse_avant']);

  if (error) throw error;
  if (!paiements || paiements.length === 0) {
    return { rembourses: 0, montantTotal: 0 };
  }

  const { error: errPay } = await supabase
    .from('paiements')
    .update({ statut: 'rembourse' })
    .eq('evenement_id', evenementId)
    .in('statut', ['sequestre', 'verse_avant']);
  if (errPay) throw errPay;

  const { error: errBil } = await supabase
    .from('billets')
    .update({ statut: 'rembourse' })
    .eq('evenement_id', evenementId)
    .in('statut', ['paye', 'scanne']);
  if (errBil) throw errBil;

  return {
    rembourses: paiements.length,
    montantTotal: paiements.reduce((s, p) => s + Number(p.montant_total || 0), 0)
  };
}

// --- 8. CRÉDIT INVITATION PRIVÉE ---
export function calculerCreditInvitation(nbInvitations) {
  const n = Math.max(0, Number(nbInvitations || 0));
  let pack = { nom: 'Pack 100 = 30$', prix: 30, max: 100 };
  if (n > 100) pack = { nom: 'Pack 300 = 50$', prix: 50, max: 300 };
  if (n > 300) pack = { nom: 'Pack 1000 = 100$', prix: 100, max: 1000 };

  const expireLe = new Date();
  expireLe.setMonth(expireLe.getMonth() + 6);

  return {
    ...pack,
    nbDemande: n,
    expireLe: expireLe.toISOString().slice(0, 10),
    remboursable: false,
    note: 'Crédit non remboursable, valable 6 mois'
  };
}
