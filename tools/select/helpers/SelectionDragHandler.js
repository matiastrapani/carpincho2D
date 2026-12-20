/**
 * tools/select/SelectionDragHandler.js - Arrastre mixto (entidades, nodos y tiradores), pivote, snap y MoveCommand
 */


import { MixedDragSession } from './MixedDragSession.js';
import { SegmentChainCloner } from '../../transform/helpers/SegmentChainCloner.js';
import { CopyEntitiesCommand } from '../../../services/commands/BatchTransformCommands.js';
import { BaseEntity } from '../../../entities/BaseEntity.js';

export class SelectionDragHandler {
  constructor(cadService, cadRuntime) {
    this.service = cadService;
    this.runtime = cadRuntime;
    this.session = new MixedDragSession(cadService, cadRuntime);
    this.chainCloner = new SegmentChainCloner(cadService, cadRuntime, null);
    this.reset();
  }

  setCopyCursor(active) {
    if (this._isCopyCursorActive === Boolean(active)) return;
    this._isCopyCursorActive = Boolean(active);
    const canvas = this.runtime?.canvasElement || (typeof document !== 'undefined' ? document.getElementById('cadCanvas') : null);
    if (!canvas) return;
    if (this._isCopyCursorActive) {
      canvas.className = 'tool-select-add';
    } else if (this.runtime?.syncToolCursor) {
      this.runtime.syncToolCursor();
    }
  }

  _clearCopyPreviewGhosts() {
    if (Array.isArray(this._copyPreviewItems)) {
      this._copyPreviewItems.forEach(({ ghost }) => ghost?.remove?.());
    }
    this._copyPreviewItems = [];
  }

  _buildCopyPreviewGhosts(entities) {
    this._clearCopyPreviewGhosts();
    const hudLayer = this.runtime?.hudLayer || this.runtime?.controlHandlesGroup;
    if (!hudLayer || !entities?.length) return;
    const ghosts = this.chainCloner.buildPreviewGhosts(hudLayer, entities, []);
    this._copyPreviewItems = ghosts.map((ghost) => ({ ghost, originPos: ghost.position.clone() }));
  }

  reset() {
    this._clearCopyPreviewGhosts();
    this.setCopyCursor(false);
    this.session?.reset();
    this.dragAnchorEntity = null;
    this.pivotPoint = null;
    this.isPivotFromPoint = false;
    this.pendingMenu = null;
    this.isCopyMode = false;
    this._copySourceEntities = [];
    this._lastCopyDelta = null;
    this._lastAppliedRectDelta = null;
  }

  isDragging() {
    return Boolean(this.session?.isConfirmed);
  }

  setPendingMenu(menuData) {
    this.pendingMenu = menuData || null;
  }

  clearPendingMenu() {
    this.pendingMenu = null;
  }

  _getPaper() {
    return this.runtime?.paper || (typeof paper !== 'undefined' ? paper : null);
  }

  _getRasterPivotCandidates(paperInst, domainEntity, rasterItem) {
    if (domainEntity && typeof domainEntity.getGrips === 'function') {
      const { outlineSegments } = domainEntity.getGrips();
      if (Array.isArray(outlineSegments) && outlineSegments.length === 4) {
        const [nw, ne, se, sw] = outlineSegments;
        return [
          nw,
          nw.add(ne).multiply(0.5),
          ne,
          ne.add(se).multiply(0.5),
          se,
          se.add(sw).multiply(0.5),
          sw,
          sw.add(nw).multiply(0.5),
          nw.add(se).multiply(0.5)
        ];
      }
    }

    const w = rasterItem.width || 0;
    const h = rasterItem.height || 0;
    if (w > 0 && h > 0 && rasterItem.matrix && paperInst?.Point) {
      const hw = w / 2;
      const hh = h / 2;
      const m = rasterItem.matrix;
      return [
        [-hw, -hh], [0, -hh], [hw, -hh],
        [hw, 0], [hw, hh], [0, hh],
        [-hw, hh], [-hw, 0], [0, 0]
      ].map(([x, y]) => m.transform(new paperInst.Point(x, y)));
    }

    const b = rasterItem.bounds;
    return b
      ? [
          b.topLeft, b.topCenter, b.topRight,
          b.rightCenter, b.bottomRight, b.bottomCenter,
          b.bottomLeft, b.leftCenter, b.center
        ]
      : [];
  }

