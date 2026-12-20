/**
 * tools/transform/MirrorCommitHelper.js - Consolidación de simetría in-place y por copia
 */

import { BatchTransformCommand, CopyEntitiesCommand } from '../../../services/commands/BatchTransformCommands.js';
import { MirrorGeometryHelper } from './MirrorGeometryHelper.js';
import { CAD_CATALOG } from '../../../config/cadCatalog.js';

export class MirrorCommitHelper {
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

  _logMirroredResult({ count, copied, central }) {
    const text = CAD_CATALOG.tools.mirror.logs.mirrored({ count, copied, central });
    const cm = this.runtime?.consoleManager;
    const esc = cm?.renderer?.escapeHtml?.bind(cm.renderer);
    if (!cm?.logInteractive || !esc) {
      this.tool.logTaggedResult(text);
      return;
    }
    const tag = this.tool.getCommandTag();
    const prefixHtml = `<span class="cad-console-entry--system font-normal">${esc(tag ? `${tag} ` : '')}</span>`;
    const valueHtml = `<span class="text-zinc-100 font-bold">${esc(text)}</span>`;
    cm.logInteractive(`${prefixHtml}${valueHtml}`);
  }

  commitMirroredCopies(spec) {
    const { logs } = CAD_CATALOG.tools.mirror;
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
      MirrorGeometryHelper.mirrorEntity(clonedDomain, clonedItem, spec, paperInst);
      createdClones.push(cloned);
    });

    t.sourceSegmentChains.forEach((chain) => {
      const nextName = this._buildUniqueCloneName(chain.baseName);
      const created = t.chainCloner.createEntityFromSegmentChain(chain, nextName);
      if (!created) return;
      const createdDomain = created?.paperItem ? created : this.service._resolveDomainEntity(created);
      const createdItem = created?.paperItem || created;
      MirrorGeometryHelper.mirrorEntity(createdDomain, createdItem, spec, paperInst);
      createdClones.push(created);
    });

    if (createdClones.length === 0) {
      if (t.looseSubElementsCount > 0) {
        t.logTagged(logs.onlyLooseSubElements);
      }
      return;
    }

    const cmd = new CopyEntitiesCommand(this.service, createdClones, {
      tag: 'SIMETRIA',
      skipExecuteLog: true
    });
    this.service.executeCommand(cmd);
    t.copiesPlacedCount += 1;

    this._logMirroredResult({
      count: createdClones.length,
      copied: true,
      central: spec.mode === 'central'
    });

    t._resetAfterCopyCommit();
  }

  commitInPlaceMirror(spec) {
    const t = this.tool;
    const paperInst = t.paper;
    t._restoreInitialStates();

    const rectBatchEntries = [];
    t.rectSubElementTargets.forEach((entry) => {
      const mirroredAnchor = MirrorGeometryHelper.mirrorPoint(entry.initialAnchorPt, spec, paperInst?.Point);
      entry.domain?.updateRectEdit?.(mirroredAnchor);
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
        MirrorGeometryHelper.mirrorSubElements([entry], spec, paperInst);
      } else if (entry.gripId) {
        MirrorGeometryHelper.mirrorParametricGrips([entry], spec, paperInst);
      } else {
        MirrorGeometryHelper.mirrorEntity(entry.domain, entry.paperItem, spec, paperInst);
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
      tag: 'SIMETRIA',
      skipExecuteLog: true
    });
    this.service.executeCommand(cmd);

    this._logMirroredResult({
      count: batchEntries.length,
      copied: false,
      central: spec.mode === 'central'
    });

    t._finishMirrorSession();
  }
}
