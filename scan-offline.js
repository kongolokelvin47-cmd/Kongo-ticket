// =========================================================
// Kongo-Ticket — Brique #5 : Scan hors-ligne & Caméra universelle
// Fonctionne 100 % sans internet sur Android, iOS/Safari, Chrome, Firefox & PC
// =========================================================

import { verifierSignature } from './qr-sign.js';

const STORAGE_LISTE_KEY = 'kongoticket_offline_billets_v1';
const STORAGE_SCANS_KEY = 'kongoticket_offline_scans_v1';
const STORAGE_META_KEY = 'kongoticket_offline_meta_v1';

let jsqrLoaderPromise = null;

/**
 * Charge dynamiquement jsQR depuis CDN uniquement si BarcodeDetector natif
 * est absent ou ne supporte pas 'qr_code' (ex: iOS Safari, Firefox, vieux Android).
 */
async function chargerJsQR() {
  if (typeof window !== 'undefined' && typeof window.jsQR === 'function') {
    return window.jsQR;
  }
  if (!jsqrLoaderPromise) {
    jsqrLoaderPromise = new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js';
      script.async = true;
      script.onload = () => resolve(typeof window.jsQR === 'function' ? window.jsQR : null);
      script.onerror = () => resolve(null);
      document.head.appendChild(script);
    });
  }
  return jsqrLoaderPromise;
}

/**
 * Retour haptique & sonore léger lors d'une lecture QR réussie
 */
function signalerLectureQR() {
  try {
    if (navigator.vibrate) navigator.vibrate(90);
  } catch (_) {}
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    setTimeout(() => {
      osc.stop();
      ctx.close().catch(() => {});
    }, 110);
  } catch (_) {}
}

/**
 * Démarre une caméra universelle sur un élément <video> :
 * 1) Tente caméra arrière ('environment'), puis caméra par défaut si indisponible.
 * 2) Utilise BarcodeDetector natif s'il supporte 'qr_code', sinon bascule sur jsQR (canvas).
 * 3) Retourne { ok, stop, toggleTorch, moteur, erreur }.
 */
