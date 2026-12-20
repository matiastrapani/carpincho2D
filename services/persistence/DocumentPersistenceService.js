/**
 * services/persistence/DocumentPersistenceService.js
 * Coordina guardado/apertura de paquetes .c2d y autoguardado en IndexedDB.
 */

import { serializeDocument, deserializeDocument } from './DocumentSerializer.js';
import { packDocument, unpackDocument } from './PackageIO.js';
import { DOCUMENT_EXTENSION } from './DocumentSchema.js';
import { saveBlobWithDialog } from '../io/FileSaveHelper.js';
import { defaultSessionStorage } from './SessionStorage.js';
import { registerBuiltInEntities } from './registerBuiltInEntities.js';

const DEFAULT_SESSION_ID = 'active_session';
const DEFAULT_AUTOSAVE_DELAY_MS = 60000;
const SYNC_BACKUP_PREFIX = 'carpincho2d_sync_session_';

export class DocumentPersistenceService {
  constructor({
    cadService,
    cadRuntime = null,
    sessionStorage = defaultSessionStorage,
    sessionId = DEFAULT_SESSION_ID,
    autosaveDelayMs = DEFAULT_AUTOSAVE_DELAY_MS,
    onDocumentLoaded = null
  } = {}) {
    if (!cadService) {
      throw new Error('DocumentPersistenceService requiere una instancia válida de CADService.');
    }
    registerBuiltInEntities();

    this.cadService = cadService;
    this.runtime = cadRuntime;
    this.sessionStorage = sessionStorage;
    this.sessionId = sessionId;
    this.autosaveDelayMs = autosaveDelayMs;
    this.onDocumentLoaded = typeof onDocumentLoaded === 'function' ? onDocumentLoaded : null;

    this._documentName = 'Sin título';
    this._autosaveTimer = null;
    this._isRestoring = false;
  }

  get documentName() {
    return this._documentName;
  }

  set documentName(name) {
    const cleaned = String(name || '').trim().replace(/\.c2d$/i, '');
    this._documentName = cleaned || 'Sin título';
  }

  _getSyncBackupKey() {
    return `${SYNC_BACKUP_PREFIX}${this.sessionId}`;
  }

  _collectAssetsMetaSync(entities = []) {
    const assetsMeta = {};
    for (const ent of entities) {
      const assetId = ent?.data?.assetId || ent?.paperItem?.data?.assetId || null;
      if (!assetId || assetsMeta[assetId]) continue;
      assetsMeta[assetId] = {
        storage: 'embedded',
        path: `assets/${assetId}`,
        mimeType: 'application/octet-stream'
      };
    }
    return assetsMeta;
  }

  _writeSyncBackup(doc) {
    try {
      if (typeof localStorage === 'undefined' || !doc) return;
      const payload = {
        name: this._documentName,
        updatedAt: Date.now(),
        document: doc
      };
      localStorage.setItem(this._getSyncBackupKey(), JSON.stringify(payload));
    } catch (err) {
      console.warn('[Persistence] No se pudo guardar respaldo síncrono en localStorage:', err);
    }
  }

  _readSyncBackup() {
    try {
      if (typeof localStorage === 'undefined') return null;
      const raw = localStorage.getItem(this._getSyncBackupKey());
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed?.document ? parsed : null;
    } catch {
      return null;
    }
  }