  prepareDrag(targetItem, point, nativeEvent = null) {
    if (!targetItem || !point) return;

    const paperInst = this._getPaper();
    const domainEntity = targetItem.paperItem ? targetItem : (targetItem.data?.entity || null);
    const rawItem = domainEntity?.paperItem || targetItem;
    this.dragAnchorEntity = targetItem;

    const isPivotFromPoint = this.session.isPointEntity(domainEntity || rawItem);
    let closestVertex = null;
    let minDistance = Infinity;

    const considerCandidate = (candidatePt) => {
      if (!candidatePt || typeof candidatePt.getDistance !== 'function') return;
      const dist = candidatePt.getDistance(point);
      if (dist < minDistance) {
        minDistance = dist;
        closestVertex = candidatePt.clone();
      }
    };

    if (isPivotFromPoint) {
      closestVertex = rawItem.position || rawItem.bounds?.center;
    } else if (domainEntity?.type === 'image' || (paperInst && rawItem instanceof paperInst.Raster)) {
      this._getRasterPivotCandidates(paperInst, domainEntity, rawItem).forEach(considerCandidate);
    } else {
      if (domainEntity && typeof domainEntity.getGrips === 'function') {
        const gripResult = domainEntity.getGrips();
        const grips = Array.isArray(gripResult) ? gripResult : gripResult?.grips;
        if (Array.isArray(grips)) {
          grips.forEach((g) => {
            if (g?.isPivotCandidate !== false) considerCandidate(g?.point);
          });
        }
      }

      if (!closestVertex && Array.isArray(rawItem?.segments)) {
        rawItem.segments.forEach((seg) => considerCandidate(seg?.point));
      }
    }

    this.pivotPoint = closestVertex ? closestVertex.clone() : point.clone();
    this.isPivotFromPoint = isPivotFromPoint;
    this.isCopyMode = Boolean(
      nativeEvent?.ctrlKey || nativeEvent?.metaKey || this.service?.isCtrlOrCmdPressed
    );
    this.session.begin(point, nativeEvent);
  }

  onMouseDrag(event) {
    const startPt = this.session.mouseStartPt;
    if (!this.service.selectedEntities?.length || !startPt || !this.session.entitiesStart) {
      return false;
    }

    const wasConfirmed = this.session.isConfirmed;
    if (!this.session.hasExceededThreshold(event)) {
      return true;
    }

    if (!wasConfirmed && (event.event?.ctrlKey || event.event?.metaKey || this.service?.isCtrlOrCmdPressed)) {
      this.isCopyMode = true;
    }

    this.pendingMenu = null;

    const isShift = event.event ? event.event.shiftKey : false;
    const pivotPoint = this.pivotPoint || startPt;
    const rawTargetPivot = pivotPoint.add(event.point.subtract(startPt));
    const finalTargetPivot = this.session.resolveSnappedPoint(pivotPoint, rawTargetPivot, isShift);

    const globalDelta = finalTargetPivot.subtract(pivotPoint);

    if (this.isCopyMode) {
      this.setCopyCursor(true);
      if (!this._copySourceEntities?.length) {
        this._copySourceEntities = [...this.service.selectedEntities];
        this._buildCopyPreviewGhosts(this._copySourceEntities);
      }
      this._lastCopyDelta = globalDelta.clone();
      this._copyPreviewItems.forEach(({ ghost, originPos }) => {
        ghost.position = originPos.add(globalDelta);
      });
      if (!this.isPivotFromPoint) {
        this.runtime.renderPivotMarker?.(finalTargetPivot);
      }
      this._getPaper()?.view?.update?.();
      return true;
    }

    this.session.applyDelta(globalDelta);

    // Sincronizar metadatos virtuales de rectángulos y policurvas arrastradas como entidad completa
    const stepDelta = globalDelta.subtract(this._lastAppliedRectDelta || globalDelta.subtract(globalDelta));
    for (const rawEnt of this.service.selectedEntities) {
      const domain = rawEnt?.paperItem ? rawEnt : rawEnt?.data?.entity;
      if (domain?.type === 'rectangle' && Array.isArray(domain.paperItem?.data?.corners)) {
        if (stepDelta.length > 0) {
          domain.paperItem.data.corners = domain.paperItem.data.corners.map((c) => ({ x: c.x + stepDelta.x, y: c.y + stepDelta.y }));
        }
      } else if (domain?.type === 'polycurve' && Array.isArray(domain.paperItem?.data?.subCurves)) {
        if (stepDelta.length > 0) {
          domain.paperItem.data.subCurves = domain.paperItem.data.subCurves.map((sub) => {
            if (!sub?.params?.center) return sub;
            return {
              ...sub,
              params: {
                ...sub.params,
                center: { x: sub.params.center.x + stepDelta.x, y: sub.params.center.y + stepDelta.y }
              }
            };
          });
        }
      } else if (domain?.type === 'bspline' && Array.isArray(domain.paperItem?.data?.controlPoints)) {
        if (stepDelta.length > 0) {
          domain.paperItem.data.controlPoints = domain.paperItem.data.controlPoints.map(
            (pt) => ({ x: pt.x + stepDelta.x, y: pt.y + stepDelta.y })
          );
        }
      }
    }
    this._lastAppliedRectDelta = globalDelta.clone();

    this.runtime.selectionRenderer?.renderBezierHandles?.();
    if (!this.isPivotFromPoint) {
      this.runtime.renderPivotMarker?.(finalTargetPivot);
    }

    return true;
  }

