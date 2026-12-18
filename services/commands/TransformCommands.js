/**
 * services/commands/TransformCommands.js - Comandos de transformación y edición espacial
 */

import { BaseEntity } from '../../entities/BaseEntity.js';
import { SplineEntity } from '../../entities/SplineEntity.js';

function getPaperFromService(service) {
  return service?.runtime?.paper || null;
}

export class MoveCommand {
  constructor(cadService, moveData) {
    this.service = cadService;
    this.moveData = moveData;
  }

  _formatEntityContext(items) {
    const uniqueNames = Array.from(
      new Set((items || []).map((it) => it?.path?.name || it?.segment?.path?.name).filter(Boolean))
    );
    if (uniqueNames.length === 1) return ` de ${uniqueNames[0]}`;
    if (uniqueNames.length > 1) return ` en ${uniqueNames.length} entidades`;
    return '';
  }

  getDescription() {
    const data = this.moveData || {};
    const items = Array.isArray(data)
      ? data
      : (data.entities || (data.entity ? [data.entity] : []));
    const names = items.map((it) => it?.entity?.name || it?.name).filter(Boolean);
    const segs = data.segments || [];
    const handles = data.handles || [];
    const parametricGrips = data.parametricGrips || [];
    const meta = data.dragMeta || null;
    let target;

    if (names.length === 1) {
      target = names[0];
    } else if (names.length > 1) {
      target = `${names.length} entidades`;
    } else if (meta?.kind === 'arm' && segs.length === 1) {
      const ctx = this._formatEntityContext([meta]);
      const side = meta.handleType === 'handleIn' ? 'de entrada' : (meta.handleType === 'handleOut' ? 'de salida' : '');
      const idx = typeof meta.segmentIndex === 'number' ? ` (nodo ${meta.segmentIndex + 1})` : '';
      target = `brazo ${side}${idx}${ctx}`.replace(/\s+/g, ' ').trim();
    } else if (segs.length > 0) {
      const ctx = this._formatEntityContext(segs);
      if (segs.length === 1) {
        const idx = typeof segs[0].segmentIndex === 'number' ? segs[0].segmentIndex + 1 : null;
        target = idx ? `nodo ${idx}${ctx}` : `1 nodo${ctx}`;
      } else {
        target = `${segs.length} nodos${ctx}`;
      }
    } else if (handles.length > 0) {
      const ctx = this._formatEntityContext(handles);
      if (handles.length === 1) {
        const h = handles[0];
        const side = h.handleType === 'handleIn' ? 'de entrada' : (h.handleType === 'handleOut' ? 'de salida' : '');
        const idx = typeof h.segmentIndex === 'number' ? ` (nodo ${h.segmentIndex + 1})` : '';
        target = `tirador ${side}${idx}${ctx}`.replace(/\s+/g, ' ').trim();
      } else {
        target = `${handles.length} tiradores${ctx}`;
      }
    } else if (parametricGrips.length > 0) {
      if (parametricGrips.length === 1) {
        const gName = parametricGrips[0]?.entity?.name;
        target = gName ? `tirador de ${gName}` : '1 tirador';
      } else {
        target = `${parametricGrips.length} entidades paramétricas`;
      }
    } else {
      target = '1 entidad';
    }

    return {
      tag: 'MOVER',
      label: target,
      historyLabel: `Desplazamiento ${target}`,
      skipExecuteLog: Boolean(data.skipExecuteLog || data.skipTargetLog)
    };
  }

  execute() {
    this.applyState(true);
  }

  undo() {
    this.applyState(false);
  }

