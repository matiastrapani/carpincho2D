/**
 * services/commands/TransformCommands.js - Comandos de transformación y edición espacial
 */

export class MoveCommand {
  constructor(cadService, moveData) {
    this.service = cadService;
    this.moveData = moveData;
  }

  _resolvePaperItem(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.paperItem || entityOrItem;
  }

  _resolveDomainEntity(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.data?.entity || (entityOrItem.paperItem ? entityOrItem : null);
  }

  _getPaper() {
    return this.service?.runtime?.paper || null;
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
      this.moveData.items.forEach((item) => {
        const pathItem = this._resolvePaperItem(item.path);
        const seg = pathItem?.segments ? pathItem.segments[item.segmentIndex] : item.segment;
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
      const pathItem = this._resolvePaperItem(path);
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
    } else if (this.moveData.type === 'entities') {
      this.moveData.items.forEach((item) => {
        const paperItem = this._resolvePaperItem(item.entity);
        if (!paperItem) return;
        const domain = this._resolveDomainEntity(paperItem);
        const isParametricCircular = Boolean(
          domain?.type === 'circle' || domain?.type === 'arc' ||
          paperItem.data?.isCircleEntity || paperItem.data?.isArcEntity
        );

        if (item.isPath && !isParametricCircular && item.initialSegments && item.finalSegments) {
          const segments = useFinal ? item.finalSegments : item.initialSegments;
          paperItem.segments.forEach((seg, idx) => {
            if (segments[idx]) {
              seg.point = segments[idx].point.clone();
              seg.handleIn = segments[idx].handleIn.clone();
              seg.handleOut = segments[idx].handleOut.clone();
            }
          });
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

    if (this.service?.selectionRenderer?.renderBezierHandles) {
      this.service.selectionRenderer.renderBezierHandles();
    }
    this._getPaper()?.view?.update?.();
  }

  _applyMixedState(useFinal) {
    (this.moveData.entities || []).forEach((item) => {
      const paperItem = this._resolvePaperItem(item.entity);
      if (!paperItem) return;
      const domain = this._resolveDomainEntity(paperItem);
      const isParametricCircular = Boolean(
        domain?.type === 'circle' || domain?.type === 'arc' ||
        paperItem.data?.isCircleEntity || paperItem.data?.isArcEntity
      );

      if (item.isPath && !isParametricCircular && item.initialSegments && item.finalSegments) {
        const segments = useFinal ? item.finalSegments : item.initialSegments;
        paperItem.segments.forEach((seg, idx) => {
          if (segments[idx]) {
            seg.point = segments[idx].point.clone();
            seg.handleIn = segments[idx].handleIn.clone();
            seg.handleOut = segments[idx].handleOut.clone();
          }
        });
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

    (this.moveData.segments || []).forEach((item) => {
      const pathItem = this._resolvePaperItem(item.path);
      const seg = pathItem?.segments ? pathItem.segments[item.segmentIndex] : item.segment;
      if (!seg) return;

      const pt = useFinal ? item.finalPt : item.initialPt;
      const hIn = useFinal ? item.finalHandleIn : item.initialHandleIn;
      const hOut = useFinal ? item.finalHandleOut : item.initialHandleOut;

      if (pt) seg.point = pt.clone();
      if (hIn) seg.handleIn = hIn.clone();
      if (hOut) seg.handleOut = hOut.clone();
    });

    (this.moveData.handles || []).forEach((item) => {
      const pathItem = this._resolvePaperItem(item.path);
      const seg = pathItem?.segments ? pathItem.segments[item.segmentIndex] : item.segment;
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
    this.service = cadService;
    this.deleteData = deleteData;
  }

  _resolvePaperItem(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.paperItem || entityOrItem;
  }

  _resolveDomainEntity(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.data?.entity || (entityOrItem.paperItem ? entityOrItem : null);
  }

  _getPaper() {
    return this.service?.runtime?.paper || null;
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
        const pathItem = this._resolvePaperItem(item.path);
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
          this.service.removeEntity(pathItem, { dispose: false });
        }
      });
    } else if (this.deleteData.type === 'entities') {
      this.deleteData.entities.forEach((ent) => {
        const paperItem = this._resolvePaperItem(ent);
        if (!paperItem) return;

        const domain = this._resolveDomainEntity(ent) || ent;
        this.service.removeEntity(domain, { dispose: false });
      });
    }

    this.service.deselectAllEditingEntities();
    if (this.service?.selectionRenderer?.renderBezierHandles) {
      this.service.selectionRenderer.renderBezierHandles();
    }
    paperInst?.view?.update?.();
  }

  restoreDelete() {
    if (!this.deleteData) return;

    const paperInst = this._getPaper();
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
        const pathItem = this._resolvePaperItem(item.path);
        if (!pathItem) return;
        this.service.restoreEntity(pathItem);

        if (paperInst) {
          pathItem.segments = item.originalSegmentsState.map((s) => new paperInst.Segment({
            point: s.point.clone(),
            handleIn: s.handleIn.clone(),
            handleOut: s.handleOut.clone()
          }));
        }
      });
    } else if (this.deleteData.type === 'entities') {
      this.deleteData.entities.forEach((ent) => {
        const paperItem = this._resolvePaperItem(ent);
        if (!paperItem) return;
        const domain = this._resolveDomainEntity(ent) || ent;
        this.service.restoreEntity(domain);
      });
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
    this.entity = this._resolveDomainEntity(entity) || entity;
    this.initialState = initialState;
    this.finalState = finalState;
  }

  _resolvePaperItem(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.paperItem || entityOrItem;
  }

  _resolveDomainEntity(entityOrItem) {
    if (!entityOrItem) return null;
    return entityOrItem.data?.entity || (entityOrItem.paperItem ? entityOrItem : null);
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

    const domain = this._resolveDomainEntity(this.entity);
    if (domain && typeof domain.applyTransformState === 'function') {
      domain.applyTransformState(state);
    } else {
      const paperItem = this._resolvePaperItem(this.entity);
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