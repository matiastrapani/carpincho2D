/**
 * ui/components/SidebarLayoutController.js
 * Controlador de colapsado, ancho horizontal y divisor vertical del panel lateral derecho.
 */

export class SidebarLayoutController {
  constructor({ getDockState = () => 'floating', onCollapseToPanelLeft = null } = {}) {
    this._getDockState = getDockState;
    this._onCollapseToPanelLeft = onCollapseToPanelLeft;

    this._onSidebarMouseMove = this._handleSidebarMouseMove.bind(this);
    this._onSidebarMouseUp = this._handleSidebarMouseUp.bind(this);
    this._onSidebarVerticalMouseMove = this._handleSidebarVerticalMouseMove.bind(this);
    this._onSidebarVerticalMouseUp = this._handleSidebarVerticalMouseUp.bind(this);

    this._verticalResizeState = {
      startY: 0,
      startHeight: 0,
      topPanel: null,
      resizer: null,
      sidebarContent: null
    };

    this._sidebarResizeState = {
      isResizingSidebar: false,
      lastExpandedWidth: 288,
      isCollapsed: false,
      rightSidebar: null,
      resizer: null,
      btnExpandSidebar: null,
      panelLeftDockContainer: null,
      expandRevealTimer: null
    };
  }

  get isCollapsed() {
    return this._sidebarResizeState.isCollapsed;
  }

  init() {
    this._bindSidebarControls();
    this._bindSidebarVerticalResizer();
  }

  _bindSidebarVerticalResizer() {
    const topPanel = document.getElementById('propertyPanelContainer');
    const resizer = document.getElementById('sidebarVerticalResizer');
    const sidebarContent = document.getElementById('sidebarContent');

    if (!topPanel || !resizer || !sidebarContent) return;

    this._verticalResizeState.topPanel = topPanel;
    this._verticalResizeState.resizer = resizer;
    this._verticalResizeState.sidebarContent = sidebarContent;

    resizer.addEventListener('mousedown', (e) => {
      this._verticalResizeState.startY = e.clientY;
      this._verticalResizeState.startHeight = topPanel.getBoundingClientRect().height;
      document.body.style.cursor = 'row-resize';
      document.body.style.userSelect = 'none';

      window.addEventListener('mousemove', this._onSidebarVerticalMouseMove);
      window.addEventListener('mouseup', this._onSidebarVerticalMouseUp);
    });
  }

  _bindSidebarControls() {
    const rightSidebar = document.getElementById('rightSidebar');
    const resizer = document.getElementById('resizer');
    const btnToggleSidebar = document.getElementById('btnToggleSidebar');
    const btnExpandSidebar = document.getElementById('btnExpandSidebar');

    if (!rightSidebar || !btnToggleSidebar) return;

    this._sidebarResizeState.rightSidebar = rightSidebar;
    this._sidebarResizeState.resizer = resizer;
    this._sidebarResizeState.btnExpandSidebar = btnExpandSidebar;
    this._sidebarResizeState.panelLeftDockContainer = document.getElementById('panelLeftDockContainer');

    resizer?.addEventListener('mousedown', () => {
      if (this._sidebarResizeState.isCollapsed) return;
      this._sidebarResizeState.isResizingSidebar = true;
      resizer.classList.add('is-dragging');
      rightSidebar.style.transition = 'none';
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      window.addEventListener('mousemove', this._onSidebarMouseMove);
      window.addEventListener('mouseup', this._onSidebarMouseUp);
    });

    btnToggleSidebar.addEventListener('click', () => this.toggleSidebar(true));
    btnExpandSidebar?.addEventListener('click', () => this.toggleSidebar(false));
  }

