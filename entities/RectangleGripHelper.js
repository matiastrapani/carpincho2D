/**
 * entities/RectangleGripHelper.js - Helper Paramétrico para Rectángulos Orientados
 * Calcula grips de esquina/borde/centro y transformaciones en el marco local rotado del rectángulo.
 */

const MIN_RECT_SIZE = 0.001;

export class RectangleGripHelper {
  constructor(pathItem) {
    this.path = pathItem;
    this.initialPoints = null;
    this.initialCenter = null;
    this.initialWidth = 0;
    this.initialHeight = 0;
    this.uDir = null;
    this.vDir = null;
    this.initialTransformState = null;
  }

  _getCorners() {
    const segs = this.path?.segments;
    if (!Array.isArray(segs) || segs.length < 4) return null;
    return [
      segs[0].point.clone(),
      segs[1].point.clone(),
      segs[2].point.clone(),
      segs[3].point.clone()
    ];
  }

  getTransformState() {
    const corners = this._getCorners();
    if (!corners) return null;
    return {
      points: corners.map((pt) => ({ x: pt.x, y: pt.y })),
      closed: true,
      matrix: this.path.matrix ? this.path.matrix.clone() : null
    };
  }

  getGrips() {
    const corners = this._getCorners();
    if (!corners) return { grips: [], outlineSegments: [] };

    const [nw, ne, se, sw] = corners;
    const center = nw.add(se).multiply(0.5);

    const grips = [
      { id: 'nw', point: nw, cursor: 'nwse-resize' },
      { id: 'ne', point: ne, cursor: 'nesw-resize' },
      { id: 'se', point: se, cursor: 'nwse-resize' },
      { id: 'sw', point: sw, cursor: 'nesw-resize' },
      { id: 'center', point: center, cursor: 'move' }
    ];

    return {
      grips,
      outlineSegments: [nw, ne, se, sw]
    };
  }

  startTransform() {
    const corners = this._getCorners();
    if (!corners) return;

    const [nw, ne, se, sw] = corners;
    const PointCtor = nw.constructor;
    const uVec = ne.subtract(nw);
    const vVec = sw.subtract(nw);
    const w = uVec.length;
    const h = vVec.length;

    this.initialPoints = corners;
    this.initialCenter = nw.add(se).multiply(0.5);
    this.initialWidth = w;
    this.initialHeight = h;
    this.uDir = w > 1e-9 ? uVec.divide(w) : new PointCtor(1, 0);
    this.vDir = h > 1e-9 ? vVec.divide(h) : new PointCtor(0, 1);
    this.initialTransformState = this.getTransformState();
  }

  getInitialTransformState() {
    if (!this.initialTransformState) return null;
    return {
      points: this.initialTransformState.points.map((pt) => ({ x: pt.x, y: pt.y })),
      closed: true,
      matrix: this.initialTransformState.matrix ? this.initialTransformState.matrix.clone() : null
    };
  }

  _applyCorners(points) {
    const segs = this.path?.segments;
    if (!Array.isArray(segs) || segs.length < 4 || !Array.isArray(points) || points.length < 4) return;

    for (let i = 0; i < 4; i++) {
      segs[i].point.set(points[i].x, points[i].y);
      segs[i].handleIn = null;
      segs[i].handleOut = null;
    }
    this.path.closed = true;
  }

  onGripDrag(gripId, currentPt, startPt, options = {}) {
    if (!this.initialPoints || !this.path || !currentPt || !startPt) return;

    const isShift = Boolean(options.isShiftPressed);

    if (gripId === 'center') {
      const delta = currentPt.subtract(startPt);
      this._applyCorners(this.initialPoints.map((pt) => pt.add(delta)));
      return;
    }

    if (['nw', 'ne', 'se', 'sw'].includes(gripId)) {
      this._scaleFromCorner(gripId, currentPt, startPt, isShift);
      return;
    }

    if (['n', 's', 'e', 'w'].includes(gripId)) {
      this._stretchFromEdge(gripId, currentPt, isShift);
    }
  }

