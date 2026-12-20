/**
 * config/catalog/systemCatalog.js - Catálogo de herramientas base, comandos globales y mensajes del sistema
 */

export const SYSTEM_TOOLS_CATALOG = {
  select: {
    id: 'select',
    displayName: 'Seleccionar',
    aliases: ['SELECCIONAR', 'SEL'],
    ui: { buttonId: 'btnSelect' }
  },
  pan: {
    id: 'pan',
    displayName: 'Encuadre',
    aliases: ['ENCUADRE'],
    ui: { buttonId: 'btnPan' }
  }
};

export const SYSTEM_COMMANDS_CATALOG = {
  import: {
    id: 'import',
    displayName: 'Importar',
    aliases: ['IMPORTAR', 'IMP']
  },
  import_image: {
    id: 'import_image',
    displayName: 'Importar imagen',
    aliases: ['IMAGEN', 'IMPORTARIMAGEN', 'IMG']
  },
  import_svg: {
    id: 'import_svg',
    displayName: 'Importar SVG',
    aliases: ['SVG', 'IMPORTARSVG']
  },
  export_svg: {
    id: 'export_svg',
    displayName: 'Exportar SVG',
    aliases: ['EXPORTAR', 'EXPORTARSVG', 'EXP']
  },
  undo: {
    id: 'undo',
    displayName: 'Deshacer',
    aliases: ['DESHACER', 'U'],
    logs: {
      empty: 'No hay acciones para deshacer.'
    }
  },
  redo: {
    id: 'redo',
    displayName: 'Rehacer',
    aliases: ['REHACER'],
    logs: {
      empty: 'No hay acciones para rehacer.'
    }
  },
  clear: {
    id: 'clear',
    displayName: 'Limpiar',
    aliases: ['LIMPIAR'],
    logs: {
      done: 'Lienzo limpiado.'
    }
  },
  hide: {
    id: 'hide',
    displayName: 'Ocultar',
    aliases: ['OCULTAR', 'HIDE', 'OC'],
    logs: {
      done: (count) => (count === 1 ? '1 entidad oculta.' : `${count} entidades ocultas.`)
    }
  },
  show: {
    id: 'show',
    displayName: 'Mostrar',
    aliases: ['MOSTRAR', 'SHOW', 'DESOCULTAR', 'MOS'],
    logs: {
      empty: 'No hay nada para mostrar.',
      done: (count) => (count === 1 ? '1 entidad mostrada.' : `${count} entidades mostradas.`)
    }
  },
  lock: {
    id: 'lock',
    displayName: 'Bloquear',
    aliases: ['BLOQUEAR', 'LOCK', 'BLQ'],
    logs: {
      done: (count) => (count === 1 ? '1 entidad bloqueada.' : `${count} entidades bloqueadas.`)
    }
  },
  unlock: {
    id: 'unlock',
    displayName: 'Desbloquear',
    aliases: ['DESBLOQUEAR', 'UNLOCK', 'DESBLQ'],
    logs: {
      empty: 'No hay nada para desbloquear.',
      done: (count) => (count === 1 ? '1 entidad desbloqueada.' : `${count} entidades desbloqueadas.`)
    }
  },
  group: {
    id: 'group',
    displayName: 'Agrupar',
    aliases: ['AGRUPAR', 'GROUP', 'GRP'],
    logs: {
      empty: 'Seleccioná al menos 2 entidades para agrupar.',
      done: (count) => `Grupo creado con ${count} entidades.`
    }
  },
  ungroup: {
    id: 'ungroup',
    displayName: 'Desagrupar',
    aliases: ['DESAGRUPAR', 'UNGROUP', 'UNGRP'],
    logs: {
      empty: 'No hay entidades agrupadas en la selección.',
      done: (count) => (count === 1 ? '1 entidad desagrupada.' : `${count} entidades desagrupadas.`)
    }
  }
};

export const SYSTEM_MESSAGES_CATALOG = {
  cancelled: 'Cancelado',
  completed: 'Terminado',
  unknownCommand: (rawText) => `Comando desconocido: "${rawText}"`,
  editModeStarted: ({ summary, append }) =>
    append
      ? `[EDICIÓN] Agregado a edición: ${summary}.`
      : `[EDICIÓN] Modo edición iniciado: ${summary}.`,
  editModeEnded: ({ suffix }) => `[EDICIÓN] Modo edición finalizado${suffix}.`
};