  _applyEntityMoveItems(items, useFinal) {
    (items || []).forEach((item) => {
      const paperItem = BaseEntity.toPaperItem(item.entity);
      if (!paperItem) return;
      const domain = BaseEntity.fromItem(paperItem);
      const transformState = useFinal ? item.finalTransformState : item.initialTransformState;
      if (domain && transformState && typeof domain.applyTransformState === 'function') {
        domain.applyTransformState(transformState);
        return;
      }

      const isParametricCircular = Boolean(domain?.usesCenterTransform?.());

      if (item.isPath && !isParametricCircular && item.initialSegments && item.finalSegments) {
        const segments = useFinal ? item.finalSegments : item.initialSegments;
        paperItem.segments.forEach((seg, idx) => {
          if (segments[idx]) {
            seg.point = segments[idx].point.clone();
            seg.handleIn = segments[idx].handleIn.clone();
            seg.handleOut = segments[idx].handleOut.clone();
          }
        });
        if (domain?.type === 'rectangle' && Array.isArray(domain.paperItem?.data?.corners)) {
          const p0Init = item.initialPos || item.initialSegments[0]?.point;
          const p0Final = item.finalPos || item.finalSegments[0]?.point;
          if (p0Init && p0Final) {
            const delta = useFinal ? p0Final.subtract(p0Init) : p0Init.subtract(p0Final);
            const Ctor = p0Init.constructor;
            domain.paperItem.data.corners = domain.paperItem.data.corners.map((c) => new Ctor(c.x + delta.x, c.y + delta.y));
            domain._rebuildGeometry?.();
          }
        } else if (domain?.type === 'polycurve' && Array.isArray(domain.paperItem?.data?.subCurves)) {
          const p0Init = item.initialPos || item.initialSegments[0]?.point;
          const p0Final = item.finalPos || item.finalSegments[0]?.point;
          if (p0Init && p0Final) {
            const delta = useFinal ? p0Final.subtract(p0Init) : p0Init.subtract(p0Final);
            if (Math.abs(delta.x) > 1e-9 || Math.abs(delta.y) > 1e-9) {
              domain.paperItem.data.subCurves = domain.paperItem.data.subCurves.map((sub) => {
                if (!sub?.params?.center) return sub;
                return {
                  ...sub,
                  params: {
                    ...sub.params,
                    center: { x: sub.params.center.x + delta.x, y: sub.params.center.y + delta.y }
                  }
                };
              });
            }
          }
        } else if (domain?.type === 'bspline' && Array.isArray(domain.paperItem?.data?.controlPoints)) {
          const p0Init = item.initialPos || item.initialSegments[0]?.point;
          const p0Final = item.finalPos || item.finalSegments[0]?.point;
          if (p0Init && p0Final) {
            const delta = useFinal ? p0Final.subtract(p0Init) : p0Init.subtract(p0Final);
            if (Math.abs(delta.x) > 1e-9 || Math.abs(delta.y) > 1e-9) {
              domain.paperItem.data.controlPoints = domain.paperItem.data.controlPoints.map(
                (pt) => ({ x: pt.x + delta.x, y: pt.y + delta.y })
              );
            }
          }
        }
      } else {
        const pos = useFinal ? item.finalPos : item.initialPos;
        if (pos) {
          if (domain) {
            domain.position = pos;
          } else {
            paperItem.position = pos.clone();
          }
        }
      }
    });
  }

  _applySegmentMoveItems(items, useFinal) {
    (items || []).forEach((item) => {
      const pathItem = BaseEntity.toPaperItem(item.path);
      const seg = pathItem?.segments ? pathItem.segments[item.segmentIndex] : item.segment;
      if (!seg) return;

      const pt = useFinal ? item.finalPt : item.initialPt;
      const hIn = useFinal ? item.finalHandleIn : item.initialHandleIn;
      const hOut = useFinal ? item.finalHandleOut : item.initialHandleOut;

      if (pt) seg.point = pt.clone();
      if (hIn) seg.handleIn = hIn.clone();
      if (hOut) seg.handleOut = hOut.clone();
    });
  }

