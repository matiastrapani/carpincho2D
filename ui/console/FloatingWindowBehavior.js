/**
 * ui/console/FloatingWindowBehavior.js - Arrastre por cabecera y redimensionamiento 8-direcciones
 */
export class FloatingWindowBehavior {
  constructor({ windowEl, headerEl, ignoreTargetFn = null, minW = 340, minH = 200 } = {}) {
    this.windowEl = windowEl;
    this.headerEl = headerEl;
    this.ignoreTargetFn = ignoreTargetFn;
    this.minW = minW;
    this.minH = minH;

    this._cleanups = [];
    this._onHeaderPointerDown = this._handleHeaderPointerDown.bind(this);
    this._resizerListeners = [];

    this._bindDrag();
    this._bindResizers();
  }

  _bindDrag() {
    if (!this.headerEl || !this.windowEl) return;
    this.headerEl.addEventListener('pointerdown', this._onHeaderPointerDown);
  }

  _handleHeaderPointerDown(e) {
    if (this.ignoreTargetFn?.(e.target)) return;
    if (e.button !== 0) return;

    e.preventDefault();
    try {
      this.headerEl.setPointerCapture(e.pointerId);
    } catch (_) {}

    const startX = e.clientX;
    const startY = e.clientY;
    const initialLeft = this.windowEl.offsetLeft;
    const initialTop = this.windowEl.offsetTop;

    const onPointerMove = (moveEvt) => {
      const viewportW = document.documentElement.clientWidth;
      const viewportH = document.documentElement.clientHeight;

      const isInside = (
        moveEvt.clientX >= 0 &&
        moveEvt.clientX <= viewportW &&
        moveEvt.clientY >= 0 &&
        moveEvt.clientY <= viewportH
      );

      if (isInside) {
        this.windowEl.style.left = `${initialLeft + (moveEvt.clientX - startX)}px`;
        this.windowEl.style.top = `${initialTop + (moveEvt.clientY - startY)}px`;
      }
    };

    const stopDrag = (upEvt) => {
      try {
        this.headerEl.releasePointerCapture(upEvt.pointerId);
      } catch (_) {}
      this.headerEl.removeEventListener('pointermove', onPointerMove);
      this.headerEl.removeEventListener('pointerup', stopDrag);
      this.headerEl.removeEventListener('pointercancel', stopDrag);
      this._removeActiveCleanup(cleanupActive);
    };

    const cleanupActive = () => {
      this.headerEl.removeEventListener('pointermove', onPointerMove);
      this.headerEl.removeEventListener('pointerup', stopDrag);
      this.headerEl.removeEventListener('pointercancel', stopDrag);
    };

    this._cleanups.push(cleanupActive);
    this.headerEl.addEventListener('pointermove', onPointerMove);
    this.headerEl.addEventListener('pointerup', stopDrag);
    this.headerEl.addEventListener('pointercancel', stopDrag);
  }

  _bindResizers() {
    if (!this.windowEl) return;
    const handles = this.windowEl.querySelectorAll('.resize-handle');

    handles.forEach((handle) => {
      const onPointerDown = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();

        try {
          handle.setPointerCapture(e.pointerId);
        } catch (_) {}

        const startX = e.clientX;
        const startY = e.clientY;
        const startW = this.windowEl.offsetWidth;
        const startH = this.windowEl.offsetHeight;
        const startL = this.windowEl.offsetLeft;
        const startT = this.windowEl.offsetTop;

        const isN = handle.classList.contains('handle-n') || handle.classList.contains('handle-nw') || handle.classList.contains('handle-ne');
        const isS = handle.classList.contains('handle-s') || handle.classList.contains('handle-sw') || handle.classList.contains('handle-se');
        const isW = handle.classList.contains('handle-w') || handle.classList.contains('handle-nw') || handle.classList.contains('handle-sw');
        const isE = handle.classList.contains('handle-e') || handle.classList.contains('handle-ne') || handle.classList.contains('handle-se');

        const onPointerMove = (moveEvt) => {
          const deltaX = moveEvt.clientX - startX;
          const deltaY = moveEvt.clientY - startY;

          let newW = startW, newH = startH, newL = startL, newT = startT;

          if (isE) newW = Math.max(this.minW, startW + deltaX);
          if (isS) newH = Math.max(this.minH, startH + deltaY);

          if (isW) {
            newW = Math.max(this.minW, startW - deltaX);
            newL = startL + (startW - newW);
          }
          if (isN) {
            newH = Math.max(this.minH, startH - deltaY);
            newT = startT + (startH - newH);
          }

          this.windowEl.style.width = `${newW}px`;
          this.windowEl.style.height = `${newH}px`;
          this.windowEl.style.left = `${newL}px`;
          this.windowEl.style.top = `${newT}px`;
        };

        const stopResize = (upEvt) => {
          try {
            handle.releasePointerCapture(upEvt.pointerId);
          } catch (_) {}
          handle.removeEventListener('pointermove', onPointerMove);
          handle.removeEventListener('pointerup', stopResize);
          handle.removeEventListener('pointercancel', stopResize);
          this._removeActiveCleanup(cleanupActive);
        };

        const cleanupActive = () => {
          handle.removeEventListener('pointermove', onPointerMove);
          handle.removeEventListener('pointerup', stopResize);
          handle.removeEventListener('pointercancel', stopResize);
        };

        this._cleanups.push(cleanupActive);
        handle.addEventListener('pointermove', onPointerMove);
        handle.addEventListener('pointerup', stopResize);
        handle.addEventListener('pointercancel', stopResize);
      };

      handle.addEventListener('pointerdown', onPointerDown);
      this._resizerListeners.push({ handle, onPointerDown });
    });
  }

  _removeActiveCleanup(fn) {
    const idx = this._cleanups.indexOf(fn);
    if (idx !== -1) this._cleanups.splice(idx, 1);
  }

  destroy() {
    this._cleanups.splice(0).forEach((fn) => fn());
    this.headerEl?.removeEventListener('pointerdown', this._onHeaderPointerDown);
    this._resizerListeners.forEach(({ handle, onPointerDown }) => {
      handle.removeEventListener('pointerdown', onPointerDown);
    });
    this._resizerListeners = [];
  }
}
