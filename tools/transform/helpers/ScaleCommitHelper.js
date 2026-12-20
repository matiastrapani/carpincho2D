/**
 * tools/transform/ScaleCommitHelper.js - Consolidación de escala uniforme in-place y por copia
 */

import { BatchTransformCommand, CopyEntitiesCommand } from '../../../services/commands/BatchTransformCommands.js';
import { ScaleGeometryHelper } from './ScaleGeometryHelper.js';
import { CAD_CATALOG } from '../../../config/cadCatalog.js';

export class ScaleCommitHelper {
  constructor(tool) {
    this.tool = tool;
  }

  get service() {
    return this.tool.service;
  }

  get runtime() {
    return this.tool.runtime;
  }

  _buildUniqueCloneName(baseName) {
    const cleanBase = String(baseName || 'Entidad').replace(/\s+\d+$/, '').trim() || 'Entidad';
    return this.runtime.generateNextEntityName(cleanBase);
  }

  _formatHighPrecision(value) {
    const clean = Math.abs(value) < 1e-10 ? 0 : value;
    return String(Number(clean.toFixed(8)));
  }

  _logScaledResult({ count, factor, copied }) {
    const cm = this.runtime?.consoleManager;
    const esc = cm?.renderer?.escapeHtml?.bind(cm.renderer);
    if (!cm?.logInteractive || !esc) {
      this.tool.logTaggedResult(CAD_CATALOG.tools.scale.logs.scaled({ count, factor, copied }));
      return;
    }
    const tag = this.tool.getCommandTag();
    const prefix = `${copied ? 'Copia escalada' : 'Escala aplicada'} (${count === 1 ? '1 entidad' : `${count} entidades`}): `;
    const factorStr = `Factor = ${factor}x`;
    const prefixHtml = `<span class="cad-console-entry--system font-normal">${esc(tag ? `${tag} ${prefix}` : prefix)}</span>`;
    const valueHtml = `<span class="text-zinc-100 font-bold">${esc(factorStr)}</span>`;
    cm.logInteractive(`${prefixHtml}${valueHtml}`);
  }

  commitScaledCopies(factor) {
    const { logs } = CAD_CATALOG.tools.scale;
    const t = this.tool;
    const paperInst = t.paper;
    const createdClones = [];

    t.sourceEntries.forEach(({ domain, paperItem }) => {
      const srcName = paperItem?.name || paperItem?.data?.name || 'Entidad';
      const nextName = this._buildUniqueCloneName(srcName);
      const cloned = t.chainCloner.cloneEntityDetached(domain || paperItem, nextName);
      if (!cloned) return;

      const clonedDomain = cloned?.paperItem ? cloned : this.service._resolveDomainEntity(cloned);
      const clonedItem = cloned?.paperItem || cloned;
      ScaleGeometryHelper.scaleEntity(clonedDomain, clonedItem, factor, t.basePoint, paperInst);
      createdClones.push(cloned);
    });

    t.sourceSegmentChains.forEach((chain) => {
      const nextName = this._buildUniqueCloneName(chain.baseName);
      const created = t.chainCloner.createEntityFromSegmentChain(chain, nextName);
      if (!created) return;
      const createdDomain = created?.paperItem ? created : this.service._resolveDomainEntity(created);
      const createdItem = created?.paperItem || created;
      ScaleGeometryHelper.scaleEntity(createdDomain, createdItem, factor, t.basePoint, paperInst);
      createdClones.push(created);
    });

    if (createdClones.length === 0) {
      if (t.looseSubElementsCount > 0) {
        t.logTagged(logs.onlyLooseSubElements);
      }
      return;
    }

    const cmd = new CopyEntitiesCommand(this.service, createdClones, {
      tag: 'ESCALAR',
      skipExecuteLog: true
    });
    this.service.executeCommand(cmd);
    t.copiesPlacedCount += 1;

    this._logScaledResult({
      count: createdClones.length,
      factor: this._formatHighPrecision(factor),
      copied: true
    });

    t._continueCopyChainAfterCommit();
  }

  commitInPlaceScale(factor) {
    const t = this.tool;
    const paperInst = t.paper;
    t._restoreInitialStates();

    const rectBatchEntries = [];
    t.rectSubElementTargets.forEach((entry) => {
      const scaledAnchor = ScaleGeometryHelper.scalePoint(entry.initialAnchorPt, factor, t.basePoint, paperInst?.Point);
      entry.domain?.updateRectEdit?.(scaledAnchor);
      const isValidSize = typeof entry.domain?.hasValidDimensions === 'function'
        ? entry.domain.hasValidDimensions()
        : true;
      const finalState = entry.domain?.getRectTransformState?.();
      entry.domain?.clearRectEdit?.();
      if (isValidSize && entry.initialState && finalState) {
        rectBatchEntries.push({
          entity: entry.domain,
          initialState: entry.initialState,
          finalState
        });
      } else if (entry.initialState) {
        entry.domain?.applyTransformState?.(entry.initialState);
      }
    });

    const allTransformTargets = [...t.sourceEntries, ...t.subElementTargets, ...t.parametricGripTargets];
    const batchEntries = allTransformTargets.map((entry) => {
      if (entry.segments || entry.handles) {
        ScaleGeometryHelper.scaleSubElements([entry], factor, t.basePoint, paperInst);
      } else if (entry.gripId) {
        ScaleGeometryHelper.scaleParametricGrips([entry], factor, t.basePoint, paperInst);
      } else {
        ScaleGeometryHelper.scaleEntity(entry.domain, entry.paperItem, factor, t.basePoint, paperInst);
      }
      const finalState = t.snapshotHelper.buildSnapshotState(entry.domain, entry.paperItem);
      return {
        entity: entry.entity,
        initialState: entry.initialState,
        finalState
      };
    });

    batchEntries.push(...rectBatchEntries);

    const cmd = new BatchTransformCommand(this.service, batchEntries, {
      tag: 'ESCALAR',
      skipExecuteLog: true
    });
    this.service.executeCommand(cmd);

    this._logScaledResult({
      count: batchEntries.length,
      factor: this._formatHighPrecision(factor),
      copied: false
    });

    t._finishScaleSession();
  }
}
