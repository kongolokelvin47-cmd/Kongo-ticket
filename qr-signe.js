// ============================================
// Kongo-Ticket — Moteur Scan Hors-Ligne & Synchro
// À placer à la racine sous : scan-offline.js
// ============================================

import {
  trouverBilletCache,
  marquerBilletScanneCache,
  compterBilletsRestants,
  ajouterScanEnAttente,
  listerScansEnAttente,
  marquerScanSynchronise
} from './offline-db.js';
import {
  normaliserNumeroBillet,
  normaliserSignature,
  parserContenuQR,
  estSignatureValideFormat
} from './qr-sign.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AFF_KEY = 'kt_affectations_dg_local_v1';

let html5QrInstance = null;
let activeStream = null;
let scanVerrou = false;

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

function parserPayloadScan(rawValue) {
  const clean = String(rawValue || '').trim();
  if (!clean) return { numero: '', signature: '', mode: 'vide' };

  const secoursMatch = clean.match(/^(?:S[\s-:]*)?(\d{4})$/i);
  if (secoursMatch) {
    return { numero: secoursMatch[1], signature: '', mode: 'secours' };
  }

  const parsed = parserContenuQR(clean);
  return {
    numero: parsed.numero,
    signature: parsed.signature,
    mode: parsed.signature ? 'qr_signe' : 'manuel'
  };
}

export async function verifierEtScannerBillet({ supabase, payloadBrut, agentId, evenementId }) {
  const parsed = parserPayloadScan(payloadBrut);
  const evId = estUuid(evenementId)
    ? String(evenementId).trim()
    : (resoudreEvenementUuidLocal(evenementId) || String(evenementId || '').trim());

  if (!parsed.numero) {
    return { ok: false, message: 'Code QR ou code secours vide.' };
  }

  const lookup = await trouverBilletCache(evId, parsed.numero).catch(() => ({ ambiguous: false, billet: null }));
  if (lookup.ambiguous) {
    return {
      ok: false,
      numero: parsed.numero,
      message: `Code secours ${parsed.numero} ambigu (plusieurs billets). Utilisez le QR complet.`
    };
  }

  const billetCache = lookup.billet;
  const numeroCanonique = normaliserNumeroBillet(billetCache?.numero || parsed.numero);

  if (billetCache && (billetCache.scanne || String(billetCache.statut || '').toLowerCase() === 'scanne')) {
    const { restants } = await compterBilletsRestants(evId).catch(() => ({ restants: undefined }));
    return {
      ok: false,
      dejaScanne: true,
      numero: numeroCanonique,
      restants,
      message: `Doublon : billet ${numeroCanonique} déjà scanné.`
    };
  }

  if (parsed.mode === 'qr_signe') {
    if (!estSignatureValideFormat(parsed.signature)) {
      return {
        ok: false,
        numero: numeroCanonique,
        message: `Format de signature QR invalide pour ${numeroCanonique}.`
      };
    }

    const sigAttendue = normaliserSignature(billetCache?.signature || '');
    if (sigAttendue && sigAttendue !== parsed.signature) {
      return {
        ok: false,
        numero: numeroCanonique,
        message: `Signature QR non concordante pour ${numeroCanonique}.`
      };
    }
  }

  const scanneLe = new Date().toISOString();

  const enLigne = Boolean(supabase && estUuid(evId) && (typeof navigator === 'undefined' || navigator.onLine));
  if (enLigne && parsed.mode !== 'secours' && typeof supabase.rpc === 'function') {
    try {
      const { data, error } = await supabase.rpc('scanner_billet_atomique', {
        p_evenement_id: evId,
        p_numero: numeroCanonique,
        p_agent_id: agentId || null
      });

      if (!error && data) {
        const row = Array.isArray(data) ? data[0] : data;
        if (row && row.ok === false) {
          await marquerBilletScanneCache(numeroCanonique, agentId, scanneLe).catch(() => {});
          const { restants } = await compterBilletsRestants(evId).catch(() => ({ restants: undefined }));
          return {
            ok: false,
            dejaScanne: true,
            numero: numeroCanonique,
            restants,
            message: row.message || `Billet ${numeroCanonique} refusé côté serveur.`
          };
        }
        await marquerBilletScanneCache(numeroCanonique, agentId, scanneLe).catch(() => {});
        const { restants } = await compterBilletsRestants(evId).catch(() => ({ restants: undefined }));
        return {
          ok: true,
          numero: numeroCanonique,
          restants,
          message: `Entrée validée (serveur) : ${numeroCanonique}`
        };
      }
    } catch (_) {}
  }

  const queueRes = await ajouterScanEnAttente({
    evenement_id: evId,
    numero: numeroCanonique,
    signature: parsed.signature || normaliserSignature(billetCache?.signature || ''),
    agent_id: agentId || null,
    mode_saisie: parsed.mode,
    scanne_le: scanneLe
  });

  if (queueRes.duplicate) {
    const { restants } = await compterBilletsRestants(evId).catch(() => ({ restants: undefined }));
    return {
      ok: false,
      dejaScanne: true,
      numero: numeroCanonique,
      restants,
      message: `Doublon hors-ligne : ${numeroCanonique} déjà en file.`
    };
  }

  await marquerBilletScanneCache(numeroCanonique, agentId, scanneLe).catch(() => {});
  const { restants } = await compterBilletsRestants(evId).catch(() => ({ restants: undefined }));

  return {
    ok: true,
    horsLigne: true,
    numero: numeroCanonique,
    restants,
    message: `Entrée validée (hors-ligne) : ${numeroCanonique}`
  };
}

