Auditemos ahora el Área **[NÚMERO]: [NOMBRE DEL ÁREA]** siguiendo estrictamente `ARCHITECTURE.md`, `UI_GUIDELINES.md`, `TOOLS_GUIDELINES.md` y `CONSOLE_GUIDE.md`.

Te adjunto los archivos de esta área: `[LISTA DE ARCHIVOS]`.

Genera el reporte con esta estructura exacta:
1. **Veredicto del Área:** Estado general frente a las guías.
2. **Lo que está bien resuelto:** Piezas que cumplen correctamente los contratos y no deben tocarse.
3. **Autocrítica y Detección de "Parches" / Riesgos Reales:** Revisión quirúrgica de acoplamientos, manejo de errores (`?.`), mutaciones indebidas en UI/Paper.js, fugas de listeners, uso de `window`, strings mágicos o fallbacks encubiertos.
4. **Backlog Accionable (Mapeo 1 a 1 en formato Markdown listo para copiar y pegar):** Cada hallazgo del punto 3 debe convertirse en un ítem `[PENDIENTE]` con prefijo `[SIGLA-01]`, indicando:
   - **Archivo y métodos afectados**
   - **Problema detectado** (con el contexto técnico necesario para reconstruirlo después sin releer todo)
   - **Solución requerida**
   - **Criterio de aceptación**

No escribas código de implementación todavía; solo el diagnóstico y el backlog.

# Backlog de Auditoría — Área 1: Capas
**Archivos auditados:** `LayerManager.js`, `LayerCommands.js`, `LayerPanelUI.js`, `LayerColorHandler.js`, `LayerDeleteModal.js`, `LayerRowBuilder.js`, `LayerDragDropHandler.js`.

---

## [PENDIENTE] CAP-01: Snapshots mutables en comandos de historial (`DeleteLayerCommand` y `ReorderLayersCommand`)
* **Archivo y métodos afectados:** `services/commands/LayerCommands.js` -> `DeleteLayerCommand` (`constructor`, `undo`) y `ReorderLayersCommand` (`constructor`, `execute`, `undo`).
* **Problema detectado:** Se guarda `Array.from(this.manager.layers.entries())` copiando solo el `Map`, pero manteniendo referencias directas a los objetos `layerData` vivos. Cuando `deleteLayer()` anula `layer.paperGroup = null` o se mutan propiedades de capa entre transacciones, el snapshot del historial comparte estado mutable con las capas activas.
* **Solución requerida:** Clonar por valor cada objeto de capa al capturar `oldEntries` / `newEntries` (`[id, { ...layer, paperGroup: null }]`) y reconstruir las referencias visuales mediante `this.manager.ensureLayerGroups()` al restaurar.
* **Criterio de aceptación:** Al eliminar o reordenar capas y ejecutar `Ctrl+Z` / `Ctrl+Y` múltiples veces, las capas restauradas conservan intactos su `name`, `color`, `opacity`, `strokeWidth`, `visible`, `locked` y su `paperGroup` válido en `drawLayer`.

## [PENDIENTE] CAP-02: Eliminar parche legado `useColorByLayer` en `LayerManager`
* **Archivo y método afectados:** `services/LayerManager.js` -> `LayerManager.assignEntityToLayer(entity, layerId)`.
* **Problema detectado:** Existe una comprobación redundante de compatibilidad antigua: `if (entity.data.useColorByLayer !== false && entity.data.colorByLayer !== false)`. El estándar oficial del proyecto es `entity.data.colorByLayer`.
* **Solución requerida:** Eliminar la condición `entity.data.useColorByLayer !== false` y dejar únicamente `entity.data.colorByLayer !== false` (verificando previamente con búsqueda global que ningún módulo escriba `useColorByLayer`).
* **Criterio de aceptación:** Ningún archivo del dominio de Capas referencia `useColorByLayer` y la asignación de color `BYLAYER` funciona idénticamente.

## [PENDIENTE] CAP-03: Inicializar `opacity: 1` por defecto en el modelo de capas
* **Archivo y métodos afectados:** `services/LayerManager.js` -> `LayerManager.createLayer()` y `LayerManager.initDefaultLayers()`.
* **Problema detectado:** Al crear una capa, la propiedad `opacity` no se inicializa en `layerData` (queda `undefined`). Esto obliga a `LayerRowBuilder`, `LayerColorHandler` y `UpdateLayerPropertyCommand` a repetir fallbacks defensivos (`layer.opacity !== undefined ? layer.opacity : 1`).
* **Solución requerida:** Incluir `opacity = 1` en los parámetros de `createLayer()` y asignarlo explícitamente en `layerData` (normalizado en rango `0..1`).
* **Criterio de aceptación:** Toda instancia de capa en `LayerManager.layers` posee `typeof layer.opacity === 'number'` desde su creación.

## [PENDIENTE] CAP-04: Extraer strings mágicos de capas (`'0'`, `'drawLayer'`, `'pointsLayer'`)
* **Archivos y métodos afectados:** `services/LayerManager.js` (`constructor`, `initDefaultLayers`, `resetLayers`, `createLayer`, `syncZOrder`, `updateLayerProperty`, `getActiveLayer`, `isEntityVisible`, `isEntityInteractive`, `assignEntityToLayer`, `ensureLayerGroups`) y `ui/components/LayerRowBuilder.js` (`buildRow`).
* **Problema detectado:** Los literales `'0'`, `'drawLayer'` y `'pointsLayer'` aparecen hardcodeados más de 15 veces en el módulo, violando `ARCHITECTURE.md §5`.
* **Solución requerida:** Definir `DEFAULT_LAYER_ID = '0'` y `CANVAS_LAYERS = { DRAW: 'drawLayer', NODES: 'nodesLayer', POINTS: 'pointsLayer', HUD: 'hudLayer' }` en un módulo de constantes compartidas (`config/cadConstants.js` o `config/cadTheme.js`) y reemplazar los literales.
* **Criterio de aceptación:** Cero strings mágicos de ID de capa base o nombres de capas de Paper.js dentro de `LayerManager.js` y `LayerRowBuilder.js`.

## [PENDIENTE] CAP-05: Sanitizar el nombre de capa al renderizar `<input>` en `LayerRowBuilder`
* **Archivo y método afectados:** `ui/components/LayerRowBuilder.js` -> `LayerRowBuilder.buildRow(layer, activeId, canDelete)`.
* **Problema detectado:** `displayName` se interpola directamente dentro de un template string HTML (`value="${displayName}"`). Si un usuario nombra una capa con comillas dobles (ej. `Muro "A"`), se rompe el atributo `value` del `<input>` en el DOM.
* **Solución requerida:** Asignar `row.querySelector('[data-field="name"]').value = displayName` vía propiedad DOM después de construir `row.innerHTML` (o escapar caracteres HTML `&`, `"`, `<`, `>`).
* **Criterio de aceptación:** Renombrar una capa incluyendo comillas dobles o caracteres especiales renderiza y edita el texto completo sin truncar el atributo HTML.

# Backlog de Auditoría — Área 2: Propiedades
**Archivos auditados:** `PropertyManager.js`, `PropertyPanelUI.js`, `PropertySingleView.js`, `PropertyBatchView.js`, `PropertyDefaultsView.js`, `PropertyControls.js`, `BatchSelectionAnalyzer.js`, `PropertyColorHandler.js`.

---

## [PENDIENTE] PROP-01: Corregir fallback de grosor de trazo (`1` -> `0`) en `BatchSelectionAnalyzer`
* **Archivo y función afectados:** `ui/components/BatchSelectionAnalyzer.js` -> `analyzeBatchSelection(selectedEntities, context)`.
* **Problema detectado:** Cuando `widthByLayer` es verdadero y `layerOfEnt.strokeWidth` es `undefined` (o `ent.strokeWidth` es `undefined`), `analyzeBatchSelection` hace fallback a `1`, contradiciendo `PropertyManager.getResolvedStrokeWidth()` y `LayerManager` donde el grosor base sin definir es `0` (`-`). Esto provoca que la selección múltiple muestre `1.0` en lugar de `-`.
* **Solución requerida:** Cambiar ambos fallbacks de grosor (`: 1`) a `: 0` para alinearlos con `PropertyManager.getResolvedStrokeWidth()`.
* **Criterio de aceptación:** Al seleccionar múltiples entidades con grosor `0` (`BYLAYER` o personalizado en `0`), el campo Grosor en lote muestra `-` en lugar de `1.0`.