export async function demarrerCamera(videoElement, onCodeDetecte) {
  if (!videoElement) {
    return { ok: false, erreur: 'Élément vidéo introuvable.' };
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return { ok: false, erreur: 'Caméra non supportée par ce navigateur (HTTPS requis).' };
  }

  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      }
    });
  } catch (_) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
    } catch (err) {
      return {
        ok: false,
        erreur: err?.name === 'NotAllowedError'
          ? 'Permission caméra refusée par l’utilisateur.'
          : `Impossible d’accéder à la caméra (${err?.message || 'erreur'}).`
      };
    }
  }

  videoElement.srcObject = stream;
  videoElement.setAttribute('playsinline', 'true');
  videoElement.muted = true;
  await videoElement.play().catch(() => {});

  // Détection du moteur QR disponible
  let barcodeDetector = null;
  let moteur = 'jsQR';
  if ('BarcodeDetector' in window) {
    try {
      const formats = await window.BarcodeDetector.getSupportedFormats();
      if (Array.isArray(formats) && formats.includes('qr_code')) {
        barcodeDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
        moteur = 'BarcodeDetector';
      }
    } catch (_) {
      barcodeDetector = null;
    }
  }

  let jsQRFn = null;
  if (!barcodeDetector) {
    jsQRFn = await chargerJsQR();
    if (!jsQRFn) {
      stream.getTracks().forEach((t) => t.stop());
      return { ok: false, erreur: 'Décodeur QR indisponible hors-ligne. Utilisez la saisie manuelle ou le code secours à 4 chiffres.' };
    }
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  let actif = true;
  let rafId = null;
  let dernierTexte = '';
  let dernierTimestamp = 0;
  let torchActive = false;

  const traiterTexte = (raw) => {
    const texte = String(raw || '').trim();
    if (!texte) return;
    const maintenant = Date.now();
    // Anti-rebond de 1,8 seconde sur le même QR code
    if (texte === dernierTexte && maintenant - dernierTimestamp < 1800) return;
    dernierTexte = texte;
    dernierTimestamp = maintenant;
    signalerLectureQR();
    if (typeof onCodeDetecte === 'function') {
      onCodeDetecte(texte);
    }
  };

  const boucleScan = async () => {
    if (!actif) return;

    if (videoElement.readyState >= 2 && videoElement.videoWidth > 0 && videoElement.videoHeight > 0) {
      try {
        if (barcodeDetector) {
          const codes = await barcodeDetector.detect(videoElement);
          if (codes && codes.length > 0 && codes[0].rawValue) {
            traiterTexte(codes[0].rawValue);
          }
        } else if (jsQRFn && ctx) {
          const maxDim = 640;
          const ratio = Math.min(1, maxDim / Math.max(videoElement.videoWidth, videoElement.videoHeight));
          const w = Math.max(1, Math.round(videoElement.videoWidth * ratio));
          const h = Math.max(1, Math.round(videoElement.videoHeight * ratio));
          if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
          }
          ctx.drawImage(videoElement, 0, 0, w, h);
          const imageData = ctx.getImageData(0, 0, w, h);
          const result = jsQRFn(imageData.data, w, h, { inversionAttempts: 'dontInvert' });
          if (result && result.data) {
            traiterTexte(result.data);
          }
        }
      } catch (_) {
        // Ignorer les erreurs transitoires d'une frame vidéo
      }
    }

    if (actif) {
      rafId = requestAnimationFrame(boucleScan);
    }
  };

  rafId = requestAnimationFrame(boucleScan);

  const stop = () => {
    actif = false;
    if (rafId) cancelAnimationFrame(rafId);
    try {
      stream.getTracks().forEach((track) => track.stop());
    } catch (_) {}
    videoElement.srcObject = null;
  };

  const toggleTorch = async () => {
    const track = stream.getVideoTracks()[0];
    if (!track || typeof track.getCapabilities !== 'function') return false;
    const caps = track.getCapabilities();
    if (!caps || !caps.torch) return false;
    torchActive = !torchActive;
    await track.applyConstraints({ advanced: [{ torch: torchActive }] }).catch(() => {});
    return torchActive;
  };

  return { ok: true, stop, toggleTorch, moteur };
}

// =========================================================
// GESTION DE LA LISTE LOCALE & VÉRIFICATION HORS-LIGNE
// =========================================================

function lireListeLocale() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_LISTE_KEY) || '{}');
  } catch (_) {
    return {};
  }
}

function ecrireListeLocale(mapBillets) {
  localStorage.setItem(STORAGE_LISTE_KEY, JSON.stringify(mapBillets));
}

function lireScansLocaux() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_SCANS_KEY) || '[]');
  } catch (_) {
    return [];
  }
}

function ecrireScansLocaux(scans) {
  localStorage.setItem(STORAGE_SCANS_KEY, JSON.stringify(scans));
}

/**
 * Télécharge tous les billets d'un événement depuis Supabase vers le stockage local
 * pour permettre le contrôle 100 % hors-ligne le jour J.
 */
export async function telechargerListe(supabase, evenementId) {
  if (!supabase) throw new Error('Supabase non initialisé.');
  if (!evenementId) throw new Error('ID événement manquant.');

  const { data, error } = await supabase
    .from('billets')
    .select('id, evenement_id, numero, signature, nom_invite, telephone, categorie, statut, scanne_a, code_secours')
    .eq('evenement_id', evenementId);

  if (error) throw error;
  const rows = Array.isArray(data) ? data : [];

  const map = {};
  for (const b of rows) {
    const numero = String(b.numero || '').trim();
    if (!numero) continue;
    const digits = numero.replace(/\D/g, '');
    const secours = String(b.code_secours || digits.slice(-4) || '').padStart(4, '0');
    map[numero] = {
      id: b.id,
      evenement_id: b.evenement_id,
      numero,
      signature: b.signature || '',
      nom: b.nom_invite || 'Participant',
      categorie: b.categorie || 'standard',
      code_secours: secours,
      statut: b.statut === 'scanne' ? 'scanne' : 'valide',
      scanne_a: b.scanne_a || null
    };
  }

  const jsonStr = JSON.stringify(map);
  ecrireListeLocale(map);
  localStorage.setItem(STORAGE_META_KEY, JSON.stringify({
    evenementId,
    telechargeA: new Date().toISOString(),
    total: Object.keys(map).length
  }));

  return {
    total: Object.keys(map).length,
    tailleKo: Math.max(1, Math.round(jsonStr.length / 1024))
  };
}

