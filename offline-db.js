// ============================================
// Kongo-Ticket — Base Hors-Ligne (IndexedDB)
// À placer à la racine sous : offline-db.js
// ============================================

const DB_NAME = 'kongoticket_offline_v1';
const DB_VERSION = 1;

const STORE_BILLETS = 'billets_cache';
const STORE_QUEUE = 'scans_queue';
const STORE_META = 'meta';

function ouvrirDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains(STORE_BILLETS)) {
        const billetsStore = db.createObjectStore(STORE_BILLETS, { keyPath: 'numero' });
        billetsStore.createIndex('evenement_id', 'evenement_id', { unique: false });
        billetsStore.createIndex('statut', 'statut', { unique: false });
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
      store.put({
        numero,
        evenement_id: b.evenement_id || null,
        signature_hash: String(b.signature_hash || b.signature || '').trim().toUpperCase(),
        code_secours: String(b.code_secours || '').trim(),
        nom_invite: b.nom_invite || 'Invité',
        type_billet: b.type_billet || 'Standard',
        statut: b.statut || 'valide',
        scanne_a: b.scanne_a || null,
        cached_at: new Date().toISOString()
      });
      count += 1;
    }
  });

  return count;
}

export async function obtenirBilletCache(numero) {
  const num = String(numero || '').trim().toUpperCase();
  if (!num) return null;

  const db = await ouvrirDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BILLETS, 'readonly');
    const req = tx.objectStore(STORE_BILLETS).get(num);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function marquerBilletScanneLocal(numero, scanneA = new Date().toISOString()) {
  const billet = await obtenirBilletCache(numero);
  if (!billet) return false;
  billet.statut = 'scanne';
  billet.scanne_a = scanneA;
  await mettreEnCacheBillets([billet]);
  return true;
}

export async function empilerScanHorsLigne(entry) {
  const numero = String(entry.numero || '').trim().toUpperCase();
  const signature = String(entry.signature || '').trim().toUpperCase();
  const agentId = entry.agent_id || null;
  const idempotencyKey =
    entry.idempotency_key || `${numero}::${agentId || 'anon'}`;

  const record = {
    idempotency_key: idempotencyKey,
    numero,
    signature,
    agent_id: agentId,
    mode: entry.mode || 'hors-ligne',
    resultat_local: entry.resultat_local || 'VALIDE_LOCAL',
    created_at: entry.created_at || new Date().toISOString(),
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