## [PENDIENTE] PROP-02: Sincronizar modo y símbolo `%` de opacidad en selección en lote (`PropertyBatchView` y `PropertyColorHandler`)
* **Archivos y métodos afectados:** `ui/components/PropertyColorHandler.js` (`openForBatch`) y `ui/components/PropertyBatchView.js` (`render`, `_bindBatchOpacityEvents`).
* **Problema detectado:**
  1. En `PropertyColorHandler.openForBatch`, se invoca `_syncCustomOpacityDOM(null, 'propBatchOpacityInput', null, alphaValue)`, omitiendo actualizar `#propBatchOpacityModeSelect` a `'CUSTOM'` y el color del `<span>%</span>`.
  2. En `PropertyBatchView.render()`, cuando `!s.allSameOpacity`, el `<span>%</span>` no existe en el DOM; al arrastrar (scrub) la opacidad desde estado mixto (`?`), el valor numérico aparece sin el signo `%`.
* **Solución requerida:** Pasar `'propBatchOpacityModeSelect'` y `'propBatchOpacityContainer'` en `openForBatch`, y renderizar siempre el `<span id="propBatchOpacityUnit">` (oculto con `hidden` cuando `!s.allSameOpacity` y visible en `onLiveChange` / `_syncCustomOpacityDOM`).
* **Criterio de aceptación:** Al editar opacidad en lote desde estado mixto o desde el ColorPicker, el selector cambia a `Personalizado` y el símbolo `%` se muestra en blanco junto al valor.

## [PENDIENTE] PROP-03: Delegar filtro de interactividad y normalización de defaults en `PropertyPanelUI` y `PropertyManager`
* **Archivos y métodos afectados:** `ui/PropertyPanelUI.js` (`selectedEntities`, `_bindSubscriptions`, `_ensureDefaultSettings`) y `services/PropertyManager.js` (`constructor`, `resetDefaultSettings`).
* **Problema detectado:**
  1. `PropertyPanelUI.selectedEntities` duplica la lógica de comprobación de visibilidad/bloqueo de capa en lugar de usar `layerManager.isEntityInteractive(ent)`.
  2. `PropertyPanelUI._ensureDefaultSettings()` muta `propertyManager.defaultSettings` desde la capa de UI.
  3. `_bindSubscriptions()` usa el fallback ambiguo `this.service?.selectionManager || this.utils?.selectionManager`.
* **Solución requerida:** Delegar el filtrado de `selectedEntities` en `layerManager.isEntityInteractive(ent)` (además de `Boolean(ent?.parent)`), garantizar la integridad de `defaultSettings` dentro de `PropertyManager` eliminando `_ensureDefaultSettings()` de la UI, y usar `this.service.selectionManager` directamente.
* **Criterio de aceptación:** `PropertyPanelUI` no muta `defaultSettings` ni reimplementa reglas de visibilidad de capas.

## [PENDIENTE] PROP-04: Extraer helpers compartidos de vistas de propiedades y reducir tamaño de `Single`/`Batch`/`Defaults`
* **Archivos y métodos afectados:** `ui/components/PropertySingleView.js`, `ui/components/PropertyBatchView.js`, `ui/components/PropertyDefaultsView.js` (y nuevo helper `ui/components/PropertyViewHelpers.js`).
* **Problema detectado:** Las tres vistas superan las 310 líneas (al límite de `ARCHITECTURE.md §5`) y duplican `_escapeHtml`, el wiring de scrub de opacidad y el wiring de select/scrub de grosor.
* **Solución requerida:** Extraer `escapeHtml` y los builders compartidos de binding de opacidad/grosor a un módulo `PropertyViewHelpers.js` (< 150 líneas), dejando cada vista por debajo de ~220 líneas y lista para futuras secciones componibles (`UI_GUIDELINES.md §2`).
* **Criterio de aceptación:** Ningún archivo de vista de propiedades supera las 250 líneas y se elimina la duplicación de `_escapeHtml` y bindings de scrub.

## [PENDIENTE] PROP-05: Limpiar dropdowns flotantes al cerrar/ocultar panel en `PropertyControls`
* **Archivo y métodos afectados:** `ui/components/PropertyControls.js` (`convertSelectsToCustom`, `closeAllDropdowns`).
* **Problema detectado:** Los `.cad-custom-dropdown` agregados a `document.body` solo se eliminan en `cleanup()` (destrucción total) o en el siguiente ciclo de `convertSelectsToCustom()`. Si el contenedor se vacía o el panel se colapsa, los nodos quedan en `document.body`.
* **Solución requerida:** Asociar los dropdowns creados al contenedor o purgar los desconectados (`!d._triggerEl?.isConnected`) también dentro de `closeAllDropdowns()` y al vaciar `fieldsContainer` en `PropertyPanelUI.refresh()`.
* **Criterio de aceptación:** Al cambiar de selección o colapsar el panel de propiedades, `document.querySelectorAll('.cad-custom-dropdown')` contiene únicamente los dropdowns activos visibles en el DOM actual.


# Backlog de Auditoría — Área 3: Color Picker
**Archivos auditados:** `ColorPickerPopover.js`, `ColorCanvasWidgets.js`, `ColorMath.js`, `ColorPickerHistory.js`, `ColorPickerTemplate.js`.

---

## [PENDIENTE] COL-01: Evitar pérdida de precisión por redondeo prematuro en conversiones de `ColorMath`
* **Archivo y métodos afectados:** `ui/components/ColorMath.js` -> `rgbToHsb`, `hsbToHsl`, `hslToHsb`, `formatDisplay`.
* **Problema detectado:** `rgbToHsb`, `hsbToHsl` y `hslToHsb` ejecutan `Math.round()` en los valores internos de retorno (`h`, `s`, `b`, `l`). Al escribir valores en `RGB` o `HSL` o alternar entre pestañas de formato, se acumula error de redondeo y el color se desplaza ligeramente.
* **Solución requerida:** Mantener precisión decimal en las funciones matemáticas puras (`rgbToHsb`, `hsbToHsl`, `hslToHsb`) y aplicar `Math.round()` únicamente en `formatDisplay()` al formatear la cadena visible en el `<input>`.
* **Criterio de aceptación:** Convertir un color `HEX -> RGB -> HSL -> HSB -> HEX` mantiene exactamente el mismo valor hexadecimal original sin deriva de tono ni saturación.

## [PENDIENTE] COL-02: Posicionamiento inteligente arriba/abajo en `ColorPickerPopover.render()`
* **Archivo y método afectados:** `ui/components/ColorPickerPopover.js` -> `ColorPickerPopover.render()`.
* **Problema detectado:** `topPos` calcula siempre `rect.bottom + 6` clampeado a `window.innerHeight - 410`. Cuando el botón disparador está en la zona inferior del panel lateral, el popover se superpone sobre el propio botón disparador y los controles vecinos.
* **Solución requerida:** Medir la altura real del popover tras insertarlo (`popover.offsetHeight`) y posicionarlo por encima de `anchorEl` (`rect.top - height - 6`) cuando no haya espacio suficiente debajo, manteniendo el clamp seguro dentro del viewport.
* **Criterio de aceptación:** Al abrir el Color Picker desde controles ubicados cerca del borde inferior de la ventana, el popover se despliega hacia arriba sin tapar el botón origen ni salirse del viewport.

## [PENDIENTE] COL-03: Unificar fallback de color por defecto en `ColorMath.normalizeToHex()` con `CAD_THEME`
* **Archivo y método afectados:** `ui/components/ColorMath.js` -> `ColorMath.normalizeToHex(color, fallback)`.
* **Problema detectado:** El parámetro por defecto `fallback = '#FFFFFF'` está hardcodeado en lugar de tomar el token de `CAD_THEME.properties.defaultColor` (`UI_GUIDELINES.md §1`).
* **Solución requerida:** Importar `CAD_THEME` en `ColorMath.js` y usar `CAD_THEME.properties.defaultColor` como valor por defecto del parámetro `fallback`.
* **Criterio de aceptación:** `ColorMath.js` no contiene colores fallback hardcodeados fuera de `CAD_THEME`.

