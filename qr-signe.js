// ============================================
// Kongo-Ticket — Scanner Caméra + Anti-Doublon (Fusionné)
// À placer à la racine sous : scan-offline.js
// ============================================

import { parserContenuQR, estSignatureValideFormat } from './qr-sign.js';
import {
  obtenirBilletCache,
  marquerBilletScanneLocal,
  empilerScanHorsLigne,
  listerScansEnAttente,
  marquerScanSynchronise,
  enregistrerEchecSync,
  compterBilletsRestants
} from './offline-db.js';
import { verifierHabilitationControleur } from './agents-dg.js';
import { connecterScannerLocal } from './auth-scanner-local.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AFF_KEY = 'kt_affectations_dg_local_v1';
const JSQR_SOURCES = Object.freeze([
  './vendor/jsqr.min.js',
  './vendor/jsQR.js',
  'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js'
]);

let streamActif = null;
let rafId = null;
let scanVerrou = false;
let jsQRLib = null;
let demarrageEnCours = false;
let html5QrInstance = null;

function estUuid(v) {
  return UUID_RE.test(String(v || '').trim());
}

export function resoudreEvenementUuidLocal(refOrItem) {
  const item = typeof refOrItem === 'object' && refOrItem !== null
    ? refOrItem
    : { evenement_id: refOrItem, evenement_label: refOrItem };

  if (estUuid(item?.evenement_id)) return String(item.evenement_id).trim();

  const ref = String(item?.evenement_label || item?.evenement_id || '').trim().toLowerCase();
  if (!ref || typeof localStorage === 'undefined') return null;

  try {
    const raw = JSON.parse(localStorage.getItem(AFF_KEY) || '[]');
    if (!Array.isArray(raw)) return null;
    const match = raw.find((x) =>
      String(x?.evenement_label || '').trim().toLowerCase() === ref ||
      String(x?.evenement_nom || '').trim().toLowerCase() === ref
    );
    return estUuid(match?.evenement_id) ? String(match.evenement_id).trim() : null;
  } catch (_) {
    return null;
  }
}

function resoudreUuidAffectationLocale(item) {
  return resoudreEvenementUuidLocal(item);
}

async function compterRestantsSafe(evCanonique, evLabel) {
  const cle = evCanonique || evLabel || null;
  if (!cle) return null;
  try {
    const res = await compterBilletsRestants(cle);
    return typeof res?.restants === 'number' ? res.restants : null;
  } catch (_) {
    return null;
  }
}

async function chargerJsQR() {
  if (jsQRLib) return jsQRLib;
  if (typeof window !== 'undefined' && typeof window.jsQR === 'function') {
    jsQRLib = window.jsQR;
    return jsQRLib;
  }
  if (typeof document === 'undefined') return null;

  for (const src of JSQR_SOURCES) {
    const ok = await new Promise((resolve) => {
      const existing = document.querySelector(`script[src="${src}"]`);
      if (existing) {
        resolve(typeof window.jsQR === 'function');
        return;
      }
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve(typeof window.jsQR === 'function');
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
    });
    if (ok) {
      jsQRLib = window.jsQR;
      return jsQRLib;
    }
  }
  return null;
}

async function demarrerFallbackHtml5Qr(videoEl, onPayloadDetecte, onErreur) {
  if (typeof window === 'undefined' || typeof window.Html5Qrcode !== 'function') {
    onErreur?.('Caméra indisponible : vérifiez l’autorisation du navigateur.');
    return () => arreterCamera(videoEl);
  }

  const fallbackEl = typeof document !== 'undefined'
    ? document.getElementById('qrReaderFallback')
    : null;

  if (!fallbackEl) {
    onErreur?.('Zone de secours caméra introuvable.');
    return () => arreterCamera(videoEl);
  }

  fallbackEl.style.display = 'block';
  try {
    html5QrInstance = new window.Html5Qrcode('qrReaderFallback');
    await html5QrInstance.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: { width: 240, height: 240 } },
      async (decodedText) => {
        if (scanVerrou) return;
        scanVerrou = true;
        try {
          await onPayloadDetecte?.(String(decodedText || '').trim());
        } finally {
          setTimeout(() => { scanVerrou = false; }, 1500);
        }
      },
      () => {}
    );
  } catch (err) {
    await arreterCamera(videoEl);
    onErreur?.(`Erreur caméra (repli) : ${err?.message || err}`);
  }
  return () => arreterCamera(videoEl);
}