  applyState(useFinal) {
    if (!this.moveData) return;

    if (this.moveData.type === 'mixed') {
      this._applyMixedState(useFinal);
    } else if (this.moveData.type === 'segments') {
      this._applySegmentMoveItems(this.moveData.items, useFinal);
      this._resmoothPaths((this.moveData.items || []).map((it) => it?.path || it?.segment?.path));
    } else if (this.moveData.type === 'handle') {
      const { path, segmentIndex, handleType, initialPt, finalPt } = this.moveData;
      const pathItem = BaseEntity.toPaperItem(path);
      const seg = pathItem?.segments ? pathItem.segments[segmentIndex] : this.moveData.segment;
      if (!seg) return;

      const targetPt = useFinal ? finalPt : initialPt;
      if (!targetPt) return;

      if (handleType === 'anchor') {
        seg.point = targetPt.clone();
      } else if (handleType === 'handleIn') {
        seg.handleIn = targetPt.subtract(seg.point);
      } else if (handleType === 'handleOut') {
        seg.handleOut = targetPt.subtract(seg.point);
      }
      this._resmoothPaths([pathItem]);
    } else if (this.moveData.type === 'entities') {
      this._applyEntityMoveItems(this.moveData.items, useFinal);
    }

    if (this.service?.selectionRenderer?.updateEntitiesStroke) {
      this.service.selectionRenderer.updateEntitiesStroke();
    }
    if (this.service?.selectionRenderer?.renderBezierHandles) {
      this.service.selectionRenderer.renderBezierHandles();
    }
    getPaperFromService(this.service)?.view?.update?.();
  }

  _resmoothPaths(rawPaths) {
    const seen = new Set();
    (rawPaths || []).forEach((rawPath) => {
      const pathItem = BaseEntity.toPaperItem(rawPath);
      if (!pathItem || seen.has(pathItem)) return;
      const domain = BaseEntity.fromItem(pathItem) || pathItem.data?.entity || null;
      if (pathItem.data?.isSpline || domain?.type === 'spline') {
        seen.add(pathItem);
        if (typeof domain?.resmooth === 'function') {
          domain.resmooth();
        } else if (typeof pathItem.smooth === 'function') {
          pathItem.segments?.forEach((seg) => {
            seg.handleIn?.set?.(0, 0);
            seg.handleOut?.set?.(0, 0);
          });
          pathItem.smooth({ type: pathItem.data?.smoothType || SplineEntity.DEFAULT_SMOOTH_TYPE });
        }
      }
    });
  }

  _applyMixedState(useFinal) {
    this._applyEntityMoveItems(this.moveData.entities, useFinal);
    this._applySegmentMoveItems(this.moveData.segments, useFinal);
    this._resmoothPaths([
      ...(this.moveData.segments || []).map((it) => it?.path || it?.segment?.path),
      ...(this.moveData.handles || []).map((it) => it?.path || it?.segment?.path)
    ]);

    (this.moveData.handles || []).forEach((item) => {
      const pathItem = BaseEntity.toPaperItem(item.path);
      const seg = pathItem?.segments ? pathItem.segments[item.segmentIndex] : item.segment;
      if (!seg) return;

      const vec = useFinal ? item.finalVector : item.initialVector;
      if (vec && (item.handleType === 'handleIn' || item.handleType === 'handleOut')) {
        seg[item.handleType] = vec.clone();
      }
    });

    (this.moveData.parametricGrips || []).forEach((item) => {
      const domain = BaseEntity.fromItem(item.entity) || item.entity;
      if (!domain) return;
      const state = useFinal ? item.finalState : item.initialState;
      if (state && typeof domain.applyTransformState === 'function') {
        domain.applyTransformState(state);
      }
    });
  }
}

export class DeleteCommand {
  constructor(cadService, deleteData) {
    this.service = cadService;
    this.deleteData = deleteData;
  }

  getDescription() {
    return { tag: 'ELIMINAR', label: 'Elementos eliminados' };
  }

  execute() {
    this.applyDelete();
  }

  undo() {
    this.restoreDelete();
  }

