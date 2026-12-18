// ============================================
// Kongo-Ticket - Brique 3 - QR Signé (HMAC SHA-256) + Générateur QR
// ============================================

let QRCodeLib = null;

async function getQRCode() {
  if (QRCodeLib) return QRCodeLib;

  const sources = [
    'https://cdn.jsdelivr.net/npm/qrcode@1.5.4/+esm',
    'https://esm.sh/qrcode@1.5.4'
  ];

  let lastErr = null;
  for (const src of sources) {
    try {
      const mod = await import(/* @vite-ignore */ src);
      QRCodeLib = mod?.default || mod;
      if (QRCodeLib && typeof QRCodeLib.toDataURL === 'function') {
        return QRCodeLib;
      }
    } catch (err) {
      lastErr = err;
    }
  }

  throw new Error(
    `Impossible de charger la bibliothèque QRCode : ${lastErr?.message || 'réseau indisponible'}`
  );
}

const QR_SECRET_DEMO = 'KONGOTICKET-SECRET-DEMO-2026';
const DEFAULT_QR_OPTIONS = Object.freeze({
  width: 260,
  margin: 2,
  errorCorrectionLevel: 'M',
  dark: '#0F172A',
  light: '#FFFFFF'
});

const signatureCache = new Map();
const MAX_CACHE_SIZE = 2000;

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

function timingSafeEqualStr(a, b) {
  const s1 = String(a || '');
  const s2 = String(b || '');
  if (s1.length !== s2.length) return false;
  let diff = 0;
  for (let i = 0; i < s1.length; i++) {
    diff |= s1.charCodeAt(i) ^ s2.charCodeAt(i);
  }
  return diff === 0;
}

function cacheSignature(key, value) {
  if (signatureCache.size >= MAX_CACHE_SIZE) {
    const firstKey = signatureCache.keys().next().value;
    signatureCache.delete(firstKey);
  }
  signatureCache.set(key, value);
}

export function codeSecoursDepuisNumero(numero) {
  const digits = String(numero || '0000').replace(/\D/g, '');
  return (digits.slice(-4) || '0000').padStart(4, '0');
}

function ensureCryptoSubtle() {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Web Crypto API (crypto.subtle) indisponible : utilisez HTTPS ou localhost.');
  }
}

// --- 1. SIGNER un billet ---
// Entrée : numero (ex: KTG-2026-1001), secret
// Sortie : signature (ex: A9F2-X7K4-M2P8)
export async function signerQR(numero, secret = QR_SECRET_DEMO) {
  const numClean = String(numero || '').trim();
  const secClean = String(secret || '').trim();
  if (!numClean || !secClean) {
    throw new Error('Numéro de billet ou secret manquant pour la signature.');
  }

  const cacheKey = `${secClean}::${numClean}`;
  if (signatureCache.has(cacheKey)) {
    return signatureCache.get(cacheKey);
  }

  ensureCryptoSubtle();

  const key = await crypto.subtle.importKey(
    'raw',
    strToBytes(secClean),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, strToBytes(numClean));
  const hex = bytesToHex(new Uint8Array(sig));
  const short = hex.substring(0, 12).toUpperCase();
  const formatted = `${short.substring(0, 4)}-${short.substring(4, 8)}-${short.substring(8, 12)}`;

  cacheSignature(cacheKey, formatted);
  return formatted;
}

// Alias compatible avec supabase.js
export async function signerBillet(numero, _evenement_id = '', secret = QR_SECRET_DEMO) {
  return signerQR(numero, secret);
}

// --- 2. VÉRIFIER un QR ---
export async function verifierSignature(numero, signature, secret = QR_SECRET_DEMO) {
  if (!numero || !signature || !secret) return false;
  try {
    const attendue = await signerQR(String(numero).trim(), secret);
    const fournie = String(signature).trim().toUpperCase();
    return timingSafeEqualStr(attendue, fournie);
  } catch (_) {
    return false;
  }
}

// Vérification contre une liste de secrets possibles (ex: secret événement + secret démo)
export async function verifierSignatureMulti(numero, signature, secrets = [QR_SECRET_DEMO]) {
  const liste = Array.isArray(secrets) && secrets.length ? secrets : [QR_SECRET_DEMO];
  for (const sec of liste) {
    if (sec && (await verifierSignature(numero, signature, sec))) {
      return true;
    }
  }
  return false;
}

// --- 3. CRÉER le contenu du QR ---
export function contenuQR(numero, signature) {
  const num = String(numero || '').trim();
  const sig = String(signature || '').trim().toUpperCase();
  if (!num) return '';
  return sig ? `${num}|${sig}` : num;
}