export async function arreterCamera(videoEl) {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  if (streamActif) {
    streamActif.getTracks().forEach((t) => {
      try { t.stop(); } catch (_) {}
    });
    streamActif = null;
  }
  if (html5QrInstance) {
    try { await html5QrInstance.stop(); } catch (_) {}
    try { await html5QrInstance.clear(); } catch (_) {}
    html5QrInstance = null;
  }
  const fallbackEl = typeof document !== 'undefined'
    ? document.getElementById('qrReaderFallback')
    : null;
  if (fallbackEl) {
    fallbackEl.innerHTML = '';
    fallbackEl.style.display = 'none';
  }
  if (videoEl) {
    try { videoEl.pause?.(); } catch (_) {}
    videoEl.srcObject = null;
    videoEl.style.display = 'none';
  }
  scanVerrou = false;
  demarrageEnCours = false;
}

export async function demarrerCamera(arg1, arg2) {
  if (demarrageEnCours) return () => {};

  const isConfigObj = arg1 && typeof arg1 === 'object' && 'videoEl' in arg1;
  const videoEl = isConfigObj ? arg1.videoEl : arg1;
  const canvasEl = isConfigObj
    ? arg1.canvasEl
    : (typeof document !== 'undefined' ? document.getElementById('scanCanvas') : null);
  const onPayloadDetecte = isConfigObj ? arg1.onPayloadDetecte : arg2;
  const onErreur = isConfigObj ? arg1.onErreur : null;

  await arreterCamera(videoEl);
  demarrageEnCours = true;

  if (!navigator.mediaDevices?.getUserMedia) {
    demarrageEnCours = false;
    return demarrerFallbackHtml5Qr(videoEl, onPayloadDetecte, onErreur);
  }

  await chargerJsQR();

  const detector =
    typeof window !== 'undefined' && 'BarcodeDetector' in window
      ? new window.BarcodeDetector({ formats: ['qr_code'] })
      : null;

  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false
    });
  } catch (_) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false
      });
    } catch (err) {
      await arreterCamera(videoEl);
      onErreur?.(`Accès caméra refusé ou indisponible : ${err?.message || err}`);
      return demarrerFallbackHtml5Qr(videoEl, onPayloadDetecte, onErreur);
    }
  }

  streamActif = stream;

  try {
    if (videoEl) {
      videoEl.style.display = 'block';
      videoEl.srcObject = streamActif;
      await videoEl.play();
    }
  } catch (err) {
    await arreterCamera(videoEl);
    onErreur?.(`Lecture vidéo impossible : ${err?.message || err}`);
    return demarrerFallbackHtml5Qr(videoEl, onPayloadDetecte, onErreur);
  }

  demarrageEnCours = false;
  const ctx = canvasEl?.getContext('2d', { willReadFrequently: true });

  const boucle = async () => {
    if (!streamActif || !videoEl) return;

    if (videoEl.readyState >= videoEl.HAVE_ENOUGH_DATA && !scanVerrou) {
      let valeurQR = '';

      if (detector) {
        try {
          const codes = await detector.detect(videoEl);
          if (codes?.length) valeurQR = codes[0].rawValue || '';
        } catch (_) {}
      }

      if (!valeurQR && canvasEl && ctx && jsQRLib) {
        canvasEl.width = videoEl.videoWidth || 640;
        canvasEl.height = videoEl.videoHeight || 480;
        ctx.drawImage(videoEl, 0, 0, canvasEl.width, canvasEl.height);
        const img = ctx.getImageData(0, 0, canvasEl.width, canvasEl.height);
        const res = jsQRLib(img.data, img.width, img.height, {
          inversionAttempts: 'attemptBoth'
        });
        if (res?.data) valeurQR = res.data;
      }

      if (valeurQR) {
        scanVerrou = true;
        try {
          await onPayloadDetecte?.(valeurQR.trim());
        } finally {
          setTimeout(() => {
            scanVerrou = false;
          }, 1500);
        }
      }
    }

    rafId = requestAnimationFrame(boucle);
  };

  rafId = requestAnimationFrame(boucle);
  return () => arreterCamera(videoEl);
}