  applyDelete() {
    if (!this.deleteData) return;

    const paperInst = getPaperFromService(this.service);
    const sm = this.service?.selectionManager;
    if (!this.deleteData._previousEditingEntities && Array.isArray(this.service?.editingEntities)) {
      this.deleteData._previousEditingEntities = [...this.service.editingEntities];
    }
    const removedPaperItems = new Set();

    if (this.deleteData.type === 'handle') {
      const { segment, handleType } = this.deleteData;
      if (segment && paperInst) {
        if (handleType === 'handleIn') segment.handleIn = new paperInst.Point(0, 0);
        if (handleType === 'handleOut') segment.handleOut = new paperInst.Point(0, 0);
      }
    } else if (this.deleteData.type === 'segments') {
      this.deleteData.pathsAffected.forEach((item) => {
        const pathItem = BaseEntity.toPaperItem(item.path);
        if (!pathItem) return;

        item.indicesToDelete.forEach((idx) => {
          if (idx >= 0 && idx < pathItem.segments.length) {
            pathItem.removeSegment(idx);
          }
        });

        pathItem.segments.forEach((seg) => {
          const origMatch = item.originalSegmentsState.find((o) => o.point.getDistance(seg.point) < 0.001);
          if (origMatch && paperInst) {
            if (origMatch.handleIn.isZero()) seg.handleIn = new paperInst.Point(0, 0);
            if (origMatch.handleOut.isZero()) seg.handleOut = new paperInst.Point(0, 0);
          }
        });

        if (pathItem.segments.length < 2) {
          removedPaperItems.add(pathItem);
          this.service.removeEntity(pathItem, { dispose: false });
        } else {
          const domain = BaseEntity.fromItem(pathItem) || pathItem.data?.entity || null;
          if (pathItem.data?.isSpline || domain?.type === 'spline') {
            if (typeof domain?.resmooth === 'function') {
              domain.resmooth();
            } else if (typeof pathItem.smooth === 'function') {
              pathItem.segments?.forEach((seg) => {
                seg.handleIn?.set?.(0, 0);
                seg.handleOut?.set?.(0, 0);
              });
              pathItem.smooth({ type: pathItem.data?.smoothType || SplineEntity.DEFAULT_SMOOTH_TYPE });
            }
          }
        }
      });
    } else if (this.deleteData.type === 'entities') {
      this.deleteData.entities.forEach((ent) => {
        const paperItem = BaseEntity.toPaperItem(ent);
        if (!paperItem) return;

        removedPaperItems.add(paperItem);
        const domain = BaseEntity.fromItem(ent) || ent;
        this.service.removeEntity(domain, { dispose: false });
      });
    }

    if (removedPaperItems.size > 0 && sm && typeof sm.purgeEntitiesSelection === 'function') {
      sm.purgeEntitiesSelection(Array.from(removedPaperItems));
    }

    if (Array.isArray(this.service?.editingEntities) && this.service.editingEntities.length > 0) {
      this.service.deselectAllEntities();
      this.service.deselectAllSegments();
      this.service.deselectAllHandles();
      sm?.deselectAllParametricGrips?.();
      sm?._refreshRender?.({ stroke: true, handles: true, updateView: true });
    } else {
      this.service.deselectAllEditingEntities();
    }

    if (this.service?.selectionRenderer?.renderBezierHandles) {
      this.service.selectionRenderer.renderBezierHandles();
    }
    paperInst?.view?.update?.();
  }

