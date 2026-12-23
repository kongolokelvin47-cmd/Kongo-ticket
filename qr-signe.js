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

let html5QrInstance = null;
let activeStream = null;

function parserPayloadScan(rawValue) {
  const clean = String(rawValue || '').trim();
  if (!clean) return { numero: '', signature: '', mode: 'vide' };

  if (/^\d{4}$/.test(clean)) {
    return { numero: clean, signature: '', mode: 'secours' };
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
  const evId = String(evenementId || '').trim();

  if (!parsed.numero) {
    return { ok: false, message: 'Code QR ou code secours vide.' };
  }

  // 1) Vérification cache IndexedDB (anti-doublon immédiat)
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

  // 2) Contrôle de format + cohérence signature si un QR signé est présenté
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

  // 3) Tentative en ligne atomique si disponible
  const enLigne = Boolean(supabase && (typeof navigator === 'undefined' || navigator.onLine));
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
    } catch (_) {
      // Repli sur file hors-ligne
    }
  }

  // 4) Enregistrement hors-ligne anti-doublon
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
    try {
      if (typeof supabase.rpc === 'function') {
        const { error } = await supabase.rpc('scanner_billet_atomique', {
          p_evenement_id: item.evenement_id,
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
        .eq('evenement_id', item.evenement_id)
        .eq('numero', item.numero)
        .eq('scanne', false);

      if (!updErr) {
        await marquerScanSynchronise(item.scan_key);
        synchronises++;
      }
    } catch (_) {
      // On garde l'élément en attente pour le prochain essai
    }
  }

  const restantsList = await listerScansEnAttente().catch(() => []);
  return { synchronises, restants: restantsList.length };
}

export async function demarrerCamera(videoEl, onDecoded) {
  if (typeof window !== 'undefined' && window.Html5Qrcode) {
    const fallbackEl = document.getElementById('qrReaderFallback');
    if (fallbackEl) {
      fallbackEl.style.display = 'block';
      html5QrInstance = new window.Html5Qrcode('qrReaderFallback');
      try {
        await html5QrInstance.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 240, height: 240 } },
          (decodedText) => onDecoded?.(decodedText),
          () => {}
        );
        return () => arreterCamera(videoEl);
      } catch (_) {
        // Repli flux vidéo natif
      }
    }
  }

  if (navigator.mediaDevices?.getUserMedia && videoEl) {
    activeStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
      audio: false
    });
    videoEl.srcObject = activeStream;
    await videoEl.play().catch(() => {});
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
}
