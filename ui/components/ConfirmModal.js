/**
 * ui/components/ConfirmModal.js
 * Diálogo modal desacoplado de confirmación para acciones destructivas o de reinicio.
 */
import { CAD_THEME } from '../../config/cadTheme.js';

export class ConfirmModal {
  static _activeCleanup = null;

  static close() {
    if (typeof ConfirmModal._activeCleanup === 'function') {
      ConfirmModal._activeCleanup();
    }
  }
  
  static open({
    title = 'Confirmar acción',
    message = '¿Deseás continuar?',
    confirmLabel = 'Aceptar',
    cancelLabel = 'Cancelar',
    onConfirm,
    onCancel
  } = {}) {
    ConfirmModal.close();
    const ui = CAD_THEME.ui;
    
    const overlay = document.createElement('div');
    overlay.id = 'confirmModalOverlay';
    overlay.className = 'fixed inset-0 z-[99999] bg-black/60 flex items-center justify-center select-none';

    overlay.innerHTML = `
      <div style="background-color: ${ui.bgInput}; border-color: ${ui.bgHover}; color: ${ui.textBright};" class="border rounded-md shadow-2xl w-[320px] p-4 font-sans text-xs">
        <div class="flex items-center justify-between mb-2">
          <span data-modal-title class="font-bold uppercase tracking-wider text-[11px] truncate pr-2"></span>
          <button type="button" data-modal-action="close" data-tooltip="Cerrar" style="color: ${ui.textMuted};" class="tooltip-top-right hover:opacity-80 cursor-pointer flex items-center justify-center w-5 h-5">
            <span class="iconify text-sm" data-icon="lucide:x"></span>
          </button>
        </div>
        <p data-modal-message style="color: ${ui.textBase};" class="text-[11px] mb-4 leading-relaxed"></p>

        <div style="border-color: ${ui.bgHover};" class="flex justify-end gap-2 pt-2 border-t">
          <button type="button" data-modal-action="cancel" style="background-color: ${ui.bgHover}; color: ${ui.textBright};" class="px-3 py-1 rounded hover:brightness-110 text-[11px] cursor-pointer transition-colors"></button>
          <button type="button" data-modal-action="accept" style="background-color: ${ui.accent}; color: ${ui.textBright};" class="px-3 py-1 rounded hover:brightness-110 font-semibold text-[11px] cursor-pointer transition-colors"></button>
        </div>
      </div>
    `;

    const titleEl = overlay.querySelector('[data-modal-title]');
    if (titleEl) titleEl.textContent = title;

    const messageEl = overlay.querySelector('[data-modal-message]');
    if (messageEl) messageEl.textContent = message;

    const cancelBtn = overlay.querySelector('[data-modal-action="cancel"]');
    if (cancelBtn) cancelBtn.textContent = cancelLabel;

    const acceptBtn = overlay.querySelector('[data-modal-action="accept"]');
    if (acceptBtn) acceptBtn.textContent = confirmLabel;

    const cancelModal = () => {
      ConfirmModal.close();
      if (typeof onCancel === 'function') onCancel();
    };

    const confirmModal = () => {
      ConfirmModal.close();
      if (typeof onConfirm === 'function') onConfirm();
    };

    const onKeyDown = (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Escape') {
        ev.preventDefault();
        cancelModal();
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        confirmModal();
      }
    };

    ConfirmModal._activeCleanup = () => {
      document.removeEventListener('keydown', onKeyDown, true);
      overlay.remove();
      ConfirmModal._activeCleanup = null;
    };

    document.addEventListener('keydown', onKeyDown, true);

    overlay.addEventListener('click', (ev) => {
      if (ev.target === overlay) {
        cancelModal();
        return;
      }
      const actionBtn = ev.target.closest('[data-modal-action]');
      if (!actionBtn) return;
      if (actionBtn.dataset.modalAction === 'close' || actionBtn.dataset.modalAction === 'cancel') {
        cancelModal();
      } else if (actionBtn.dataset.modalAction === 'accept') {
        confirmModal();
      }
    });

    document.body.appendChild(overlay);
    acceptBtn?.focus();
  }
}
