/**
 * tools/transform/RotateCommitHelper.js - Consolidación de rotación in-place y por copia
 */

import { BatchTransformCommand, CopyEntitiesCommand } from '../../../services/commands/BatchTransformCommands.js';
import { CAD_CATALOG } from '../../../config/cadCatalog.js';

export class RotateCommitHelper {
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

  _logRotatedResult({ count, angle, copied }) {
    const cm = this.runtime?.consoleManager;
    const esc = cm?.renderer?.escapeHtml?.bind(cm.renderer);
    if (!cm?.logInteractive || !esc) {
      this.tool.logTaggedResult(CAD_CATALOG.tools.rotate.logs.rotated({ count, angle, copied }));
      return;
    }
    const tag = this.tool.getCommandTag();
    const prefix = `${copied ? 'Copia rotada' : 'Rotación aplicada'} (${count === 1 ? '1 entidad' : `${count} entidades`}): `;
    const angleStr = `Ángulo = ${angle}°`;
    const prefixHtml = `<span class="cad-console-entry--system font-normal">${esc(tag ? `${tag} ${prefix}` : prefix)}</span>`;
    const valueHtml = `<span class="text-zinc-100 font-bold">${esc(angleStr)}</span>`;
    cm.logInteractive(`${prefixHtml}${valueHtml}`);
  }

  commitRotatedCopies(cleanAngle, paperAngle) {
    const { logs } = CAD_CATALOG.tools.rotate;
    const t = this.tool;
    const createdClones = [];

    t.sourceEntries.forEach(({ domain, paperItem }) => {
      const srcName = paperItem?.name || paperItem?.data?.name || 'Entidad';
      const nextName = this._buildUniqueCloneName(srcName);
      const cloned = t.chainCloner.cloneEntityDetached(domain || paperItem, nextName);
      if (!cloned) return;

      if (typeof cloned.rotate === 'function') {
        cloned.rotate(paperAngle, t.basePoint);
      } else {
        const targetItem = cloned.paperItem || cloned;
        if (typeof targetItem.rotate === 'function') {
          targetItem.rotate(paperAngle, t.basePoint);
        }
        cloned.bakeTransformMatrix?.();
      }
      createdClones.push(cloned);
    });

    t.sourceSegmentChains.forEach((chain) => {
      const nextName = this._buildUniqueCloneName(chain.baseName);
      const created = t.chainCloner.createEntityFromSegmentChain(chain, nextName);
      if (!created) return;
      const targetItem = created.paperItem || created;
      if (typeof targetItem.rotate === 'function') {
        targetItem.rotate(paperAngle, t.basePoint);
      }
      createdClones.push(created);
    });

    if (createdClones.length === 0) {
      if (t.looseSubElementsCount > 0) {
        t.logTagged(logs.onlyLooseSubElements);
      }
      return;
    }

    const cmd = new CopyEntitiesCommand(this.service, createdClones, {
      tag: 'ROTAR',
      skipExecuteLog: true
    });
    this.service.executeCommand(cmd);
    t.copiesPlacedCount += 1;

    this._logRotatedResult({
      count: createdClones.length,
      angle: this._formatHighPrecision(cleanAngle),
      copied: true
    });

    if (!t.refPoint) {
      t.refPoint = t.basePoint.add(new t.paper.Point(1, 0));
    }
    t.phase = 'PICK_DEST_POINT';
    if (!t.guideRenderer.hasCopyPreviewGhosts()) {
      t.guideRenderer.buildCopyPreviewGhosts(t.sourceEntries, t.sourceSegmentChains, t.chainCloner);
    }
    t._announceStep();
    if (t.lastCursorPoint) {
      t._previewRotationTo(t.lastCursorPoint, Boolean(this.runtime.isShiftPressed));
    }
  }

  commitInPlaceRotation(cleanAngle, paperAngle) {
    const t = this.tool;
    t._restoreInitialStates();

    const rectBatchEntries = [];
    t.rectSubElementTargets.forEach((entry) => {
      const rotatedAnchor = entry.initialAnchorPt.rotate(paperAngle, t.basePoint);
      entry.domain?.updateRectEdit?.(rotatedAnchor);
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
        t.snapshotHelper.rotateSubElements([entry], paperAngle, t.basePoint);
      } else if (entry.gripId) {
        t.snapshotHelper.rotateParametricGrips([entry], paperAngle, t.basePoint);
      } else if (entry.domain && typeof entry.domain.rotate === 'function') {
        entry.domain.rotate(paperAngle, t.basePoint);
      } else {
        entry.paperItem?.rotate?.(paperAngle, t.basePoint);
        entry.domain?.bakeTransformMatrix?.();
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
      tag: 'ROTAR',
      skipExecuteLog: true
    });
    this.service.executeCommand(cmd);

    this._logRotatedResult({
      count: batchEntries.length,
      angle: this._formatHighPrecision(cleanAngle),
      copied: false
    });

    t._clearVisualGuides();
    t.sourceEntries = [];
    t.sourceSegmentChains = [];
    t.subElementTargets = [];
    t.rectSubElementTargets = [];
    t.parametricGripTargets = [];
    t.looseSubElementsCount = 0;
    t.basePoint = null;
    t.refPoint = null;
    t.phase = 'SELECT_OBJECTS';
    t._refreshView();
    t.completeTool();
  }
}