## [PENDIENTE] COL-04: Homogeneizar limpieza de listeners en `ColorCanvasWidgets.attachModalDrag()`
* **Archivo y métodos afectados:** `ui/components/ColorCanvasWidgets.js` (`attachModalDrag`, `cancelDrags`) y `ui/components/ColorPickerPopover.js` (`render`).
* **Problema detectado:** A diferencia de `attachDrag()` que devuelve una función `cleanup()` registrada en `_dragCancelers`, `attachModalDrag()` no retorna función de desmontaje para sus listeners en `headerEl`.
* **Solución requerida:** Hacer que `attachModalDrag()` retorne una función de limpieza que remueva los listeners de `headerEl` y registrar dicha función en `widgets._dragCancelers` (o un `cleanup()` dedicado llamado en `ColorPickerPopover.close()`).
* **Criterio de aceptación:** Todos los listeners registrados por `ColorCanvasWidgets` se remueven explícitamente en `ColorPickerPopover.close()`.


# Backlog de Auditoría — Área 4: Osnaps
**Archivos auditados:** `OsnapEngine.js`, `OsnapGeometryMath.js`, `OsnapCurveExtrema.js`, `OsnapPathSolvers.js`, `OsnapPrimitiveSolvers.js`, `TangentSolver.js`, `SnapMarkerRenderer.js`.

---

## [PENDIENTE] OSN-01: Importar `buildRasterContourPath` en `OsnapGeometryMath.js`
* **Archivo y función afectados:** `services/engines/OsnapGeometryMath.js` -> `collectExtendedOsnapCandidates(...)`.
* **Problema detectado:** La línea 302 llama a `buildRasterContourPath(raster)` como fallback cuando no se provee `rasterContourMap`, pero la función no está importada desde `./OsnapPrimitiveSolvers.js`, lo que provoca un `ReferenceError` latente si se invoca `collectExtendedOsnapCandidates` de forma aislada.
* **Solución requerida:** Importar `{ buildRasterContourPath }` desde `./OsnapPrimitiveSolvers.js` en `OsnapGeometryMath.js`.
* **Criterio de aceptación:** Llamar a `collectExtendedOsnapCandidates` con `rasterTargets` y `rasterContourMap = null` funciona sin errores ni dependencias no declaradas.

## [PENDIENTE] OSN-02: Eliminar referencias globales a `paper` inyectando la instancia en el motor OSNAP
* **Archivos y métodos afectados:** `services/engines/OsnapEngine.js`, `OsnapGeometryMath.js`, `OsnapPathSolvers.js`, `OsnapPrimitiveSolvers.js`, `OsnapCurveExtrema.js`, `TangentSolver.js` y `ui/SnapMarkerRenderer.js`.
* **Problema detectado:** Todos los módulos del motor usan el global `paper` directamente (`paper.view`, `paper.Point`, `paper.Path`, `paper.Raster`), violando `ARCHITECTURE.md §5` (aislamiento de dependencias por constructor/parámetro).
* **Solución requerida:** Resolver `this.paper = cadService.paper || cadService.utils?.paper` en el constructor de `OsnapEngine` (validando su existencia) y pasarlo a los solvers y a `SnapMarkerRenderer.render(group, point, type, zoom, paper)`.
* **Criterio de aceptación:** Ningún archivo de `services/engines/Osnap*.js`, `TangentSolver.js` ni `SnapMarkerRenderer.js` referencia `paper` como variable global implícita.

## [PENDIENTE] OSN-03: Extraer helper compartido `getCircleRadius()` y constante `CANVAS_LAYERS.HUD`
* **Archivos y métodos afectados:** `services/engines/OsnapGeometryMath.js`, `OsnapPrimitiveSolvers.js`, `TangentSolver.js` y `OsnapEngine.js` (`_collectTargetGroups`).
* **Problema detectado:**
  1. El fallback `circle.data?.radius || (circle.bounds.width / 2)` está duplicado en 6 lugares distintos.
  2. `OsnapEngine._collectTargetGroups` hardcodea el literal `'hudLayer'`.
* **Solución requerida:** Exportar un helper puro `getCircleRadius(circle)` (en `OsnapGeometryMath.js` o un módulo geométrico común) y reemplazar `'hudLayer'` por la constante centralizada `CANVAS_LAYERS.HUD`.
* **Criterio de aceptación:** Cálculo de radio de círculo unificado en una sola función y cero literales `'hudLayer'` en `OsnapEngine.js`.

## [PENDIENTE] OSN-04: Evitar instanciar `paper.Path` temporales en cada `mousemove` para Rasters
* **Archivo y funciones afectados:** `services/engines/OsnapPrimitiveSolvers.js` (`buildRasterContourPath`, `collectPrimitiveOsnapCandidates`) y `services/engines/OsnapEngine.js` (`calculateOsnap`).
* **Problema detectado:** En cada movimiento de ratón con imágenes en escena, `buildRasterContourPath` crea y destruye un `new paper.Path` con 4 segmentos solo para evaluar las 4 esquinas y 4 aristas rectas del rectángulo transformado del raster.
* **Solución requerida:** Representar el contorno del raster como geometría ligera de 4 vértices/segmentos planos (o cachear el `paper.Path` por `raster.id` + `raster.matrix.values` invalidando solo cuando cambie la matriz), evitando alocaciones de Paper.js en cada frame.
* **Criterio de aceptación:** Mover el cursor sobre imágenes no crea ni destruye objetos `paper.Path` en cada evento `mousemove`.

## [PENDIENTE] OSN-05: Limpiar variable muerta en `SnapMarkerRenderer` y acotar `TangentSolver.js` (< 350 líneas)
* **Archivos afectados:** `ui/SnapMarkerRenderer.js` (`render`) y `services/engines/TangentSolver.js`.
* **Problema detectado:**
  1. `SnapMarkerRenderer.js` define `const openOutlineWidth = strokeWidth + 2 * outlinePx;` sin usarla.
  2. `TangentSolver.js` tiene 373 líneas, superando el límite de 350 líneas definido en `ARCHITECTURE.md §5`.
* **Solución requerida:** Eliminar `openOutlineWidth` en `SnapMarkerRenderer.js` y extraer las funciones matemáticas puras (`shortestAngleDiff`, `getCurveOffsetAtTime`, `isTrulyCurved`, `_residual`, `_refineRoot`) a un helper `TangentMath.js` (< 120 líneas) para dejar `TangentSolver.js` alrededor de 260 líneas.
* **Criterio de aceptación:** Sin variables sin usar en `SnapMarkerRenderer.js` y `TangentSolver.js` por debajo de 300 líneas.


# Backlog de Auditoría — Área 5: Dibujo
**Archivos auditados:** `BaseTool.js`, `LineTool.js`, `PolylineTool.js`, `CircleTool.js`, `BezierTool.js`, `SplineTool.js`, `TangentLineTool.js`, `TangentPreviewRenderer.js`, `ToolManager.js`, `EntityCommands.js`.

---

## [PENDIENTE] DIB-01: Evitar spread superficial de `cadService` en `TangentLineTool` y modularizar `TangentLineTool.js` (< 350 líneas)
* **Archivo y métodos afectados:** `tools/TangentLineTool.js` (`onMouseDown`, `_resolveTangentPair`, `_computeMetrics`) y `services/engines/TangentSolver.js`.
* **Problema detectado:**
  1. `TangentLineTool.js` tiene 449 líneas, superando el límite de 350 líneas de `ARCHITECTURE.md §5`.
  2. En `onMouseDown` se usa `{ ...this.service, entities: [ent] }`, lo que destruye los métodos del prototipo de `CADService`.
