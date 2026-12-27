// ============================================
// Kongo-Ticket — Scanner Caméra + Anti-Doublon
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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STORAGE_AGENTS_DG_LOCAL = 'kt_agents_dg_local_v1';
const STORAGE_AFF_DG_LOCAL = 'kt_affectations_dg_local_v1';

let streamActif = null;
let rafId = null;
let scanVerrou = false;
let jsQRLib = null;

function normTel(v) {
  let n = String(v || '').replace(/\D/g, '');
  if (n.startsWith('0')) n = '243' + n.slice(1);
  if (n.length === 9) n = '243' + n;
  return n;
}

function lireJsonLocal(key, fallback = []) {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(raw) ? raw : fallback;
  } catch (_) {
    return fallback;
  }
}

function verifierHabilitationLocale(agentId, evenementId) {
  const idClean = String(agentId || '').trim().toLowerCase();
  const evClean = String(evenementId || '').trim().toLowerCase();
  if (!idClean) return null;

  const agents = lireJsonLocal(STORAGE_AGENTS_DG_LOCAL);
  const affs = lireJsonLocal(STORAGE_AFF_DG_LOCAL);
  const idTel = normTel(idClean);

  const agent = agents.find((a) =>
    String(a.id || '').trim().toLowerCase() === idClean ||
    String(a.numero_ordre || '').trim().toLowerCase() === idClean ||
    String(a.code_pin || '').trim().toLowerCase() === idClean ||
    (idTel && normTel(a.telephone) === idTel)
  );

  if (!agent) return null;

  const aff = !evClean
    ? null
    : affs.find((x) =>
        String(x.evenement_id || '').trim().toLowerCase() === evClean ||
        String(x.evenement_label || '').trim().toLowerCase() === evClean ||
        String(x.evenement_nom || '').trim().toLowerCase() === evClean
      );

  return {
    autorise: true,
    mode: 'local',
    agentId: agent.id || agent.numero_ordre || agentId,
    evenementId: aff?.evenement_id || (UUID_RE.test(evenementId || '') ? evenementId : null)
  };
}