  _clearSyncBackup() {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.removeItem(this._getSyncBackupKey());
    } catch {
      // ignorar errores de acceso a storage
    }
  }

  _toTimestamp(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
      const parsed = Date.parse(value);
      if (Number.isFinite(parsed)) return parsed;
    }
    return 0;
  }

  async _resolveLatestSessionRecord() {
    const idbRecord = this.sessionStorage?.isSupported?.()
      ? await this.sessionStorage.loadSession(this.sessionId)
      : null;
    const syncRecord = this._readSyncBackup();

    if (!syncRecord?.document) return idbRecord;
    if (!idbRecord?.document) return syncRecord;

    const idbTs = this._toTimestamp(idbRecord.updatedAt);
    const syncTs = this._toTimestamp(syncRecord.updatedAt);
    return syncTs >= idbTs ? syncRecord : idbRecord;
  }

  async _collectAssetBlobs(entities = []) {
    const assetBlobs = new Map();
    const assetsMeta = {};

    for (const ent of entities) {
      const assetId = ent?.data?.assetId || ent?.paperItem?.data?.assetId || null;
      if (!assetId || assetBlobs.has(assetId)) continue;

      try {
        const blob = await this.sessionStorage.getAsset(assetId);
        if (blob instanceof Blob) {
          assetBlobs.set(assetId, blob);
          assetsMeta[assetId] = {
            storage: 'embedded',
            path: `assets/${assetId}`,
            mimeType: blob.type || 'application/octet-stream'
          };
        }
      } catch (err) {
        console.warn(`[Persistence] No se pudo leer el asset "${assetId}" desde IndexedDB.`, err);
      }
    }

    return { assetBlobs, assetsMeta };
  }

  async _storeAssetBlobs(assetBlobs) {
    if (!(assetBlobs instanceof Map) || assetBlobs.size === 0) return;
    for (const [assetId, blob] of assetBlobs.entries()) {
      if (!assetId || !(blob instanceof Blob)) continue;
      try {
        await this.sessionStorage.putAsset(assetId, blob, { mimeType: blob.type });
      } catch (err) {
        console.warn(`[Persistence] No se pudo cachear el asset "${assetId}" en IndexedDB.`, err);
      }
    }
  }

  _refreshAppAfterLoad() {
    const paperInst = this.runtime?.paper || this.cadService?.paper;
    this.runtime?.viewportManager?.drawGrid?.(true);
    this.runtime?.selectionRenderer?.updateEntitiesStroke?.();
    this.runtime?.selectionRenderer?.renderBezierHandles?.();
    paperInst?.view?.update?.();
    this.runtime?.uiManager?.updateUndoRedoUI?.();
    this.runtime?.uiManager?.syncOsnapUI?.(
      Boolean(this.cadService?.isSnapMasterEnabled),
      this.cadService?.snapFilters
    );
    this.runtime?.uiManager?.syncGridButtonState?.(
      Boolean(this.runtime?.viewportManager?.isGridVisible ?? this.runtime?.isGridVisible)
    );
    this.runtime?.uiManager?.syncOrthoButtonState?.(
      Boolean(this.cadService?.isOrthoEnabled)
    );
    this.onDocumentLoaded?.();
  }

  async saveToFile(fileName = null) {
    const targetName = fileName ? String(fileName).replace(/\.c2d$/i, '') : this._documentName;
    const { assetBlobs, assetsMeta } = await this._collectAssetBlobs(this.cadService.entities);
    const doc = serializeDocument(this.cadService, {
      name: targetName,
      assets: assetsMeta
    });

    const pkgBlob = await packDocument(doc, { assetBlobs });
    const saveResult = await saveBlobWithDialog(pkgBlob, {
      suggestedName: targetName,
      extension: DOCUMENT_EXTENSION,
      mimeType: 'application/zip',
      description: `Dibujo Carpincho2D (${DOCUMENT_EXTENSION})`,
      modalTitle: 'Guardar dibujo'
    });
    if (!saveResult.saved) {
      return { saved: false, document: doc, blob: pkgBlob };
    }

    this.documentName = saveResult.baseName || targetName;
    const actionLabel = saveResult.method === 'picker' ? 'Guardado' : 'Descargado';

    this.runtime?.consoleManager?.logSystem?.(`[ARCHIVO] ${actionLabel} "${saveResult.fileName}".`, { grouped: false });
    return { saved: true, document: doc, blob: pkgBlob, fileName: saveResult.fileName };
  }

  async openFromFile(file) {
    if (!file) return null;

    this._isRestoring = true;
    try {
      const { document: rawDoc, assetBlobs } = await unpackDocument(file);
      await this._storeAssetBlobs(assetBlobs);

      const result = deserializeDocument(rawDoc, this.cadService, {
        assets: rawDoc?.assets || {},
        assetBlobs
      });

      const fallbackName = file.name ? file.name.replace(/\.c2d$/i, '') : 'Sin título';
      this.documentName = result.document?.metadata?.name || fallbackName;
      this._refreshAppAfterLoad();

      await this.sessionStorage.saveSession(this.sessionId, result.document, {
        name: this.documentName
      });

      const extra = result.unknownCount > 0
        ? ` (${result.unknownCount} entidad(es) desconocida(s) preservada(s))`
        : '';
      this.runtime?.consoleManager?.logSystem?.(
        `[ARCHIVO] Abierto "${this.documentName}${DOCUMENT_EXTENSION}"${extra}.`,
        { grouped: false }
      );
      return result;
    } finally {
      this._isRestoring = false;
    }
  }

  scheduleAutosave() {
    if (this._isRestoring || !this.sessionStorage?.isSupported?.()) return;
    if (this._autosaveTimer) return;
    this._autosaveTimer = setTimeout(() => {
      this._autosaveTimer = null;
      this.saveSession().catch((err) => {
        console.warn('[Persistence] Error en autoguardado:', err);
      });
    }, this.autosaveDelayMs);
  }

  flushAutosave() {
    if (this._isRestoring) return;
    if (!this._autosaveTimer) return;
    clearTimeout(this._autosaveTimer);
    this._autosaveTimer = null;

    try {
      const assetsMeta = this._collectAssetsMetaSync(this.cadService.entities);
      const doc = serializeDocument(this.cadService, {
        name: this._documentName,
        assets: assetsMeta
      });
      this._writeSyncBackup(doc);
    } catch (err) {
      console.warn('[Persistence] Error serializando respaldo síncrono:', err);
    }

    if (!this.sessionStorage?.isSupported?.()) return;
    this.saveSession().catch((err) => {
      console.warn('[Persistence] Error al forzar autoguardado:', err);
    });
  }

  async saveSession() {
    if (!this.sessionStorage?.isSupported?.()) return null;
    const { assetsMeta } = await this._collectAssetBlobs(this.cadService.entities);
    const doc = serializeDocument(this.cadService, {
      name: this._documentName,
      assets: assetsMeta
    });
    const saved = await this.sessionStorage.saveSession(this.sessionId, doc, { name: this._documentName });
    this._clearSyncBackup();
    return saved;
  }

  async hasSavedSession() {
    const record = await this._resolveLatestSessionRecord();
    const entityCount = record?.document?.entities?.length || 0;
    return Boolean(record?.document && entityCount > 0);
  }

  async clearSession() {
    clearTimeout(this._autosaveTimer);
    this._autosaveTimer = null;
    this._clearSyncBackup();
    if (!this.sessionStorage?.isSupported?.()) return;
    if (typeof this.sessionStorage.deleteSession === 'function') {
      await this.sessionStorage.deleteSession(this.sessionId);
    }
  }

  async restoreLastSession() {
    const record = await this._resolveLatestSessionRecord();
    if (!record?.document) return null;

    this._isRestoring = true;
    try {
      const assetBlobs = new Map();
      const assetsCatalog = record.document.assets || {};
      for (const assetId of Object.keys(assetsCatalog)) {
        const blob = await this.sessionStorage.getAsset(assetId);
        if (blob instanceof Blob) assetBlobs.set(assetId, blob);
      }

      const result = deserializeDocument(record.document, this.cadService, {
        assets: assetsCatalog,
        assetBlobs
      });
      this.documentName = record.name || result.document?.metadata?.name || 'Sin título';
      this._refreshAppAfterLoad();
      return result;
    } finally {
      this._isRestoring = false;
    }
  }
}