// --- 4. LIRE un QR scanné ---
export function lireQR(texte) {
  const t = String(texte || '').trim();
  if (!t) return { numero: '', signature: null };
  if (t.includes('|')) {
    const [numero, signature] = t.split('|');
    const sigClean = (signature || '').trim().toUpperCase();
    return {
      numero: (numero || '').trim(),
      signature: sigClean || null
    };
  }
  return { numero: t, signature: null };
}

// --- 4b. GÉNÉRER le vrai QR code (image Data URL / Canvas / Conteneur) ---
function normaliserOptionsQR(options = {}) {
  return {
    width: Math.max(120, Number(options.width) || DEFAULT_QR_OPTIONS.width),
    margin: Math.max(0, Number(options.margin ?? DEFAULT_QR_OPTIONS.margin)),
    errorCorrectionLevel: options.errorCorrectionLevel || DEFAULT_QR_OPTIONS.errorCorrectionLevel,
    color: {
      dark: options.dark || DEFAULT_QR_OPTIONS.dark,
      light: options.light || DEFAULT_QR_OPTIONS.light
    }
  };
}

export async function genererQrDataUrl(numero, signature, options = {}) {
  const texte = contenuQR(numero, signature);
  if (!texte) {
    throw new Error('Contenu QR vide : numéro de billet requis.');
  }
  const QRCode = await getQRCode();
  return QRCode.toDataURL(texte, normaliserOptionsQR(options));
}

export async function dessinerQrCanvas(canvas, numero, signature, options = {}) {
  if (!canvas) return;
  const texte = contenuQR(numero, signature);
  if (!texte) {
    throw new Error('Contenu QR vide : numéro de billet requis.');
  }
  const QRCode = await getQRCode();
  await QRCode.toCanvas(canvas, texte, normaliserOptionsQR(options));
}

export async function rendreQrElement(containerOrImg, numero, signature, options = {}) {
  if (!containerOrImg) return null;
  const taille = Math.max(120, Number(options.width) || 220);
  const dataUrl = await genererQrDataUrl(numero, signature, {
    ...options,
    width: taille * 2
  });

  if (containerOrImg.tagName === 'IMG') {
    containerOrImg.src = dataUrl;
    containerOrImg.alt = `QR Code billet ${numero}`;
    containerOrImg.style.width = `${taille}px`;
    containerOrImg.style.height = `${taille}px`;
    containerOrImg.style.display = 'block';
    containerOrImg.style.margin = '0 auto';
    return dataUrl;
  }

  containerOrImg.innerHTML = '';
  const img = document.createElement('img');
  img.src = dataUrl;
  img.alt = `QR Code billet ${numero}`;
  img.width = taille;
  img.height = taille;
  img.style.width = `${taille}px`;
  img.style.height = `${taille}px`;
  img.style.display = 'block';
  img.style.margin = '0 auto';
  containerOrImg.appendChild(img);
  return dataUrl;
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
  if (!supabase) throw new Error('Instance Supabase manquante pour genererNuit.');
  if (!evenement_id) throw new Error("ID d'événement manquant pour genererNuit.");

  const nbTotal = Math.max(0, Number(total || 0));
  const LOT = 500;
  let crees = 0;
  const debut = Date.now();
  const tagEvent =
    String(evenement_id).replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase() || 'EV00';

  for (let i = 0; i < nbTotal; i += LOT) {
    const lot = [];
    const fin = Math.min(i + LOT, nbTotal);
    for (let j = i; j < fin; j++) {
      const seq = String(100000 + Number(offsetStart || 0) + j).padStart(6, '0');
      const numero = `KTG-2026-${tagEvent}-${seq}`;
      const signature = await signerQR(numero, secret);
      lot.push({
        evenement_id,
        numero,
        code_secours: codeSecoursDepuisNumero(numero),
        nom_invite: 'À attribuer',
        telephone: '',
        type_billet,
        prix_paye: Number(prix_paye || 0),
        signature,
        statut: 'valide'
      });
    }
    const { error } = await supabase.from('billets').insert(lot);
    if (error) throw error;
    crees += lot.length;
    if (fin < nbTotal) {
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  const duree = ((Date.now() - debut) / 1000 / 60).toFixed(1);
  return { crees, dureeMinutes: duree };
}

// --- 6. CODE SECRET PAR ÉVÉNEMENT ---
export function genererCodeSecret() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(24);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let s = '';
  for (let i = 0; i < 24; i++) {
    s += chars[bytes[i] % chars.length];
  }
  return `KT-${s.substring(0, 8)}-${s.substring(8, 16)}-${s.substring(16, 24)}`;
}
