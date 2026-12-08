/**
 * services/renderers/RotationGuideRenderer.js - Renderizado de guías angulares, HUD y fantasmas de copia para rotación
 */

const MIN_VEC_LENGTH = 1e-4;

export class RotationGuideRenderer {
  constructor({ runtime, getHudLayer, resolvePreviewStyle, syncLineGuide }) {
    if (!runtime) {
      throw new Error('RotationGuideRenderer requiere una instancia válida de cadRuntime.');
    }
    this.runtime = runtime;
    this.getHudLayer = getHudLayer;
    this.resolvePreviewStyle = resolvePreviewStyle;
    this.syncLineGuide = syncLineGuide;

    this.copyPreviewItems = []; // [{ ghost, originSnapshot }]
    this.guideLine1 = null;
    this.guideLine2 = null;
    this.guideArc = null;
  }

  get paper() {
    return this.runtime?.paper || null;
  }

  hasCopyPreviewGhosts() {
    return this.copyPreviewItems.length > 0;
  }

  buildCopyPreviewGhosts(sourceEntries = [], sourceSegmentChains = [], chainCloner = null) {
    this.clearCopyPreviewGhosts();
    if (!chainCloner) return;
    const ghosts = chainCloner.buildPreviewGhosts(
      this.getHudLayer(),
      sourceEntries,
      sourceSegmentChains
    );
    this.copyPreviewItems = ghosts.map((ghost) => ({
      ghost,
      originSnapshot: ghost.clone({ insert: false })
    }));
  }

  updateCopyPreviewGhosts(paperAngle, pivotPoint) {
    this.copyPreviewItems.forEach(({ ghost, originSnapshot }) => {
      if (originSnapshot) {
        if (Array.isArray(originSnapshot.segments) && Array.isArray(ghost.segments)) {
          ghost.segments = originSnapshot.segments.map((s) => s.clone());
          ghost.closed = originSnapshot.closed;
        }
        if (originSnapshot.matrix && ghost.matrix) {
          ghost.matrix = originSnapshot.matrix.clone();
        } else if (originSnapshot.position) {
          ghost.position = originSnapshot.position.clone();
        }
      }
      if (Math.abs(paperAngle) > 1e-6 && pivotPoint) {
        ghost.rotate(paperAngle, pivotPoint);
      }
    });
  }

  clearCopyPreviewGhosts() {
    this.copyPreviewItems.forEach(({ ghost }) => ghost?.remove?.());
    this.copyPreviewItems = [];
  }

  extendRayToMinPx(origin, targetPt, minPx = 50) {
    if (!origin || !targetPt) return targetPt;
    const vec = targetPt.subtract(origin);
    if (vec.length < MIN_VEC_LENGTH) return targetPt;
    const minWorldLen = minPx / (this.paper?.view?.zoom || 1);
    return vec.length >= minWorldLen
      ? targetPt
      : origin.add(vec.normalize().multiply(minWorldLen));
  }

