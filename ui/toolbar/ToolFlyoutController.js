/**
 * ui/toolbar/ToolFlyoutController.js
 * Controlador de botones de herramientas simples y menús flyout desplegables.
 */

export class ToolFlyoutController {
  constructor({ cadRuntime, onBeforeOpenFlyout = null } = {}) {
    this.runtime = cadRuntime;
    this._onBeforeOpenFlyout = onBeforeOpenFlyout;

    this._onGlobalKeyDown = this._handleGlobalKeyDown.bind(this);
    this._onDocumentMouseDown = this._handleDocumentMouseDown.bind(this);
  }

  init() {
    this.bindToolButtons();
    this.bindFlyouts();
    this.bindGlobalKeyboard();
  }

  bindGlobalKeyboard() {
    document.addEventListener('keydown', this._onGlobalKeyDown);
  }

  bindToolButtons() {
    const simpleTools = [
      { id: 'btnPan', tool: 'pan' },
      { id: 'btnSelect', tool: 'select' },
      { id: 'btnMove', tool: 'move' },
      { id: 'btnCopy', tool: 'copy' },
      { id: 'btnRotate', tool: 'rotate' },
      { id: 'btnOffset', tool: 'offset' },
      { id: 'btnTrim', tool: 'trim' },
      { id: 'btnSplit', tool: 'split' },
      { id: 'btnExtend', tool: 'extend' },
      { id: 'btnConnect', tool: 'connect' },
      { id: 'btnJoin', tool: 'join' },
      { id: 'btnExplode', tool: 'explode', rightClickTool: 'convert_bezier' },
      { id: 'btnGroup', tool: 'group' },
      { id: 'btnUngroup', tool: 'ungroup' },
      { id: 'btnList', tool: 'list' }
    ];

    simpleTools.forEach(({ id, tool, rightClickTool }) => {
      const el = document.getElementById(id);
      if (!el) return;

      const handleActivate = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.closeAllFlyouts();

        if (el.disabled || el.classList.contains('disabled')) return;

        if (typeof this.runtime?.setTool === 'function') {
          this.runtime.setTool(tool);
        }
      };

      el.addEventListener('click', handleActivate);

      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.closeAllFlyouts();

        if (el.disabled || el.classList.contains('disabled')) return;

        if (rightClickTool && typeof this.runtime?.setTool === 'function') {
          this.runtime.setTool(rightClickTool);
        }
      });
    });
  }

  bindFlyouts() {
    const LONG_PRESS_MS = 250;
    const flyoutButtons = document.querySelectorAll('#toolGridContainer .has-flyout');

    const positionMenu = (btn, menu) => {
      const rect = btn.getBoundingClientRect();
      const toolbar = document.getElementById('verticalToolbar');
      const isRightSide =
        toolbar?.classList.contains('dock-right') ||
        toolbar?.classList.contains('dock-panel-left');

      menu.style.visibility = 'hidden';
      menu.classList.add('show');
      const menuHeight = menu.offsetHeight || 220;
      menu.classList.remove('show');
      menu.style.visibility = '';

      const maxTop = Math.max(8, window.innerHeight - menuHeight - 8);
      menu.style.position = 'fixed';
      menu.style.top = `${Math.min(rect.top, maxTop)}px`;

      if (isRightSide) {
        menu.style.left = 'auto';
        menu.style.right = `${window.innerWidth - rect.left + 4}px`;
      } else {
        menu.style.right = 'auto';
        menu.style.left = `${rect.right + 4}px`;
      }
    };

    flyoutButtons.forEach((btn) => {
      const menu = btn.parentElement?.querySelector('.flyout-menu');
      const mainIcon = btn.querySelector('.iconify');
      if (!menu) return;

      let pressTimer = null;
      let isLongPress = false;
      const isBtnDisabled = () => btn.disabled || btn.classList.contains('disabled');

      const openThisMenu = () => {
        this._onBeforeOpenFlyout?.();
        this.closeAllFlyouts();
        positionMenu(btn, menu);
        menu.classList.add('show');
      };

      btn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openThisMenu();
      });

      btn.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        isLongPress = false;
        pressTimer = setTimeout(() => {
          isLongPress = true;
          openThisMenu();
        }, LONG_PRESS_MS);
      });

      btn.addEventListener('mouseup', (e) => {
        if (e.button !== 0) return;
        clearTimeout(pressTimer);

        if (!isLongPress) {
          if (isBtnDisabled()) {
            const wasOpen = menu.classList.contains('show');
            this.closeAllFlyouts();
            if (!wasOpen) openThisMenu();
            return;
          }

          const defaultTool = btn.getAttribute('data-default-tool');
          if (defaultTool && typeof this.runtime?.setTool === 'function') {
            this.runtime.setTool(defaultTool);
          }
          this.closeAllFlyouts();
        }
      });

      btn.addEventListener('mouseleave', () => clearTimeout(pressTimer));

      menu.querySelectorAll('.flyout-item').forEach((item) => {
        item.addEventListener('click', (e) => {
          e.stopPropagation();
          e.preventDefault();
          clearTimeout(pressTimer);

          if (item.classList.contains('disabled')) return;

          const selectedTool = item.getAttribute('data-tool');
          const itemIcon = item.querySelector('.iconify, i, span');

          if (selectedTool) {
            btn.setAttribute('data-default-tool', selectedTool);

            if (mainIcon && itemIcon) {
              const iconName = itemIcon.getAttribute('data-icon') || itemIcon.className;
              mainIcon.setAttribute('data-icon', iconName);
            }

            if (typeof this.runtime?.setTool === 'function') {
              this.runtime.setTool(selectedTool);
            }
          }

          this.closeAllFlyouts();
        });
      });
    });

    document.addEventListener('mousedown', this._onDocumentMouseDown, true);
    document.addEventListener('contextmenu', this._onDocumentMouseDown, true);
  }

  closeAllFlyouts() {
    const menus = document.querySelectorAll('.flyout-menu');
    menus.forEach((m) => m.classList.remove('show'));
  }

  _handleDocumentMouseDown(e) {
    if (!e.target.closest('.has-flyout') && !e.target.closest('.flyout-menu')) {
      this.closeAllFlyouts();
    }
  }

  _handleGlobalKeyDown(e) {
    if (e.key === 'Escape') {
      const openMenus = document.querySelectorAll('.flyout-menu.show');

      if (openMenus.length > 0) {
        e.stopPropagation();
        this.closeAllFlyouts();

        const canvas = this.runtime?.canvasElement || document.getElementById('cadCanvas') || document.querySelector('canvas');
        if (canvas) canvas.focus();
      }
    }
  }

  cleanup() {
    document.removeEventListener('keydown', this._onGlobalKeyDown);
    document.removeEventListener('mousedown', this._onDocumentMouseDown, true);
    document.removeEventListener('contextmenu', this._onDocumentMouseDown, true);
  }
}