* **Solución requerida:** Permitir pasar `candidateEntities` opcional a `TangentSolver.pickCurvedTargetAt(cadService, point, tolerance, layerManager, candidateEntities)` sin clonar `this.service`, y extraer la resolución iterativa de pares tangentes a `TangentSolver.solveConvergentPair(...)`, dejando `TangentLineTool.js` bajo ~310 líneas.
* **Criterio de aceptación:** `TangentLineTool.js` tiene menos de 350 líneas y nunca realiza spread `{ ...this.service }`.

## [PENDIENTE] DIB-02: Extraer clase base intermedia `MultiVertexTool` para `PolylineTool`, `SplineTool` y `BezierTool`
* **Archivos afectados:** `tools/PolylineTool.js`, `tools/SplineTool.js`, `tools/BezierTool.js` (y nuevo `tools/MultiVertexTool.js`).
* **Problema detectado:** `BezierTool.js` tiene 370 líneas (superando el límite de 350 líneas) y las tres herramientas de trazado multivértice duplican `redoVertices`, `_getCursorDirection()`, `onContextMenu()`, `clearPreviews()` y el ciclo `onUndo`/`onRedo` de vértices.
* **Solución requerida:** Crear `MultiVertexTool extends BaseTool` con la gestión común de vértices, `redoVertices`, dirección de cursor y cancelación/finalización contextual, dejando `BezierTool.js` por debajo de ~260 líneas y reduciendo la duplicación en `PolylineTool` y `SplineTool`.
* **Criterio de aceptación:** `BezierTool.js` queda por debajo de 300 líneas y el manejo de historial local de vértices vive en un único lugar.

## [PENDIENTE] DIB-03: Unificar cálculo de métricas polares (`computeSegmentMetrics`) y consolidar `EntityCommands.js`
* **Archivos afectados:** `tools/BaseTool.js`, `tools/LineTool.js`, `tools/TangentLineTool.js` y `services/commands/EntityCommands.js`.
* **Problema detectado:**
  1. `_computeMetrics(fromPt, toPt)` está duplicado en `LineTool.js` y `TangentLineTool.js`.
  2. En `EntityCommands.js`, `AddLineCommand` y `AddPointCommand` duplican la lógica de `AddEntityCommand`, `ImportSVGCommand.getDescription()` referencia la propiedad inexistente `this.importedEntities`, e `ImportSVGCommand.undo()` omite `layerManager.syncZOrder()`.
* **Solución requerida:** Mover `computeSegmentMetrics(fromPt, toPt)` a `BaseTool` (o helper geométrico), hacer que `AddLineCommand` y `AddPointCommand` extiendan `AddEntityCommand` (conservando sus nombres de clase por compatibilidad), limpiar `this.importedEntities` y añadir `layerManager?.syncZOrder()` en `ImportSVGCommand.undo()`.
* **Criterio de aceptación:** Sin duplicación de cálculo de ángulo/longitud ni lógica repetida de inserción/undo en `EntityCommands.js`.

## [PENDIENTE] DIB-04: Desacoplar manipulación directa del DOM en `ToolManager.js` y `BaseTool.js`
* **Archivos y métodos afectados:** `tools/ToolManager.js` (`updateToolButtonsUI`) y `tools/BaseTool.js` (`setPrompt`, `exitToSelect`, `get paper`).
* **Problema detectado:** `ToolManager.updateToolButtonsUI()` consulta y muta clases CSS del DOM (`.toolbar-submenu`, `[data-tool]`) directamente desde la capa de herramientas (`ARCHITECTURE.md §4`), y `BaseTool` mantiene fallbacks de acceso directo al DOM (`getElementById`) y al global `paper`.
* **Solución requerida:** Delegar la actualización de botones de herramientas mediante un callback/listener UI registrado en `cadUtils` (`this.utils.onToolChanged?.(name)`), delegar el foco del canvas/consola en `consoleManager`/`cadUtils`, y exigir `this.utils.paper` sin fallback global implícito.
* **Criterio de aceptación:** `ToolManager.js` no contiene llamadas a `document.querySelectorAll` y `BaseTool.js` no depende del global `paper` ni manipula elementos DOM directamente.

## [PENDIENTE] DIB-05: Resetear `isAsymmetric` en `BezierHandleController.reset()` y evitar deriva en escala de nodos guía
* **Archivo y métodos afectados:** `tools/curve/BezierHandleController.js` (`reset`, `renderPreview`).
* **Problema detectado:**
  1. `reset()` no restablece `this.isAsymmetric = false`, por lo que el modo asimétrico persiste entre sesiones distintas de `BezierTool` tras cancelar o reiniciar la herramienta.
  2. `renderPreview()` actualiza el tamaño de `circleOut` y `circleIn` mutando `dot.bounds.width` / `height` repetidamente en cada frame de `mousemove`.
* **Solución requerida:** Restablecer `this.isAsymmetric = false` dentro de `reset()` y escalar `circleOut`/`circleIn` de forma determinista respecto a su diámetro actual (`const curW = dot.bounds.width; if (curW > 0) dot.scale((r * 2) / curW)`).
* **Criterio de aceptación:** Al reiniciar `BezierTool`, los tiradores arrancan siempre en modo simétrico y los marcadores circulares mantienen tamaño exacto a cualquier nivel de zoom.


# Backlog de Auditoría — Área 6: Edición / Seleccion
**Archivos auditados:** `SelectTool.js`, `BoxSelectHandler.js`, `SelectionDragHandler.js`, `SegmentEditHandler.js`, `HandleSelectionHandler.js`, `ParametricGripHandler.js`, `SelectionMenuHandler.js`, `EditModeMenuResolver.js`, `SelectKeyHandler.js`, `MixedDragSession.js`, `CommandSelectionHandler.js`, `SelectionManager.js`, `TransformCommands.js`, `SelectionRenderEngine.js`.

---

## [PENDIENTE] EDI-01: Corregir `TransformEntityCommand.getDescription()` en `TransformCommands.js`
* **Archivo y método afectado:** `services/commands/TransformCommands.js` (`TransformEntityCommand.getDescription`).
* **Problema detectado:** `TransformEntityCommand.getDescription()` es un copia-pega de `MoveCommand.getDescription()` que lee `this.moveData` (inexistente en `TransformEntityCommand`), reportando siempre `"MOVER — 1 entidad"` en el historial y consola en lugar del nombre y acción de la entidad paramétrica (`this.entity`).
* **Solución requerida:** Reescribir `TransformEntityCommand.getDescription()` usando `this.entity?.name || 'Entidad paramétrica'` con etiqueta apropiada (`tag: 'TRANSFORMAR'` o `'EDITAR'`, `label: entityName`, `historyLabel: 'Transformación de ...'`).
* **Criterio de aceptación:** Al modificar un grip paramétrico y hacer Undo/Redo, el historial y la consola muestran el nombre real de la entidad transformada.

## [PENDIENTE] EDI-02: Limpiar tiradores huérfanos en `SelectionManager.deselectEntity()` y consolidar purgas
* **Archivo y métodos afectados:** `services/SelectionManager.js` (`deselectEntity`, `deselectEntities`, `purgeLayerSelection`, `purgeEntitiesSelection`).
* **Problema detectado:**
  1. `deselectEntity()` y `deselectEntities()` limpian `selectedSegments` de la entidad deseleccionada, pero omiten limpiar `selectedHandles` asociados a sus segmentos.
  2. `purgeLayerSelection()` y `purgeEntitiesSelection()` duplican exactamente el mismo bloque de filtrado sobre los 4 arrays de selección.
* **Solución requerida:** Filtrar también `this.selectedHandles` por `h?.segment?.path !== entity` en `deselectEntity`/`deselectEntities`, y extraer un helper privado `_purgeByPredicate(keepEntityFn)` compartido por `purgeLayerSelection` y `purgeEntitiesSelection`.
* **Criterio de aceptación:** Deseleccionar una entidad nunca deja tiradores residuales en `selectedHandles`, y `SelectionManager.js` reduce su tamaño bajo ~390 líneas sin duplicación.

