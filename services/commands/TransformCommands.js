/**
 * services/commands/TransformCommands.js - Comandos de transformación y edición espacial
 */

export class MoveCommand {
  constructor(cadService, moveData) {
    this.cadService = cadService;
    this.moveData = moveData;
  }

  _getPaper() {
    return this.cadService?.utils?.paper || null;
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

  applyState(useFinal) {
    if (!this.moveData) return;

    if (this.moveData.type === 'mixed') {
      this._applyMixedState(useFinal);
    } else if (this.moveData.type === 'segments') {
      this.moveData.items.forEach(item => {
        const seg = item.path && item.path.segments ? item.path.segments[item.segmentIndex] : item.segment;
        if (!seg) return;

        const pt = useFinal ? item.finalPt : item.initialPt;
        const hIn = useFinal ? item.finalHandleIn : item.initialHandleIn;
        const hOut = useFinal ? item.finalHandleOut : item.initialHandleOut;

        if (pt) seg.point = pt.clone();
        if (hIn) seg.handleIn = hIn.clone();
        if (hOut) seg.handleOut = hOut.clone();
      });
    } else if (this.moveData.type === 'handle') {
      const { path, segmentIndex, handleType, initialPt, finalPt } = this.moveData;
      const seg = path && path.segments ? path.segments[segmentIndex] : this.moveData.segment;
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
    } else if (this.moveData.type === 'entities') {
      this.moveData.items.forEach(item => {
        if (!item.entity) return;

        if (item.isPath && item.initialSegments && item.finalSegments) {
          const segments = useFinal ? item.finalSegments : item.initialSegments;
          item.entity.segments.forEach((seg, idx) => {
            if (segments[idx]) {
              seg.point = segments[idx].point.clone();
              seg.handleIn = segments[idx].handleIn.clone();
              seg.handleOut = segments[idx].handleOut.clone();
            }
          });
        } else {
          const pos = useFinal ? item.finalPos : item.initialPos;
          if (pos) item.entity.position = pos.clone();
        }
      });
    }

    if (this.cadService?.selectionRenderEngine?.renderBezierHandles) {
      this.cadService.selectionRenderEngine.renderBezierHandles();
    }
    this._getPaper()?.view?.update?.();
  }

  _applyMixedState(useFinal) {
    (this.moveData.entities || []).forEach((item) => {
      if (!item.entity) return;
      if (item.isPath && item.initialSegments && item.finalSegments) {
        const segments = useFinal ? item.finalSegments : item.initialSegments;
        item.entity.segments.forEach((seg, idx) => {
          if (segments[idx]) {
            seg.point = segments[idx].point.clone();
            seg.handleIn = segments[idx].handleIn.clone();
            seg.handleOut = segments[idx].handleOut.clone();
          }
        });
      } else {
        const pos = useFinal ? item.finalPos : item.initialPos;
        if (pos) item.entity.position = pos.clone();
      }
    });

    (this.moveData.segments || []).forEach((item) => {
      const seg = item.path && item.path.segments ? item.path.segments[item.segmentIndex] : item.segment;
      if (!seg) return;

      const pt = useFinal ? item.finalPt : item.initialPt;
      const hIn = useFinal ? item.finalHandleIn : item.initialHandleIn;
      const hOut = useFinal ? item.finalHandleOut : item.initialHandleOut;

      if (pt) seg.point = pt.clone();
      if (hIn) seg.handleIn = hIn.clone();
      if (hOut) seg.handleOut = hOut.clone();
    });

    (this.moveData.handles || []).forEach((item) => {
      const seg = item.path && item.path.segments ? item.path.segments[item.segmentIndex] : item.segment;
      if (!seg) return;

      const vec = useFinal ? item.finalVector : item.initialVector;
      if (vec && (item.handleType === 'handleIn' || item.handleType === 'handleOut')) {
        seg[item.handleType] = vec.clone();
      }
    });
  }
}

export class DeleteCommand {
  constructor(cadService, deleteData) {
    this.cadService = cadService;
    this.deleteData = deleteData;
  }

  _getPaper() {
    return this.cadService?.utils?.paper || null;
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

    const paperInst = this._getPaper();

    if (this.deleteData.type === 'handle') {
      const { segment, handleType } = this.deleteData;
      if (segment && paperInst) {
        if (handleType === 'handleIn') segment.handleIn = new paperInst.Point(0, 0);
        if (handleType === 'handleOut') segment.handleOut = new paperInst.Point(0, 0);
      }
    } else if (this.deleteData.type === 'segments') {
      this.deleteData.pathsAffected.forEach((item) => {
        item.indicesToDelete.forEach((idx) => {
          if (idx >= 0 && idx < item.path.segments.length) {
            item.path.removeSegment(idx);
          }
        });

        item.path.segments.forEach((seg) => {
          const origMatch = item.originalSegmentsState.find((o) => o.point.getDistance(seg.point) < 0.001);
          if (origMatch && paperInst) {
            if (origMatch.handleIn.isZero()) seg.handleIn = new paperInst.Point(0, 0);
            if (origMatch.handleOut.isZero()) seg.handleOut = new paperInst.Point(0, 0);
          }
        });

        if (item.path.segments.length < 2) {
          const idxInDemo = this.cadService.entities.indexOf(item.path);
          if (idxInDemo !== -1) this.cadService.entities.splice(idxInDemo, 1);
          item.path.remove();
        }
      });
    } else if (this.deleteData.type === 'entities') {
      this.deleteData.entities.forEach((ent) => {
        const idx = this.cadService.entities.indexOf(ent);
        if (idx !== -1) this.cadService.entities.splice(idx, 1);
        ent.remove();
      });
    }

    this.cadService.deselectAllEditingEntities();
    if (this.cadService?.selectionRenderEngine?.renderBezierHandles) {
      this.cadService.selectionRenderEngine.renderBezierHandles();
    }
    paperInst?.view?.update?.();
  }