  restoreDelete() {
    if (!this.deleteData) return;

    const paperInst = getPaperFromService(this.service);
    const runtime = this.service.runtime;
    const layerManager = runtime?.layerManager;
    const drawLayer = runtime?.drawLayer || paperInst?.project?.activeLayer;

    if (this.deleteData.type === 'handle') {
      const { segment, handleType, originalVector } = this.deleteData;
      if (segment && originalVector) {
        if (handleType === 'handleIn') segment.handleIn = originalVector.clone();
        if (handleType === 'handleOut') segment.handleOut = originalVector.clone();
      }
    } else if (this.deleteData.type === 'segments') {
      this.deleteData.pathsAffected.forEach((item) => {
        const pathItem = BaseEntity.toPaperItem(item.path);
        if (!pathItem) return;
        this.service.restoreEntity(pathItem);

        if (paperInst) {
          pathItem.segments = item.originalSegmentsState.map((s) => new paperInst.Segment({
            point: s.point.clone(),
            handleIn: s.handleIn.clone(),
            handleOut: s.handleOut.clone()
          }));
        }

        const domain = BaseEntity.fromItem(pathItem) || pathItem.data?.entity || null;
        if (pathItem.data?.isSpline || domain?.type === 'spline') {
          if (typeof domain?.resmooth === 'function') {
            domain.resmooth();
          } else if (typeof pathItem.smooth === 'function') {
            pathItem.segments?.forEach((seg) => {
              seg.handleIn?.set?.(0, 0);
              seg.handleOut?.set?.(0, 0);
            });
            pathItem.smooth({ type: pathItem.data?.smoothType || SplineEntity.DEFAULT_SMOOTH_TYPE });
          }
        }
      });
    } else if (this.deleteData.type === 'entities') {
      this.deleteData.entities.forEach((ent) => {
        const paperItem = BaseEntity.toPaperItem(ent);
        if (!paperItem) return;
        const domain = BaseEntity.fromItem(ent) || ent;
        this.service.restoreEntity(domain);
      });
    }

    if (Array.isArray(this.deleteData._previousEditingEntities) && this.deleteData._previousEditingEntities.length > 0) {
      const validRestored = this.deleteData._previousEditingEntities.filter((ent) => {
        const pItem = BaseEntity.toPaperItem(ent);
        return Boolean(pItem && pItem.parent);
      });
      if (validRestored.length > 0) {
        this.service.editingEntities = validRestored;
        if (this.service?.selectionManager?._notify) {
          this.service.selectionManager._notify();
        }
      }
    }

    if (layerManager) {
      layerManager.syncZOrder();
    }

    const renderEngine = this.service.selectionRenderer || runtime?.selectionRenderer;
    if (renderEngine) {
      renderEngine.updateEntitiesStroke();
      renderEngine.renderBezierHandles();
    }
    paperInst?.view?.update?.();
  }
}

export class TransformEntityCommand {
  constructor(cadService, entity, initialState, finalState) {
    this.service = cadService;
    this.entity = BaseEntity.fromItem(entity) || entity;
    this.initialState = initialState;
    this.finalState = finalState;
  }

  getDescription() {
    const target = this.entity?.name || 'Entidad';
    return {
      tag: 'TRANSFORMAR',
      label: target,
      historyLabel: `Transformación ${target}`
    };
  }

  execute() {
    this.applyState(this.finalState);
  }

  undo() {
    this.applyState(this.initialState);
  }

  applyState(state) {
    if (!this.entity || !state) return;

    const domain = BaseEntity.fromItem(this.entity);
    if (domain && typeof domain.applyTransformState === 'function') {
      domain.applyTransformState(state);
    } else {
      const paperItem = BaseEntity.toPaperItem(this.entity);
      const controller = paperItem?.data?.controller;
      if (controller && typeof controller.applyTransformState === 'function') {
        controller.applyTransformState(state);
      } else if (state.matrix && paperItem?.matrix) {
        paperItem.matrix = state.matrix.clone();
      } else if (paperItem) {
        if (state.position) {
          paperItem.position = state.position.clone();
        }
        if (paperItem.bounds) {
          if (state.boundsWidth !== undefined) paperItem.bounds.width = state.boundsWidth;
          if (state.boundsHeight !== undefined) paperItem.bounds.height = state.boundsHeight;
          if (state.position) paperItem.position = state.position.clone();
        }
      }
    }

    const runtime = this.service?.runtime || null;
    const renderEngine = this.service?.selectionRenderer || runtime?.selectionRenderer;
    if (renderEngine) {
      renderEngine.updateEntitiesStroke();
      renderEngine.renderBezierHandles();
    }

    const paperInst = runtime?.paper || null;
    paperInst?.view?.update?.();
  }
}