/**
 * services/EntityClipboardService.js
 * Gestión de portapapeles interno, clonación desacoplada y resolución de nombres únicos de entidades.
 */

import { CopyEntitiesCommand } from './commands/BatchTransformCommands.js';
import { ImageGripHelper } from '../entities/ImageGripHelper.js';
import { SvgExportHelper } from './io/SvgExportHelper.js';
import { generateStableId } from './persistence/DocumentSchema.js';

const CLIPBOARD_SVG_ATTR = 'data-carpincho-clipboard="1"';

function tagClipboardSvg(svgString) {
  if (!svgString || typeof svgString !== 'string') return '';
  return svgString.replace(/<svg\b([^>]*)>/i, `<svg$1 ${CLIPBOARD_SVG_ATTR}>`);
}

function looksLikeSvgPayload(text) {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  return /^<(?:!doctype|!DOCTYPE|\?xml|svg)\b/i.test(trimmed) && /<svg\b/i.test(trimmed);
}

export class EntityClipboardService {
  constructor(cadService, cadRuntime) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this.items = [];
    this._lastWrittenSvg = '';
  }

  async _writeSystemClipboardText(text) {
    if (!text || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return false;
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  generateNextEntityName(basePrefix = 'Línea') {
    const entities = this.service?.entities || [];
    let maxNum = 0;
    const regex = new RegExp(`^${basePrefix}\\s+(\\d+)$`, 'i');

    entities.forEach((ent) => {
      const name = ent.name || ent.data?.name || '';
      const match = name.match(regex);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxNum) maxNum = num;
      }
    });

    return `${basePrefix} ${maxNum + 1}`;
  }

  isEntityNameTaken(candidateName, excludeEntity = null) {
    const needle = String(candidateName || '').trim().toLowerCase();
    if (!needle) return false;

    const excludePaper = excludeEntity?.paperItem || excludeEntity || null;
    const entities = this.service?.entities || [];

    return entities.some((ent) => {
      const entPaper = ent?.paperItem || ent;
      if (excludeEntity && (ent === excludeEntity || (excludePaper && entPaper === excludePaper))) {
        return false;
      }
      const existing = String(ent?.name || entPaper?.name || entPaper?.data?.name || '').trim().toLowerCase();
      return existing === needle;
    });
  }

  ensureUniqueEntityName(desiredName, excludeEntity = null) {
    const clean = String(desiredName || '').trim() || 'Entidad';
    if (!this.isEntityNameTaken(clean, excludeEntity)) {
      return clean;
    }

    const match = clean.match(/^(.*?)(?:\s+(\d+))?$/);
    const stem = (match?.[1] || clean).trim() || 'Entidad';
    let counter = match?.[2] ? parseInt(match[2], 10) + 1 : 2;

    let candidate = `${stem} ${counter}`;
    while (this.isEntityNameTaken(candidate, excludeEntity)) {
      counter += 1;
      candidate = `${stem} ${counter}`;
    }
    return candidate;
  }

  generateCopyEntityName(sourceName) {
    const clean = String(sourceName || '').trim() || 'Entidad';
    const copyStemMatch = clean.match(/^(.*?)\s+copia(?:\s+\d+)?$/i);
    const baseRoot = (copyStemMatch ? copyStemMatch[1] : clean).trim() || 'Entidad';

    const firstCandidate = `${baseRoot} copia`;
    if (!this.isEntityNameTaken(firstCandidate)) {
      return firstCandidate;
    }

    let counter = 2;
    let candidate = `${baseRoot} copia ${counter}`;
    while (this.isEntityNameTaken(candidate)) {
      counter += 1;
      candidate = `${baseRoot} copia ${counter}`;
    }
    return candidate;
  }

  extractBaseEntityName(rawName) {
    return String(rawName || 'Entidad').replace(/\s+\d+$/, '').trim() || 'Entidad';
  }

  _isGroupNameTaken(candidateName) {
    const needle = String(candidateName || '').trim().toLowerCase();
    if (!needle) return false;
    const entities = this.service?.entities || [];
    return entities.some((ent) => {
      const entPaper = ent?.paperItem || ent;
      const existing = String(entPaper?.data?.groupName || ent?.data?.groupName || '').trim().toLowerCase();
      return existing === needle;
    });
  }

  _generateCopyGroupName(sourceGroupName) {
    const clean = String(sourceGroupName || '').trim() || 'Grupo';
    const copyStemMatch = clean.match(/^(.*?)\s+copia(?:\s+\d+)?$/i);
    const baseRoot = (copyStemMatch ? copyStemMatch[1] : clean).trim() || 'Grupo';

    const firstCandidate = `${baseRoot} copia`;
    if (!this._isGroupNameTaken(firstCandidate)) {
      return firstCandidate;
    }

    let counter = 2;
    let candidate = `${baseRoot} copia ${counter}`;
    while (this._isGroupNameTaken(candidate)) {
      counter += 1;
      candidate = `${baseRoot} copia ${counter}`;
    }
    return candidate;
  }

  cloneEntityDetached(sourceEnt, newName = null) {
    const domain = this.service?._resolveDomainEntity?.(sourceEnt);
    const isDomainWrapper = Boolean(domain && domain.paperItem && typeof domain.clone === 'function');
    if (isDomainWrapper) {
      const cloned = domain.clone();
      cloned?.paperItem?.remove?.();
      if (cloned && newName) {
        cloned.name = newName;
        if (cloned.paperItem) {
          cloned.paperItem.name = newName;
          if (!cloned.paperItem.data) cloned.paperItem.data = {};
          cloned.paperItem.data.name = newName;
        }
      }
      return cloned;
    }

    const paperItem = sourceEnt?.paperItem || sourceEnt;
    if (!paperItem || typeof paperItem.clone !== 'function') return null;
    const clonedItem = paperItem.clone(false);
    clonedItem.remove();
    if (clonedItem.data) {
      delete clonedItem.data.entity;
      if (
        clonedItem.data.isImageEntity ||
        clonedItem.data.controller instanceof ImageGripHelper ||
        (this.runtime?.paper?.Raster && clonedItem instanceof this.runtime.paper.Raster)
      ) {
        clonedItem.data.controller = new ImageGripHelper(clonedItem, this.runtime?.layerManager);
      }
    }
    if (newName) {
      clonedItem.name = newName;
      if (!clonedItem.data) clonedItem.data = {};
      clonedItem.data.name = newName;
    }
    return clonedItem;
  }

  copySelectionToClipboard() {
    const selected = this.service?.selectedEntities || [];
    if (selected.length === 0) return false;

    const entries = [];
    selected.forEach((src) => {
      const paperItem = src?.paperItem || src;
      const rawName = src?.name || paperItem?.name || paperItem?.data?.name || 'Entidad';
      const layerId = paperItem?.data?.layerId || null;
      const groupId = paperItem?.data?.groupId || src?.data?.groupId || null;
      const groupName = paperItem?.data?.groupName || src?.data?.groupName || null;
      const template = this.cloneEntityDetached(src);
      if (!template) return;
      (template.paperItem || template)?.remove?.();

      entries.push({
        template,
        sourceName: String(rawName).trim() || 'Entidad',
        layerId,
        groupId,
        groupName
      });
    });

    if (entries.length === 0) return false;
    this.items = entries;

    const paperInst = this.runtime?.paper || this.service?.paper;
    if (paperInst) {
      const rawSvg = SvgExportHelper.buildSVGString({
        paper: paperInst,
        service: this.service,
        runtime: this.runtime
      });
      this._lastWrittenSvg = tagClipboardSvg(rawSvg);
      if (this._lastWrittenSvg) {
        void this._writeSystemClipboardText(this._lastWrittenSvg);
      }
    }

    const count = entries.length;
    const msg = count === 1
      ? '[COPIAR] 1 entidad copiada al portapapeles.'
      : `[COPIAR] ${count} entidades copiadas al portapapeles.`;
    this.runtime?.consoleManager?.logSystem?.(msg, { grouped: false });
    return true;
  }

  async pasteFromClipboard(prefetchedText = null) {
    let systemText = typeof prefetchedText === 'string' ? prefetchedText : '';
    if (!systemText && typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
      try {
        systemText = await navigator.clipboard.readText();
      } catch {
        systemText = '';
      }
    }

    const hasLocalItems = Array.isArray(this.items) && this.items.length > 0;
    const isExternalSvg = looksLikeSvgPayload(systemText) &&
      (!hasLocalItems || systemText.trim() !== this._lastWrittenSvg.trim());

    if (isExternalSvg && typeof this.runtime?.ioService?.importSVGToCanvas === 'function') {
      this.runtime.ioService.importSVGToCanvas(systemText, null, {
        fileName: 'portapapeles',
        source: 'console'
      });
      return true;
    }

    if (!Array.isArray(this.items) || this.items.length === 0) {
      return false;
    }

    const layerManager = this.runtime?.layerManager;
    const activeLayerId = layerManager?.getActiveLayer?.()?.id || null;
    const hasLayer = (id) => {
      if (!id || !layerManager) return false;
      if (layerManager.layers instanceof Map) {
        return layerManager.layers.has(String(id));
      }
      if (typeof layerManager.getLayerById === 'function') {
        return Boolean(layerManager.getLayerById(id));
      }
      return Array.isArray(layerManager.layers)
        ? layerManager.layers.some((l) => String(l.id) === String(id))
        : false;
    };

    const activeGroupId = this.service?.activeGroupId || null;
    const activeGroupName = activeGroupId
      ? (this.service?.selectionManager?.getGroupName?.(activeGroupId) || 'Grupo')
      : null;
    const pastedGroupMap = new Map();

    const pastedEntities = [];
    this.items.forEach(({ template, sourceName, baseName, layerId, groupId, groupName }) => {
      const originName = sourceName || baseName || 'Entidad';
      const nextName = this.generateCopyEntityName(originName);
      const cloned = this.cloneEntityDetached(template, nextName);
      if (!cloned) return;

      const clonedPaper = cloned.paperItem || cloned;
      if (clonedPaper) {
        if (!clonedPaper.data) clonedPaper.data = {};
        clonedPaper.data.layerId = hasLayer(layerId) ? layerId : activeLayerId;
      }

      if (activeGroupId) {
        if (cloned?.data && typeof cloned.data === 'object') {
          cloned.data.groupId = activeGroupId;
          cloned.data.groupName = activeGroupName;
        }
        if (clonedPaper?.data) {
          clonedPaper.data.groupId = activeGroupId;
          clonedPaper.data.groupName = activeGroupName;
        }
      } else if (groupId) {
        let mapped = pastedGroupMap.get(groupId);
        if (!mapped) {
          mapped = {
            groupId: generateStableId('grp'),
            groupName: this._generateCopyGroupName(groupName || 'Grupo')
          };
          pastedGroupMap.set(groupId, mapped);
        }
        if (cloned?.data && typeof cloned.data === 'object') {
          cloned.data.groupId = mapped.groupId;
          cloned.data.groupName = mapped.groupName;
        }
        if (clonedPaper?.data) {
          clonedPaper.data.groupId = mapped.groupId;
          clonedPaper.data.groupName = mapped.groupName;
        }
      } else {
        if (cloned?.data && typeof cloned.data === 'object') {
          delete cloned.data.groupId;
          delete cloned.data.groupName;
        }
        if (clonedPaper?.data) {
          delete clonedPaper.data.groupId;
          delete clonedPaper.data.groupName;
        }
      }

      pastedEntities.push(cloned);
    });

    if (pastedEntities.length === 0) return false;

    const cmd = new CopyEntitiesCommand(this.service, pastedEntities, {
      tag: 'PEGAR',
      skipExecuteLog: true
    });
    this.service.executeCommand(cmd);

    this.service.deselectAllEntities();
    pastedEntities.forEach((ent) => this.service.selectEntity(ent, true));
    this.runtime?.selectionRenderer?.updateEntitiesStroke?.();
    this.runtime?.selectionRenderer?.renderBezierHandles?.();
    this.runtime?.paper?.view?.update?.();

    const count = pastedEntities.length;
    const msg = count === 1
      ? '[PEGAR] 1 entidad pegada.'
      : `[PEGAR] ${count} entidades pegadas.`;
    this.runtime?.consoleManager?.logSystem?.(msg, { grouped: false });
    return true;
  }

  clear() {
    this.items = [];
    this._lastWrittenSvg = '';
  }
}