  onMouseUp() {
    if (!this.session.entitiesStart || this.session.entitiesStart.length === 0) {
      return { handled: false, pendingMenu: null };
    }

    const pendingMenu = this.pendingMenu;
    if (!this.session.isConfirmed) {
      if (pendingMenu && pendingMenu.hits?.length > 1) {
        return { handled: true, pendingMenu };
      }
      this._clearCopyPreviewGhosts();
      this.isCopyMode = false;
      this._copySourceEntities = [];
      this._lastCopyDelta = null;
      this._lastAppliedRectDelta = null;
      return { handled: true, pendingMenu: null };
    }

    if (this.isCopyMode && this._copySourceEntities?.length > 0 && this._lastCopyDelta) {
      const delta = this._lastCopyDelta;
      const clones = [];
      this._copySourceEntities.forEach((src) => {
        const srcName = src?.name || src?.data?.name || 'Entidad';
        const nextName = this.runtime?.generateCopyEntityName
          ? this.runtime.generateCopyEntityName(srcName)
          : `${srcName} copia`;
        const cloned = this.chainCloner.cloneEntityDetached(src, nextName);
        if (!cloned) return;
        if (cloned instanceof BaseEntity) {
          cloned.moveBy(delta);
        } else if (typeof cloned.translate === 'function') {
          cloned.translate(delta);
        } else if (cloned.position) {
          cloned.position = cloned.position.add(delta);
        }
        clones.push(cloned);
      });

      this._clearCopyPreviewGhosts();
      if (clones.length > 0) {
        const cmd = new CopyEntitiesCommand(this.service, clones, {
          tag: 'COPIAR',
          skipExecuteLog: true
        });
        this.service.executeCommand(cmd);
        this.service.deselectAllEntities?.();
        clones.forEach((c) => this.service.selectEntity?.(c, true));
        this.runtime?.cadUI?.updateUndoRedoUI?.();
      }
      this.isCopyMode = false;
      this._copySourceEntities = [];
      this._lastCopyDelta = null;
      this._lastAppliedRectDelta = null;
      return { handled: true, pendingMenu: null };
    }

    this.session.commitMoveCommand();
    this._lastAppliedRectDelta = null;
    return { handled: true, pendingMenu: null };
  }

  cancelDrag() {
    const cancelled = this.session.cancel();
    this.reset();
    return cancelled;
  }
}