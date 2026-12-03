/**
 * ui/components/ToolbarDockController.js
 * Controlador de arrastre, acople (docking), ancho multi-columna y apilamiento de la toolbar.
 */

export class ToolbarDockController {
  constructor({ getIsSidebarCollapsed = () => false, onDockStateChange = null } = {}) {
    this._getIsSidebarCollapsed = getIsSidebarCollapsed;
    this._onDockStateChange = onDockStateChange;

    this._onToolbarMouseMove = this._handleToolbarMouseMove.bind(this);
    this._onToolbarMouseUp = this._handleToolbarMouseUp.bind(this);
    this._onToolbarResizeMouseMove = this._handleToolbarResizeMouseMove.bind(this);
    this._onToolbarResizeMouseUp = this._handleToolbarResizeMouseUp.bind(this);
    this._onToolbarContextMenu = (e) => e.preventDefault();

    this._dragState = {
      isDraggingToolbar: false,
      dragOffsetX: 0,
      dragOffsetY: 0,
      currentDockState: 'floating',
      SNAP_THRESHOLD: 40,
      verticalToolbar: null,
      rightSidebar: null,
      panelLeftDockContainer: null,
      leftDockContainer: null,
      rightDockContainer: null,
      resizer: null
    };

    this._toolbarResizeState = {
      isResizingToolbar: false,
      startX: 0,
      startWidth: 0,
      verticalToolbar: null,
      toolColumns: 3
    };
  }

  get currentDockState() {
    return this._dragState.currentDockState;
  }