## [PENDIENTE] EDI-03: Eliminar boilerplate `_getPaper()` repetido y desacoplar cursor/inputs en `tools/select/*`
* **Archivos afectados:** `tools/select/ParametricGripHandler.js`, `tools/select/SelectKeyHandler.js`, y los submódulos de `tools/select/*`.
* **Problema detectado:**
  1. `ParametricGripHandler.handleHover()` muta `document.body.style.cursor` directamente (`ARCHITECTURE.md §4`).
  2. `SelectKeyHandler.onKeyDown()` consulta IDs específicos del DOM (`cmdInput`, `cmdInputFloating`).
  3. Diez archivos de `tools/select/` duplican el mismo método `_getPaper()` con fallback al global `paper`.
* **Solución requerida:** Delegar el cambio de cursor en `this.utils.setCursor?.(cursor)` (o `canvasViewportManager`), usar `this.utils.consoleManager?.isConsoleInputElement?.(event.target)` en `SelectKeyHandler`, y exigir `this.utils.paper` (o un helper único en `cadUtils`) eliminando el fallback global `typeof paper !== 'undefined'`.
* **Criterio de aceptación:** Ningún archivo de `tools/select/` accede a `document.body.style.cursor`, IDs de DOM de consola ni al global `paper`.

## [PENDIENTE] EDI-04: Unificar selección de tramos en modo edición (`CommandSelectionHandler` -> `SegmentEditHandler`)
* **Archivos y métodos afectados:** `tools/select/CommandSelectionHandler.js` (`_selectEditModeEdge`) y `tools/select/SegmentEditHandler.js` (`selectEdgeAt`).
* **Problema detectado:** `CommandSelectionHandler.js` alcanza las 382 líneas (superando el límite de 350 de `ARCHITECTURE.md §5`) y duplica la lógica de detección de tramos en modo edición en lugar de delegarla en `SegmentEditHandler`.
* **Solución requerida:** Extraer `_selectEditModeEdge` desde `CommandSelectionHandler` hacia `SegmentEditHandler.selectEdgeAt` y delegar la llamada, dejando `CommandSelectionHandler.js` por debajo de 350 líneas.
* **Criterio de aceptación:** `CommandSelectionHandler.js` tiene < 350 líneas y toda la selección de aristas en modo edición pasa por `SegmentEditHandler.selectEdgeAt`.


# Backlog de Auditoría — Área 7: Herramientas de Modificación
**Archivos auditados:** `MoveTool.js`, `ExtendTool.js`, `TrimTool.js`, `PointTool.js`, `PointCoordsTool.js`, `DivisionSelectionHandler.js`, `EditCommands.js`, `ExtendMath.js`, `CircleIntersectionMath.js`.

---

## [PENDIENTE] MOD-01: Sincronizar orden Z en `TrimCommand.undo()` y unificar reconstrucción de segmentos en `EditCommands.js`
* **Archivo y métodos afectados:** `services/commands/EditCommands.js` (`TrimCommand.execute`, `TrimCommand.undo`, `ExtendCommand.applySegments`).
* **Problema detectado:**
  1. `TrimCommand.undo()` restaura `this.originalPath` sin invocar `layerManager?.syncZOrder()`, pudiendo alterar el orden visual entre capas.
  2. La rutina de sincronizar longitud de `path.segments` y clonar `{ point, handleIn, handleOut }` está duplicada entre `ExtendCommand.applySegments()` y `ExtendTool.restorePathToBackup()`.
* **Solución requerida:** Llamar a `layerManager?.syncZOrder()` en `TrimCommand.execute()` y `TrimCommand.undo()`, y extraer un helper puro `applyPathSegmentsSnapshot(paperInst, path, segmentsData)` reutilizable por `ExtendCommand` y `ExtendTool`.
* **Criterio de aceptación:** Deshacer un recorte mantiene intacto el Z-order de todas las capas y no existe código duplicado de restauración de segmentos.

## [PENDIENTE] MOD-02: Inyectar `paperInst` en `CircleIntersectionMath.js`
* **Archivo y funciones afectadas:** `services/engines/CircleIntersectionMath.js` (`intersectCircleCircle`, `intersectCircleWithBezierCurve`, `intersectCircleWithPath`).
* **Problema detectado:** `CircleIntersectionMath.js` utiliza el global `new paper.Point(...)` directamente en lugar de recibir la instancia `paperInst` inyectada (`ARCHITECTURE.md §5`).
* **Solución requerida:** Añadir `paperInst` como primer parámetro (con fallback controlado `const p = paperInst || globalThis.paper`) en las funciones exportadas y actualizar sus llamadas en `GeometryEngine.js`.
* **Criterio de aceptación:** `CircleIntersectionMath.js` funciona sin depender del global implícito `paper`.

## [PENDIENTE] MOD-03: Modularizar `ExtendTool.js` (518 líneas) y `MoveTool.js` (458 líneas) bajo el límite de 350 líneas
* **Archivos afectados:** `tools/ExtendTool.js`, `services/engines/ExtendMath.js` y `tools/MoveTool.js`.
* **Problema detectado:** `ExtendTool.js` (518 líneas) y `MoveTool.js` (458 líneas) superan el límite de 350 líneas de `ARCHITECTURE.md §5`.
* **Solución requerida:**
  1. Mover `applyBezierExtension()` y `applyPathSegmentsSnapshot()` desde `ExtendTool.js` hacia `services/engines/ExtendMath.js` (que actualmente tiene solo 179 líneas), dejando `ExtendTool.js` bajo ~340 líneas.
  2. Compactar `MoveTool.js` delegando el manejo común de fase de selección y limpieza de guías a `BaseTool` / `CommandSelectionHandler`, dejándolo bajo ~350 líneas.
* **Criterio de aceptación:** Ambos archivos quedan por debajo de 350 líneas con la matemática pura aislada en `ExtendMath.js`.

## [PENDIENTE] MOD-04: Dividir responsabilidades en `DivisionSelectionHandler.js` (507 líneas) y `PointTool.js` (396 líneas)
* **Archivos afectados:** `tools/point/DivisionSelectionHandler.js` y `tools/PointTool.js`.
* **Problema detectado:**
  1. `DivisionSelectionHandler.js` (507 líneas) mezcla la máquina de estados del comando `DIVIDIR` (prompts, parsing de consola, ejecución de `DivideCommand`) con el renderizado de marcadores de punto de inicio en `hudLayer`.
  2. `PointTool.js` (396 líneas) bifurca cada evento entre modo `point` y modo `divide`.
* **Solución requerida:** Extraer el renderizado y snap de puntos de inicio a un helper `DivisionStartPointMarker.js` (en `tools/point/`), reduciendo `DivisionSelectionHandler.js` bajo ~330 líneas, y delegar en `PointTool` mediante estrategia o despachador limpio para mantenerlo bajo ~320 líneas.
* **Criterio de aceptación:** Ningún archivo de `tools/point/` ni `PointTool.js` supera las 350 líneas.



# Backlog de Auditoría — Área 8: Consola
**Archivos auditados:** `ConsoleManager.js`, `FixedConsoleUI.js`, `FloatingConsoleUI.js`, `CommandAutocomplete.js`, `ConsoleLogRenderer.js` (más cierre de `TangentSolver.js`).

---

## [PENDIENTE] CON-01: Corregir flujo de `_executeCatalogCommand` y ciclo de vida en `ConsoleManager` / `ConsoleLogRenderer`
* **Archivos y métodos afectados:** `ui/console/ConsoleManager.js` (`_executeCatalogCommand`, `cleanup`) y `ui/console/ConsoleLogRenderer.js` (`cleanup`).
* **Problema detectado:**
  1. En `ConsoleManager._executeCatalogCommand()`, la rama `commandId === 'clear'` carece de `return;` final y la rama de importación omite `this.focusInput()`.
  2. `ConsoleLogRenderer` crea un `ResizeObserver` y un `requestAnimationFrame` (`_scrollRafId`) sin método `cleanup()` que los libere cuando `ConsoleManager.cleanup()` se ejecuta.
* **Solución requerida:** Añadir `return;` en la rama `clear` y `this.focusInput()` en la rama de importación; implementar `ConsoleLogRenderer.cleanup()` (`disconnect()` + `cancelAnimationFrame`) e invocarlo desde `ConsoleManager.cleanup()`.
* **Criterio de aceptación:** Todos los comandos de catálogo retornan limpiamente con foco restaurado y `ConsoleManager.cleanup()` no deja observers ni timers activos.

