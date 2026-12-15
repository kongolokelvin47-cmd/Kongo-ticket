// ============================================
// Kongo-Ticket - Scan Hors-Ligne & Synchronisation
// ============================================

import { verifierSignature, lireQR } from './qr-sign.js';

const KEY_LISTE = 'kongoticket_liste';
const KEY_SECRET = 'kongoticket_secret';
const KEY_FILE = 'kongoticket_file_scans';
const KEY_EVENT = 'kongoticket_event_id';

function safeSetItem(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (_) {
    throw new Error('Espace de stockage local saturé ou indisponible.');
  }
}

function lireObjetJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

function extraireCodeSecours(numero, codeSecoursDb) {
  if (codeSecoursDb) return String(codeSecoursDb).trim();
  const digits = String(numero || '').replace(/\D/g, '');
  return (digits.slice(-4) || '0000').padStart(4, '0');
}

// --- 1. TÉLÉCHARGER LA LISTE (avec internet) ---
export async function telechargerListe(
  supabase,
  evenement_id,
  secretEvenement = 'KONGOTICKET-SECRET-DEMO-2026'
) {
  if (!supabase) {
    throw new Error('Client Supabase requis pour télécharger la liste.');
  }
  if (!evenement_id) {
    throw new Error('ID événement requis.');
  }

  let tous = [];
  let from = 0;
  const LOT = 1000;

  while (true) {
    const { data, error } = await supabase
      .from('billets')
      .select('numero, signature, nom_invite, statut, code_secours')
      .eq('evenement_id', evenement_id)
      .range(from, from + LOT - 1);

    if (error) throw error;
    if (!data || data.length === 0) break;
    tous = tous.concat(data);
    if (data.length < LOT) break;
    from += LOT;
  }

  const map = {};
  tous.forEach((b) => {
    map[b.numero] = {
      signature: b.signature,
      nom: b.nom_invite,
      statut: b.statut,
      code_secours: extraireCodeSecours(b.numero, b.code_secours)
    };
  });

  const serialized = JSON.stringify(map);
  safeSetItem(KEY_LISTE, serialized);
  safeSetItem(KEY_EVENT, String(evenement_id));
  safeSetItem(KEY_SECRET, String(secretEvenement || ''));

  return {
    total: tous.length,
    tailleKo: Math.max(1, Math.round(serialized.length / 1024))
  };
}

// --- Recherche locale par code secours (4 chiffres) ---
export function trouverBilletParCodeSecoursLocal(code4) {
  const clean = String(code4 || '').trim();
  if (!/^\d{4}$/.test(clean)) return null;
  const liste = lireObjetJSON(KEY_LISTE, {});
  let premierMatch = null;

  for (const [numero, info] of Object.entries(liste)) {
    const secoursLocal = extraireCodeSecours(numero, info.code_secours);
    if (secoursLocal === clean) {
      const candidat = { numero, ...info };
      if (!premierMatch) premierMatch = candidat;
      if (info.statut !== 'scanne') {
        return candidat;
      }
    }
  }
  return premierMatch;
}

// --- 2. VÉRIFIER HORS-LIGNE (QR complet ou code secours 4 chiffres) ---
export async function verifierHorsLigne(texteOuCode) {
  const brut = String(texteOuCode || '').trim();
  if (!brut) {
    return { resultat: 'FAUX', numero: '', raison: 'Code vide' };
  }

  const liste = lireObjetJSON(KEY_LISTE, {});
  const secret = localStorage.getItem(KEY_SECRET) || '';

  let numero = '';
  let signature = null;

  if (/^\d{4}$/.test(brut)) {
    const trouve = trouverBilletParCodeSecoursLocal(brut);
    if (!trouve) {
      return { resultat: 'FAUX', numero: brut, raison: 'Code secours inconnu dans la liste locale' };
    }
    numero = trouve.numero;
    signature = trouve.signature;
  } else {
    const parsed = lireQR(brut);
    numero = parsed.numero;
    signature = parsed.signature;
    if (brut.includes('|') && !signature) {
      return { resultat: 'FAUX', numero, raison: 'Signature manquante dans le QR code' };
    }
  }

  const billet = liste[numero];
  if (!billet) {
    return { resultat: 'FAUX', numero, raison: 'Numéro inconnu dans la liste locale' };
  }

  if (signature && signature !== billet.signature) {
    return { resultat: 'FAUX', numero, raison: 'Signature invalide' };
  }

  const hmacOk = await verifierSignature(numero, billet.signature, secret);
  if (!hmacOk) {
    return { resultat: 'FAUX', numero, raison: 'Signature HMAC invalide ou secret manquant' };
  }

  if (billet.statut === 'scanne') {
    return { resultat: 'DEJA_SCANNE', numero, nom: billet.nom, raison: 'Déjà scanné' };
  }

  const scanTime = new Date().toISOString();
  billet.statut = 'scanne';
  liste[numero] = billet;
  safeSetItem(KEY_LISTE, JSON.stringify(liste));

  const file = lireObjetJSON(KEY_FILE, []);
  const dejaEnFile = file.some((item) => item.numero === numero);
  if (!dejaEnFile) {
    file.push({
      numero,
      signature: billet.signature,
      nom: billet.nom,
      scanne_a: scanTime,
      resultat: 'VALIDE'
    });
    safeSetItem(KEY_FILE, JSON.stringify(file));
  }

  return { resultat: 'VALIDE', numero, nom: billet.nom };
}

