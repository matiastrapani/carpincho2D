/**
 * services/persistence/PackageIO.js
 * Lectura y escritura del paquete ZIP estándar (.c2d) usando fflate.
 */

import { DOCUMENT_EXTENSION } from './DocumentSchema.js';

const DOCUMENT_ENTRY = 'document.json';
const PREVIEW_ENTRY = 'preview.png';
const ASSETS_PREFIX = 'assets/';

function resolveFflate(options = {}) {
  const lib = options.zipLib || globalThis.fflate || null;
  if (!lib || typeof lib.zip !== 'function' || typeof lib.unzip !== 'function') {
    throw new Error('PackageIO requiere la librería fflate disponible (cargada en index.html o vía options.zipLib).');
  }
  return lib;
}

function toHex(buffer) {
  const bytes = new Uint8Array(buffer);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export async function computeAssetId(data) {
  const bytes = data instanceof Uint8Array
    ? data
    : new Uint8Array(data instanceof Blob ? await data.arrayBuffer() : data);

  if (globalThis.crypto?.subtle?.digest) {
    const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return `sha256_${toHex(hashBuffer)}`;
  }

  // Fallback determinístico simple si subtle no está disponible (ej. contexto HTTP no seguro)
  let hash = 2166136261;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 16777619);
  }
  return `fnv_${(hash >>> 0).toString(16).padStart(8, '0')}_${bytes.length}`;
}

function sanitizeFileName(name = 'documento') {
  const escapedExt = DOCUMENT_EXTENSION.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const base = String(name || 'documento')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_')
    .replace(new RegExp(`${escapedExt}$`, 'i'), '');
  return `${base || 'documento'}${DOCUMENT_EXTENSION}`;
}

function zipAsync(fflate, files, options = {}) {
  return new Promise((resolve, reject) => {
    fflate.zip(files, { level: options.level ?? 6 }, (err, data) => {
      if (err) reject(err);
      else resolve(data);
    });
  });
}

function unzipAsync(fflate, bytes) {
  return new Promise((resolve, reject) => {
    fflate.unzip(bytes, (err, unzipped) => {
      if (err) reject(err);
      else resolve(unzipped);
    });
  });
}

/**
 * Empaqueta document.json, preview.png opcional y el mapa de assets en un Blob .c2d.
 */
export async function packDocument(documentData, {
  assetBlobs = new Map(),
  previewBlob = null,
  level = 6,
  zipLib = null
} = {}) {
  const fflate = resolveFflate({ zipLib });
  const entries = {};
  const jsonText = JSON.stringify(documentData, null, 2);
  entries[DOCUMENT_ENTRY] = fflate.strToU8(jsonText);

  if (previewBlob instanceof Blob) {
    const previewBytes = new Uint8Array(await previewBlob.arrayBuffer());
    entries[PREVIEW_ENTRY] = [previewBytes, { level: 0 }];
  }

  if (assetBlobs instanceof Map) {
    for (const [assetId, blobOrBytes] of assetBlobs.entries()) {
      if (!assetId || !blobOrBytes) continue;
      const descriptor = documentData?.assets?.[assetId];
      const path = descriptor?.path || `${ASSETS_PREFIX}${assetId}`;
      const bytes = blobOrBytes instanceof Uint8Array
        ? blobOrBytes
        : new Uint8Array(await blobOrBytes.arrayBuffer());
      // Las imágenes ya están comprimidas: almacenar con level 0 evita trabajo inútil
      entries[path] = [bytes, { level: 0 }];
    }
  }

  const zipped = await zipAsync(fflate, entries, { level });
  return new Blob([zipped], { type: 'application/zip' });
}

/**
 * Desempaqueta un Blob/File/ArrayBuffer .c2d en { document, assetBlobs, previewBlob }.
 */
export async function unpackDocument(fileOrBlob, { zipLib = null } = {}) {
  const fflate = resolveFflate({ zipLib });
  const arrayBuffer = fileOrBlob instanceof ArrayBuffer
    ? fileOrBlob
    : await fileOrBlob.arrayBuffer();
  const unzipped = await unzipAsync(fflate, new Uint8Array(arrayBuffer));

  const docBytes = unzipped[DOCUMENT_ENTRY];
  if (!docBytes) {
    throw new Error(`El archivo no contiene "${DOCUMENT_ENTRY}".`);
  }

  let documentData = null;
  try {
    documentData = JSON.parse(fflate.strFromU8(docBytes));
  } catch (err) {
    throw new Error(`No se pudo parsear "${DOCUMENT_ENTRY}": ${err.message}`);
  }

  const previewBlob = unzipped[PREVIEW_ENTRY]
    ? new Blob([unzipped[PREVIEW_ENTRY]], { type: 'image/png' })
    : null;

  const assetBlobs = new Map();
  const assetCatalog = documentData?.assets && typeof documentData.assets === 'object'
    ? documentData.assets
    : {};

  for (const [assetId, meta] of Object.entries(assetCatalog)) {
    const entryPath = meta?.path || `${ASSETS_PREFIX}${assetId}`;
    const bytes = unzipped[entryPath];
    if (!bytes) continue;
    assetBlobs.set(assetId, new Blob([bytes], { type: meta?.mimeType || 'application/octet-stream' }));
  }

  // Preservar cualquier archivo extra en assets/ no referenciado aún en el catálogo
  for (const [entryPath, bytes] of Object.entries(unzipped)) {
    if (!entryPath.startsWith(ASSETS_PREFIX) || entryPath === ASSETS_PREFIX) continue;
    const inferredId = entryPath.slice(ASSETS_PREFIX.length);
    if (!assetBlobs.has(inferredId)) {
      assetBlobs.set(inferredId, new Blob([bytes], { type: 'application/octet-stream' }));
    }
  }

  return {
    document: documentData,
    assetBlobs,
    previewBlob
  };
}

/**
 * Dispara la descarga local del paquete .c2d en el navegador.
 */
export function downloadPackageBlob(blob, fileName = 'documento') {
  if (!(blob instanceof Blob)) {
    throw new Error('downloadPackageBlob requiere un Blob válido.');
  }
  const docRef = globalThis.document;
  const urlRef = globalThis.URL;
  if (!docRef || !urlRef?.createObjectURL) {
    throw new Error('Entorno sin soporte DOM para descargar archivos.');
  }

  const url = urlRef.createObjectURL(blob);
  const link = docRef.createElement('a');
  link.href = url;
  link.download = sanitizeFileName(fileName);
  docRef.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => urlRef.revokeObjectURL(url), 1000);
}
