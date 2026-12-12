// ============================================
// KongoTicket - Brique 3 - QR Signé
// Principe : QR = numero + signature HMAC
// La signature est faite avec un CODE SECRET par événement.
// L'agent télécharge le code secret le matin, il vérifie hors-ligne.
// Le soir, le code secret est effacé.
// ============================================

// ⚠️ NE JAMAIS mettre le vrai code secret ici en production.
// Ici, c'est pour la démo. En production, la signature se fait
// côté serveur (Vercel / Supabase Edge Function), pas dans le navigateur.
// Le navigateur ne doit que VÉRIFIER, pas signer.

const QR_SECRET_DEMO = 'KONGOTICKET-SECRET-DEMO-2026';

// --- Convertir texte en bytes ---
function strToBytes(str){
  return new TextEncoder().encode(str);
}
function bytesToHex(bytes){
  return Array.from(bytes).map(b=>b.toString(16).padStart(2,'0')).join('');
}

// --- 1. SIGNER un billet (côté DG / serveur) ---
// Entrée : numero ex: KTG-2026-1001
// Sortie : signature ex: A9F2-X7K4-M2P8 (12 caractères)
export async function signerQR(numero, secret = QR_SECRET_DEMO){
  const key = await crypto.subtle.importKey(
    'raw', strToBytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, strToBytes(numero));
  const hex = bytesToHex(new Uint8Array(sig));
  // On prend 12 caractères, en 3 groupes de 4 : A9F2-X7K4-M2P8
  const short = hex.substring(0,12).toUpperCase();
  return short.substring(0,4) + '-' + short.substring(4,8) + '-' + short.substring(8,12);
}

// --- 2. VÉRIFIER un QR (côté Agent, hors-ligne) ---
// On re-signe le numero avec le code secret téléchargé le matin.
// Si la signature recalculée == signature sur le billet => VRAI
// Si différente => FAUX, même si le numero existe
export async function verifierSignature(numero, signature, secret){
  if(!secret) return false;
  const attendue = await signerQR(numero, secret);
  return attendue === signature;
}

// --- 3. CRÉER le contenu du QR ---
// Ce que contient vraiment le QR quand on le scanne
// Format : KTG-2026-1001|A9F2-X7K4-M2P8
export function contenuQR(numero, signature){
  return numero + '|' + signature;
}

// --- 4. LIRE un QR scanné ---
// Entrée : "KTG-2026-1001|A9F2-X7K4-M2P8" ou juste "KTG-2026-1001"
// Sortie : { numero, signature }
export function lireQR(texte){
  const t = texte.trim();
  if(t.includes('|')){
    const [numero, signature] = t.split('|');
    return { numero: numero.trim(), signature: signature.trim() };
  }
  return { numero: t, signature: null };
}

// --- 5. GÉNÉRATION NUIT (pour 80 000 billets) ---
// Le soir, le DG lance ça. Ça génère les QR par lots de 500,
// pour ne pas planter le navigateur ni Supabase.
// Utilisation :
//   await genererNuit(supabase, evenement_id, 80000, 'standard', 20000)
export async function genererNuit(supabase, evenement_id, total, type_billet, prix_paye, secret = QR_SECRET_DEMO){
  const LOT = 500;
  let crees = 0;
  const debut = Date.now();

  for(let i=0; i<total; i+=LOT){
    const lot = [];
    const fin = Math.min(i+LOT, total);
    for(let j=i; j<fin; j++){
      const numero = 'KTG-2026-' + String(100000 + j).padStart(6,'0');
      const signature = await signerQR(numero, secret);
      lot.push({
        evenement_id,
        numero,
        nom_invite: 'À attribuer',
        telephone: '',
        type_billet,
        prix_paye,
        signature,
        statut: 'valide'
      });
    }
    const { error } = await supabase.from('billets').insert(lot);
    if(error) throw error;
    crees += lot.length;
    console.log('Lot ' + crees + '/' + total + ' créé');
    // Petite pause pour ne pas saturer Supabase
    await new Promise(r=>setTimeout(r, 200));
  }
  const duree = ((Date.now()-debut)/1000/60).toFixed(1);
  return { crees, dureeMinutes: duree };
}

// --- 6. CODE SECRET PAR ÉVÉNEMENT ---
// Chaque événement a son propre secret. Si un secret fuite,
// seul cet événement est touché, pas les autres.
export function genererCodeSecret(){
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for(let i=0;i<24;i++){ s += chars[Math.floor(Math.random()*chars.length)]; }
  return 'KT-' + s.substring(0,8) + '-' + s.substring(8,16) + '-' + s.substring(16,24);
}
