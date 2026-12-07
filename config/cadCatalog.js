/**
 * config/cadCatalog.js - Catálogo centralizado de comandos, herramientas, alias y mensajes en español
 */

import { CREATE_CATALOG } from './catalog/createCatalog.js';
import { MODIFY_CATALOG } from './catalog/modifyCatalog.js';
import { MEASURE_CATALOG } from './catalog/measureCatalog.js';
import { SYSTEM_TOOLS_CATALOG, SYSTEM_COMMANDS_CATALOG, SYSTEM_MESSAGES_CATALOG } from './catalog/systemCatalog.js';

export function normalizeCommandKey(rawText) {
  return String(rawText || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

export function formatCommandDisplay(rawText) {
  const clean = String(rawText || '').trim();
  if (!clean) return '';
  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
}

export const CAD_CATALOG = {
  tools: {
    ...SYSTEM_TOOLS_CATALOG,
    ...CREATE_CATALOG,
    ...MODIFY_CATALOG,
    ...MEASURE_CATALOG
  },
  commands: SYSTEM_COMMANDS_CATALOG,
  system: SYSTEM_MESSAGES_CATALOG
};

export function getToolCatalogEntry(toolId) {
  return CAD_CATALOG.tools[toolId] || null;
}

export function getCommandCatalogEntry(commandId) {
  return CAD_CATALOG.commands[commandId] || null;
}

export function resolveCatalogEntry(rawText) {
  const key = normalizeCommandKey(rawText);
  if (!key) return null;
  const compactKey = key.replace(/\s+/g, '');

  const matchesEntry = (id, entry) => {
    const normId = normalizeCommandKey(id);
    const normDisplay = normalizeCommandKey(entry.displayName);
    const compactDisplay = normDisplay.replace(/\s+/g, '');
    return (
      normId === key ||
      normDisplay === key ||
      compactDisplay === compactKey ||
      entry.aliases?.includes(key) ||
      entry.aliases?.includes(compactKey)
    );
  };

  for (const [id, entry] of Object.entries(CAD_CATALOG.commands)) {
    if (matchesEntry(id, entry)) {
      return { kind: 'command', id, entry };
    }
  }

  for (const [id, entry] of Object.entries(CAD_CATALOG.tools)) {
    if (matchesEntry(id, entry)) {
      return { kind: 'tool', id, entry };
    }
  }

  return null;
}