async function chargerJsQR() {
  if (jsQRLib) return jsQRLib;
  if (typeof window !== 'undefined' && typeof window.jsQR === 'function') {
    jsQRLib = window.jsQR;
    return jsQRLib;
  }

  const sources = [
    './vendor/jsqr.min.js',
    './vendor/jsQR.js',
    'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js'
  ];

  for (const src of sources) {
    const ok = await new Promise((resolve) => {
      if (document.querySelector(`script[src="${src}"]`)) {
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

export function arreterCamera(videoEl) {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  if (streamActif) {
    streamActif.getTracks().forEach((t) => t.stop());
    streamActif = null;
  }
  if (videoEl) {
    videoEl.srcObject = null;
    videoEl.style.display = 'none';
  }
  scanVerrou = false;
}

export async function demarrerCamera(arg1, arg2) {
  const isConfigObj = arg1 && typeof arg1 === 'object' && 'videoEl' in arg1;
  const videoEl = isConfigObj ? arg1.videoEl : arg1;
  const canvasEl = isConfigObj
    ? arg1.canvasEl
    : (typeof document !== 'undefined' ? document.getElementById('scanCanvas') : null);
  const onPayloadDetecte = isConfigObj ? arg1.onPayloadDetecte : arg2;
  const onErreur = isConfigObj ? arg1.onErreur : null;

  arreterCamera(videoEl);

  if (!navigator.mediaDevices?.getUserMedia) {
    onErreur?.('Caméra non supportée sur cet appareil.');
    return () => arreterCamera(videoEl);
  }

  await chargerJsQR();

  const detector =
    typeof window !== 'undefined' && 'BarcodeDetector' in window
      ? new window.BarcodeDetector({ formats: ['qr_code'] })
      : null;

  try {
    streamActif = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false
    });
    if (videoEl) {
      videoEl.style.display = 'block';
      videoEl.srcObject = streamActif;
      await videoEl.play();
    }
  } catch (err) {
    onErreur?.(`Accès caméra refusé ou indisponible : ${err?.message || err}`);
    return () => arreterCamera(videoEl);
  }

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
          inversionAttempts: 'dontInvert'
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
          }, 1400);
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
  if (/^\d{4}$/.test(clean)) return { numero: clean, signature: '', isSecours: true };
  const parsed = parserContenuQR(clean);
  return { numero: parsed.numero, signature: parsed.signature, isSecours: false };
}

export async function verifierEtScannerBillet({
  supabase,
  payloadBrut,
  agentId,
  evenementId
}) {
  const { numero, signature, isSecours } = parserPayload(payloadBrut);
  if (!numero) {
    return { ok: false, code: 'QR_VIDE', message: 'QR code illisible ou vide.' };
  }

  // 1. Habilitation contrôleur (RPC en priorité, repli cache local si hors-ligne / libellé)
  let hab = { autorise: false, raison: 'NON_HABILITE', agentId: agentId || null, evenementId: evenementId || null };
  const evUuid = UUID_RE.test(String(evenementId || '').trim()) ? String(evenementId).trim() : null;

  if (supabase && evUuid && typeof verifierHabilitationControleur === 'function') {
    try {
      const resRpc = await verifierHabilitationControleur({
        supabase,
        agentId,
        evenementId: evUuid
      });
      if (resRpc?.autorise) hab = { ...resRpc, evenementId: evUuid };
    } catch (_) {}
  }

  if (!hab.autorise) {
    const localHab = verifierHabilitationLocale(agentId, evenementId);
    if (localHab?.autorise) {
      hab = localHab;
    }
  }

  if (!hab.autorise) {
    return {
      ok: false,
      code: hab.raison || 'NON_HABILITE',
      message: 'Contrôle refusé : agent non habilité pour cet événement.'
    };
  }

  const agentCanonique = hab.agentId || agentId || null;
  const evCanonique = hab.evenementId || evUuid || null;
  const enLigne = Boolean(supabase && evCanonique && typeof navigator !== 'undefined' && navigator.onLine);

  // 2. Validation atomique côté serveur (uniquement si UUID valide + en ligne + non secours)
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
        const comptage = await compterBilletsRestants(evCanonique).catch(() => null);
        return {
          ...row,
          ok: Boolean(row?.ok),
          numero,
          restants: comptage?.restants
        };
      }
    } catch (_) {}
  }

  // 3. Repli hors-ligne strict via cache IndexedDB + file anti-doublon
  const cached = await obtenirBilletCache(numero, evCanonique || evenementId);
  if (!cached) {
    await empilerScanHorsLigne({
      evenement_id: evCanonique,
      evenement_label: evenementId || null,
      numero,
      signature,
      agent_id: agentCanonique,
      mode: 'hors-ligne',
      resultat_local: 'INCONNU_LOCAL'
    });
    const comptage = await compterBilletsRestants(evCanonique).catch(() => null);
    return {
      ok: false,
      code: 'HORS_LIGNE_INCONNU',
      numero,
      restants: comptage?.restants,
      message: 'Billet absent du cache local. Enregistré pour vérification à la reconnexion.'
    };
  }

  const numeroCanonique = cached.numero || numero;

  if (evCanonique && cached.evenement_id && String(cached.evenement_id) !== String(evCanonique)) {
    return {
      ok: false,
      code: 'MAUVAIS_EVENEMENT',
      numero: numeroCanonique,
      message: 'Ce billet appartient à un autre événement.'
    };
  }

  if (signature && !estSignatureValideFormat(signature)) {
    return {
      ok: false,
      code: 'FORMAT_SIGNATURE_INVALIDE',
      numero: numeroCanonique,
      message: 'Format de signature QR invalide.'
    };
  }

  const sigAttendue = cached.signature_hash || cached.signature || '';
  if (sigAttendue && signature && sigAttendue !== signature) {
    return {
      ok: false,
      code: 'SIGNATURE_INVALIDE',
      numero: numeroCanonique,
      message: 'Signature QR invalide.'
    };
  }

  if (cached.statut === 'annule') {
    return { ok: false, code: 'ANNULE', numero: numeroCanonique, message: 'Billet annulé.' };
  }

  if (cached.statut === 'scanne' || cached.scanne) {
    const comptage = await compterBilletsRestants(evCanonique).catch(() => null);
    return {
      ok: false,
      code: 'DEJA_SCANNE',
      numero: numeroCanonique,
      restants: comptage?.restants,
      message: `Déjà scanné (${cached.scanne_a || cached.scanne_le || 'local'}).`
    };
  }

  await marquerBilletScanneLocal(numeroCanonique, agentCanonique);
  await empilerScanHorsLigne({
    evenement_id: evCanonique || cached.evenement_id || null,
    evenement_label: evenementId || null,
    numero: numeroCanonique,
    signature: signature || sigAttendue,
    agent_id: agentCanonique,
    mode: 'hors-ligne',
    resultat_local: 'VALIDE_LOCAL'
  });

  const comptage = await compterBilletsRestants(evCanonique).catch(() => null);

  return {
    ok: true,
    code: 'VALIDE_HORS_LIGNE',
    numero: numeroCanonique,
    restants: comptage?.restants,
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
    if (!item.evenement_id || !UUID_RE.test(String(item.evenement_id))) {
      await enregistrerEchecSync(key, 'UUID événement manquant pour RPC');
      continue;
    }
    try {
      const { data, error } = await supabase.rpc('scanner_billet_atomique', {
        p_evenement_id: item.evenement_id,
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
