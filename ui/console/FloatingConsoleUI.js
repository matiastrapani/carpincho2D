/**
 * ui/console/FloatingConsoleUI.js - Modal Emergente de Consola Flotante [F2]
 * Estilo minimalista sincronizado con la barra de herramientas (#1e1e24) y sombra sutil.
 */
import { FloatingWindowBehavior } from './FloatingWindowBehavior.js';

export class FloatingConsoleUI {
  constructor({ canvasEl = null, onBringToFront = null } = {}) {
    this.isOpen = false;
    this.canvasEl = canvasEl;
    this.onBringToFront = onBringToFront;
    this._focusTimerId = null;

    this._onWindowResize = this._handleWindowResize.bind(this);
    this._onDocumentClick = this._handleDocumentClick.bind(this);
    this._onCloseClick = this._handleCloseClick.bind(this);
    this._onWrapperClick = this._handleWrapperClick.bind(this);

    this.render();
    this.initDOM();
    this.initEvents();
    this.initDraggable();
    this.initResizers();
  }

  render() {
    const existing = document.getElementById('cmdConsoleModal');
    if (existing) existing.remove();

    const modalHTML = `
      <!-- Contenedor del Modal Flotante -->
      <div id="cmdConsoleModal" class="hidden fixed inset-0 pointer-events-none">
        <div id="cmdConsoleWindow" 
             class="cad-panel w-[800px] h-[480px] min-w-[340px] min-h-[220px] max-w-[95vw] max-h-[90vh] rounded-lg flex flex-col pointer-events-auto border border-[#2a2a32] overflow-hidden absolute"
             style="background-color: #1e1e24 !important; box-shadow: 5px 5px 15px 0 rgba(0, 0, 0, 0.70) !important;">
          
          <!-- Tiradores de Redimensionamiento Perimetral (8 Direcciones) -->
          <div class="resize-handle handle-n absolute -top-1 left-3 right-3 h-2 cursor-n-resize z-20"></div>
          <div class="resize-handle handle-s absolute -bottom-1 left-3 right-3 h-2 cursor-s-resize z-20"></div>
          <div class="resize-handle handle-w absolute -left-1 top-3 bottom-3 w-2 cursor-w-resize z-20"></div>
          <div class="resize-handle handle-e absolute -right-1 top-3 bottom-3 w-2 cursor-e-resize z-20"></div>
          <div class="resize-handle handle-nw absolute -top-1 -left-1 w-4 h-4 cursor-nw-resize z-30"></div>
          <div class="resize-handle handle-ne absolute -top-1 -right-1 w-4 h-4 cursor-ne-resize z-30"></div>
          <div class="resize-handle handle-sw absolute -bottom-1 -left-1 w-4 h-4 cursor-sw-resize z-30"></div>
          <div class="resize-handle handle-se absolute -bottom-1 -right-1 w-4 h-4 cursor-se-resize z-30"></div>

          <!-- Header del Modal -->
          <div id="cmdConsoleHeader" class="bg-[#1e1e24] px-3.5 py-2 flex items-center justify-between cursor-grab active:cursor-grabbing border-b border-[#2a2a32] shrink-0 select-none touch-none">
            <span class="text-xs font-semibold text-zinc-200 tracking-wide uppercase pointer-events-none">Registro de comandos</span>
            <button id="btnCloseConsoleModal" class="text-zinc-400 hover:text-white text-xs w-6 h-6 flex items-center justify-center rounded hover:bg-[#2a2a32] transition-colors pointer-events-auto">
              <span class="iconify text-xs shrink-0" data-icon="lucide:x"></span> 
            </button>
          </div>

          <!-- Log de Entradas y Salidas -->
          <div id="cmdConsoleLog" class="cad-console-log bg-[#1e1e24] select-text cursor-text"></div>          
          
          <!-- Renglón 2: Contenedor Unificado (Prompt + Input Flotante) -->
          <div id="floatingConsoleInputRow" class="p-2 border-t border-[#2a2a32] bg-[#1e1e24] shrink-0 flex items-center gap-1.5">
            <div id="floatingCommandInputWrapper" class="flex items-center flex-1 min-w-[120px] h-7 px-2 rounded cursor-text overflow-hidden" style="background-color: var(--cad-bg-input);">
              <span id="floatingCommandPrompt" class="text-xs font-normal text-zinc-400 whitespace-nowrap shrink-0 pr-1.5 select-none">Comando:</span>
              <input id="cmdInputFloating" type="text" autocomplete="off" class="command-input flex-1 min-w-[40px] py-1 text-xs h-full outline-none focus:outline-none" />
            </div>
          </div>

        </div>
      </div>
    `;

    document.body.insertAdjacentHTML('beforeend', modalHTML);
  }

