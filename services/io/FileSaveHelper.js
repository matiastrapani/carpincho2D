/**
 * services/io/FileSaveHelper.js
 * Guardado unificado de archivos: usa showSaveFilePicker (Save As nativo)
 * y hace fallback a SaveFileModal + descarga directa en navegadores sin soporte.
 */
import { SaveFileModal } from '../../ui/components/SaveFileModal.js';

function stripExtension(name, extension) {
  const raw = String(name || '').trim();
  const ext = String(extension || '').trim();
  if (!ext) return raw;
  const escaped = ext.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return raw.replace(new RegExp(`${escaped}$`, 'i'), '');
}

export function sanitizeDownloadName(name = 'documento', extension = '') {
  const ext = String(extension || '').trim();
  const base = stripExtension(name, ext)
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_')
    .trim();
  return `${base || 'documento'}${ext}`;
}

function triggerBrowserDownload(blob, fullFileName) {
  const docRef = globalThis.document;
  const urlRef = globalThis.URL;
  if (!docRef || !urlRef?.createObjectURL) {
    throw new Error('Entorno sin soporte DOM para descargar archivos.');
  }

  const url = urlRef.createObjectURL(blob);
  const link = docRef.createElement('a');
  link.href = url;
  link.download = fullFileName;
  docRef.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => urlRef.revokeObjectURL(url), 1000);
}

export async function saveBlobWithDialog(blob, {
  suggestedName = 'documento',
  extension = '',
  mimeType = 'application/octet-stream',
  description = 'Archivo',
  modalTitle = 'Guardar archivo',
  confirmLabel = 'Guardar'
} = {}) {
  if (!(blob instanceof Blob)) {
    throw new Error('saveBlobWithDialog requiere un Blob válido.');
  }

  const normalizedExt = String(extension || '').trim();
  const safeFullName = sanitizeDownloadName(suggestedName, normalizedExt);
  const safeBaseName = stripExtension(safeFullName, normalizedExt);

  if (typeof globalThis.showSaveFilePicker === 'function') {
    try {
      const pickerOptions = {
        suggestedName: safeFullName
      };
      if (normalizedExt) {
        pickerOptions.types = [
          {
            description,
            accept: {
              [mimeType]: [normalizedExt]
            }
          }
        ];
      }

      const handle = await globalThis.showSaveFilePicker(pickerOptions);
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();

      const chosenName = handle.name || safeFullName;
      return {
        saved: true,
        method: 'picker',
        fileName: chosenName,
        baseName: stripExtension(chosenName, normalizedExt)
      };
    } catch (err) {
      if (err?.name === 'AbortError') {
        return { saved: false, method: 'picker', fileName: null, baseName: null };
      }
      // Si falla por políticas del navegador/contexto, continuar con el modal fallback
    }
  }

  const chosenBase = await SaveFileModal.open({
    title: modalTitle,
    defaultName: safeBaseName,
    extension: normalizedExt,
    confirmLabel
  });

  if (!chosenBase) {
    return { saved: false, method: 'modal', fileName: null, baseName: null };
  }

  const finalFileName = sanitizeDownloadName(chosenBase, normalizedExt);
  triggerBrowserDownload(blob, finalFileName);
  return {
    saved: true,
    method: 'download',
    fileName: finalFileName,
    baseName: stripExtension(finalFileName, normalizedExt)
  };
}