## [PENDIENTE] CON-02: Desacoplar `FloatingConsoleUI.bringToFront()` de `#verticalToolbar`
* **Archivo y método afectado:** `ui/console/FloatingConsoleUI.js` (`bringToFront`).
* **Problema detectado:** `FloatingConsoleUI.bringToFront()` consulta `document.getElementById('verticalToolbar')` y modifica los `z-index` internos de `.flyout-menu`, acoplando la consola flotante con la estructura DOM de `ToolbarComponent`.
* **Solución requerida:** Gestionar la jerarquía de capas flotantes mediante tokens CSS (`--z-floating-panel`) o delegando el evento de foco de panel a `UIManager` / `document.dispatchEvent(new CustomEvent('cad:panel-focus', ...))`.
* **Criterio de aceptación:** `FloatingConsoleUI.js` no contiene referencias a `#verticalToolbar` ni `.flyout-menu`.

## [PENDIENTE] CON-03: Reducir `ConsoleManager.js` (471), `CommandAutocomplete.js` (410) y `FloatingConsoleUI.js` (396) bajo 350 líneas
* **Archivos afectados:** `ui/console/ConsoleManager.js`, `ui/console/CommandAutocomplete.js`, `ui/console/FloatingConsoleUI.js`.
* **Problema detectado:** Los tres archivos superan el límite de 350 líneas definido en `ARCHITECTURE.md §5`.
* **Solución requerida:**
  1. Extraer la lógica de drag & 8-way resize de `FloatingConsoleUI.js` a un helper reutilizable `ui/components/FloatingWindowBehavior.js` (reduciendo `FloatingConsoleUI.js` a ~250 líneas).
  2. Simplificar alias legacy y consolidar handlers en `ConsoleManager.js` bajo ~350 líneas.
  3. Compactar el template/estilos inline y helpers de posicionamiento de `CommandAutocomplete.js` bajo ~340 líneas.
* **Criterio de aceptación:** Ningún archivo de `ui/console/` supera las 350 líneas.


# Backlog de Auditoría — Área 9: Viewport
**Archivos auditados:** `CanvasViewportManager.js`, `cadTheme.js`, `SnapMarkerRenderer.js`, `TangentPreviewRenderer.js`.

---

## [PENDIENTE] VPT-01: Modularizar `CanvasViewportManager.js` (762 líneas) bajo el límite de 350 líneas
* **Archivos afectados:** `services/CanvasViewportManager.js`, nuevos helpers `services/viewport/ViewportGridRenderer.js` y `services/viewport/ViewportCameraAnimator.js`.
* **Problema detectado:** `CanvasViewportManager.js` alcanza las 762 líneas (`ARCHITECTURE.md §5`), mezclando enrutamiento de puntero, caché de grilla y animaciones de cámara.
* **Solución requerida:** Extraer `drawGrid` y `_gridCache` a `ViewportGridRenderer.js`, y extraer `resetView`, `zoomReset` y `animateViewportTo` a `ViewportCameraAnimator.js`, manteniendo intacta la interfaz pública de `CanvasViewportManager`.
* **Criterio de aceptación:** Ningún archivo del subsistema viewport supera las 350 líneas y todas las llamadas existentes a `canvasViewportManager.*` siguen funcionando sin cambios.

## [PENDIENTE] VPT-02: Garantizar inserción de `gridGroup` en `drawLayer` y eliminar código muerto/parches en `CanvasViewportManager.js`
* **Archivo y métodos afectados:** `services/CanvasViewportManager.js` (`drawGrid`, `toggleGrid`, `_handleContextMenu`, `_handleCmdInputKeydown`).
* **Problema detectado:**
  1. `new paper.Group()` en `drawGrid()` se inserta en `project.activeLayer` en lugar de `this.drawLayer`, arriesgando quedar dentro de `hudLayer` si cambia la capa activa.
  2. `_handleContextMenu()` contiene un `if (currentToolMode === 'trim')` redundante (ya gestionado por `TrimTool.onContextMenu`) y `_handleCmdInputKeydown()` es código muerto.
  3. `toggleGrid()` manipula `document.getElementById('btnGrid')` directamente (`ARCHITECTURE.md §4`).
* **Solución requerida:** Insertar `gridGroup` explícitamente en `this.drawLayer` (`insert: false` + `this.drawLayer.insertChild(0, this.gridGroup)`), eliminar la rama `trim` y `_handleCmdInputKeydown`, y delegar el estado visual de `#btnGrid` a `this.utils.uiManager?.syncGridButtonState?.(this.isGridVisible)`.
* **Criterio de aceptación:** La grilla siempre reside al fondo de `drawLayer` y `CanvasViewportManager` no contiene lógica específica de herramientas ni referencias a botones del DOM.

## [PENDIENTE] VPT-03: Inyectar `paper` en `SnapMarkerRenderer.js` y `CanvasViewportManager.js`
* **Archivos afectados:** `ui/SnapMarkerRenderer.js` y `services/CanvasViewportManager.js`.
* **Problema detectado:** Ambos archivos dependen de la variable global `paper` en lugar de usar la instancia inyectada (`group._project?._scope` o `this.utils?.paper`), incumpliendo `ARCHITECTURE.md §5`.
* **Solución requerida:** Resolver `const p = group?._project?._scope || globalThis.paper` en `SnapMarkerRenderer.render()` y `this.paper` en `CanvasViewportManager`.
* **Criterio de aceptación:** Ningún método de renderizado de viewport o marcadores OSNAP depende del identificador global `paper`.


# Backlog de Auditoría — Área 10: Input y HUD
**Archivos auditados:** `InputDispatcher.js`, `CommandInputParser.js`, `ShortcutResolver.js`, `HUDManager.js`, `TooltipManager.js`.

---

## [PENDIENTE] INP-01: Eliminar parche de `trim`, delegar `selectAll` y verificar alias `cadUI` en `InputDispatcher.js`
* **Archivo y métodos afectados:** `services/input/InputDispatcher.js` (`handleGlobalKeydown`, `_handleFunctionKeys`).
* **Problema detectado:**
  1. `handleGlobalKeydown()` contiene una rama acoplada a `currentToolMode === 'trim'` en el manejo de `Enter` / `Espacio` que duplica el flujo estándar de `ConsoleManager.handleExecute('')` -> `TrimTool.onConfirmDefault()`.
  2. El atajo `Ctrl+A` manipula manualmente arrays internos de `SelectionManager` en lugar de invocar `selectionManager.selectAll()`.
  3. `Ctrl+B` invoca `cadUtils?.cadUI?.toggleSidebar?.()` mientras el estándar del proyecto es `cadUtils?.uiManager`.
  4. El archivo alcanza 382 líneas (sobre el límite de 350 de `ARCHITECTURE.md §5`).
* **Solución requerida:** Remover la rama `trim`, extraer `selectAll()` a `SelectionManager`, unificar la referencia a `uiManager` (o confirmar alias en `CADUtils`) y encapsular la detección de input de consola en `consoleManager.isInputElement(el)`, dejando `InputDispatcher.js` bajo 330 líneas.
* **Criterio de aceptación:** `InputDispatcher.js` queda por debajo de 350 líneas, sin acoplamiento a herramientas concretas ni IDs DOM de consola.

## [PENDIENTE] INP-02: Estandarizar instancia `paper` inyectada en `HUDManager.js` y `CommandInputParser.js`
* **Archivos afectados:** `ui/HUDManager.js` y `services/input/CommandInputParser.js`.
* **Problema detectado:** `HUDManager.js` utiliza el global `paper` directamente en 5 métodos (`updateHUD`, `_resolveFeedbackColors`, `updateFeedbackLabels`, `renderSnapMarker`, `updateDragRubberBand`) en lugar de resolver `this.utils?.paper` (`ARCHITECTURE.md §5`).
* **Solución requerida:** Añadir un getter privado `_getPaper()` en `HUDManager` (`return this.utils?.paper || globalThis.paper`) y utilizarlo consistentemente en todos sus métodos de proyección y dibujo.
* **Criterio de aceptación:** Ningún método de `HUDManager.js` referencia directamente al identificador global `paper`.


