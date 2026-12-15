// ============================================
// Kongo-Ticket - Brique 2 - Connexion Supabase
// Remplace SUPABASE_URL et SUPABASE_KEY par les valeurs de ton projet
// ou définis window.__KONGO_CONFIG__ = { url, anonKey }
// ============================================

import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const runtimeConfig = typeof window !== 'undefined' ? (window.__KONGO_CONFIG__ || {}) : {};

const SUPABASE_URL = runtimeConfig.url || 'https://TON-PROJET.supabase.co';
const SUPABASE_KEY = runtimeConfig.anonKey || 'TA-CLE-ANON-PUBLIQUE';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

let signerBilletExterne = null;
(async () => {
  try {
    const qrMod = await import('./qr-sign.js');
    if (typeof qrMod.signerBillet === 'function') {
      signerBilletExterne = qrMod.signerBillet;
    }
  } catch (_) {}
})();

function genererNumeroBillet() {
  const alea = Math.floor(1000 + Math.random() * 9000);
  const suffixe = Math.random().toString(36).substring(2, 4).toUpperCase();
  return `KTG-2026-${alea}${suffixe}`;
}

function genererSignatureFallback() {
  const p1 = Math.random().toString(36).substring(2, 6).toUpperCase();
  const p2 = Math.random().toString(36).substring(2, 6).toUpperCase();
  const p3 = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `${p1}-${p2}-${p3}`;
}

// ---------- ORGANISATIONS ----------
export async function creerOrganisation(nom, type, telephone) {
  const { data, error } = await supabase
    .from('organisations')
    .insert([{ nom, type, telephone }])
    .select()
    .single();
  if (error) throw error;
  return data;
}

// ---------- EVENEMENTS ----------
export async function creerEvenement(evenement) {
  const { data, error } = await supabase
    .from('evenements')
    .insert([evenement])
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function listerEvenements() {
  const { data, error } = await supabase
    .from('evenements')
    .select('*, organisations(nom)')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function mettreAJourStatutEvenement(id, statut) {
  if (!id) throw new Error("ID d'événement manquant.");
  const { data, error } = await supabase
    .from('evenements')
    .update({ statut })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function rechercherEvenementsPublics(terme = '') {
  const rows = await listerEvenements().catch(() => []);
  const q = String(terme || '').trim().toLowerCase();

  return rows.filter((r) => {
    const typeVal = String(r.type || r.mode || 'public').toLowerCase();
    const statutVal = String(r.statut || 'actif').toLowerCase();
    if (!typeVal.includes('public') || statutVal === 'annule') return false;
    if (!q) return true;

    const orgaNom = Array.isArray(r.organisations)
      ? r.organisations.map((o) => o?.nom || '').join(' ')
      : (r.organisations?.nom || '');

    const haystack = [
      r.nom,
      r.titre,
      r.organisateur,
      r.organisation_nom,
      r.artiste,
      r.categorie,
      r.intitule,
      r.lieu,
      orgaNom
    ].filter(Boolean).join(' ').toLowerCase();

    if (q === 'match' || q === 'foot' || q === 'football') {
      return haystack.includes('match') || haystack.includes('foot');
    }
    if (q === 'tournoi' || q === 'championnat') {
      return haystack.includes('tournoi') || haystack.includes('championnat') || haystack.includes('coupe');
    }
    return haystack.includes(q);
  });
}

// ---------- BILLETS / INVITATIONS ----------
export async function creerBillet(
  evenement_id,
  nom_invite,
  telephone,
  type_billet,
  prix_paye,
  signatureCustom = null
) {
  if (!evenement_id) {
    throw new Error("L'identifiant de l'événement (evenement_id) est requis.");
  }

  const numero = genererNumeroBillet();
  let signature = signatureCustom;
  if (!signature && signerBilletExterne) {
    try {
      signature = await signerBilletExterne(numero, evenement_id);
    } catch (_) {}
  }
  if (!signature) {
    signature = genererSignatureFallback();
  }

  const { data, error } = await supabase
    .from('billets')
    .insert([{
      evenement_id,
      numero,
      nom_invite,
      telephone,
      type_billet,
      prix_paye: Number(prix_paye || 0),
      signature,
      statut: 'valide'
    }])
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function verifierBillet(numero) {
  const { data, error } = await supabase
    .from('billets')
    .select('*, evenements(nom, mode)')
    .eq('numero', numero)
    .maybeSingle();

  if (error) throw error;
  return data || null;
}

// ---------- SCANS ----------
export async function enregistrerScan(billet_id, evenement_id, agent_id, resultat) {
  const { data, error } = await supabase
    .from('scans')
    .insert([{ billet_id, evenement_id, agent_id, resultat }])
    .select()
    .single();

  if (error) throw error;

  if (resultat === 'VALIDE' && billet_id) {
    const { error: updateErr } = await supabase
      .from('billets')
      .update({
        statut: 'scanne',
        scanne_a: new Date().toISOString(),
        scanne_par: agent_id
      })
      .eq('id', billet_id);

    if (updateErr) throw updateErr;
  }

  return data;
}

// ---------- PAIEMENTS & CONCIERGE / AGENTS ----------
export async function enregistrerPaiement(paiement) {
  const { data, error } = await supabase
    .from('paiements')
    .insert([paiement])
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function listerDemandesConciergeDG() {
  const { data, error } = await supabase
    .from('demandes_concierge_dg')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) return [];
  return data || [];
}

export async function listerPropositionsAgentsDG() {
  const { data, error } = await supabase
    .from('propositions_agents_dg')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) return [];
  return data || [];
}

// ---------- CREDIT ----------
export async function acheterCredit(organisation_id, evenement_id, pack_nom, quantite, prix_usd) {
  const expiration = new Date();
  expiration.setMonth(expiration.getMonth() + 6);

  const { data, error } = await supabase
    .from('credits')
    .insert([{
      organisation_id,
      evenement_id,
      pack_nom,
      quantite_achetee: Number(quantite || 0),
      prix_paye_usd: Number(prix_usd || 0),
      date_expiration: expiration.toISOString().split('T')[0]
    }])
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function soldeCredit(evenement_id) {
  const { data, error } = await supabase
    .from('credits')
    .select('quantite_achetee, quantite_utilisee')
    .eq('evenement_id', evenement_id);

  if (error) throw error;

  let achete = 0;
  let utilise = 0;
  (data || []).forEach((c) => {
    achete += Number(c.quantite_achetee || 0);
    utilise += Number(c.quantite_utilisee || 0);
  });

  return { achete, utilise, restant: achete - utilise };
}