export async function synchroniserFileScans(supabase) {
  const pending = await listerScansEnAttente().catch(() => []);
  if (!pending.length) {
    return { synchronises: 0, restants: 0 };
  }
  if (!supabase || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { synchronises: 0, restants: pending.length };
  }

  let synchronises = 0;

  for (const item of pending) {
    const evUuid = resoudreEvenementUuidLocal(item) || item.evenement_id;
    if (!estUuid(evUuid)) continue;

    try {
      if (typeof supabase.rpc === 'function') {
        const { error } = await supabase.rpc('scanner_billet_atomique', {
          p_evenement_id: evUuid,
          p_numero: item.numero,
          p_agent_id: item.agent_id
        });
        if (!error) {
          await marquerScanSynchronise(item.scan_key);
          synchronises++;
          continue;
        }
      }

      const { error: updErr } = await supabase
        .from('billets')
        .update({
          scanne: true,
          statut: 'scanne',
          scanne_par: item.agent_id,
          scanne_le: item.scanne_le
        })
        .eq('evenement_id', evUuid)
        .eq('numero', item.numero)
        .eq('scanne', false);

      if (!updErr) {
        await marquerScanSynchronise(item.scan_key);
        synchronises++;
      }
    } catch (_) {}
  }

  const restantsList = await listerScansEnAttente().catch(() => []);
  return { synchronises, restants: restantsList.length };
}

export async function demarrerCamera(arg1, arg2) {
  const isConfigObj = arg1 && typeof arg1 === 'object' && 'videoEl' in arg1;
  const videoEl = isConfigObj ? arg1.videoEl : arg1;
  const onDecoded = isConfigObj ? arg1.onPayloadDetecte : arg2;
  const onErreur = isConfigObj ? arg1.onErreur : null;

  const handleDecoded = async (decodedText) => {
    if (scanVerrou) return;
    scanVerrou = true;
    try {
      await onDecoded?.(decodedText);
    } finally {
      setTimeout(() => { scanVerrou = false; }, 1400);
    }
  };

  if (typeof window !== 'undefined' && window.Html5Qrcode) {
    const fallbackEl = document.getElementById('qrReaderFallback');
    if (fallbackEl) {
      fallbackEl.style.display = 'block';
      html5QrInstance = new window.Html5Qrcode('qrReaderFallback');
      try {
        await html5QrInstance.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 240, height: 240 } },
          handleDecoded,
          () => {}
        );
        return () => arreterCamera(videoEl);
      } catch (_) {}
    }
  }

  if (navigator.mediaDevices?.getUserMedia && videoEl) {
    try {
      activeStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false
      });
      videoEl.style.display = 'block';
      videoEl.srcObject = activeStream;
      await videoEl.play().catch(() => {});
    } catch (err) {
      onErreur?.(`Accès caméra refusé ou indisponible : ${err?.message || err}`);
    }
  } else {
    onErreur?.('Caméra non supportée sur cet appareil.');
  }

  return () => arreterCamera(videoEl);
}

export async function arreterCamera(videoEl) {
  if (html5QrInstance) {
    try {
      await html5QrInstance.stop();
      await html5QrInstance.clear();
    } catch (_) {}
    html5QrInstance = null;
  }
  const fallbackEl = document.getElementById('qrReaderFallback');
  if (fallbackEl) fallbackEl.style.display = 'none';

  if (activeStream) {
    activeStream.getTracks().forEach((t) => t.stop());
    activeStream = null;
  }
  if (videoEl) {
    videoEl.srcObject = null;
    videoEl.style.display = 'none';
  }
  scanVerrou = false;
}