# Backlog de Auditoría — Área 11: Shell UI
**Archivos auditados:** `UIManager.js`, `ToolbarComponent.js`, `HeaderToolbarComponent.js`, `IconRenderer.js`, `icons.js`, `styles.css`, `ui-controls.css`, `index.html`.

---

## [PENDIENTE] UI-01: Modularizar `UIManager.js` (641 líneas) bajo el límite de 350 líneas
* **Archivos afectados:** `modules/UIManager.js`, nuevos helpers `ui/controllers/ToolbarDockController.js` y `ui/controllers/SidebarLayoutController.js`.
* **Problema detectado:** `UIManager.js` alcanza 641 líneas (`ARCHITECTURE.md §5`), mezclando bindings de comandos/herramientas con la física de docking de la barra flotante y el layout/colapsado del panel lateral.
* **Solución requerida:** Extraer la gestión de arrastre/acople/columnas de `#verticalToolbar` a `ToolbarDockController.js` y el colapsado/redimensionamiento horizontal y vertical de `#rightSidebar` a `SidebarLayoutController.js`, manteniendo intacta la API pública de `CADUIManager`.
* **Criterio de aceptación:** `UIManager.js` y ambos controllers quedan por debajo de 350 líneas cada uno.

## [PENDIENTE] UI-02: Corregir bindings rotos, fuga de listeners y llamadas obsoletas a `window.Iconify`
* **Archivos afectados:** `modules/UIManager.js` y `ui/components/HeaderToolbarComponent.js`.
* **Problema detectado:**
  1. `UIManager.bindTogglesAndActions()` enlaza `#btnCmdOk` a `viewportManager.executeCommandLine()` (inexistente).
  2. `UIManager.cleanup()` omite remover `document.removeEventListener('contextmenu', this._onDocumentMouseDown, true)` y usa fase de burbujeo en `mousedown` en lugar de captura (`true`).
  3. `UIManager._handleGlobalKeyDown()` consulta `#myCanvas` en lugar de `#cadCanvas`, y `bindHeaderControls()` usa el global `paper` en lugar de `this.cadUtils.paper`.
  4. `UIManager.js` y `HeaderToolbarComponent.js` invocan `window.Iconify?.scan(...)`, redundante con el `MutationObserver` de `IconRenderer.js`.
* **Solución requerida:** Limpiar `#btnCmdOk` o conectarlo a `consoleManager.handleExecute`, corregir `removeEventListener(..., true)` en `cleanup()`, actualizar `#cadCanvas` / `this.cadUtils.paper` y remover referencias a `window.Iconify`.
* **Criterio de aceptación:** `cleanup()` libera el 100% de listeners globales registrados y no quedan referencias a `window.Iconify`, `#myCanvas` ni `executeCommandLine`.

## [PENDIENTE] UI-03: Cerrar contenedor HTML en `ToolbarComponent.js` y limpiar código muerto en `icons.js`
* **Archivos afectados:** `ui/ToolbarComponent.js`, `icons/icons.js`, `css/styles.css`.
* **Problema detectado:**
  1. `ToolbarComponent.render()` omite el `</div>` de cierre de la barra inferior de control antes de `#verticalToolbar`.
  2. `icons.js` define un `const ICON_REGISTRY = {}` no exportado ni utilizado al final del archivo.
  3. `styles.css` define `--cad-resizerAccent: #FF0000` en `:root` en discrepancia con `#44AA00` de `CAD_THEME.ui.resizerAccent`.
* **Solución requerida:** Añadir el `</div>` faltante en `ToolbarComponent.js`, eliminar el bloque muerto de `icons.js` y sincronizar `--cad-resizerAccent: #44aa00` en `styles.css`.
* **Criterio de aceptación:** HTML válido en `ToolbarComponent.render()`, sin variables sin usar en `icons.js` ni valores CSS desincronizados respecto a `cadTheme.js`.


# Backlog de Auditoría — Área 12: I/O e Imágenes
**Archivos auditados:** `IOService.js`, `ImageController.js`.

---

## [PENDIENTE] IO-01: Sincronizar `raster.opacity` en `ImageController.setOpacity()` y limpiar grips de arista
* **Archivos afectados:** `controllers/ImageController.js`.
* **Problema detectado:**
  1. `setOpacity(value, isByLayer)` guarda `baseOpacity` en `raster.data` pero no actualiza `this.raster.opacity` (ni delega a `layerManager` si `isByLayer === true`), dejando la opacidad visual desincronizada.
  2. `getGrips()` solo retorna 4 esquinas + centro, dejando `_stretchFromEdge` (`n`, `s`, `e`, `w`) como código muerto inalcanzable desde el flujo estándar.
* **Solución requerida:**
  1. En `setOpacity()`, aplicar `this.raster.opacity = val` cuando `!isByLayer` y delegar a `this.layerManager?.applyLayerStylesToItem?.(this.raster)` cuando `isByLayer`.
  2. Definir si los grips de arista (`n`, `s`, `e`, `w`) deben exponerse en `getGrips()` o eliminar `_stretchFromEdge` para mantener coherencia API.
* **Criterio de aceptación:** Llamar a `controller.setOpacity(0.5, false)` actualiza inmediatamente `raster.opacity` a `0.5` en el canvas y `getGrips()` coincide exactamente con los grips soportados por `onGripDrag()`.

## [PENDIENTE] IO-02: Evitar cierre forzado de paths SVG abiertos y unificar selección/nombrado en `IOService.js`
* **Archivos afectados:** `services/io/IOService.js`.
* **Problema detectado:**
  1. `importSVGToCanvas()` fuerza `ent.closed = true` en todo `paper.Path` con `fillColor`, deformando trazados abiertos con relleno.
  2. Duplica la generación de nombres con `_getNextEntityStartIndex('Curva')` en lugar de reutilizar `utils.generateNextEntityName`, y manipula manualmente `cadService.selectedEntities` en vez de usar la API pública de `cadService` / `selectionManager`.
  3. El archivo alcanza 393 líneas (por encima del umbral de 350 líneas en `ARCHITECTURE.md §5`).
* **Solución requerida:**
  1. Eliminar el cierre automático `ent.closed = true` en `importSVGToCanvas()`.
  2. Reutilizar `utils.generateNextEntityName` y la API pública de selección (`cadService.selectEntities` o `selectEntity`), reduciendo `IOService.js` por debajo de 350 líneas.
* **Criterio de aceptación:** Los SVGs con trazados abiertos con relleno mantienen su geometría original y `IOService.js` tiene < 350 líneas.


# Backlog de Auditoría — Área 13: Núcleo
**Archivos auditados:** `app.js`, `CADService.js`, `CommandHistory.js`, `StyleCommands.js`, `cadCommands.js`, `demoScene.js`, `CADUtils.js`, `cadCatalog.js`, `DistanceTool.js`.

---

## [PENDIENTE] CORE-01: Estandarizar referencia `uiManager` en `app.js` y limpiar código muerto en `CADUtils.js`
* **Archivos afectados:** `app.js` y `CADUtils.js`.
* **Problema detectado:**
  1. `app.js` asigna `window.cadUtils.cadUI = window.cadUI` pero omite `window.cadUtils.uiManager = window.cadUI`, dejando inactivas las llamadas a `utils?.uiManager` en `CADService` y `StyleCommands`.
  2. `CADUtils.js` contiene asignaciones redundantes en el constructor (`this.gridGroup = null`, `this.controlHandlesGroup = null`), una referencia obsoleta a `window.Iconify.scan(...)` en `setTool()`, y `closeAllMenus()` buscando selectores CSS inexistentes en lugar de delegar a `uiManager?.closeAllFlyouts?.()`.