function parserPayload(payloadBrut) {
  const clean = String(payloadBrut || '').trim();
  if (!clean) return { numero: '', signature: '', isSecours: false };
  const secoursMatch = clean.match(/^(?:S[\s-:]*)?(\d{4})$/i);
  if (secoursMatch) return { numero: secoursMatch[1], signature: '', isSecours: true };
  const parsed = parserContenuQR(clean);
  return { numero: parsed.numero, signature: parsed.signature, isSecours: false };
}

export async function verifierEtScannerBillet({
  supabase,
  payloadBrut,
  agentId,
  numeroOrdre,
  evenementId
}) {
  const refOrdre = String(numeroOrdre ?? agentId ?? '').trim();
  const { numero, signature, isSecours } = parserPayload(payloadBrut);
  if (!numero) {
    return { ok: false, code: 'QR_VIDE', message: 'QR code illisible ou vide.' };
  }

  let hab = {
    autorise: false,
    mode: 'aucun',
    raison: 'NON_HABILITE',
    agentId: refOrdre || null,
    numeroOrdre: refOrdre || null,
    evenementId: estUuid(evenementId) ? String(evenementId).trim() : null,
    evenementLabel: evenementId || null
  };

  const evUuid = estUuid(evenementId) ? String(evenementId).trim() : resoudreEvenementUuidLocal(evenementId);

  if (supabase && evUuid && refOrdre && typeof verifierHabilitationControleur === 'function') {
    try {
      const resRpc = await verifierHabilitationControleur({
        supabase,
        agentId: refOrdre,
        evenementId: evUuid
      });
      if (resRpc?.autorise) {
        hab = {
          ...resRpc,
          autorise: true,
          mode: resRpc.mode || 'rpc',
          evenementId: evUuid,
          evenementLabel: resRpc.evenementLabel || evenementId || null
        };
      }
    } catch (_) {}
  }

  if (!hab.autorise) {
    const localSession = connecterScannerLocal({
      refEvenement: evenementId,
      numeroOrdre: refOrdre,
      identifiantAgent: refOrdre
    });
    if (localSession?.ok) {
      hab = {
        autorise: true,
        mode: localSession.mode || 'local',
        agentId: localSession.agentId,
        numeroOrdre: localSession.numeroOrdre || refOrdre,
        evenementId: localSession.evenementId || evUuid,
        evenementLabel: localSession.evenementLabel
      };
    }
  }

  if (!hab.autorise) {
    return {
      ok: false,
      mode: 'refuse',
      code: hab.raison || 'NON_HABILITE',
      message: 'Contrôle refusé : numéro d’ordre non habilité pour cet événement.'
    };
  }

  const agentCanonique = hab.agentId || refOrdre || null;
  const evCanonique = hab.evenementId || evUuid || null;
  const evLabel = hab.evenementLabel || evenementId || null;
  const enLigne = Boolean(
    supabase &&
    evCanonique &&
    (typeof navigator === 'undefined' || navigator.onLine)
  );

  if (enLigne && !isSecours && typeof supabase.rpc === 'function') {
    try {
      const { data, error } = await supabase.rpc('scanner_billet_atomique', {
        p_evenement_id: evCanonique,
        p_numero: numero,
        p_signature: signature,
        p_agent_id: agentCanonique,
        p_mode: 'en-ligne'
      });

      if (!error && data) {
        const row = Array.isArray(data) ? data[0] : data;
        if (row?.ok) {
          await marquerBilletScanneLocal(numero, agentCanonique).catch(() => {});
        }
        const restants = await compterRestantsSafe(evCanonique, evLabel);
        return {
          ...row,
          ok: Boolean(row?.ok),
          mode: 'en-ligne',
          evenementId: evCanonique,
          evenementLabel: evLabel,
          numero,
          restants
        };
      }
    } catch (_) {}
  }

  const cached = await obtenirBilletCache(numero, evCanonique || evLabel);
  if (!cached) {
    await empilerScanHorsLigne({
      evenement_id: evCanonique,
      evenement_label: evLabel,
      numero,
      signature,
      agent_id: agentCanonique,
      mode: 'hors-ligne',
      resultat_local: 'INCONNU_LOCAL'
    });
    const restants = await compterRestantsSafe(evCanonique, evLabel);
    return {
      ok: false,
      mode: hab.mode,
      evenementId: evCanonique,
      evenementLabel: evLabel,
      code: 'HORS_LIGNE_INCONNU',
      numero,
      restants,
      message: isSecours
        ? `Code secours ${numero} absent du cache local. Enregistré pour vérification à la reconnexion.`
        : 'Billet absent du cache local. Enregistré pour vérification à la reconnexion.'
    };
  }

  const numeroCanonique = cached.numero || numero;

  if (evCanonique && cached.evenement_id && String(cached.evenement_id) !== String(evCanonique)) {
    return {
      ok: false,
      mode: hab.mode,
      evenementId: evCanonique,
      evenementLabel: evLabel,
      code: 'MAUVAIS_EVENEMENT',
      numero: numeroCanonique,
      message: 'Ce billet appartient à un autre événement.'
    };
  }

  if (signature && !estSignatureValideFormat(signature)) {
    return {
      ok: false,
      mode: hab.mode,
      evenementId: evCanonique,
      evenementLabel: evLabel,
      code: 'FORMAT_SIGNATURE_INVALIDE',
      numero: numeroCanonique,
      message: 'Format de signature QR invalide.'
    };
  }

  const sigAttendue = cached.signature_hash || cached.signature || '';
  if (sigAttendue && signature && sigAttendue !== signature) {
    return {
      ok: false,
      mode: hab.mode,
      evenementId: evCanonique,
      evenementLabel: evLabel,
      code: 'SIGNATURE_INVALIDE',
      numero: numeroCanonique,
      message: 'Signature QR invalide.'
    };
  }

  if (cached.statut === 'annule') {
    return {
      ok: false,
      mode: hab.mode,
      evenementId: evCanonique,
      evenementLabel: evLabel,
      code: 'ANNULE',
      numero: numeroCanonique,
      message: 'Billet annulé.'
    };
  }

  if (cached.statut === 'scanne' || cached.scanne) {
    const restants = await compterRestantsSafe(evCanonique, evLabel);
    return {
      ok: false,
      mode: hab.mode,
      evenementId: evCanonique,
      evenementLabel: evLabel,
      code: 'DEJA_SCANNE',
      numero: numeroCanonique,
      restants,
      message: `Déjà scanné (${cached.scanne_a || cached.scanne_le || 'local'}).`
    };
  }

  await marquerBilletScanneLocal(numeroCanonique, agentCanonique);
  await empilerScanHorsLigne({
    evenement_id: evCanonique || cached.evenement_id || null,
    evenement_label: evLabel,
    numero: numeroCanonique,
    signature: signature || sigAttendue,
    agent_id: agentCanonique,
    mode: 'hors-ligne',
    resultat_local: 'VALIDE_LOCAL'
  });

  const restants = await compterRestantsSafe(evCanonique, evLabel);

  return {
    ok: true,
    mode: hab.mode,
    evenementId: evCanonique,
    evenementLabel: evLabel,
    code: 'VALIDE_HORS_LIGNE',
    numero: numeroCanonique,
    restants,
    message: `Entrée validée hors-ligne (${cached.nom_invite || 'Invité'}). Synchronisation en attente.`
  };
}

export async function synchroniserFileScans(supabase) {
  if (!supabase || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { synchronises: 0, restants: (await listerScansEnAttente()).length };
  }

  const enAttente = await listerScansEnAttente();
  let synchronises = 0;

  for (const item of enAttente) {
    const key = item.idempotency_key || item.scan_key;
    const evUuid = resoudreUuidAffectationLocale(item);

    if (!evUuid) {
      await enregistrerEchecSync(key, 'UUID événement manquant pour RPC');
      continue;
    }

    try {
      const { data, error } = await supabase.rpc('scanner_billet_atomique', {
        p_evenement_id: evUuid,
        p_numero: item.numero,
        p_signature: item.signature || '',
        p_agent_id: item.agent_id || null,
        p_mode: 'sync-hors-ligne'
      });

      if (error) {
        await enregistrerEchecSync(key, error.message);
        continue;
      }

      await marquerScanSynchronise(key, data);
      synchronises += 1;
    } catch (err) {
      await enregistrerEchecSync(key, err?.message || 'Erreur réseau');
    }
  }

  const restants = (await listerScansEnAttente()).length;
  return { synchronises, restants };
}
