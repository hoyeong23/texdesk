// IndexedDB storage: a content-addressed cache of git blobs, and the browser-only demo project.

const DB_NAME = 'texdesk';
const DB_VERSION = 1;
let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
        if (!db.objectStoreNames.contains('local')) db.createObjectStore('local');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
  }
  return dbPromise;
}

async function get(store, key) {
  const db = await openDb();
  if (!db) return undefined;
  return new Promise((resolve) => {
    const request = db.transaction(store, 'readonly').objectStore(store).get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(undefined);
  });
}

async function put(store, key, value) {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}

/** Blobs are keyed by their git SHA, so a cached entry can never be stale. */
export const getCachedBlob = (sha) => get('blobs', sha);
export const cacheBlob = (sha, bytes) => put('blobs', sha, bytes);

export const loadLocalProject = () => get('local', 'project');
export const saveLocalProject = (files) => put('local', 'project', files);

// ------------------------------------------------------------------ things that can always be made again
//
// The last PDF of each project and the TeX files fetched from the package server live in a database of their own,
// so that adding a store here never needs a version change of the one above (an open tab on the old version would
// block it, and the demo project would look empty meanwhile).

const CACHE_DB = 'texdesk-cache';
let cachePromise = null;

function openCache() {
  if (!cachePromise) {
    cachePromise = new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const request = indexedDB.open(CACHE_DB, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('pdf')) db.createObjectStore('pdf');
        if (!db.objectStoreNames.contains('tex')) db.createObjectStore('tex');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
  }
  return cachePromise;
}

async function cacheGet(store, key) {
  const db = await openCache();
  if (!db) return undefined;
  return new Promise((resolve) => {
    const request = db.transaction(store, 'readonly').objectStore(store).get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(undefined);
  });
}

/** `change(objectStore)` runs inside one read-write transaction. Storage that is full or switched off is not an error. */
async function cacheWrite(store, change) {
  const db = await openCache();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
      change(tx.objectStore(store));
    } catch { resolve(); }
  });
}

const PDF_INDEX = '\u0000index'; // {projectId: time saved}; cannot collide with a project id
const PDF_KEEP = 8;
const PDF_LIMIT = 40 * 1024 * 1024;

/** The PDF a project produced last time, shown at once when the project is opened again. */
export const loadLastPdf = (projectId) => cacheGet('pdf', projectId);

/** @param {{pdf: Uint8Array, synctex: Uint8Array|null}} result */
export async function saveLastPdf(projectId, { pdf, synctex }) {
  if (!pdf || pdf.length > PDF_LIMIT) return;
  const index = (await cacheGet('pdf', PDF_INDEX)) || {};
  index[projectId] = Date.now();
  const old = Object.keys(index).sort((a, b) => index[b] - index[a]).slice(PDF_KEEP);
  for (const key of old) delete index[key];
  await cacheWrite('pdf', (store) => {
    store.put({ pdf, synctex: synctex || null, at: index[projectId] }, projectId);
    for (const key of old) store.delete(key);
    store.put(index, PDF_INDEX);
  });
}

/** On sign-out: the next person at this browser must not be shown somebody else's paper. */
export const clearLastPdfs = () => cacheWrite('pdf', (store) => store.clear());

/** What the engine fetched from the TeX package server, and what the server said it does not have. */
export const loadTexCache = () => cacheGet('tex', 'remote');
export const saveTexCache = (value) => cacheWrite('tex', (store) => { if (value) store.put(value, 'remote'); else store.delete('remote'); });