* **Solución requerida:** Exponer `cadUtils.uiManager` en `app.js` (manteniendo `cadUI` como alias temporal si es necesario), remover las inicializaciones redundantes y `window.Iconify` en `CADUtils.js`, y delegar el cierre de menús a `uiManager?.closeAllFlyouts?.()`.
* **Criterio de aceptación:** `cadUtils.uiManager` apunta a la instancia activa de `CADUIManager` y `CADUtils.js` no contiene selectores CSS muertos ni referencias a `window.Iconify`.

## [PENDIENTE] CORE-02: Desacoplar `CommandHistory.js` del global `paper` y limpiar `cadCommands.js`
* **Archivos afectados:** `services/CommandHistory.js`, `services/CADService.js`, `services/commands/cadCommands.js`.
* **Problema detectado:**
  1. `CommandHistory.undo()` y `redo()` invocan directamente al global `paper.view.update()` en lugar de mantener el historial agnóstico de la vista.
  2. `cadCommands.js` re-exporta duplicadamente `StyleCommands.js` (`export *` + exportación nombrada idéntica).
* **Solución requerida:** Mover `this._getPaper()?.view?.update()` al suscriptor `_handleHistoryTransaction` en `CADService.js` para transacciones `undo`/`redo`, dejar `CommandHistory.js` libre de dependencias de `paper` y eliminar la re-exportación duplicada en `cadCommands.js`.
* **Criterio de aceptación:** `CommandHistory.js` no contiene referencias a `paper` y `cadCommands.js` no tiene exports duplicados.

## [PENDIENTE] CORE-03: Modularizar `CADService.js` (405 líneas) y `CADUtils.js` (457 líneas) bajo 350 líneas
* **Archivos afectados:** `services/CADService.js`, `CADUtils.js`, y nuevo helper `services/EntityFactory.js`.
* **Problema detectado:** Ambos archivos superan el límite de 350 líneas definido en `ARCHITECTURE.md §5`.
* **Solución requerida:** Extraer las fábricas de primitivas (`createPointEntity`, `createLineEntity`, `createCircleEntity`, `createPathEntity`) de `CADService.js` a `services/EntityFactory.js` (manteniendo métodos delegados en `CADService` para retrocompatibilidad), y recortar la duplicación en `CADUtils.js`.
* **Criterio de aceptación:** `CADService.js`, `CADUtils.js` y `EntityFactory.js` tienen cada uno menos de 350 líneas sin cambios en sus firmas públicas.

## [PENDIENTE] CORE-04: Encapsular baja de entidades en `DeleteLayerCommand` y evitar mutar `activeLayer` al crear puntos
* **Archivos y métodos afectados:** `services/commands/LayerCommands.js` (`DeleteLayerCommand.execute`, `DeleteLayerCommand.undo`) y `services/CADService.js` (`createPointEntity`).
* **Problema detectado:**
  1. `DeleteLayerCommand` manipula directamente `cadService.entities.splice` y `.push` en lugar de usar métodos oficiales de `CADService` (`ARCHITECTURE.md §1`).
  2. `cadService.createPointEntity()` muta `paper.project.activeLayer` (`targetLayer.activate()` / `drawLayer.activate()`) en vez de insertar directamente en `pointsLayer` (`TOOLS_GUIDELINES.md §2`).
* **Solución requerida:** Exponer métodos de baja/restauración de entidades en `CADService` para ser consumidos por `DeleteLayerCommand`, y en `createPointEntity()` insertar la entidad punto directamente en `pointsLayer` sin cambiar `activeLayer`.
* **Criterio de aceptación:** `LayerCommands.js` no muta `cadService.entities` directamente y `createPointEntity()` deja intacto `paper.project.activeLayer`.


# Backlog de Auditoría — Área 14: Motores y Renderers
**Archivos auditados:** `GeometryEngine.js`, `SelectionRenderEngine.js`, `BezierHandlesRenderer.js`, `ParametricGripRenderer.js`.

---

## [PENDIENTE] MOTO-01: Modularizar `GeometryEngine.js` (611 líneas), eliminar muestreo duplicado y desacoplar globales
- **Archivos afectados:** `services/engines/GeometryEngine.js` y nuevo módulo `services/engines/TrimEngine.js`.
- **Problema detectado:**
  1. `GeometryEngine.js` alcanza las 611 líneas, superando el límite de 350 líneas de `ARCHITECTURE.md §5`.
  2. `_isSubIntervalSelectedByBox()` ejecuta dos veces el mismo bucle de muestreo `getPointAt()` (`samplePts` y `orderedPts`) en selección por cruce.
  3. Referencia directamente los globales `paper.Path`, `paper.view.zoom` y `window.cadUtils?.layerManager` en lugar de usar `this.service._getPaper()` y `this.service.utils`.
- **Solución requerida:** Extraer la lógica de recorte (`performTrim`, `performBoxTrim` y sus helpers privados) hacia `services/engines/TrimEngine.js` (< 350 líneas), manteniendo delegados públicos en `GeometryEngine.js`, reutilizar el array de puntos muestreados en `_isSubIntervalSelectedByBox()` y resolver `paper`/`utils` desde `this.service`.
- **Criterio de aceptación:** Tanto `GeometryEngine.js` como `TrimEngine.js` quedan por debajo de 350 líneas, sin referencias a `window.cadUtils` o `paper` global y sin bucles de muestreo duplicados.

## [PENDIENTE] REND-01: Corregir caché de viewport, purgar selección de entidades ocultas y limpiar fallback global en renderers
- **Archivos afectados:** `services/renderers/SelectionRenderEngine.js` y `services/renderers/ParametricGripRenderer.js`.
- **Problema detectado:**
  1. `SelectionRenderEngine.updateEntitiesStroke()` intenta invalidar `cadUtils.canvasViewportManager.previousViewState`, propiedad inexistente (el nombre correcto en `CADUtils` es `viewportManager`).
  2. Cuando `isVisible` es `false` en `updateEntitiesStroke()`, oculta `ent.visible = false` pero no purga la entidad si permanecía en `service.selectedEntities` o `service.editingEntities`.
  3. `ParametricGripRenderer.render()` conserva el fallback al global `typeof paper !== 'undefined' ? paper : null`.
- **Solución requerida:** Corregir la referencia a `cadUtils?.viewportManager`, purgar de `selectionManager` las entidades que pasen a estado no visible o no interactivo, y exigir la instancia `paper` inyectada en `ParametricGripRenderer.js` (reduciendo `SelectionRenderEngine.js` bajo 300 líneas si se extrae el estilizado de trazos).
- **Criterio de aceptación:** Ningún archivo de `services/renderers/` accede al global `paper`, ocultar/bloquear entidades purga su selección activa y `viewportManager.previousViewState` se invalida correctamente.

---

# Roadmap de Evolución (Post-Saneamiento)

* **[ROADMAP-01] Clases de entidades — Etapa 1 (Base, Punto y Círculo):** Crear `entities/BaseEntity.js`, `PointEntity.js` y `CircleEntity.js` por composición sobre `paper.Item` (`paperItem.data.entity = this`), encapsulando centro, radio e invariantes sin alterar aún `CADService.entities`.
* **[ROADMAP-02] Clases de entidades — Etapa 2 (Lineales y Curvas):** Crear `LineEntity.js`, `PolylineEntity.js`, `SplineEntity.js` y `BezierEntity.js` encapsulando manipulación de vértices, cierre, suavizado y manijas Bézier.
* **[ROADMAP-03] Clases de entidades — Etapa 3 (Corte en motores y servicio):** Migrar `OsnapEngine`, `GeometryEngine` y `SelectionRenderEngine` para consumir los métodos de las clases de entidad y almacenar instancias de clase en `CADService.entities`.
* **[ROADMAP-04] Herramienta `CopyTool` y carpeta `tools/shared/`:** Construir `tools/CopyTool.js` componiendo `CommandSelectionHandler` y clonado de entidades (`entity.clone()`), y reubicar `MixedDragSession`, `BoxSelectHandler` y `SelectionMenuHandler` en `tools/shared/` cuando los consuman múltiples herramientas.
* **[ROADMAP-05] Muestras de color personalizadas:** Crear `ui/components/ColorSwatchManager.js` (< 350 líneas) acoplado a `ColorPickerPopover` para persistir paletas personalizadas del usuario.