  restoreDelete() {
    if (!this.deleteData) return;

    const paperInst = this._getPaper();
    const utils = this.cadService.utils;
    const layerManager = utils?.layerManager;
    const drawLayer = utils?.drawLayer || paperInst?.project?.activeLayer;
    const pointsLayer = utils?.pointsLayer;

    if (this.deleteData.type === 'handle') {
      const { segment, handleType, originalVector } = this.deleteData;
      if (segment && originalVector) {
        if (handleType === 'handleIn') segment.handleIn = originalVector.clone();
        if (handleType === 'handleOut') segment.handleOut = originalVector.clone();
      }
    } else if (this.deleteData.type === 'segments') {
      this.deleteData.pathsAffected.forEach((item) => {
        if (layerManager) {
          const targetLayerId = String(item.path.data?.layerId || layerManager.activeLayerId || '0');
          layerManager.assignEntityToLayer(item.path, targetLayerId);
        } else {
          const fallbackLayer = item.path.data?.isPointEntity ? (pointsLayer || drawLayer) : drawLayer;
          if (fallbackLayer && (!item.path.parent || item.path.layer !== fallbackLayer)) {
            fallbackLayer.addChild(item.path);
          }
        }

        if (!this.cadService.entities.includes(item.path)) {
          this.cadService.entities.push(item.path);
        }

        if (paperInst) {
          item.path.segments = item.originalSegmentsState.map((s) => new paperInst.Segment({
            point: s.point.clone(),
            handleIn: s.handleIn.clone(),
            handleOut: s.handleOut.clone()
          }));
        }
      });
    } else if (this.deleteData.type === 'entities') {
      this.deleteData.entities.forEach((ent) => {
        if (layerManager) {
          const targetLayerId = String(ent.data?.layerId || layerManager.activeLayerId || '0');
          layerManager.assignEntityToLayer(ent, targetLayerId);
        } else {
          const fallbackLayer = ent.data?.isPointEntity ? (pointsLayer || drawLayer) : drawLayer;
          if (fallbackLayer && (!ent.parent || ent.layer !== fallbackLayer)) {
            fallbackLayer.addChild(ent);
          }
        }

        if (!this.cadService.entities.includes(ent)) {
          this.cadService.entities.push(ent);
        }
      });
    }

    if (layerManager) {
      layerManager.syncZOrder();
    }

    const renderEngine = this.cadService.selectionRenderEngine || utils?.selectionRenderEngine;
    if (renderEngine) {
      renderEngine.updateEntitiesStroke();
      renderEngine.renderBezierHandles();
    }
    paperInst?.view?.update?.();
  }
}

export class TransformEntityCommand {
  constructor(cadService, entity, initialState, finalState) {
    this.cadService = cadService;
    this.entity = entity;
    this.initialState = initialState;
    this.finalState = finalState;
  }

  getDescription() {
    const data = this.moveData || {};
    const items = Array.isArray(data)
      ? data
      : (data.entities || (data.entity ? [data.entity] : []));
    const names = items.map((it) => it?.entity?.name || it?.name).filter(Boolean);
    const segs = data.segments || [];
    const handles = data.handles || [];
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
    } else if (meta?.kind === 'segment' && segs.length === 2) {
      const ctx = this._formatEntityContext([meta]);
      const idx = typeof meta.segmentIndex === 'number' ? ` ${meta.segmentIndex + 1}` : '';
      target = `tramo${idx}${ctx}`.trim();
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
    this.applyState(this.finalState);
  }

  undo() {
    this.applyState(this.initialState);
  }

  applyState(state) {
    if (!this.entity || !state) return;

    const controller = this.entity.data?.controller;
    if (controller && typeof controller.applyTransformState === 'function') {
      controller.applyTransformState(state);
    } else if (state.matrix && this.entity.matrix) {
      this.entity.matrix = state.matrix.clone();
    } else {
      if (state.position) {
        this.entity.position = state.position.clone();
      }
      if (this.entity.bounds) {
        if (state.boundsWidth !== undefined) this.entity.bounds.width = state.boundsWidth;
        if (state.boundsHeight !== undefined) this.entity.bounds.height = state.boundsHeight;
        if (state.position) this.entity.position = state.position.clone();
      }
    }

    const utils = this.cadService?.utils || null;
    const renderEngine = this.cadService?.selectionRenderEngine || utils?.selectionRenderEngine;
    if (renderEngine) {
      renderEngine.updateEntitiesStroke();
      renderEngine.renderBezierHandles();
    }

    const paperInst = utils?.paper || null;
    paperInst?.view?.update?.();
  }
}