  syncRotationGuides(basePoint, cursorPt, refPt, angleDeg) {
    const hudLayer = this.getHudLayer();
    const baseStyle = this.resolvePreviewStyle({ valid: true });
    const guideColor =
      this.runtime.hud?.resolveSelectionRubberBandColor?.() ||
      baseStyle.color;

    const styleLine = (line, fromPt, toPt) => {
      const synced = this.syncLineGuide(line, fromPt, toPt, { valid: true });
      synced.strokeColor = guideColor;
      return synced;
    };

    if (!refPt) {
      this.guideLine1 = styleLine(this.guideLine1, basePoint, cursorPt);
      if (this.guideLine2) this.guideLine2.visible = false;
      if (this.guideArc) this.guideArc.visible = false;
      this.runtime.hud?.updateFeedbackLabels?.(basePoint, cursorPt, { color: guideColor });
      return;
    }

    const refEndPt = this.extendRayToMinPx(basePoint, refPt, 50);
    const curEndPt = this.extendRayToMinPx(basePoint, cursorPt, 50);

    this.guideLine1 = styleLine(this.guideLine1, basePoint, refEndPt);
    this.guideLine2 = styleLine(this.guideLine2, basePoint, curEndPt);

    const paperInst = this.paper;
    const zoom = paperInst?.view?.zoom || 1;
    const arcRadius = 35 / zoom;
    const refVec = refPt.subtract(basePoint);
    const curVec = cursorPt.subtract(basePoint);

    if (refVec.length < MIN_VEC_LENGTH || curVec.length < MIN_VEC_LENGTH || Math.abs(angleDeg) < 0.05) {
      if (this.guideArc) this.guideArc.visible = false;
    } else {
      const startRad = Math.atan2(refVec.y, refVec.x);
      const sweepRad = (-angleDeg * Math.PI) / 180;
      const midRad = startRad + sweepRad * 0.5;
      const endRad = startRad + sweepRad;

      const pStart = basePoint.add(new paperInst.Point(Math.cos(startRad) * arcRadius, Math.sin(startRad) * arcRadius));
      const pMid = basePoint.add(new paperInst.Point(Math.cos(midRad) * arcRadius, Math.sin(midRad) * arcRadius));
      const pEnd = basePoint.add(new paperInst.Point(Math.cos(endRad) * arcRadius, Math.sin(endRad) * arcRadius));

      if (this.guideArc) {
        this.guideArc.remove();
        this.guideArc = null;
      }

      this.guideArc = new paperInst.Path.Arc({
        from: pStart,
        through: pMid,
        to: pEnd,
        guide: true,
        data: { isAuxiliary: true },
        insert: false
      });
      hudLayer.addChild(this.guideArc);
      this.guideArc.strokeColor = guideColor;
      this.guideArc.strokeWidth = baseStyle.strokeWidth;
      this.guideArc.dashArray = baseStyle.dashArray;
      this.guideArc.opacity = baseStyle.opacity;
    }

    this.renderAngleHudLabel(basePoint, cursorPt, angleDeg, guideColor);
  }

  renderAngleHudLabel(basePoint, anchorPt, angleDeg, guideColor) {
    const hud = this.runtime.hud;
    const paperInst = this.paper;
    if (!hud || !paperInst?.view) return;
    if (!hud.feedbackEl || !hud.feedbackEl.isConnected) {
      hud.setupFeedbackLabels();
    }

    const { primaryCss, secondaryCss } = hud._resolveFeedbackColors(guideColor);
    const cursorVec = anchorPt.subtract(basePoint);
    let absWorldDeg = -cursorVec.angle;
    if (absWorldDeg < 0) absWorldDeg += 360;
    const relText = `${angleDeg.toFixed(1)}°`;
    const absText = `${absWorldDeg.toFixed(1)}°`;

    hud.feedbackTextDistance.style.color = primaryCss;
    hud.feedbackTextDistance.textContent = `Ángulo: ${relText}`;
    hud.feedbackTextAngle.style.color = secondaryCss;
    hud.feedbackTextAngle.textContent = `Abs: ${absText}`;
    hud.feedbackEl.style.display = 'flex';

    const viewPx = paperInst.view.projectToView(anchorPt);
    const viewSize = paperInst.view.viewSize;
    const boxW = hud.feedbackEl.offsetWidth || 74;
    const boxH = hud.feedbackEl.offsetHeight || 28;
    const gapX = 16;

    const leftPx = viewPx.x + gapX + boxW <= viewSize.width - 10
      ? viewPx.x + gapX
      : Math.max(10, viewPx.x - gapX - boxW);
    const topPx = Math.max(8, Math.min(viewSize.height - 8 - boxH, viewPx.y - boxH / 2));
    hud.feedbackEl.style.transform = `translate3d(${Math.round(leftPx)}px, ${Math.round(topPx)}px, 0)`;
  }

  clearRotationGuides() {
    if (this.guideLine1) { this.guideLine1.remove(); this.guideLine1 = null; }
    if (this.guideLine2) { this.guideLine2.remove(); this.guideLine2 = null; }
    if (this.guideArc) { this.guideArc.remove(); this.guideArc = null; }
    this.runtime.hud?.hideFeedbackLabels?.();
  }

  clearAll() {
    this.clearCopyPreviewGhosts();
    this.clearRotationGuides();
  }
}