  init() {
    const verticalToolbar = document.getElementById('verticalToolbar');
    const dragHandle = document.getElementById('toolbarDragHandle');
    const toolbarWidthResizer = document.getElementById('toolbarWidthResizer');

    if (!verticalToolbar || !dragHandle) return;

    verticalToolbar.addEventListener('pointerdown', () => {
      this.bringFloatingToolbarToFront();
    }, true);

    verticalToolbar.addEventListener('contextmenu', this._onToolbarContextMenu, true);
    document.querySelectorAll('.flyout-menu').forEach((menu) => {
      menu.addEventListener('contextmenu', this._onToolbarContextMenu, true);
    });

    this._dragState.verticalToolbar = verticalToolbar;
    this._dragState.leftDockContainer = document.getElementById('leftDockContainer');
    this._dragState.panelLeftDockContainer = document.getElementById('panelLeftDockContainer');
    this._dragState.rightDockContainer = document.getElementById('rightDockContainer');
    this._dragState.rightSidebar = document.getElementById('rightSidebar');
    this._dragState.resizer = document.getElementById('resizer');

    if (verticalToolbar.parentElement === this._dragState.leftDockContainer) {
      this._dragState.currentDockState = 'docked-left';
    } else if (verticalToolbar.parentElement === this._dragState.panelLeftDockContainer) {
      this._dragState.currentDockState = 'docked-panel-left';
    } else if (verticalToolbar.parentElement === this._dragState.rightDockContainer) {
      this._dragState.currentDockState = 'docked-right';
    } else if (verticalToolbar.parentElement !== document.body) {
      this._dragState.currentDockState = 'docked';
    }

    dragHandle.addEventListener('mousedown', (e) => {
      this._dragState.isDraggingToolbar = true;
      const rect = verticalToolbar.getBoundingClientRect();
      this._dragState.dragOffsetX = e.clientX - rect.left;
      this._dragState.dragOffsetY = e.clientY - rect.top;

      if (this._dragState.currentDockState !== 'floating') {
        const startX = rect.left;
        const startY = rect.top;
        this.applyDockState('floating');
        verticalToolbar.style.left = `${startX}px`;
        verticalToolbar.style.top = `${startY}px`;
      }
      this.bringFloatingToolbarToFront();
      document.body.style.cursor = 'grabbing';

      window.addEventListener('mousemove', this._onToolbarMouseMove);
      window.addEventListener('mouseup', this._onToolbarMouseUp);
    });

    this._toolbarResizeState.verticalToolbar = verticalToolbar;
    toolbarWidthResizer?.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      this._toolbarResizeState.isResizingToolbar = true;
      this._toolbarResizeState.startX = e.clientX;
      this._toolbarResizeState.startWidth = verticalToolbar.offsetWidth;
      document.body.style.cursor = 'ew-resize';

      window.addEventListener('mousemove', this._onToolbarResizeMouseMove);
      window.addEventListener('mouseup', this._onToolbarResizeMouseUp);
    });
  }

  bringFloatingToolbarToFront() {
    const toolbar = document.getElementById('verticalToolbar');
    if (!toolbar) return;

    if (toolbar.classList.contains('toolbar-floating')) {
      toolbar.classList.add('toolbar-floating-front');
    } else {
      toolbar.classList.remove('toolbar-floating-front');
    }

    toolbar.querySelectorAll('.flyout-menu').forEach((m) => {
      m.classList.add('flyout-menu-front');
    });

    const consoleModal = document.getElementById('cmdConsoleModal');
    const consoleWin = document.getElementById('cmdConsoleWindow');
    if (toolbar.classList.contains('toolbar-floating-front')) {
      consoleModal?.classList.remove('floating-console-stacked');
      consoleWin?.classList.remove('floating-console-stacked');
    }
  }

  applyDockState(dockState) {
    const s = this._dragState;
    const isCollapsed = Boolean(this._getIsSidebarCollapsed());
    s.currentDockState = dockState;

    if (dockState === 'docked-panel-left') {
      s.panelLeftDockContainer?.appendChild(s.verticalToolbar);
      s.verticalToolbar.className = 'relative cad-panel p-1 flex flex-col items-center gap-1 z-50 toolbar-docked dock-panel-left pointer-events-auto';
      s.verticalToolbar.style.top = '';
      s.verticalToolbar.style.left = '';
      s.verticalToolbar.classList.remove('toolbar-floating-front');
      if (isCollapsed) {
        s.resizer?.classList.remove('has-docked-border');
      } else {
        s.resizer?.classList.add('has-docked-border');
      }
    } else {
      s.resizer?.classList.remove('has-docked-border');

      if (dockState === 'docked-left') {
        s.leftDockContainer?.appendChild(s.verticalToolbar);
        s.verticalToolbar.className = 'relative cad-panel p-1 flex flex-col items-center gap-1 z-50 toolbar-docked dock-left pointer-events-auto';
        s.verticalToolbar.style.top = '';
        s.verticalToolbar.style.left = '';
        s.verticalToolbar.classList.remove('toolbar-floating-front');
      } else if (dockState === 'docked-right' && !isCollapsed) {
        s.rightDockContainer?.appendChild(s.verticalToolbar);
        s.verticalToolbar.className = 'relative cad-panel p-1 flex flex-col items-center gap-1 z-50 toolbar-docked dock-right pointer-events-auto';
        s.verticalToolbar.style.top = '';
        s.verticalToolbar.style.left = '';
        s.verticalToolbar.classList.remove('toolbar-floating-front');
      } else {
        document.body.appendChild(s.verticalToolbar);
        s.verticalToolbar.className = 'absolute cad-panel p-1 flex flex-col items-center gap-1 z-50 toolbar-floating dock-left pointer-events-auto';
        this.bringFloatingToolbarToFront();
      }
    }

    this._onDockStateChange?.(dockState);
  }

  _handleToolbarMouseMove(e) {
    const s = this._dragState;
    if (!s.isDraggingToolbar || !s.verticalToolbar) return;

    let newX = e.clientX - s.dragOffsetX;
    let newY = e.clientY - s.dragOffsetY;
    newY = Math.max(8, Math.min(newY, window.innerHeight - s.verticalToolbar.offsetHeight - 8));

    const isCollapsed = Boolean(this._getIsSidebarCollapsed());
    const sidebarRect = (!isCollapsed && s.rightSidebar)
      ? s.rightSidebar.getBoundingClientRect()
      : { left: window.innerWidth, right: window.innerWidth };

    if (e.clientX <= s.SNAP_THRESHOLD) {
      this.applyDockState('docked-left');
      return;
    }

    if (isCollapsed) {
      if (e.clientX >= window.innerWidth - s.SNAP_THRESHOLD) {
        this.applyDockState('docked-panel-left');
        return;
      }
    } else {
      if (Math.abs(e.clientX - sidebarRect.left) <= s.SNAP_THRESHOLD) {
        this.applyDockState('docked-panel-left');
        return;
      }
      if (e.clientX >= window.innerWidth - s.SNAP_THRESHOLD || e.clientX >= sidebarRect.right - s.SNAP_THRESHOLD) {
        this.applyDockState('docked-right');
        return;
      }
    }

    if (s.currentDockState !== 'floating') this.applyDockState('floating');

    const toolbarWidth = s.verticalToolbar.offsetWidth;
    newX = Math.max(8, Math.min(newX, window.innerWidth - toolbarWidth - 8));
    s.verticalToolbar.style.left = `${newX}px`;
    s.verticalToolbar.style.top = `${newY}px`;
  }

  _handleToolbarMouseUp() {
    if (this._dragState.isDraggingToolbar) {
      this._dragState.isDraggingToolbar = false;
      document.body.style.cursor = 'default';
      window.removeEventListener('mousemove', this._onToolbarMouseMove);
      window.removeEventListener('mouseup', this._onToolbarMouseUp);
    }
  }

  _handleToolbarResizeMouseMove(e) {
    const rs = this._toolbarResizeState;
    if (!rs.isResizingToolbar || !rs.verticalToolbar) return;

    let deltaX = e.clientX - rs.startX;
    if (this._dragState.currentDockState === 'docked-right' || this._dragState.currentDockState === 'docked-panel-left') {
      deltaX = -deltaX;
    }

    const targetWidth = rs.startWidth + deltaX;
    if (targetWidth < 70) rs.toolColumns = 1;
    else if (targetWidth >= 70 && targetWidth < 110) rs.toolColumns = 2;
    else if (targetWidth >= 110 && targetWidth < 150) rs.toolColumns = 3;
    else rs.toolColumns = 4;

    rs.verticalToolbar.style.setProperty('--tool-cols', rs.toolColumns);
  }

  _handleToolbarResizeMouseUp() {
    if (this._toolbarResizeState.isResizingToolbar) {
      this._toolbarResizeState.isResizingToolbar = false;
      document.body.style.cursor = 'default';
      window.removeEventListener('mousemove', this._onToolbarResizeMouseMove);
      window.removeEventListener('mouseup', this._onToolbarResizeMouseUp);
      this._onDockStateChange?.(this._dragState.currentDockState);
    }
  }

  cleanup() {
    if (this._dragState.verticalToolbar && this._onToolbarContextMenu) {
      this._dragState.verticalToolbar.removeEventListener('contextmenu', this._onToolbarContextMenu, true);
    }
    document.querySelectorAll('.flyout-menu').forEach((menu) => {
      menu.removeEventListener('contextmenu', this._onToolbarContextMenu, true);
    });

    window.removeEventListener('mousemove', this._onToolbarMouseMove);
    window.removeEventListener('mouseup', this._onToolbarMouseUp);
    window.removeEventListener('mousemove', this._onToolbarResizeMouseMove);
    window.removeEventListener('mouseup', this._onToolbarResizeMouseUp);
  }
}
