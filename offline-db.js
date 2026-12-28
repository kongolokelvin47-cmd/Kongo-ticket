// ============================================
// Kongo-Ticket — Base Hors-Ligne (IndexedDB)
// À placer à la racine sous : offline-db.js
// ============================================

const DB_NAME = 'kongoticket_offline_v1';
const DB_VERSION = 1;

const STORE_BILLETS = 'billets_cache';
const STORE_QUEUE = 'scans_queue';
const STORE_META = 'meta';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function estUuid(v) {
  return UUID_RE.test(String(v || '').trim());
}

function extraireCodeSecours(numero = '') {
  const digits = String(numero || '').replace(/\D/g, '');
  return digits ? digits.slice(-4).padStart(4, '0') : '';
}

function memeEvenementRef(evId, rowEvenementId) {
  if (!evId || !rowEvenementId) return true;
  const a = String(evId).trim();
  const b = String(rowEvenementId).trim();
  if (a === b) return true;
  if (!estUuid(a) || !estUuid(b)) return true;
  return false;
}

function ouvrirDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains(STORE_BILLETS)) {
        const billetsStore = db.createObjectStore(STORE_BILLETS, { keyPath: 'numero' });
        billetsStore.createIndex('evenement_id', 'evenement_id', { unique: false });
        billetsStore.createIndex('statut', 'statut', { unique: false });
        billetsStore.createIndex('code_secours', 'code_secours', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        const queueStore = db.createObjectStore(STORE_QUEUE, { keyPath: 'idempotency_key' });
        queueStore.createIndex('synced', 'synced', { unique: false });
        queueStore.createIndex('created_at', 'created_at', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function execTx(storeName, mode, fn) {
  return ouvrirDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        let result;
        try {
          result = fn(store);
        } catch (err) {
          reject(err);
          return;
        }
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error);
      })
  );
}

export async function mettreEnCacheBillets(billets = []) {
  if (!Array.isArray(billets) || !billets.length) return 0;
  let count = 0;

  await execTx(STORE_BILLETS, 'readwrite', (store) => {
    for (const b of billets) {
      const numero = String(b.numero || '').trim().toUpperCase();
      if (!numero) continue;
      const statutNormalise = b.scanne ? 'scanne' : (b.statut || 'valide');
      store.put({
        numero,
        evenement_id: b.evenement_id ? String(b.evenement_id).trim() : null,
        signature_hash: String(b.signature_hash || b.signature || '').trim().toUpperCase(),
        code_secours: String(b.code_secours || extraireCodeSecours(numero)).trim(),
        nom_invite: b.nom_invite || 'Invité',
        type_billet: b.type_billet || 'Standard',
        statut: statutNormalise,
        scanne: statutNormalise === 'scanne',
        scanne_a: b.scanne_a || b.scanne_le || null,
        scanne_par: b.scanne_par || null,
        cached_at: new Date().toISOString()
      });
      count += 1;
    }
  });

  return count;
}

export async function obtenirBilletCache(numero, evenementId = null) {
  const num = String(numero || '').trim().toUpperCase();
  if (!num) return null;
  const evId = evenementId ? String(evenementId).trim() : null;

  const db = await ouvrirDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BILLETS, 'readonly');
    const store = tx.objectStore(STORE_BILLETS);

    if (/^\d{4}$/.test(num)) {
      const req = store.getAll();
      req.onsuccess = () => {
        const matches = (req.result || []).filter((b) => {
          const sameEvent = memeEvenementRef(evId, b.evenement_id);
          const sec = String(b.code_secours || extraireCodeSecours(b.numero));
          return sameEvent && sec === num;
        });
        resolve(matches.length === 1 ? matches[0] : null);
      };
      req.onerror = () => reject(req.error);
      return;
    }

    const req = store.get(num);
    req.onsuccess = () => {
      const row = req.result || null;
      if (!row) {
        resolve(null);
        return;
      }
      if (!memeEvenementRef(evId, row.evenement_id)) {
        resolve(null);
        return;
      }
      resolve(row);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function marquerBilletScanneLocal(numero, agentId = null, scanneA = new Date().toISOString()) {
  const billet = await obtenirBilletCache(numero);
  if (!billet) return false;
  billet.statut = 'scanne';
  billet.scanne = true;
  billet.scanne_a = scanneA;
  if (agentId) billet.scanne_par = agentId;
  await mettreEnCacheBillets([billet]);
  return true;
}

export async function compterBilletsRestants(evenementId = null) {
  const evId = evenementId ? String(evenementId).trim() : null;
  const db = await ouvrirDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BILLETS, 'readonly');
    const req = tx.objectStore(STORE_BILLETS).getAll();
    req.onsuccess = () => {
      const rows = (req.result || []).filter((b) => memeEvenementRef(evId, b.evenement_id));
      const restants = rows.filter(
        (b) => !b.scanne && String(b.statut || '').toLowerCase() !== 'scanne'
      ).length;
      resolve({ total: rows.length, restants });
    };
    req.onerror = () => reject(req.error);
  });
}

