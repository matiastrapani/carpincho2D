# ARCHITECTURE.md — Reglas Inviolables del Proyecto CAD

## Guías Especializadas y Contratos (Consultar según la tarea)
- **`areas.yaml`**: Mapa oficial de pertenencia de archivos por área. Todo archivo nuevo o reubicado debe registrarse en su única área correspondiente.
- **`TOOLS_GUIDELINES.md`**: Leer antes de crear o modificar herramientas interactivas, reglas de capas en Paper.js, previsualizaciones geométricas en `hudLayer` o cálculos/renderizado de OSNAP.
- **`CONSOLE_GUIDE.md`**: Leer antes de modificar `ConsoleManager`, `InputDispatcher`, `CommandInputParser`, `config/cadCatalog.js` o los pasos, opciones y logs de cualquier herramienta.
- **`UI_GUIDELINES.md`**: Leer antes de crear o modificar paneles HTML, hojas CSS, tooltips, popovers con vista previa, overlays DOM del HUD o controles de edición continua.

## 1. Única Fuente de Verdad (Estado Centralizado)
- **Entidades del dibujo:** `CADService.entities` es la única lista oficial de objetos en el lienzo.
- **Selección y edición:** `SelectionManager` es el único dueño de `selectedEntities`, `selectedSegments`, `editingEntities` y `selectedHandles`.
- **Capas:** `LayerManager` es el único dueño de la estructura y visibilidad/bloqueo de capas.
- **Catálogo y consola:** `CAD_CATALOG` (`config/cadCatalog.js`) es la única fuente de nombres, alias, prompts, opciones y mensajes de comandos/herramientas; `ConsoleManager` es el único dueño del estado del prompt y la agrupación del historial.
- **Prohibido en UI:** Ningún panel (`PropertyPanelUI`, `LayerPanelUI`, etc.) puede guardar copias propias de arrays de entidades o selección. Deben leer en vivo mediante getters y suscribirse a cambios (`subscribe` / `refresh`).
- **Frontera de Dominio Única (Cero Adaptadores):** Todo subsistema debe operar sobre un único tipo de entidad acordado en su contrato. Queda prohibido mezclar representaciones (`BaseEntity` vs. `paper.Item`) o introducir adaptadores defensivos (`ent?.paperItem || ent`) en herramientas, handlers o vistas. Toda migración de modelo se ejecuta de abajo hacia arriba: primero se completa la interfaz en `BaseEntity` y los motores/comandos consumidores, y recién al final se conmuta el almacenamiento en `CADService` y `SelectionManager`.

## 2. Reglas de Capas y Selección
- **Separación Capa Lógica vs. Capa Visual:** La pertenencia lógica de cualquier entidad (visibilidad, bloqueo, color `BYLAYER` y exportación) se rige exclusivamente por `entity.data.layerId` en `LayerManager`. Las entidades punto (`data.isPointEntity`) residen visualmente en `pointsLayer` (por encima de `nodesLayer`) sin importar su capa lógica; ningún comando debe moverlas dentro de `layer.paperGroup`.
- **Inmutabilidad de `activeLayer` y Constantes:** Usar siempre `CANVAS_LAYERS` y `DEFAULT_LAYER_ID` (`config/cadConstants.js`) en lugar de strings mágicos (`'drawLayer'`, `'hudLayer'`, `'0'`). Prohibido mutar `paper.project.activeLayer` durante el renderizado de grillas, previews o marcadores: instanciar con `{ insert: false }` e insertar vía `targetLayer.addChild(...)` o `insertChild(...)`.
- Ninguna entidad perteneciente a una capa **bloqueada** (`locked: true`) u **oculta** (`visible: false`) puede ser seleccionada, editada ni incluida en selección por recuadro.
- Si una capa se oculta o bloquea, los paneles deben filtrar automáticamente esas entidades sin borrarlas del lienzo.

## 3. Historial Undo / Redo (Patrón Command)
- Toda acción que cree, modifique, mueva, recorte o borre entidades o propiedades debe ejecutarse a través de una clase `Command` (`cadService.executeCommand(cmd)`).
- Todo `Command` debe estar soportado en `CADService._describeCommand(command)` para que `_handleHistoryTransaction` registre automáticamente su ejecución, `undo` (`[DESHACER]`) y `redo` (`[REHACER]`) en consola, respetando la agrupación activa por herramienta.
- Al borrar o deshacer (`undo`), los comandos deben limpiar el estado de selección usando los métodos oficiales de `SelectionManager` (`deselectEntity`, `deselectAllEditingEntities`), nunca manipulando arrays directamente.
- Todo popover o diálogo con vista previa en vivo debe aislar su propio historial local (`Ctrl+Z` / `Ctrl+Y`), despachar **un único `Command` compuesto** al confirmar/cerrar y revertir al *snapshot* inicial con `Escape` sin ensuciar el historial global.

## 4. Separación UI / Lógica CAD
- Ningún panel HTML ni herramienta de UI puede modificar directamente propiedades geométricas o visuales de Paper.js (`entity.strokeColor = ...`, `entity.position = ...`).
- La UI **solo dispara intenciones** (`cadService.executeCommand(...)` o llamadas a servicios centrales). La modificación real ocurre exclusivamente dentro de los Comandos o Servicios *(excepción: previsualización temporal durante un arrastre activo)*.
- Las etiquetas dinámicas de cotas/ángulos sobre el lienzo se renderizan como overlays DOM (`HUDManager` / `.hud-feedback-label`) y nunca como `paper.PointText`.