  initDOM() {
    this.modal = document.getElementById('cmdConsoleModal');
    this.window = document.getElementById('cmdConsoleWindow');
    this.header = document.getElementById('cmdConsoleHeader');
    this.log = document.getElementById('cmdConsoleLog');
    this.btnClose = document.getElementById('btnCloseConsoleModal');
    this.inputWrapper = document.getElementById('floatingCommandInputWrapper');
    this.promptEl = document.getElementById('floatingCommandPrompt');
    this.prompt = this.promptEl;
    this.input = document.getElementById('cmdInputFloating');
  }

  _handleCloseClick(e) {
    e.stopPropagation();
    this.hide();
  }

  _handleWrapperClick(e) {
    if (e.target.closest('.cmd-option')) return;
    this.input?.focus({ preventScroll: true });
  }

  initEvents() {
    this.btnClose?.addEventListener('click', this._onCloseClick);
    this.inputWrapper?.addEventListener('click', this._onWrapperClick);

    this._onBringToFrontPointerDown = (e) => {
      if (e.target.closest('#cmdConsoleWindow')) {
        this.bringToFront();
      }
    };
    document.addEventListener('pointerdown', this._onBringToFrontPointerDown, true);

    window.addEventListener('resize', this._onWindowResize);
    document.addEventListener('click', this._onDocumentClick);
  }

  _handleDocumentClick(e) {
    const toggleBtn = e.target.closest('#btnToggleConsole');
    if (toggleBtn) {
      e.preventDefault();
      e.stopPropagation();
      this.toggle();
    }
  }

  setPrompt(text) {
    if (this.promptEl) {
      this.promptEl.textContent = text;
    }
  }

  setPromptHtml(html) {
    if (this.promptEl) {
      this.promptEl.innerHTML = html;
    }
  }

  _handleWindowResize() {
    if (this.isOpen && this.window) {
      this.clampToViewport();
    }
  }

  centerInViewport() {
    if (!this.window) return;

    this.window.style.transform = 'none';

    const viewportW = document.documentElement.clientWidth;
    const viewportH = document.documentElement.clientHeight;
    const canvasEl = this.canvasEl || document.getElementById('cadCanvas');
    const canvasRect = canvasEl ? canvasEl.getBoundingClientRect() : null;

    const areaLeft = canvasRect && canvasRect.width > 0 ? canvasRect.left : 0;
    const areaTop = canvasRect && canvasRect.height > 0 ? canvasRect.top : 0;
    const areaW = canvasRect && canvasRect.width > 0 ? canvasRect.width : viewportW;
    const areaH = canvasRect && canvasRect.height > 0 ? canvasRect.height : viewportH;

    const margin = 16; // Margen mínimo respecto a los bordes del canvas
    const minW = 340;
    const minH = 220;

    let width = this.window.offsetWidth || 720;
    let height = this.window.offsetHeight || 480;

    const maxAllowedW = Math.max(minW, areaW - margin * 2);
    const maxAllowedH = Math.max(minH, areaH - margin * 2);

    if (width > maxAllowedW) {
      width = maxAllowedW;
      this.window.style.width = `${width}px`;
    }
    if (height > maxAllowedH) {
      height = maxAllowedH;
      this.window.style.height = `${height}px`;
    }

    const centeredLeft = areaLeft + (areaW - width) / 2;
    const centeredTop = areaTop + (areaH - height) / 2;

    const minLeft = Math.max(0, areaLeft + margin);
    const maxLeft = Math.max(minLeft, Math.min(viewportW - width, areaLeft + areaW - width - margin));
    const minTop = Math.max(0, areaTop + margin);
    const maxTop = Math.max(minTop, Math.min(viewportH - height, areaTop + areaH - height - margin));

    this.window.style.left = `${Math.max(minLeft, Math.min(centeredLeft, maxLeft))}px`;
    this.window.style.top = `${Math.max(minTop, Math.min(centeredTop, maxTop))}px`;
  }

