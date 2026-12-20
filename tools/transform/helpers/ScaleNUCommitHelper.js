/**
 * tools/transform/ScaleNUCommitHelper.js - Consolidación de escala no uniforme (2 ejes) in-place y por copia
 */

import {
  BatchTransformCommand,
  CopyEntitiesCommand,
  ReplaceEntitiesTransformCommand
} from '../../../services/commands/BatchTransformCommands.js';
import { ScaleNUGeometryHelper } from './ScaleNUGeometryHelper.js';
import { CAD_CATALOG } from '../../../config/cadCatalog.js';

export class ScaleNUCommitHelper {
  constructor(tool, { toolId = 'scale_nu', commandTag = 'ESCALANU' } = {}) {
    this.tool = tool;
    this.toolId = toolId;
    this.commandTag = commandTag;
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

  _logScaledResult({ count, factor1, factor2, copied }) {
    const cm = this.runtime?.consoleManager;
    const esc = cm?.renderer?.escapeHtml?.bind(cm.renderer);
    const is1D = this.toolId === 'scale_1d';
    if (!cm?.logInteractive || !esc) {
      const logFn = CAD_CATALOG.tools[this.toolId].logs.scaled;
      this.tool.logTaggedResult(is1D ? logFn({ count, factor: factor1, copied }) : logFn({ count, factor1, factor2, copied }));
      return;
    }
    const tag = this.tool.getCommandTag();
    const prefix = `${copied ? (is1D ? 'Copia escalada 1D' : 'Copia escalada NU') : (is1D ? 'Escala 1D aplicada' : 'Escala no uniforme aplicada')} (${count === 1 ? '1 entidad' : `${count} entidades`}): `;
    const factorStr = is1D ? `Factor = ${factor1}x` : `X = ${factor1}x, Y = ${factor2}x`;
    const prefixHtml = `<span class="cad-console-entry--system font-normal">${esc(tag ? `${tag} ${prefix}` : prefix)}</span>`;
    const valueHtml = `<span class="text-zinc-100 font-bold">${esc(factorStr)}</span>`;
    cm.logInteractive(`${prefixHtml}${valueHtml}`);
  }

  _shouldPromoteConicToEllipse(domain, factor1, factor2, frame = null) {
    if (!domain) return false;
    if (domain.type === 'circle' || domain.type === 'arc') {
      return !ScaleNUGeometryHelper.isUniformIsoFactor(factor1, factor2);
    }
    if (domain.type === 'rectangle') {
      return ScaleNUGeometryHelper.shouldDegradeRectangleNU(domain, factor1, factor2, frame);
    }
    return false;
  }

  commitScaledCopies(factor1, factor2, frame) {
    const { logs } = CAD_CATALOG.tools[this.toolId];
    const t = this.tool;
    const paperInst = t.paper;
    const createdClones = [];

    t.sourceEntries.forEach(({ domain, paperItem }) => {
      const srcName = paperItem?.name || paperItem?.data?.name || 'Entidad';
      const nextName = this._buildUniqueCloneName(srcName);

      if (domain?.type === 'rectangle' && ScaleNUGeometryHelper.shouldDegradeRectangleNU(domain, factor1, factor2, frame)) {
        const decomposed = ScaleNUGeometryHelper.decomposeRectangleNU(
          domain, paperItem, factor1, factor2, frame, paperInst, nextName
        );
        if (decomposed.length > 0) createdClones.push(...decomposed);
        return;
      }
      if (this._shouldPromoteConicToEllipse(domain, factor1, factor2, frame)) {
        const promoted = ScaleNUGeometryHelper.promoteConicToEllipseEntityNU(
          domain, paperItem, factor1, factor2, frame, paperInst, nextName
        );
        if (promoted) createdClones.push(promoted);
        return;
      }

      const cloned = t.chainCloner.cloneEntityDetached(domain || paperItem, nextName);
      if (!cloned) return;

      const clonedDomain = cloned?.paperItem ? cloned : this.service._resolveDomainEntity(cloned);
      const clonedItem = cloned?.paperItem || cloned;
      ScaleNUGeometryHelper.scaleEntityNU(clonedDomain, clonedItem, factor1, factor2, frame, paperInst);
      createdClones.push(cloned);
    });

    t.sourceSegmentChains.forEach((chain) => {
      const nextName = this._buildUniqueCloneName(chain.baseName);
      const created = t.chainCloner.createEntityFromSegmentChain(chain, nextName);
      if (!created) return;
      const createdDomain = created?.paperItem ? created : this.service._resolveDomainEntity(created);
      const createdItem = created?.paperItem || created;
      ScaleNUGeometryHelper.scaleEntityNU(createdDomain, createdItem, factor1, factor2, frame, paperInst);
      createdClones.push(created);
    });

    if (createdClones.length === 0) {
      if (t.looseSubElementsCount > 0) {
        t.logTagged(logs.onlyLooseSubElements);
      }
      return;
    }

    const cmd = new CopyEntitiesCommand(this.service, createdClones, {
      tag: this.commandTag,
      skipExecuteLog: true
    });
    this.service.executeCommand(cmd);
    t.copiesPlacedCount += 1;

    this._logScaledResult({
      count: createdClones.length,
      factor1: this._formatHighPrecision(factor1),
      factor2: this._formatHighPrecision(factor2),
      copied: true
    });

    t._continueCopyChainAfterCommit();
  }

  commitInPlaceScale(factor1, factor2, frame) {
    const t = this.tool;
    const paperInst = t.paper;
    t._restoreInitialStates();

    const rectBatchEntries = [];
    t.rectSubElementTargets.forEach((entry) => {
      const scaledAnchor = ScaleNUGeometryHelper.scalePointNU(entry.initialAnchorPt, factor1, factor2, frame, paperInst?.Point);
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
    const batchEntries = [];
    const replacements = [];

    allTransformTargets.forEach((entry) => {
      if (!entry.segments && !entry.handles && !entry.gripId && entry.domain?.type === 'rectangle' && ScaleNUGeometryHelper.shouldDegradeRectangleNU(entry.domain, factor1, factor2, frame)) {
        const oldDomain = entry.domain;
        const oldItem = entry.paperItem || oldDomain.paperItem;
        const layerId = oldItem?.layer?.data?.id || oldItem?.data?.layerId || null;
        const wasSelected = Boolean(
          (this.service.selectedEntities || []).some((sel) => (sel?.paperItem || sel) === oldItem)
        );
        const decomposed = ScaleNUGeometryHelper.decomposeRectangleNU(
          oldDomain, oldItem, factor1, factor2, frame, paperInst, oldDomain.name
        );
        if (decomposed.length > 0) {
          replacements.push({
            oldEntity: oldDomain,
            newEntities: decomposed,
            layerId,
            wasSelected
          });
          return;
        }
      }
      if (!entry.segments && !entry.handles && !entry.gripId && this._shouldPromoteConicToEllipse(entry.domain, factor1, factor2, frame)) {
        const oldDomain = entry.domain;
        const oldItem = entry.paperItem || oldDomain.paperItem;
        const layerId = oldItem?.layer?.data?.id || oldItem?.data?.layerId || null;
        const wasSelected = Boolean(
          (this.service.selectedEntities || []).some((sel) => (sel?.paperItem || sel) === oldItem)
        );
        const promoted = ScaleNUGeometryHelper.promoteConicToEllipseEntityNU(
          oldDomain, oldItem, factor1, factor2, frame, paperInst, oldDomain.name
        );
        if (promoted) {
          replacements.push({
            oldEntity: oldDomain,
            newEntity: promoted,
            layerId,
            wasSelected
          });
          return;
        }
      }

      if (entry.segments || entry.handles) {
        ScaleNUGeometryHelper.scaleSubElementsNU([entry], factor1, factor2, frame, paperInst);
      } else if (entry.gripId) {
        ScaleNUGeometryHelper.scaleParametricGripsNU([entry], factor1, factor2, frame, paperInst);
      } else {
        ScaleNUGeometryHelper.scaleEntityNU(entry.domain, entry.paperItem, factor1, factor2, frame, paperInst);
      }
      const finalState = t.snapshotHelper.buildSnapshotState(entry.domain, entry.paperItem);
      batchEntries.push({
        entity: entry.entity,
        initialState: entry.initialState,
        finalState
      });
    });

    batchEntries.push(...rectBatchEntries);

    const totalCount = batchEntries.length + replacements.length;
    const cmd = replacements.length > 0
      ? new ReplaceEntitiesTransformCommand(this.service, replacements, batchEntries, {
          tag: this.commandTag,
          label: totalCount === 1 ? '1 entidad' : `${totalCount} entidades`,
          skipExecuteLog: true
        })
      : new BatchTransformCommand(this.service, batchEntries, {
          tag: this.commandTag,
          skipExecuteLog: true
        });
    this.service.executeCommand(cmd);

    this._logScaledResult({
      count: totalCount,
      factor1: this._formatHighPrecision(factor1),
      factor2: this._formatHighPrecision(factor2),
      copied: false
    });

    t._finishScaleSession();
  }
}