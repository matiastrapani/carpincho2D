/**
 * services/persistence/DocumentMigrations.js
 * Cadena de migraciones puras (vN -> vN+1) para documentos .cp2d.
 */

import { CURRENT_SCHEMA_VERSION } from './DocumentSchema.js';

/**
 * Registro de migraciones por versión de origen.
 * Ejemplo futuro:
 *   1: (doc) => ({ ...doc, schemaVersion: 2, ... })
 */
const MIGRATIONS = Object.freeze({});

export function migrateDocument(rawDoc) {
  if (!rawDoc || typeof rawDoc !== 'object' || Array.isArray(rawDoc)) {
    throw new Error('migrateDocument requiere un objeto de documento válido.');
  }

  const sourceVersion = rawDoc.schemaVersion === undefined ? 1 : rawDoc.schemaVersion;
  if (!Number.isInteger(sourceVersion) || sourceVersion < 1) {
    throw new Error(`Versión de esquema inválida: ${String(rawDoc.schemaVersion)}`);
  }

  if (sourceVersion > CURRENT_SCHEMA_VERSION) {
    console.warn(
      `[Persistence] El documento tiene schemaVersion ${sourceVersion}, mayor a la soportada (${CURRENT_SCHEMA_VERSION}). Se abrirá en modo compatible.`
    );
    return rawDoc;
  }

  let current = { ...rawDoc, schemaVersion: sourceVersion };

  while (current.schemaVersion < CURRENT_SCHEMA_VERSION) {
    const stepFn = MIGRATIONS[current.schemaVersion];
    if (typeof stepFn !== 'function') {
      throw new Error(
        `No existe migración definida desde schemaVersion ${current.schemaVersion} hacia ${current.schemaVersion + 1}.`
      );
    }
    const next = stepFn(current);
    if (!next || typeof next !== 'object') {
      throw new Error(`La migración desde v${current.schemaVersion} devolvió un resultado inválido.`);
    }
    current = {
      ...next,
      schemaVersion: current.schemaVersion + 1
    };
  }

  return current;
}