  initDraggable() {
    this._windowBehavior?.destroy();
    this._windowBehavior = new FloatingWindowBehavior({
      windowEl: this.window,
      headerEl: this.header,
      ignoreTargetFn: (target) => target === this.btnClose || Boolean(this.btnClose?.contains(target)),
      minW: 340,
      minH: 200
    });
  }

  initResizers() {
    if (!this._windowBehavior) {
      this.initDraggable();
    }
  }

  clampToViewport() {
    if (!this.window) return;

    const viewportW = document.documentElement.clientWidth;
    const viewportH = document.documentElement.clientHeight;
    const winW = this.window.offsetWidth;
    const winH = this.window.offsetHeight;

    if (winW > viewportW) {
      this.window.style.width = `${Math.max(340, viewportW - 20)}px`;
    }
    if (winH > viewportH) {
      this.window.style.height = `${Math.max(200, viewportH - 20)}px`;
    }

    const currentL = this.window.offsetLeft;
    const currentT = this.window.offsetTop;

    const maxLeft = Math.max(0, viewportW - this.window.offsetWidth);
    const maxTop = Math.max(0, viewportH - this.window.offsetHeight);

    this.window.style.left = `${Math.max(0, Math.min(currentL, maxLeft))}px`;
    this.window.style.top = `${Math.max(0, Math.min(currentT, maxTop))}px`;
  }

  toggle() {
    this.isOpen ? this.hide() : this.show();
  }

  bringToFront() {
    const modal = this.modal || document.getElementById('cmdConsoleModal');
    const win = this.window || document.getElementById('cmdConsoleWindow');

    if (modal) modal.classList.add('floating-console-stacked');
    if (win) win.classList.add('floating-console-stacked');

    document.getElementById('verticalToolbar')?.classList.remove('toolbar-floating-front');
    document.querySelectorAll('.flyout-menu').forEach((m) => m.classList.remove('flyout-menu-front'));

    if (typeof this.onBringToFront === 'function') {
      this.onBringToFront({ modal, win });
    } else if (typeof document !== 'undefined') {
      document.dispatchEvent(new CustomEvent('cad:panel-focus', { detail: { panel: 'floatingConsole', modal, win } }));
    }
  }

  show() {
    if (!this.modal || !this.window) return;
    this.modal.classList.remove('hidden');
    this.isOpen = true;
    this.bringToFront();
    this.centerInViewport();
    this.scrollToBottom();
    if (this._focusTimerId) clearTimeout(this._focusTimerId);
    this._focusTimerId = setTimeout(() => {
      this._focusTimerId = null;
      this.input?.focus();
    }, 50);
  }

  hide() {
    if (!this.modal) return;
    this.modal.classList.add('hidden');
    this.isOpen = false;
  }

  clear() {
    if (this.log) {
      this.log.innerHTML = '';
    }
  }

  scrollToBottom() {
    if (this.log) {
      this.log.scrollTop = this.log.scrollHeight;
    }
  }

  destroy() {
    if (this._focusTimerId) {
      clearTimeout(this._focusTimerId);
      this._focusTimerId = null;
    }
    this._windowBehavior?.destroy();
    this._windowBehavior = null;
    this.unbindInputSync();
    this.btnClose?.removeEventListener('click', this._onCloseClick);
    this.inputWrapper?.removeEventListener('click', this._onWrapperClick);
    window.removeEventListener('resize', this._onWindowResize);
    document.removeEventListener('click', this._onDocumentClick);
    document.removeEventListener('pointerdown', this._onBringToFrontPointerDown, true);
    this.modal?.remove();
  }

  unbindInputSync() {
    if (this.syncController) {
      this.syncController.abort();
      this.syncController = null;
    }
  }

  bindInputSync(fixedInputEl) {
    if (!this.input || !fixedInputEl) return;

    this.unbindInputSync();

    this.syncController = new AbortController();
    const { signal } = this.syncController;

    this.input.addEventListener('input', (e) => {
      fixedInputEl.value = e.target.value;
    }, { signal });

    fixedInputEl.addEventListener('input', (e) => {
      this.input.value = e.target.value;
    }, { signal });
  }
}