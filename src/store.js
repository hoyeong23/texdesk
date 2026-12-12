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