  toggleSidebar(forceState = null) {
    const rightSidebar = this._sidebarResizeState.rightSidebar || document.getElementById('rightSidebar');
    const sidebarHeader = document.getElementById('sidebarHeader');
    const sidebarContent = document.getElementById('sidebarContent');
    const resizer = this._sidebarResizeState.resizer || document.getElementById('resizer');
    const btnExpandSidebar = this._sidebarResizeState.btnExpandSidebar || document.getElementById('btnExpandSidebar');

    if (!rightSidebar) return;

    const collapsed = typeof forceState === 'boolean'
      ? forceState
      : !this._sidebarResizeState.isCollapsed;

    this._sidebarResizeState.isCollapsed = collapsed;
    clearTimeout(this._sidebarResizeState.expandRevealTimer);
    rightSidebar.style.transition = 'width 180ms ease-out';

    if (collapsed) {
      rightSidebar.classList.add('overflow-hidden');
      rightSidebar.style.width = '0px';
      resizer?.classList.add('hidden');
      resizer?.classList.remove('has-docked-border');

      if (this._getDockState() === 'docked-right') {
        this._onCollapseToPanelLeft?.();
      }

      const revealExpandBtn = () => {
        if (!this._sidebarResizeState.isCollapsed) return;
        sidebarHeader?.classList.add('hidden');
        sidebarContent?.classList.add('hidden');
        this.updateExpandButtonPosition();
        btnExpandSidebar?.classList.remove('hidden');
      };

      const onTransitionEnd = (e) => {
        if (e.propertyName !== 'width') return;
        rightSidebar.removeEventListener('transitionend', onTransitionEnd);
        clearTimeout(this._sidebarResizeState.expandRevealTimer);
        revealExpandBtn();
      };

      rightSidebar.addEventListener('transitionend', onTransitionEnd);
      this._sidebarResizeState.expandRevealTimer = setTimeout(() => {
        rightSidebar.removeEventListener('transitionend', onTransitionEnd);
        revealExpandBtn();
      }, 195);
    } else {
      btnExpandSidebar?.classList.add('hidden');
      sidebarHeader?.classList.remove('hidden');
      sidebarContent?.classList.remove('hidden');
      rightSidebar.style.width = `${this._sidebarResizeState.lastExpandedWidth}px`;
      resizer?.classList.remove('hidden');

      if (this._getDockState() === 'docked-panel-left') {
        resizer?.classList.add('has-docked-border');
      }

      const onExpandEnd = (e) => {
        if (e.propertyName !== 'width') return;
        rightSidebar.removeEventListener('transitionend', onExpandEnd);
        if (!this._sidebarResizeState.isCollapsed) {
          rightSidebar.classList.remove('overflow-hidden');
        }
      };

      rightSidebar.addEventListener('transitionend', onExpandEnd);
      this._sidebarResizeState.expandRevealTimer = setTimeout(() => {
        rightSidebar.removeEventListener('transitionend', onExpandEnd);
        if (!this._sidebarResizeState.isCollapsed) {
          rightSidebar.classList.remove('overflow-hidden');
        }
      }, 195);
    }
  }

  updateExpandButtonPosition() {
    const btnExpandSidebar = this._sidebarResizeState.btnExpandSidebar || document.getElementById('btnExpandSidebar');
    if (!btnExpandSidebar) return;

    const dockState = this._getDockState();
    if (this._sidebarResizeState.isCollapsed && dockState === 'docked-panel-left') {
      const panelLeftDock = this._sidebarResizeState.panelLeftDockContainer || document.getElementById('panelLeftDockContainer');
      const dockWidth = panelLeftDock?.offsetWidth || 0;
      btnExpandSidebar.style.right = `${dockWidth + 6}px`;
    } else {
      btnExpandSidebar.style.right = '6px';
    }
  }

  _handleSidebarVerticalMouseMove(e) {
    const vs = this._verticalResizeState;
    if (!vs.topPanel || !vs.resizer || !vs.sidebarContent) return;

    const deltaY = e.clientY - vs.startY;
    const totalHeight = vs.sidebarContent.getBoundingClientRect().height;
    const resizerHeight = vs.resizer.getBoundingClientRect().height;
    const maxTopHeight = totalHeight - resizerHeight - 90;

    const newHeight = Math.max(90, Math.min(maxTopHeight, vs.startHeight + deltaY));
    vs.topPanel.style.height = `${newHeight}px`;
  }

  _handleSidebarVerticalMouseUp() {
    window.removeEventListener('mousemove', this._onSidebarVerticalMouseMove);
    window.removeEventListener('mouseup', this._onSidebarVerticalMouseUp);
    document.body.style.cursor = '';
    document.body.style.userSelect = 'none';
  }

  _handleSidebarMouseMove(e) {
    const ss = this._sidebarResizeState;
    if (!ss.isResizingSidebar || ss.isCollapsed || !ss.rightSidebar) return;

    const newWidth = window.innerWidth - e.clientX;
    if (newWidth >= 180 && newWidth <= 520) {
      ss.lastExpandedWidth = newWidth;
      ss.rightSidebar.style.width = `${newWidth}px`;
    }
  }

  _handleSidebarMouseUp() {
    const ss = this._sidebarResizeState;
    if (ss.isResizingSidebar) {
      ss.isResizingSidebar = false;
      ss.resizer?.classList.remove('is-dragging');
      document.body.style.cursor = 'default';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', this._onSidebarMouseMove);
      window.removeEventListener('mouseup', this._onSidebarMouseUp);
    }
  }

  cleanup() {
    clearTimeout(this._sidebarResizeState.expandRevealTimer);
    window.removeEventListener('mousemove', this._onSidebarMouseMove);
    window.removeEventListener('mouseup', this._onSidebarMouseUp);
    window.removeEventListener('mousemove', this._onSidebarVerticalMouseMove);
    window.removeEventListener('mouseup', this._onSidebarVerticalMouseUp);
  }
}