export async function empilerScanHorsLigne(entry) {
  const numero = String(entry.numero || '').trim().toUpperCase();
  const signature = String(entry.signature || '').trim().toUpperCase();
  const evenementId = entry.evenement_id ? String(entry.evenement_id).trim() : null;
  const agentId = entry.agent_id || null;
  const idempotencyKey =
    entry.idempotency_key || entry.scan_key || `${evenementId || 'global'}::${numero}`;

  const record = {
    idempotency_key: idempotencyKey,
    evenement_id: evenementId,
    numero,
    signature,
    agent_id: agentId,
    mode: entry.mode || entry.mode_saisie || 'hors-ligne',
    resultat_local: entry.resultat_local || 'VALIDE_LOCAL',
    created_at: entry.created_at || entry.scanne_le || new Date().toISOString(),
    synced: false,
    attempts: 0,
    last_error: null
  };

  await execTx(STORE_QUEUE, 'readwrite', (store) => {
    store.put(record);
  });

  return record;
}

export async function listerScansEnAttente() {
  const db = await ouvrirDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readonly');
    const req = tx.objectStore(STORE_QUEUE).getAll();
    req.onsuccess = () => {
      const items = (req.result || []).filter((item) => !item.synced);
      items.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function marquerScanSynchronise(idempotencyKey, serveurResultat = null) {
  const db = await ouvrirDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    const store = tx.objectStore(STORE_QUEUE);
    const getReq = store.get(idempotencyKey);
    getReq.onsuccess = () => {
      const item = getReq.result;
      if (!item) {
        resolve(false);
        return;
      }
      item.synced = true;
      item.synced_at = new Date().toISOString();
      item.serveur_resultat = serveurResultat;
      store.put(item);
    };
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

export async function enregistrerEchecSync(idempotencyKey, errorMsg) {
  const db = await ouvrirDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_QUEUE, 'readwrite');
    const store = tx.objectStore(STORE_QUEUE);
    const getReq = store.get(idempotencyKey);
    getReq.onsuccess = () => {
      const item = getReq.result;
      if (!item) {
        resolve(false);
        return;
      }
      item.attempts = Number(item.attempts || 0) + 1;
      item.last_error = String(errorMsg || 'Erreur réseau');
      store.put(item);
    };
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

export async function setMeta(key, value) {
  await execTx(STORE_META, 'readwrite', (store) => {
    store.put({ key, value, updated_at: new Date().toISOString() });
  });
}

export async function getMeta(key) {
  const db = await ouvrirDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readonly');
    const req = tx.objectStore(STORE_META).get(key);
    req.onsuccess = () => resolve(req.result ? req.result.value : null);
    req.onerror = () => reject(req.error);
  });
}

// --- Alias de compatibilité avec scan-offline.js ---
export async function trouverBilletCache(evenementId, numero) {
  const num = String(numero || '').trim().toUpperCase();
  if (/^\d{4}$/.test(num)) {
    const db = await ouvrirDB();
    const rows = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_BILLETS, 'readonly');
      const req = tx.objectStore(STORE_BILLETS).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    const matches = rows.filter((b) => {
      const sameEvent = memeEvenementRef(evenementId, b.evenement_id);
      const sec = String(b.code_secours || extraireCodeSecours(b.numero));
      return sameEvent && sec === num;
    });
    if (matches.length > 1) return { ambiguous: true, billet: null };
    return { ambiguous: false, billet: matches[0] || null };
  }
  const billet = await obtenirBilletCache(num, evenementId);
  return { ambiguous: false, billet };
}

export const marquerBilletScanneCache = marquerBilletScanneLocal;

export async function ajouterScanEnAttente(entry = {}) {
  const numero = String(entry.numero || '').trim().toUpperCase();
  const evenementId = entry.evenement_id ? String(entry.evenement_id).trim() : null;
  const key = entry.scan_key || entry.idempotency_key || `${evenementId || 'global'}::${numero}`;

  const existing = await new Promise((resolve, reject) => {
    ouvrirDB().then((db) => {
      const tx = db.transaction(STORE_QUEUE, 'readonly');
      const req = tx.objectStore(STORE_QUEUE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    }).catch(reject);
  });

  if (existing) {
    return { duplicate: true, record: existing };
  }

  const record = await empilerScanHorsLigne({ ...entry, idempotency_key: key });
  return { duplicate: false, record };
}