5. Higiene de Código, Memoria y Tamaño
- **Cero Listeners Huérfanos:** Todo `addEventListener` global (`window`, `document`) o en elementos persistentes debe guardar su referencia (`bound`) y removerse explícitamente en `cleanup()` / `destroy()`.
- **Sin Encubrimiento de Errores:** Prohibido abusar del encadenamiento opcional (`?.`) para ocultar dependencias rotas. Si un servicio obligatorio falta, debe fallar de forma visible o validarse al inicio.
- **Diseño para Escalabilidad (Cero Parches):** Prohibido resolver fallos mediante parches puntuales, condicionales por caso borde o lógica duplicada en llamadores. Cuando un mismo problema afecta a dos o más módulos, debe resolverse en la abstracción o servicio central dueño de esa responsabilidad.
- **Límite de Tamaño y Grafo Acíclico (Anti-Archivos Dios):** Ningún archivo JS o CSS nuevo debe superar las **300–350 líneas**, ni introducir dependencias circulares entre módulos ES. Los orquestadores existentes que ya alcanzan ese umbral (`CADRuntime.js`, `ConsoleManager.js`, `InputDispatcher.js`) tienen prohibido recibir lógica nueva directa: toda extensión debe delegarse a submódulos o handlers con responsabilidad única.
- **Aislamiento en Módulos Nuevos:** Prohibido invocar `paper` o `window.paper` ni usar `window.*` directamente en módulos nuevos o refactorizados; todas las dependencias entran por `constructor` o `this.runtime.paper`.

## 6. Protocolo de Trabajo IA <-> Usuario
1. **Plan antes de código:** Antes de escribir JS, explicar en español qué archivos y métodos se tocan (acotado al mínimo indispensable, idealmente 1–2 archivos por paso), por qué es la solución definitiva y qué puede verse afectado. Esperar aprobación explícita. Indicar explicitamente que se necesita y cuales son los archivos requeridos para el paso separados por comas ", ". no incluir otro tipo de separador (y, o) ni explicacion en la lista, tiene que estar lista para copiar y pegar en un script. Si ya se tienen los archivos no se pasa la lista.
2. **Formato de Salida (`Unified Diff`):** Una vez aprobado el plan, responder con un único bloque de código en formato `diff` compatible con `git apply` y scripts automáticos de parcheo, cumpliendo estrictamente:
   - **Encabezados:** Usar siempre `--- a/ruta/relativa/archivo.ext` y `+++ b/ruta/relativa/archivo.ext` respetando la ruta exacta del encabezado `ARCHIVO:` proporcionado (para archivos nuevos: `--- /dev/null` y `+++ b/ruta/relativa/nuevo.ext`).
   - **Contexto exacto:** Cada hunk (`@@ ... @@`) debe incluir exactamente 3 líneas de contexto sin modificar arriba y 3 líneas de contexto sin modificar abajo prefijadas con un espacio en blanco (o todas las disponibles hasta el borde si está al inicio o fin del archivo).
   - **Sin abreviaciones:** Prohibido usar marcadores de posición (`// ...`, `/* ... */`, `# ...`) para resumir código existente dentro de un hunk.
   - **Fidelidad de formato:** Respetar exactamente espacios, tabulaciones, saltos de línea y líneas en blanco del archivo original.
   - **Bloques independientes:** Separar cambios distantes de un mismo archivo en distintos hunks `@@ ... @@` (si se refactoriza un método completo, reemplazarlo íntegro dentro de su hunk con 3 líneas de contexto antes y después).
3. **Orden de Migración Estructural:** Cuando se evolucione una entidad, motor o contrato compartido, actualizar primero la clase base/servicio y todos sus consumidores directos antes de cambiar el tipo de dato emitido en origen, garantizando que el sistema compile y funcione sin estados intermedios rotos.
4. **Chats atómicos:** Una tarea por chat. Al terminar y verificar en navegador e indicar que probar para verificar los cambios, hacer `git commit` (mencionando los cambios para `areas.yaml` si se crearon o movieron archivos) y abrir chat nuevo adjuntando este `ARCHITECTURE.md`. Hacer un balance de lo que quedaría pendiente de lo que se hizo o se podría mejorar u optimizar.

## 7. Extensibilidad y Contratos Modulares
- **Datos Planos e Invariantes:** Toda propiedad específica de una entidad (`radius`, `width`, `height`, `dashArray`, etc.) debe almacenarse como dato serializable en `entity.data`. La validación de rangos físicos y el recálculo de geometría/handles ocurren en el Servicio o Comando, nunca en la UI.
- **Vistas Componibles de Propiedades:** Prohibido agregar cadenas `if/else` por tipo de entidad en vistas de propiedades; encapsular cada dominio en secciones independientes (`*Section.js` < 250 líneas) protegidas con `_isPreviewing` durante controles continuos (ver `UI_GUIDELINES.md`).
- **Contrato Declarativo de Herramientas:** Prohibido agregar listas de nombres de herramientas (`if (toolName === '...')`) en `CADRuntime`, `ToolManager` o `InputDispatcher`. Toda herramienta declara sus políticas en `BaseTool` (`getSelectionPreserveMode`, `shouldPreserveEditMode`, `shouldClearHudOnActivate`, `getCursorMode`), registra sus textos/opciones en `CAD_CATALOG`, delega el parseo en `CommandInputParser` y reutiliza los handlers oficiales (`BoxSelectHandler`, `SelectionMenuHandler`, `HandleSelectionHandler`, `SegmentEditHandler`, `MixedDragSession`) (ver `TOOLS_GUIDELINES.md` y `CONSOLE_GUIDE.md`).