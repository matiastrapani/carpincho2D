/**
 * services/renderers/ScaleGuideRenderer.js - Renderizado de guías radiales, HUD de factor y fantasmas de copia para escala
 */

import { ScaleGeometryHelper } from '../../tools/transform/helpers/ScaleGeometryHelper.js';

export class ScaleGuideRenderer {
  constructor({ runtime, getHudLayer, resolvePreviewStyle, syncLineGuide }) {
    if (!runtime) {
      throw new Error('ScaleGuideRenderer requiere una instancia válida de cadRuntime.');
    }
    this.runtime = runtime;
    this.getHudLayer = getHudLayer;
    this.resolvePreviewStyle = resolvePreviewStyle;
    this.syncLineGuide = syncLineGuide;

    this.copyPreviewItems = [];
    this.guideLineRef = null;
    this.guideLineDest = null;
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
      originSnapshot: ghost.clone({ insert: false }),
      isPoint: ghost?.data?.entity?.type === 'point' || ghost?.data?.isPoint === true
    }));
  }

  updateCopyPreviewGhosts(factor, basePoint) {
    ScaleGeometryHelper.syncPreviewGhosts(this.copyPreviewItems, factor, basePoint, this.paper);
  }

  clearCopyPreviewGhosts() {
    this.copyPreviewItems.forEach(({ ghost }) => ghost?.remove?.());
    this.copyPreviewItems = [];
  }

  syncScaleGuides(basePoint, cursorPt, refPt, factor) {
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
      this.guideLineRef = styleLine(this.guideLineRef, basePoint, cursorPt);
      if (this.guideLineDest) this.guideLineDest.visible = false;
      this.runtime.hud?.updateFeedbackLabels?.(basePoint, cursorPt, { color: guideColor });
      return;
    }

    if (this.guideLineRef) this.guideLineRef.visible = false;
    this.guideLineDest = styleLine(this.guideLineDest, basePoint, cursorPt);
    this.renderScaleHudLabel(basePoint, cursorPt, refPt, factor, guideColor);
  }

  renderScaleHudLabel(basePoint, anchorPt, refPt, factor, guideColor) {
    const hud = this.runtime.hud;
    const paperInst = this.paper;
    if (!hud || !paperInst?.view) return;
    if (!hud.feedbackEl || !hud.feedbackEl.isConnected) {
      hud.setupFeedbackLabels();
    }

    const { primaryCss, secondaryCss } = hud._resolveFeedbackColors(guideColor);
    const refDist = refPt.getDistance(basePoint);
    const destDist = anchorPt.getDistance(basePoint);
    const safeFactor = Number.isFinite(factor) ? factor : 1;

    hud.feedbackTextDistance.style.color = primaryCss;
    hud.feedbackTextDistance.textContent = `Factor: ${safeFactor.toFixed(3)}x`;
    hud.feedbackTextAngle.style.color = secondaryCss;
    hud.feedbackTextAngle.textContent = `${refDist.toFixed(2)} → ${destDist.toFixed(2)}`;
    hud.feedbackEl.style.display = 'flex';

    const viewPx = paperInst.view.projectToView(anchorPt);
    const viewSize = paperInst.view.viewSize;
    const boxW = hud.feedbackEl.offsetWidth || 84;
    const boxH = hud.feedbackEl.offsetHeight || 28;
    const gapX = 16;

    const leftPx = viewPx.x + gapX + boxW <= viewSize.width - 10
      ? viewPx.x + gapX
      : Math.max(10, viewPx.x - gapX - boxW);
    const topPx = Math.max(8, Math.min(viewSize.height - 8 - boxH, viewPx.y - boxH / 2));
    hud.feedbackEl.style.transform = `translate3d(${Math.round(leftPx)}px, ${Math.round(topPx)}px, 0)`;
  }

  clearScaleGuides() {
    if (this.guideLineRef) { this.guideLineRef.remove(); this.guideLineRef = null; }
    if (this.guideLineDest) { this.guideLineDest.remove(); this.guideLineDest = null; }
    this.runtime.hud?.hideFeedbackLabels?.();
  }

  clearAll() {
    this.clearCopyPreviewGhosts();
    this.clearScaleGuides();
  }
}