/**
 * Vérifie un billet hors-ligne à partir de :
 * - Contenu QR complet : "KTG-2026-1001|SIG..."
 * - Numéro seul : "KTG-2026-1001"
 * - Code secours à 4 chiffres : "1001"
 */
export async function verifierHorsLigne(entreeBrute) {
  const brut = String(entreeBrute || '').trim();
  if (!brut) {
    return { resultat: 'FAUX', raison: 'Code vide' };
  }

  const map = lireListeLocale();
  const entries = Object.values(map);

  if (entries.length === 0) {
    return { resultat: 'FAUX', raison: 'Liste hors-ligne non téléchargée' };
  }

  let numeroRecherche = brut;
  let signatureFournie = '';

  if (brut.includes('|')) {
    const parts = brut.split('|');
    numeroRecherche = parts[0].trim();
    signatureFournie = (parts[1] || '').trim();
  }

  let billet = map[numeroRecherche] || null;

  // Recherche par code secours à 4 chiffres si non trouvé directement
  if (!billet && /^\d{4}$/.test(numeroRecherche)) {
    billet = entries.find((item) => item.code_secours === numeroRecherche) || null;
  }

  if (!billet) {
    return { resultat: 'FAUX', raison: 'Billet inconnu dans cet événement' };
  }

  // Vérification cryptographique de la signature si fournie dans le QR
  if (signatureFournie) {
    if (billet.signature && signatureFournie !== billet.signature) {
      return { resultat: 'FAUX', raison: 'Signature QR falsifiée' };
    }
    if (typeof verifierSignature === 'function') {
      try {
        const sigOk = await verifierSignature(billet.numero, signatureFournie);
        if (sigOk === false) {
          return { resultat: 'FAUX', raison: 'Signature cryptographique invalide' };
        }
      } catch (_) {}
    }
  }

  if (billet.statut === 'scanne') {
    return {
      resultat: 'DEJA_SCANNE',
      numero: billet.numero,
      nom: billet.nom,
      scanneA: billet.scanne_a
    };
  }

  // Marquer immédiatement comme scanné en local (anti double-entrée)
  const horodatage = new Date().toISOString();
  billet.statut = 'scanne';
  billet.scanne_a = horodatage;
  map[billet.numero] = billet;
  ecrireListeLocale(map);

  // Ajouter à la file d'attente de synchronisation du soir
  const scans = lireScansLocaux();
  scans.push({
    billet_id: billet.id,
    evenement_id: billet.evenement_id,
    numero: billet.numero,
    scanne_a: horodatage,
    synchronise: false
  });
  ecrireScansLocaux(scans);

  return {
    resultat: 'VALIDE',
    numero: billet.numero,
    signature: billet.signature,
    nom: billet.nom,
    categorie: billet.categorie
  };
}

/**
 * Synchronise le soir tous les scans effectués hors-ligne vers Supabase.
 */
export async function synchroniserSoir(supabase) {
  if (!supabase) throw new Error('Supabase non initialisé.');
  const scans = lireScansLocaux();
  const aEnvoyer = scans.filter((s) => !s.synchronise);

  if (aEnvoyer.length === 0) {
    return { envoyes: 0 };
  }

  let envoyes = 0;
  for (const scan of aEnvoyer) {
    const query = scan.billet_id
      ? supabase.from('billets').update({ statut: 'scanne', scanne_a: scan.scanne_a }).eq('id', scan.billet_id)
      : supabase.from('billets').update({ statut: 'scanne', scanne_a: scan.scanne_a }).eq('numero', scan.numero);

    const { error } = await query;
    if (!error) {
      scan.synchronise = true;
      envoyes++;
    }
  }

  ecrireScansLocaux(scans);
  return { envoyes };
}
