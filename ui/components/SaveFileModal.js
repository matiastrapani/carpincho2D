/**
 * ui/components/SaveFileModal.js
 * Diálogo modal reutilizable para elegir el nombre de archivo antes de descargar.
 */
import { CAD_THEME } from '../../config/cadTheme.js';

function stripExtension(name, extension) {
  const raw = String(name || '').trim();
  const ext = String(extension || '').trim();
  if (!ext) return raw;
  const escaped = ext.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return raw.replace(new RegExp(`${escaped}$`, 'i'), '');
}

export class SaveFileModal {
  static _activeCleanup = null;

  static close() {
    if (typeof SaveFileModal._activeCleanup === 'function') {
      SaveFileModal._activeCleanup();
    }
  }

  static open({
    title = 'Guardar archivo',
    defaultName = 'documento',
    extension = '.c2d',
    confirmLabel = 'Guardar',
    cancelLabel = 'Cancelar'
  } = {}) {
    SaveFileModal.close();
    const ui = CAD_THEME.ui;
    const normalizedExt = String(extension || '').trim();
    const initialBaseName = stripExtension(defaultName, normalizedExt) || 'documento';

    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.id = 'saveFileModalOverlay';
      overlay.className = 'fixed inset-0 z-[99999] bg-black/60 flex items-center justify-center select-none';

      overlay.innerHTML = `
        <div style="background-color: ${ui.bgInput}; border-color: ${ui.bgHover}; color: ${ui.textBright};" class="border rounded-md shadow-2xl w-[340px] p-4 font-sans text-xs">
          <div class="flex items-center justify-between mb-3">
            <span data-modal-title class="font-bold uppercase tracking-wider text-[11px] truncate pr-2"></span>
            <button type="button" data-modal-action="close" data-tooltip="Cerrar" style="color: ${ui.textMuted};" class="tooltip-top-right hover:opacity-80 cursor-pointer flex items-center justify-center w-5 h-5">
              <span class="iconify text-sm" data-icon="lucide:x"></span>
            </button>
          </div>

          <label data-modal-label style="color: ${ui.textBase};" class="block text-[11px] mb-1.5" for="saveFileNameInput">Nombre del archivo</label>
          <input
            id="saveFileNameInput"
            type="text"
            autocomplete="off"
            spellcheck="false"
            style="background-color: ${ui.bgPanel}; border-color: ${ui.bgHover}; color: ${ui.textBright};"
            class="w-full border rounded px-2.5 py-1.5 text-[11px] outline-none focus:brightness-110 mb-4"
          />

          <div style="border-color: ${ui.bgHover};" class="flex justify-end gap-2 pt-2 border-t">
            <button type="button" data-modal-action="cancel" style="background-color: ${ui.bgHover}; color: ${ui.textBright};" class="px-3 py-1 rounded hover:brightness-110 text-[11px] cursor-pointer transition-colors"></button>
            <button type="button" data-modal-action="accept" style="background-color: ${ui.accent}; color: ${ui.textBright};" class="px-3 py-1 rounded hover:brightness-110 font-semibold text-[11px] cursor-pointer transition-colors"></button>
          </div>
        </div>
      `;

      const titleEl = overlay.querySelector('[data-modal-title]');
      if (titleEl) titleEl.textContent = title;

      const inputEl = overlay.querySelector('#saveFileNameInput');
      if (inputEl) inputEl.value = `${initialBaseName}${normalizedExt}`;

      const cancelBtn = overlay.querySelector('[data-modal-action="cancel"]');
      if (cancelBtn) cancelBtn.textContent = cancelLabel;

      const acceptBtn = overlay.querySelector('[data-modal-action="accept"]');
      if (acceptBtn) acceptBtn.textContent = confirmLabel;

      const finish = (value) => {
        SaveFileModal.close();
        resolve(value);
      };

      const submit = () => {
        const cleaned = stripExtension(inputEl?.value || '', normalizedExt).trim();
        if (!cleaned) {
          inputEl?.focus();
          return;
        }
        finish(cleaned);
      };

      const onKeyDown = (ev) => {
        ev.stopPropagation();
        if (ev.key === 'Escape') {
          ev.preventDefault();
          finish(null);
        } else if (ev.key === 'Enter') {
          ev.preventDefault();
          submit();
        }
      };

      SaveFileModal._activeCleanup = () => {
        document.removeEventListener('keydown', onKeyDown, true);
        overlay.remove();
        SaveFileModal._activeCleanup = null;
      };

      document.addEventListener('keydown', onKeyDown, true);

      overlay.addEventListener('click', (ev) => {
        if (ev.target === overlay) {
          finish(null);
          return;
        }
        const actionBtn = ev.target.closest('[data-modal-action]');
        if (!actionBtn) return;
        if (actionBtn.dataset.modalAction === 'close' || actionBtn.dataset.modalAction === 'cancel') {
          finish(null);
        } else if (actionBtn.dataset.modalAction === 'accept') {
          submit();
        }
      });

      document.body.appendChild(overlay);
      inputEl?.focus();
      if (inputEl && typeof inputEl.setSelectionRange === 'function') {
        inputEl.setSelectionRange(0, initialBaseName.length);
      } else {
        inputEl?.select();
      }
    });
  }
}
