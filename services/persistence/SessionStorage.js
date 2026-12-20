/**
 * services/persistence/SessionStorage.js
 * Persistencia local en IndexedDB con stores separados para sesiones y assets binarios.
 */

const DEFAULT_DB_NAME = 'carpincho2d_storage';
const DEFAULT_DB_VERSION = 1;
const STORE_SESSIONS = 'sessions';
const STORE_ASSETS = 'assets';

function wrapRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Error en operación IndexedDB.'));
  });
}

export class SessionStorage {
  constructor({ dbName = DEFAULT_DB_NAME, dbVersion = DEFAULT_DB_VERSION, indexedDB = null } = {}) {
    this.dbName = dbName;
    this.dbVersion = dbVersion;
    this._indexedDB = indexedDB || globalThis.indexedDB || null;
    this._dbPromise = null;
  }

  isSupported() {
    return Boolean(this._indexedDB);
  }

  open() {
    if (!this._indexedDB) {
      return Promise.reject(new Error('IndexedDB no está disponible en este entorno.'));
    }
    if (this._dbPromise) return this._dbPromise;

    this._dbPromise = new Promise((resolve, reject) => {
      const request = this._indexedDB.open(this.dbName, this.dbVersion);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
          const sessionsStore = db.createObjectStore(STORE_SESSIONS, { keyPath: 'id' });
          sessionsStore.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_ASSETS)) {
          db.createObjectStore(STORE_ASSETS, { keyPath: 'assetId' });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        this._dbPromise = null;
        reject(request.error || new Error('No se pudo abrir IndexedDB.'));
      };
    });

    return this._dbPromise;
  }

  async saveSession(sessionId, documentData, { name = null, previewBlob = null } = {}) {
    const db = await this.open();
    const id = String(sessionId || documentData?.metadata?.id || 'default');
    const now = new Date().toISOString();

    const record = {
      id,
      name: name ?? documentData?.metadata?.name ?? 'Sin título',
      updatedAt: now,
      schemaVersion: documentData?.schemaVersion ?? 1,
      document: documentData,
      previewBlob: previewBlob || null
    };

    const tx = db.transaction(STORE_SESSIONS, 'readwrite');
    await wrapRequest(tx.objectStore(STORE_SESSIONS).put(record));
    return record;
  }

  async loadSession(sessionId) {
    const db = await this.open();
    const tx = db.transaction(STORE_SESSIONS, 'readonly');
    const record = await wrapRequest(tx.objectStore(STORE_SESSIONS).get(String(sessionId)));
    return record || null;
  }

  async listSessions() {
    const db = await this.open();
    const tx = db.transaction(STORE_SESSIONS, 'readonly');
    const records = await wrapRequest(tx.objectStore(STORE_SESSIONS).getAll());
    return (records || [])
      .map(({ id, name, updatedAt, schemaVersion, previewBlob }) => ({
        id,
        name,
        updatedAt,
        schemaVersion,
        previewBlob: previewBlob || null
      }))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  async deleteSession(sessionId) {
    const db = await this.open();
    const tx = db.transaction(STORE_SESSIONS, 'readwrite');
    await wrapRequest(tx.objectStore(STORE_SESSIONS).delete(String(sessionId)));
  }

  async putAsset(assetId, blob, { mimeType = null } = {}) {
    if (!assetId || !blob) {
      throw new Error('putAsset requiere assetId y un Blob válido.');
    }
    const db = await this.open();
    const record = {
      assetId: String(assetId),
      blob,
      mimeType: mimeType || blob.type || 'application/octet-stream',
      byteLength: blob.size ?? 0,
      updatedAt: new Date().toISOString()
    };

    const tx = db.transaction(STORE_ASSETS, 'readwrite');
    await wrapRequest(tx.objectStore(STORE_ASSETS).put(record));
    return record;
  }

  async getAsset(assetId) {
    const db = await this.open();
    const tx = db.transaction(STORE_ASSETS, 'readonly');
    const record = await wrapRequest(tx.objectStore(STORE_ASSETS).get(String(assetId)));
    return record?.blob || null;
  }

  async deleteAsset(assetId) {
    const db = await this.open();
    const tx = db.transaction(STORE_ASSETS, 'readwrite');
    await wrapRequest(tx.objectStore(STORE_ASSETS).delete(String(assetId)));
  }

  async close() {
    if (!this._dbPromise) return;
    const db = await this._dbPromise;
    db.close();
    this._dbPromise = null;
  }
}

export const defaultSessionStorage = new SessionStorage();