// --- 3. SYNCHRONISER LE SOIR ---
export async function synchroniserSoir(supabaseClient = null) {
  let client = supabaseClient;
  if (!client) {
    try {
      const sbMod = await import('./supabase.js');
      client = sbMod.supabase || null;
    } catch (_) {}
  }
  if (!client) {
    throw new Error('Client Supabase indisponible pour la synchronisation.');
  }

  const file = lireObjetJSON(KEY_FILE, []);
  if (file.length === 0) {
    localStorage.removeItem(KEY_SECRET);
    return { envoyes: 0, total: 0, restantsEnFile: 0 };
  }

  const eventId = localStorage.getItem(KEY_EVENT);
  let envoyes = 0;
  const nonEnvoyes = [];

  for (const s of file) {
    try {
      const { data: billetDb, error: findErr } = await client
        .from('billets')
        .select('id, statut')
        .eq('numero', s.numero)
        .maybeSingle();

      if (findErr) throw findErr;
      if (!billetDb) {
        nonEnvoyes.push(s);
        continue;
      }

      const resultatScan = billetDb.statut === 'scanne' ? 'DOUBLON_HORS_LIGNE' : 'VALIDE';

      const { error: insErr } = await client
        .from('scans')
        .insert([{
          billet_id: billetDb.id,
          evenement_id: eventId,
          resultat: resultatScan,
          mode: 'hors-ligne'
        }]);
      if (insErr) throw insErr;

      if (billetDb.statut !== 'scanne') {
        const { error: updErr } = await client
          .from('billets')
          .update({ statut: 'scanne', scanne_a: s.scanne_a })
          .eq('id', billetDb.id);
        if (updErr) throw updErr;
      }

      envoyes++;
    } catch (_) {
      nonEnvoyes.push(s);
    }
  }

  safeSetItem(KEY_FILE, JSON.stringify(nonEnvoyes));
  if (nonEnvoyes.length === 0) {
    localStorage.removeItem(KEY_SECRET);
  }

  return {
    envoyes,
    total: file.length,
    restantsEnFile: nonEnvoyes.length
  };
}

// --- 4. INFOS LOCALES ---
export function infosLocales() {
  const liste = lireObjetJSON(KEY_LISTE, {});
  const file = lireObjetJSON(KEY_FILE, []);
  const total = Object.keys(liste).length;
  let scannes = 0;
  Object.values(liste).forEach((b) => {
    if (b.statut === 'scanne') scannes++;
  });
  return { total, scannes, restants: total - scannes, fileAttente: file.length };
}

// --- 5. CAMÉRA ---
export async function demarrerCamera(videoElement, onDetect) {
  if (!videoElement) {
    return { ok: false, raison: 'Élément vidéo introuvable.' };
  }
  if (!('BarcodeDetector' in window)) {
    return {
      ok: false,
      raison: 'Caméra auto non supportée sur ce navigateur, utilise la saisie manuelle ou le code secours.'
    };
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' }
    });
    videoElement.srcObject = stream;
    await videoElement.play();

    const detector = new BarcodeDetector({ formats: ['qr_code'] });
    let actif = true;
    let dernierCode = '';
    let dernierTemps = 0;

    const loop = async () => {
      if (!actif) return;
      try {
        const codes = await detector.detect(videoElement);
        if (codes.length > 0) {
          const raw = String(codes[0].rawValue || '').trim();
          const maintenant = Date.now();
          if (raw && (raw !== dernierCode || maintenant - dernierTemps > 1800)) {
            dernierCode = raw;
            dernierTemps = maintenant;
            onDetect(raw);
          }
        }
      } catch (_) {}
      if (actif) requestAnimationFrame(loop);
    };

    loop();
    return {
      ok: true,
      stop: () => {
        actif = false;
        stream.getTracks().forEach((t) => t.stop());
        videoElement.srcObject = null;
      }
    };
  } catch (e) {
    return { ok: false, raison: `Caméra refusée : ${e.message}` };
  }
}
