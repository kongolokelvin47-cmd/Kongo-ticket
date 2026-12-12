// ============================================
// KongoTicket - Brique 4 - Scan Hors-ligne
// Matin : télécharge liste + code secret
// Jour J : scanne sans internet, 0,1s par billet
// Soir : synchronise quand internet revient
// Stockage : localStorage (simple, 5 Mo = ~80 000 billets)
// ============================================

import { verifierSignature, lireQR } from './qr-signe.js';

const KEY_LISTE = 'kongoticket_liste';
const KEY_SECRET = 'kongoticket_secret';
const KEY_FILE = 'kongoticket_file_scans';
const KEY_EVENT = 'kongoticket_event_id';

// --- 1. TÉLÉCHARGER LA LISTE (le matin, avec internet) ---
// evenement_id = ID de l'événement dans Supabase
// supabase = client supabase.js
export async function telechargerListe(supabase, evenement_id){
  let tous = [];
  let from = 0;
  const LOT = 1000;
  while(true){
    const { data, error } = await supabase
      .from('billets')
      .select('numero, signature, nom_invite, statut')
      .eq('evenement_id', evenement_id)
      .range(from, from + LOT - 1);
    if(error) throw error;
    if(!data || data.length === 0) break;
    tous = tous.concat(data);
    if(data.length < LOT) break;
    from += LOT;
  }
  // On stocke en local : numero -> { signature, nom, statut }
  const map = {};
  tous.forEach(b => { map[b.numero] = { signature: b.signature, nom: b.nom_invite, statut: b.statut }; });
  localStorage.setItem(KEY_LISTE, JSON.stringify(map));
  localStorage.setItem(KEY_EVENT, evenement_id);
  // Code secret démo - en production, il vient de Supabase, 1 par événement
  localStorage.setItem(KEY_SECRET, 'KONGOTICKET-SECRET-DEMO-2026');
  return { total: tous.length, tailleKo: Math.round(JSON.stringify(map).length / 1024) };
}

// --- 2. VÉRIFIER HORS-LIGNE (sans internet, 0,1s) ---
// Retour : { resultat: 'VALIDE' | 'DEJA_SCANNE' | 'FAUX', nom, numero, raison }
export async function verifierHorsLigne(texteQR){
  const { numero, signature } = lireQR(texteQR);
  const liste = JSON.parse(localStorage.getItem(KEY_LISTE) || '{}');
  const secret = localStorage.getItem(KEY_SECRET) || '';
  const billet = liste[numero];

  // 1. Numéro inconnu ?
  if(!billet) return { resultat: 'FAUX', numero, raison: 'Numéro inconnu' };

  // 2. Signature collée fausse ?
  if(signature && signature !== billet.signature){
    return { resultat: 'FAUX', numero, raison: 'Signature invalide - photocopie ou faux' };
  }

  // 3. Signature HMAC vraie ?
  const hmacOk = await verifierSignature(numero, billet.signature, secret);
  if(!hmacOk) return { resultat: 'FAUX', numero, raison: 'Signature HMAC invalide' };

  // 4. Déjà scanné en local ?
  if(billet.statut === 'scanne'){
    return { resultat: 'DEJA_SCANNE', numero, nom: billet.nom, raison: 'Déjà scanné' };
  }

  // 5. VALIDE -> on marque scanné en local tout de suite
  billet.statut = 'scanne';
  liste[numero] = billet;
  localStorage.setItem(KEY_LISTE, JSON.stringify(liste));

  // On met dans la file d'attente pour le soir
  const file = JSON.parse(localStorage.getItem(KEY_FILE) || '[]');
  file.push({ numero, signature: billet.signature, nom: billet.nom, scanne_a: new Date().toISOString(), resultat: 'VALIDE' });
  localStorage.setItem(KEY_FILE, JSON.stringify(file));

  return { resultat: 'VALIDE', numero, nom: billet.nom };
}

// --- 3. SYNCHRONISER LE SOIR (quand internet revient) ---
export async function synchroniserSoir(supabase){
  const file = JSON.parse(localStorage.getItem(KEY_FILE) || '[]');
  if(file.length === 0) return { envoyes: 0 };
  const eventId = localStorage.getItem(KEY_EVENT);

  let envoyes = 0;
  for(const s of file){
    // On retrouve l'ID du billet en base
    const { data } = await supabase.from('billets').select('id').eq('numero', s.numero).single();
    if(!data) continue;
    // On marque scanné en base
    await supabase.from('billets').update({ statut: 'scanne', scanne_a: s.scanne_a }).eq('id', data.id);
    // On enregistre dans scans
    await supabase.from('scans').insert([{ billet_id: data.id, evenement_id: eventId, resultat: 'VALIDE', mode: 'hors-ligne' }]);
    envoyes++;
  }
  // On vide la file
  localStorage.setItem(KEY_FILE, '[]');
  // On efface le code secret
  localStorage.removeItem(KEY_SECRET);
  return { envoyes, total: file.length };
}

// --- 4. INFOS LOCALES ---
export function infosLocales(){
  const liste = JSON.parse(localStorage.getItem(KEY_LISTE) || '{}');
  const file = JSON.parse(localStorage.getItem(KEY_FILE) || '[]');
  const total = Object.keys(liste).length;
  let scannes = 0;
  Object.values(liste).forEach(b => { if(b.statut === 'scanne') scannes++; });
  return { total, scannes, restants: total - scannes, fileAttente: file.length };
}

// --- 5. CAMÉRA ---
// Utilise BarcodeDetector si dispo (Chrome Android), sinon saisie manuelle
export async function demarrerCamera(videoElement, onDetect){
  if(!('BarcodeDetector' in window)){
    return { ok: false, raison: 'Caméra auto non supportée sur ce téléphone, utilise la saisie manuelle' };
  }
  try{
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    videoElement.srcObject = stream;
    await videoElement.play();
    const detector = new BarcodeDetector({ formats: ['qr_code'] });
    let actif = true;
    const loop = async () => {
      if(!actif) return;
      try{
        const codes = await detector.detect(videoElement);
        if(codes.length > 0){ onDetect(codes[0].rawValue); await new Promise(r=>setTimeout(r, 1200)); }
      }catch(e){}
      requestAnimationFrame(loop);
    };
    loop();
    return { ok: true, stop: () => { actif = false; stream.getTracks().forEach(t=>t.stop()); } };
  }catch(e){
    return { ok: false, raison: 'Caméra refusée : ' + e.message };
  }
}
