/**
 * tools/modify/ExtendBoundarySnapResolver.js
 * Resolución y ciclado (Tab) de intersecciones con entidades frontera para la herramienta Extend.
 */

import { DEFAULT_LAYER_ID } from '../../../config/cadConstants.js';
import { BaseEntity } from '../../../entities/BaseEntity.js';
import { computeExtendEntityIntersections } from '../../../services/engines/modify/ExtendMath.js';

export class ExtendBoundarySnapResolver {
  constructor(cadService, cadRuntime, selectionHandler) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this.selectionHandler = selectionHandler;
    this.activeSnap = null;
    this.solutions = [];
    this.solutionIndex = 0;
    this.targetItem = null;
  }

  get paper() {
    return this.runtime?.paper || this.service?._getPaper?.() || null;
  }

  getCycleSuffix() {
    return this.solutions.length > 1
      ? ` [${this.solutionIndex + 1}/${this.solutions.length} Tab]`
      : '';
  }

  reset() {
    this.activeSnap = null;
    this.solutions = [];
    this.solutionIndex = 0;
    this.targetItem = null;
    this.runtime?.hud?.renderSnapMarker?.(null, 'none');
  }

  isBoundarySnapTarget(item, extendData) {
    const paperItem = BaseEntity.toPaperItem(item);
    if (!paperItem || paperItem.visible === false) return false;
    if (extendData && paperItem === BaseEntity.toPaperItem(extendData.path)) return false;
    if (paperItem.data?.isPointEntity) return false;
    const inService = this.service.entities.some(
      (entry) => BaseEntity.toPaperItem(entry) === paperItem
    );
    if (!inService) return false;
    if (this.runtime.layerManager?.isEntityInteractive) {
      return this.runtime.layerManager.isEntityInteractive(paperItem);
    }
    const layerId = String(paperItem.data?.layerId || DEFAULT_LAYER_ID);
    const layer = this.runtime.layerManager?.layers?.get(layerId);
    return !(layer && (layer.locked || layer.visible === false));
  }

  resolve(extendData, rawPoint, mode, { preserveTabCycle = false } = {}) {
    if (!extendData || !rawPoint) {
      this.reset();
      return null;
    }

    const zoom = this.paper?.view?.zoom || 1;
    const hits = this.selectionHandler.selectionMenuHandler.getSortedHits(rawPoint, 12 / zoom);
    let candidateTarget = null;
    let candidateSolutions = [];

    for (const h of hits) {
      if (!this.isBoundarySnapTarget(h?.entity, extendData)) continue;
      const item = BaseEntity.toPaperItem(h.entity);
      if (!item) continue;

      const found = computeExtendEntityIntersections(
        this.paper,
        extendData,
        item,
        rawPoint,
        mode,
        { includeBothEnds: false }
      );
      if (found.length > 0) {
        candidateTarget = item;
        candidateSolutions = found;
        break;
      }
    }

    if (!candidateSolutions.length) {
      this.reset();
      return null;
    }

    const sameTarget = this.targetItem === candidateTarget;
    if (!preserveTabCycle || !sameTarget || this.solutionIndex >= candidateSolutions.length) {
      this.solutionIndex = 0;
    }

    this.targetItem = candidateTarget;
    this.solutions = candidateSolutions;

    const active = candidateSolutions[this.solutionIndex];
    this.activeSnap = active;
    this.runtime?.hud?.renderSnapMarker?.(active.point, 'intersection');
    return active;
  }

  cycle() {
    if (this.solutions.length <= 1) return false;
    this.solutionIndex = (this.solutionIndex + 1) % this.solutions.length;
    return true;
  }
}