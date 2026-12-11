// ============================================
// KongoTicket - Brique 2 - Connexion Supabase
// Remplace URL et KEY par les tiennes :
// Supabase Dashboard → Project Settings → API
// ============================================

import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const SUPABASE_URL = 'https://TON-PROJET.supabase.co';
const SUPABASE_KEY = 'TA-CLE-ANON-PUBLIQUE';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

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
  // evenement = { organisation_id, nom, type_evenement, mode, date_event, heure, lieu, image_fond_url, texte_invitation, prix_standard, qty_standard, prix_vip, qty_vip }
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
  return data;
}

// ---------- BILLETS / INVITATIONS ----------
export async function creerBillet(evenement_id, nom_invite, telephone, type_billet, prix_paye) {
  // Génère numéro unique KTG-2026-XXXX
  const numero = 'KTG-2026-' + Math.floor(1000 + Math.random() * 9000);
  // Signature simple pour Brique 2 - Brique 3 fera la vraie signature HMAC
  const signature = Math.random().toString(36).substring(2, 6).toUpperCase() + '-' + Math.random().toString(36).substring(2, 6).toUpperCase();

  const { data, error } = await supabase
    .from('billets')
    .insert([{
      evenement_id,
      numero,
      nom_invite,
      telephone,
      type_billet,
      prix_paye,
      signature,
      statut: 'valide'
    }])
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function verifierBillet(numero) {
  // Pour le scan : on cherche le billet par numéro
  const { data, error } = await supabase
    .from('billets')
    .select('*, evenements(nom, mode)')
    .eq('numero', numero)
    .single();
  if (error) return null;
  return data;
}

// ---------- SCANS ----------
export async function enregistrerScan(billet_id, evenement_id, agent_id, resultat) {
  const { data, error } = await supabase
    .from('scans')
    .insert([{ billet_id, evenement_id, agent_id, resultat }])
    .select()
    .single();
  if (error) throw error;

  // Si VALIDE, on marque le billet comme scanné
  if (resultat === 'VALIDE') {
    await supabase
      .from('billets')
      .update({ statut: 'scanne', scanné_a: new Date().toISOString(), scanné_par: agent_id })
      .eq('id', billet_id);
  }
  return data;
}

// ---------- CREDIT ----------
export async function acheterCredit(organisation_id, evenement_id, pack_nom, quantite, prix_usd) {
  const expiration = new Date();
  expiration.setMonth(expiration.getMonth() + 6); // valable 6 mois

  const { data, error } = await supabase
    .from('credits')
    .insert([{
      organisation_id,
      evenement_id,
      pack_nom,
      quantite_achetee: quantite,
      prix_paye_usd: prix_usd,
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
  let achete = 0, utilise = 0;
  data.forEach(c => { achete += c.quantite_achetee; utilise += c.quantite_utilisee; });
  return { achete, utilise, restant: achete - utilise };
}