  _scaleFromCorner(gripId, currentPt, startPt, isShift) {
    const [nw, ne, se, sw] = this.initialPoints;
    let anchorPt;

    if (isShift) {
      anchorPt = this.initialCenter;
    } else if (gripId === 'se') {
      anchorPt = nw;
    } else if (gripId === 'sw') {
      anchorPt = ne;
    } else if (gripId === 'nw') {
      anchorPt = se;
    } else if (gripId === 'ne') {
      anchorPt = sw;
    } else {
      return;
    }

    const initialDist = startPt.getDistance(anchorPt);
    const currentDist = currentPt.getDistance(anchorPt);
    if (initialDist < 1e-6) return;

    const minScale = Math.max(
      MIN_RECT_SIZE / Math.max(1e-6, this.initialWidth),
      MIN_RECT_SIZE / Math.max(1e-6, this.initialHeight)
    );
    const scaleFactor = Math.max(minScale, currentDist / initialDist);

    this._applyCorners(
      this.initialPoints.map((pt) => anchorPt.add(pt.subtract(anchorPt).multiply(scaleFactor)))
    );
  }

  _stretchFromEdge(gripId, currentPt, isShift) {
    const [p0, p1, p2, p3] = this.initialPoints;
    const u = this.uDir;
    const v = this.vDir;

    if (isShift) {
      const c = this.initialCenter;
      let halfW = this.initialWidth * 0.5;
      let halfH = this.initialHeight * 0.5;

      if (gripId === 'e' || gripId === 'w') {
        halfW = Math.max(MIN_RECT_SIZE * 0.5, Math.abs(currentPt.subtract(c).dot(u)));
      } else if (gripId === 's' || gripId === 'n') {
        halfH = Math.max(MIN_RECT_SIZE * 0.5, Math.abs(currentPt.subtract(c).dot(v)));
      } else {
        return;
      }

      const uOff = u.multiply(halfW);
      const vOff = v.multiply(halfH);
      this._applyCorners([
        c.subtract(uOff).subtract(vOff),
        c.add(uOff).subtract(vOff),
        c.add(uOff).add(vOff),
        c.subtract(uOff).add(vOff)
      ]);
      return;
    }

    if (gripId === 'e') {
      const newW = Math.max(MIN_RECT_SIZE, currentPt.subtract(p0).dot(u));
      const offset = u.multiply(newW);
      this._applyCorners([p0, p0.add(offset), p3.add(offset), p3]);
    } else if (gripId === 'w') {
      const newW = Math.max(MIN_RECT_SIZE, p1.subtract(currentPt).dot(u));
      const offset = u.multiply(newW);
      this._applyCorners([p1.subtract(offset), p1, p2, p2.subtract(offset)]);
    } else if (gripId === 's') {
      const newH = Math.max(MIN_RECT_SIZE, currentPt.subtract(p0).dot(v));
      const offset = v.multiply(newH);
      this._applyCorners([p0, p1, p1.add(offset), p0.add(offset)]);
    } else if (gripId === 'n') {
      const newH = Math.max(MIN_RECT_SIZE, p3.subtract(currentPt).dot(v));
      const offset = v.multiply(newH);
      this._applyCorners([p3.subtract(offset), p2.subtract(offset), p2, p3]);
    }
  }

  applyTransformState(state) {
    if (!this.path || !state || !Array.isArray(state.points)) return false;
    this._applyCorners(state.points);
    return true;
  }

  endTransform() {
    this.initialPoints = null;
    this.initialCenter = null;
    this.initialWidth = 0;
    this.initialHeight = 0;
    this.uDir = null;
    this.vDir = null;
    this.initialTransformState = null;
  }

  cancelTransform() {
    if (!this.initialTransformState) return;
    this.applyTransformState(this.initialTransformState);
    this.endTransform();
  }
}
