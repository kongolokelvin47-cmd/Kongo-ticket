// ============================================
// Kongo-Ticket - Brique 3 - QR Signé (HMAC SHA-256)
// ============================================

const QR_SECRET_DEMO = 'KONGOTICKET-SECRET-DEMO-2026';

export function getSecretDemo() {
  return QR_SECRET_DEMO;
}

function strToBytes(str) {
  return new TextEncoder().encode(String(str));
}

function bytesToHex(bytes) {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// --- 1. SIGNER un billet ---
// Entrée : numero (ex: KTG-2026-1001), secret
// Sortie : signature (ex: A9F2-X7K4-M2P8)
export async function signerQR(numero, secret = QR_SECRET_DEMO) {
  if (!numero || !secret) {
    throw new Error('Numéro de billet ou secret manquant pour la signature.');
  }
  const key = await crypto.subtle.importKey(
    'raw',
    strToBytes(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, strToBytes(String(numero).trim()));
  const hex = bytesToHex(new Uint8Array(sig));
  const short = hex.substring(0, 12).toUpperCase();
  return `${short.substring(0, 4)}-${short.substring(4, 8)}-${short.substring(8, 12)}`;
}

// --- 2. VÉRIFIER un QR ---
export async function verifierSignature(numero, signature, secret) {
  if (!numero || !signature || !secret) return false;
  const attendue = await signerQR(String(numero).trim(), secret);
  return attendue === String(signature).trim().toUpperCase();
}

// --- 3. CRÉER le contenu du QR ---
export function contenuQR(numero, signature) {
  return `${String(numero).trim()}|${String(signature).trim().toUpperCase()}`;
}

// --- 4. LIRE un QR scanné ---
export function lireQR(texte) {
  const t = String(texte || '').trim();
  if (!t) return { numero: '', signature: null };
  if (t.includes('|')) {
    const [numero, signature] = t.split('|');
    return {
      numero: (numero || '').trim(),
      signature: (signature || '').trim().toUpperCase()
    };
  }
  return { numero: t, signature: null };
}

// --- 5. GÉNÉRATION NUIT (par lots de 500) ---
export async function genererNuit(
  supabase,
  evenement_id,
  total,
  type_billet,
  prix_paye,
  secret = QR_SECRET_DEMO,
  offsetStart = 0
) {
  const LOT = 500;
  let crees = 0;
  const debut = Date.now();
  const tagEvent = String(evenement_id || 'EVT').replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase() || 'EV00';

  for (let i = 0; i < total; i += LOT) {
    const lot = [];
    const fin = Math.min(i + LOT, total);
    for (let j = i; j < fin; j++) {
      const seq = String(100000 + offsetStart + j).padStart(6, '0');
      const numero = `KTG-2026-${tagEvent}-${seq}`;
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
    if (error) throw error;
    crees += lot.length;
    await new Promise((r) => setTimeout(r, 200));
  }

  const duree = ((Date.now() - debut) / 1000 / 60).toFixed(1);
  return { crees, dureeMinutes: duree };
}

// --- 6. CODE SECRET PAR ÉVÉNEMENT ---
export function genererCodeSecret() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let s = '';
  for (let i = 0; i < 24; i++) {
    s += chars[bytes[i] % chars.length];
  }
  return `KT-${s.substring(0, 8)}-${s.substring(8, 16)}-${s.substring(16, 24)}`;
}
