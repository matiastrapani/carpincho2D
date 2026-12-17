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




# [OK] Backlog de Auditoría — Área 1: Capas
**Archivos auditados:** `LayerManager.js`, `LayerCommands.js`, `LayerPanelUI.js`, `LayerColorHandler.js`, `LayerDeleteModal.js`, `LayerRowBuilder.js`, `LayerDragDropHandler.js`.

---

## [OK] CAP-01: Snapshots mutables en comandos de historial (`DeleteLayerCommand` y `ReorderLayersCommand`)
* **Archivo y métodos afectados:** `services/commands/LayerCommands.js` -> `DeleteLayerCommand` (`constructor`, `undo`) y `ReorderLayersCommand` (`constructor`, `execute`, `undo`).
* **Problema detectado:** Se guarda `Array.from(this.manager.layers.entries())` copiando solo el `Map`, pero manteniendo referencias directas a los objetos `layerData` vivos. Cuando `deleteLayer()` anula `layer.paperGroup = null` o se mutan propiedades de capa entre transacciones, el snapshot del historial comparte estado mutable con las capas activas.
* **Solución requerida:** Clonar por valor cada objeto de capa al capturar `oldEntries` / `newEntries` (`[id, { ...layer, paperGroup: null }]`) y reconstruir las referencias visuales mediante `this.manager.ensureLayerGroups()` al restaurar.
* **Criterio de aceptación:** Al eliminar o reordenar capas y ejecutar `Ctrl+Z` / `Ctrl+Y` múltiples veces, las capas restauradas conservan intactos su `name`, `color`, `opacity`, `strokeWidth`, `visible`, `locked` y su `paperGroup` válido en `drawLayer`.

## [OK] CAP-02: Eliminar parche legado `useColorByLayer` en `LayerManager`
* **Archivo y método afectados:** `services/LayerManager.js` -> `LayerManager.assignEntityToLayer(entity, layerId)`.
* **Problema detectado:** Existe una comprobación redundante de compatibilidad antigua: `if (entity.data.useColorByLayer !== false && entity.data.colorByLayer !== false)`. El estándar oficial del proyecto es `entity.data.colorByLayer`.
* **Solución requerida:** Eliminar la condición `entity.data.useColorByLayer !== false` y dejar únicamente `entity.data.colorByLayer !== false` (verificando previamente con búsqueda global que ningún módulo escriba `useColorByLayer`).
* **Criterio de aceptación:** Ningún archivo del dominio de Capas referencia `useColorByLayer` y la asignación de color `BYLAYER` funciona idénticamente.

## [OK] CAP-03: Inicializar `opacity: 1` por defecto en el modelo de capas
* **Archivo y métodos afectados:** `services/LayerManager.js` -> `LayerManager.createLayer()` y `LayerManager.initDefaultLayers()`.
* **Problema detectado:** Al crear una capa, la propiedad `opacity` no se inicializa en `layerData` (queda `undefined`). Esto obliga a `LayerRowBuilder`, `LayerColorHandler` y `UpdateLayerPropertyCommand` a repetir fallbacks defensivos (`layer.opacity !== undefined ? layer.opacity : 1`).
* **Solución requerida:** Incluir `opacity = 1` en los parámetros de `createLayer()` y asignarlo explícitamente en `layerData` (normalizado en rango `0..1`).
* **Criterio de aceptación:** Toda instancia de capa en `LayerManager.layers` posee `typeof layer.opacity === 'number'` desde su creación.

## [OK] CAP-04: Extraer strings mágicos de capas (`'0'`, `'drawLayer'`, `'pointsLayer'`)
* **Archivos y métodos afectados:** `services/LayerManager.js` (`constructor`, `initDefaultLayers`, `resetLayers`, `createLayer`, `syncZOrder`, `updateLayerProperty`, `getActiveLayer`, `isEntityVisible`, `isEntityInteractive`, `assignEntityToLayer`, `ensureLayerGroups`) y `ui/components/LayerRowBuilder.js` (`buildRow`).
* **Problema detectado:** Los literales `'0'`, `'drawLayer'` y `'pointsLayer'` aparecen hardcodeados más de 15 veces en el módulo, violando `ARCHITECTURE.md §5`.
* **Solución requerida:** Definir `DEFAULT_LAYER_ID = '0'` y `CANVAS_LAYERS = { DRAW: 'drawLayer', NODES: 'nodesLayer', POINTS: 'pointsLayer', HUD: 'hudLayer' }` en un módulo de constantes compartidas (`config/cadConstants.js` o `config/cadTheme.js`) y reemplazar los literales.
* **Criterio de aceptación:** Cero strings mágicos de ID de capa base o nombres de capas de Paper.js dentro de `LayerManager.js` y `LayerRowBuilder.js`.

## [OK] CAP-05: Sanitizar el nombre de capa al renderizar `<input>` en `LayerRowBuilder`
* **Archivo y método afectados:** `ui/components/LayerRowBuilder.js` -> `LayerRowBuilder.buildRow(layer, activeId, canDelete)`.
* **Problema detectado:** `displayName` se interpola directamente dentro de un template string HTML (`value="${displayName}"`). Si un usuario nombra una capa con comillas dobles (ej. `Muro "A"`), se rompe el atributo `value` del `<input>` en el DOM.
* **Solución requerida:** Asignar `row.querySelector('[data-field="name"]').value = displayName` vía propiedad DOM después de construir `row.innerHTML` (o escapar caracteres HTML `&`, `"`, `<`, `>`).
* **Criterio de aceptación:** Renombrar una capa incluyendo comillas dobles o caracteres especiales renderiza y edita el texto completo sin truncar el atributo HTML.

# Backlog de Auditoría — Área 2: Propiedades
**Archivos auditados:** `PropertyManager.js`, `PropertyPanelUI.js`, `PropertySingleView.js`, `PropertyBatchView.js`, `PropertyDefaultsView.js`, `PropertyControls.js`, `BatchSelectionAnalyzer.js`, `PropertyColorHandler.js`.

---

## [OK] PROP-01: Corregir fallback de grosor de trazo (`1` -> `0`) en `BatchSelectionAnalyzer`
* **Archivo y función afectados:** `ui/components/BatchSelectionAnalyzer.js` -> `analyzeBatchSelection(selectedEntities, context)`.
* **Problema detectado:** Cuando `widthByLayer` es verdadero y `layerOfEnt.strokeWidth` es `undefined` (o `ent.strokeWidth` es `undefined`), `analyzeBatchSelection` hace fallback a `1`, contradiciendo `PropertyManager.getResolvedStrokeWidth()` y `LayerManager` donde el grosor base sin definir es `0` (`-`). Esto provoca que la selección múltiple muestre `1.0` en lugar de `-`.
* **Solución requerida:** Cambiar ambos fallbacks de grosor (`: 1`) a `: 0` para alinearlos con `PropertyManager.getResolvedStrokeWidth()`.
* **Criterio de aceptación:** Al seleccionar múltiples entidades con grosor `0` (`BYLAYER` o personalizado en `0`), el campo Grosor en lote muestra `-` en lugar de `1.0`.

## [OK] PROP-02: Sincronizar modo y símbolo `%` de opacidad en selección en lote (`PropertyBatchView` y `PropertyColorHandler`)
* **Archivos y métodos afectados:** `ui/components/PropertyColorHandler.js` (`openForBatch`) y `ui/components/PropertyBatchView.js` (`render`, `_bindBatchOpacityEvents`).
* **Problema detectado:**
  1. En `PropertyColorHandler.openForBatch`, se invoca `_syncCustomOpacityDOM(null, 'propBatchOpacityInput', null, alphaValue)`, omitiendo actualizar `#propBatchOpacityModeSelect` a `'CUSTOM'` y el color del `<span>%</span>`.
  2. En `PropertyBatchView.render()`, cuando `!s.allSameOpacity`, el `<span>%</span>` no existe en el DOM; al arrastrar (scrub) la opacidad desde estado mixto (`?`), el valor numérico aparece sin el signo `%`.
* **Solución requerida:** Pasar `'propBatchOpacityModeSelect'` y `'propBatchOpacityContainer'` en `openForBatch`, y renderizar siempre el `<span id="propBatchOpacityUnit">` (oculto con `hidden` cuando `!s.allSameOpacity` y visible en `onLiveChange` / `_syncCustomOpacityDOM`).
* **Criterio de aceptación:** Al editar opacidad en lote desde estado mixto o desde el ColorPicker, el selector cambia a `Personalizado` y el símbolo `%` se muestra en blanco junto al valor.

## [PENDIENTE] PROP-03 (Reabierto): Completar limpieza en `PropertyPanelUI` y delegar interactividad en `LayerManager`
* **Archivos y métodos afectados:** `ui/PropertyPanelUI.js` (`constructor`, `selectedEntities`, `_bindSubscriptions`, `_ensureDefaultSettings`), `ui/components/PropertyDefaultsView.js` (`constructor`, `render`) y `services/PropertyManager.js` (`constructor`).
* **Problema detectado:** `PROP-03` quedó incompleto: `PropertyPanelUI.selectedEntities` sigue duplicando la lógica de visibilidad/bloqueo de capas (y omitiendo `ent.data?.isLocked`) en vez de usar `layerManager.isEntityInteractive(ent)`; conserva el wrapper muerto `_ensureDefaultSettings()` pasado por props a `PropertyDefaultsView`; y `_bindSubscriptions()` mantiene `this.service?.selectionManager || this.runtime?.selectionManager`.
* **Solución requerida:**
  1. En `PropertyPanelUI.selectedEntities`, delegar en `layerManager ? layerManager.isEntityInteractive(ent) : ent.visible !== false` (junto con `Boolean(ent?.parent)`).
  2. Llamar a `this.ensureDefaultSettings()` en el `constructor` de `PropertyManager` y eliminar `_ensureDefaultSettings` de `PropertyPanelUI` y `PropertyDefaultsView`.
  3. Unificar el acceso a `this.service.selectionManager` en `_bindSubscriptions()`.
* **Criterio de aceptación:** `PropertyPanelUI` no contiene lógica propia de visibilidad/bloqueo de capas ni callbacks de inicialización de `defaultSettings`.

## [PENDIENTE] PROP-04: Extraer helpers compartidos de vistas de propiedades y reorganizar subcarpetas UI
* **Archivos y métodos afectados:** `ui/components/PropertySingleView.js`, `ui/components/PropertyBatchView.js`, `ui/components/PropertyDefaultsView.js` (y nuevo helper `ui/properties/PropertyViewHelpers.js`).
* **Problema detectado:** Las tres vistas superan las 310 líneas (al límite de `ARCHITECTURE.md §5`) y duplican `_escapeHtml`, el wiring de scrub de opacidad/grosor y literales `'0'` en lugar de `DEFAULT_LAYER_ID`.
* **Solución requerida:** Extraer `escapeHtml` y los builders compartidos de binding de opacidad/grosor a `PropertyViewHelpers.js` (< 150 líneas), reemplazar `'0'` por `DEFAULT_LAYER_ID` y agrupar las vistas en `ui/properties/` dejando cada vista bajo ~220 líneas.
* **Criterio de aceptación:** Ningún archivo de vista de propiedades supera las 250 líneas y se elimina la duplicación de `_escapeHtml` y bindings de scrub.

## [PENDIENTE] PROP-05: Purgar dropdowns flotantes desconectados en `PropertyControls.closeAllDropdowns()` y `PropertyPanelUI.refresh()`
* **Archivo y métodos afectados:** `ui/components/PropertyControls.js` (`closeAllDropdowns`, `convertSelectsToCustom`) y `ui/PropertyPanelUI.js` (`refresh`).
* **Problema detectado:** `closeAllDropdowns()` solo oculta (`.classList.add('hidden')`) los `.cad-custom-dropdown` en `document.body` sin remover los que quedaron huérfanos (`!d._triggerEl?.isConnected`) cuando `fieldsContainer.innerHTML = ''` vacía el panel.
* **Solución requerida:** Extraer `PropertyControls.pruneOrphanDropdowns()` e invocarlo al inicio de `PropertyPanelUI.refresh()`, en `closeAllDropdowns()` y en `convertSelectsToCustom()`.
* **Criterio de aceptación:** Al cambiar de selección o colapsar el panel de propiedades, `document.querySelectorAll('.cad-custom-dropdown')` contiene únicamente dropdowns cuyos disparadores siguen conectados al DOM.

## [PENDIENTE] PROP-06: Sincronizar selector de modo y unidad `%` durante el scrub de opacidad en `PropertySingleView` y corregir fallback `CUSTOM` de grosor
* **Archivos y métodos afectados:** `ui/components/PropertySingleView.js` (`render`, `_attachEvents`) y `ui/components/PropertyBatchView.js` (`_bindBatchWidthEvents`).
* **Problema detectado:**
  1. En `PropertySingleView`, arrastrar (scrub) la opacidad desde modo `Por Capa` deja `#propOpacityModeSelect` en `BYLAYER` y el `<span>%</span>` en gris (`text-zinc-500`), a diferencia de `PropertyDefaultsView` y `PropertyBatchView`.
  2. En `PropertyBatchView._bindBatchWidthEvents`, seleccionar `Personalizado` cuando el input muestra `'-'` (`0`) evalúa `parseFloat('-') || 1.0`, saltando de `0` a `1.0` en lugar de conservar `0`.
* **Solución requerida:** En `PropertySingleView`, actualizar `#propOpacityModeSelect` a `'CUSTOM'` y el color del `<span>%</span>` a `text-white` dentro de `onLiveChange`; en `PropertyBatchView`, usar `Number.isFinite(parsed) ? parsed : 0` al leer el input de grosor.
* **Criterio de aceptación:** Arrastrar opacidad en entidad única sincroniza modo `Personalizado` y `%` blanco en tiempo real, y elegir `Personalizado` con grosor `'-'` conserva `0`.


# [OK] Backlog de Auditoría — Área 3: Color Picker
**Archivos auditados:** `ColorPickerPopover.js`, `ColorCanvasWidgets.js`, `ColorMath.js`, `ColorPickerHistory.js`, `ColorPickerTemplate.js`.

---

## [OK] COL-01: Evitar pérdida de precisión por redondeo prematuro en conversiones de `ColorMath`
* **Archivo y métodos afectados:** `ui/components/ColorMath.js` -> `rgbToHsb`, `hsbToHsl`, `hslToHsb`, `formatDisplay`.
* **Problema detectado:** `rgbToHsb`, `hsbToHsl` y `hslToHsb` ejecutan `Math.round()` en los valores internos de retorno (`h`, `s`, `b`, `l`). Al escribir valores en `RGB` o `HSL` o alternar entre pestañas de formato, se acumula error de redondeo y el color se desplaza ligeramente.
* **Solución requerida:** Mantener precisión decimal en las funciones matemáticas puras (`rgbToHsb`, `hsbToHsl`, `hslToHsb`) y aplicar `Math.round()` únicamente en `formatDisplay()` al formatear la cadena visible en el `<input>`.
* **Criterio de aceptación:** Convertir un color `HEX -> RGB -> HSL -> HSB -> HEX` mantiene exactamente el mismo valor hexadecimal original sin deriva de tono ni saturación.

## [OK] COL-02: Posicionamiento inteligente arriba/abajo en `ColorPickerPopover.render()`
* **Archivo y método afectados:** `ui/components/ColorPickerPopover.js` -> `ColorPickerPopover.render()`.
* **Problema detectado:** `topPos` calcula siempre `rect.bottom + 6` clampeado a `window.innerHeight - 410`. Cuando el botón disparador está en la zona inferior del panel lateral, el popover se superpone sobre el propio botón disparador y los controles vecinos.
* **Solución requerida:** Medir la altura real del popover tras insertarlo (`popover.offsetHeight`) y posicionarlo por encima de `anchorEl` (`rect.top - height - 6`) cuando no haya espacio suficiente debajo, manteniendo el clamp seguro dentro del viewport.
* **Criterio de aceptación:** Al abrir el Color Picker desde controles ubicados cerca del borde inferior de la ventana, el popover se despliega hacia arriba sin tapar el botón origen ni salirse del viewport.

## [OK] COL-03: Unificar fallback de color por defecto en `ColorMath.normalizeToHex()` con `CAD_THEME`
* **Archivo y método afectados:** `ui/components/ColorMath.js` -> `ColorMath.normalizeToHex(color, fallback)`.
* **Problema detectado:** El parámetro por defecto `fallback = '#FFFFFF'` está hardcodeado en lugar de tomar el token de `CAD_THEME.properties.defaultColor` (`UI_GUIDELINES.md §1`).
* **Solución requerida:** Importar `CAD_THEME` en `ColorMath.js` y usar `CAD_THEME.properties.defaultColor` como valor por defecto del parámetro `fallback`.
* **Criterio de aceptación:** `ColorMath.js` no contiene colores fallback hardcodeados fuera de `CAD_THEME`.

## [OK] COL-04: Homogeneizar limpieza de listeners en `ColorCanvasWidgets.attachModalDrag()`
* **Archivo y métodos afectados:** `ui/components/ColorCanvasWidgets.js` (`attachModalDrag`, `cancelDrags`) y `ui/components/ColorPickerPopover.js` (`render`).
* **Problema detectado:** A diferencia de `attachDrag()` que devuelve una función `cleanup()` registrada en `_dragCancelers`, `attachModalDrag()` no retorna función de desmontaje para sus listeners en `headerEl`.
* **Solución requerida:** Hacer que `attachModalDrag()` retorne una función de limpieza que remueva los listeners de `headerEl` y registrar dicha función en `widgets._dragCancelers` (o un `cleanup()` dedicado llamado en `ColorPickerPopover.close()`).
* **Criterio de aceptación:** Todos los listeners registrados por `ColorCanvasWidgets` se remueven explícitamente en `ColorPickerPopover.close()`.

## [OK] COL-05: Recalcular flags `colorChanged` / `opacityChanged` al navegar historial local (`Undo`/`Redo`)
* **Archivo y métodos afectados:** `ui/components/ColorPickerPopover.js` (`_applyHistorySnapshot`, `_updateUI`).
* **Problema detectado:** Al deshacer o rehacer pasos en el historial local (`Ctrl+Z` / `Ctrl+Y`), `_applyHistorySnapshot()` restaura `h`, `s`, `b` y `a` pero deja en `true` los flags `this.colorChanged` y `this.opacityChanged` acumulados previamente, provocando que `onChange` notifique cambios en propiedades que ya volvieron a su valor inicial.
* **Solución requerida:** Recalcular `this.colorChanged = ColorMath.hsbToHex(this.h, this.s, this.b) !== this._initialState.hex` y `this.opacityChanged = Math.abs(this.a - this._initialState.a) > 0.001` dentro de `_applyHistorySnapshot()`, y centralizar la actualización de `#cpAlphaInput` dentro de `_updateUI()`.
* **Criterio de aceptación:** Modificar opacidad, deshacer con `Ctrl+Z` y luego modificar solo color notifica `opacityChanged: false` en `onChange`.

## [OK] COL-06: Cerrar popover en fase de captura (`pointerdown`, `true`) ante clics exteriores con `stopPropagation`
* **Archivo y métodos afectados:** `ui/components/ColorPickerPopover.js` (`_bindEvents`, `close`).
* **Problema detectado:** `_outsideClickListener` se registra en fase de burbujeo tras `setTimeout(..., 0)`, por lo que controles que ejecutan `e.stopPropagation()` en `pointerdown` (como inputs scrub o el lienzo) evitan el cierre automático del popover al hacer clic fuera.
* **Solución requerida:** Registrar `_outsideClickListener` en fase de captura (`document.addEventListener('pointerdown', this._outsideClickListener, true)`) usando `queueMicrotask` (guardando un token de cancelación por si `close()` ocurre antes) y removerlo con `, true` en `close()`.
* **Criterio de aceptación:** Hacer clic fuera del Color Picker sobre cualquier control del panel o sobre el lienzo cierra y confirma el popover de inmediato.

# [OK] Backlog de Auditoría — Área 4: Osnaps
**Archivos auditados:** `OsnapEngine.js`, `OsnapGeometryMath.js`, `OsnapCurveExtrema.js`, `OsnapPathSolvers.js`, `OsnapPrimitiveSolvers.js`, `TangentSolver.js`, `SnapMarkerRenderer.js`.

---

## [OK] OSN-01: Importar `buildRasterContourPath` en `OsnapGeometryMath.js`
* **Archivo y función afectados:** `services/engines/osnap/OsnapGeometryMath.js` -> `collectExtendedOsnapCandidates(...)`.
* **Problema detectado:** La línea 302 llama a `buildRasterContourPath(raster)` como fallback cuando no se provee `rasterContourMap`, pero la función no está importada desde `./OsnapPrimitiveSolvers.js`, lo que provoca un `ReferenceError` latente si se invoca `collectExtendedOsnapCandidates` de forma aislada.
* **Solución requerida:** Importar `{ buildRasterContourPath }` desde `./OsnapPrimitiveSolvers.js` en `OsnapGeometryMath.js`.
* **Criterio de aceptación:** Llamar a `collectExtendedOsnapCandidates` con `rasterTargets` y `rasterContourMap = null` funciona sin errores ni dependencias no declaradas.

## [OK] OSN-02: Eliminar referencias globales a `paper` inyectando la instancia en el motor OSNAP
* **Archivos y métodos afectados:** `services/engines/osnap/OsnapEngine.js`, `OsnapGeometryMath.js`, `OsnapPathSolvers.js`, `OsnapPrimitiveSolvers.js`, `OsnapCurveExtrema.js`, `TangentSolver.js` y `ui/SnapMarkerRenderer.js`.
* **Problema detectado:** Todos los módulos del motor usan el global `paper` directamente (`paper.view`, `paper.Point`, `paper.Path`, `paper.Raster`), violando `ARCHITECTURE.md §5` (aislamiento de dependencias por constructor/parámetro).
* **Solución requerida:** Resolver `this.paper = cadService.paper || cadService.runtime?.paper` en el constructor de `OsnapEngine` (validando su existencia) y pasarlo a los solvers y a `SnapMarkerRenderer.render(group, point, type, zoom, paper)`.
* **Criterio de aceptación:** Ningún archivo de `services/engines/Osnap*.js`, `TangentSolver.js` ni `SnapMarkerRenderer.js` referencia `paper` como variable global implícita.

## [OK] OSN-03: Extraer helper compartido `getCircleRadius()` y constante `CANVAS_LAYERS.HUD`
* **Archivos y métodos afectados:** `services/engines/osnap/OsnapGeometryMath.js`, `OsnapPrimitiveSolvers.js`, `TangentSolver.js` y `OsnapEngine.js` (`_collectTargetGroups`).
* **Problema detectado:**
  1. El fallback `circle.data?.radius || (circle.bounds.width / 2)` está duplicado en 6 lugares distintos.
  2. `OsnapEngine._collectTargetGroups` hardcodea el literal `'hudLayer'`.
* **Solución requerida:** Exportar un helper puro `getCircleRadius(circle)` (en `OsnapGeometryMath.js` o un módulo geométrico común) y reemplazar `'hudLayer'` por la constante centralizada `CANVAS_LAYERS.HUD`.
* **Criterio de aceptación:** Cálculo de radio de círculo unificado en una sola función y cero literales `'hudLayer'` en `OsnapEngine.js`.

## [OK] OSN-04: Evitar instanciar `paper.Path` temporales en cada `mousemove` para Rasters
* **Archivo y funciones afectados:** `services/engines/osnap/OsnapPrimitiveSolvers.js` (`buildRasterContourPath`, `collectPrimitiveOsnapCandidates`) y `services/engines/osnap/OsnapEngine.js` (`calculateOsnap`).
* **Problema detectado:** En cada movimiento de ratón con imágenes en escena, `buildRasterContourPath` crea y destruye un `new paper.Path` con 4 segmentos solo para evaluar las 4 esquinas y 4 aristas rectas del rectángulo transformado del raster.
* **Solución requerida:** Representar el contorno del raster como geometría ligera de 4 vértices/segmentos planos (o cachear el `paper.Path` por `raster.id` + `raster.matrix.values` invalidando solo cuando cambie la matriz), evitando alocaciones de Paper.js en cada frame.
* **Criterio de aceptación:** Mover el cursor sobre imágenes no crea ni destruye objetos `paper.Path` en cada evento `mousemove`.

## [OK] OSN-05: Limpiar variable muerta en `SnapMarkerRenderer` y acotar `TangentSolver.js` (< 350 líneas)
* **Archivos afectados:** `ui/SnapMarkerRenderer.js` (`render`) y `services/engines/osnap/TangentSolver.js`.
* **Problema detectado:**
  1. `SnapMarkerRenderer.js` define `const openOutlineWidth = strokeWidth + 2 * outlinePx;` sin usarla.
  2. `TangentSolver.js` tiene 373 líneas, superando el límite de 350 líneas definido en `ARCHITECTURE.md §5`.
* **Solución requerida:** Eliminar `openOutlineWidth` en `SnapMarkerRenderer.js` y extraer las funciones matemáticas puras (`shortestAngleDiff`, `getCurveOffsetAtTime`, `isTrulyCurved`, `_residual`, `_refineRoot`) a un helper `TangentMath.js` (< 120 líneas) para dejar `TangentSolver.js` alrededor de 260 líneas.
* **Criterio de aceptación:** Sin variables sin usar en `SnapMarkerRenderer.js` y `TangentSolver.js` por debajo de 300 líneas.

## [OK] OSN-06: Romper dependencia circular entre `OsnapGeometryMath.js` y `OsnapPrimitiveSolvers.js`
* **Archivos afectados:** `services/engines/osnap/OsnapGeometryMath.js` y `services/engines/osnap/OsnapPrimitiveSolvers.js`.
* **Problema detectado:** `OsnapGeometryMath.js` importa `buildRasterContourPath` desde `OsnapPrimitiveSolvers.js` y este último importa `getCircleRadius` desde `OsnapGeometryMath.js`, creando un ciclo de dependencias entre módulos ES.
* **Solución requerida:** Mover `getCircleRadius(circle)` hacia `OsnapPrimitiveSolvers.js` (donde reside el dominio de primitivas círculos/puntos/rasters) y re-exportarlo si es necesario, eliminando el import inverso.
* **Criterio de aceptación:** Grafo de imports unidireccional (`OsnapEngine` -> `OsnapGeometryMath` / `OsnapPathSolvers` -> `OsnapPrimitiveSolvers` -> `OsnapCurveExtrema`) sin ciclos.

## [PARCIAL] OSN-07: Validar `this.paper` en `OsnapEngine.constructor` y eliminar fallbacks `|| globalThis.paper` en solvers
* **Archivos afectados:** `services/engines/osnap/OsnapEngine.js`, `OsnapGeometryMath.js`, `OsnapCurveExtrema.js`, `OsnapPathSolvers.js`, `OsnapPrimitiveSolvers.js` y `TangentSolver.js`.
* **Problema detectado:** `OsnapEngine` difiere la validación de `paper` hasta `calculateOsnap()`, y los solvers encubren parámetros `paperInst` nulos mediante `|| globalThis.paper` (`ARCHITECTURE.md §5`).
* **Solución requerida:** Resolver y validar `this.paper = cadService.paper || cadService.runtime?.paper` en el `constructor` de `OsnapEngine` (lanzando error explícito si falta) y exigir `paperInst` sin fallback a `globalThis.paper` en los solvers.
* **Criterio de aceptación:** Ningún archivo de `services/engines/` referencia `globalThis.paper` y `OsnapEngine` falla temprano en `constructor` si no recibe `paper`.
Qué se hizo: Se eliminaron los fallbacks a globalThis.paper en los solvers, se añadió setPaper(paperInstance) en CADService.js y se sincronizó paper en app.js al arrancar y tras initPaper().

Qué falta: Como OsnapEngine se instancia antes de que paper esté listo en el arranque, la validación estricta se mantiene diferida en vez de lanzar error en el constructor de OsnapEngine.


# Backlog de Auditoría — Área 5: Dibujo
**Archivos auditados:** `BaseTool.js`, `ToolManager.js`, `LineTool.js`, `PolylineTool.js`, `CircleTool.js`, `BezierTool.js`, `SplineTool.js`, `TangentLineTool.js`, `BezierHandleController.js`, `TangentPreviewRenderer.js`, `EntityCommands.js`.

---

## [OK] DIB-01: Evitar spread superficial de `cadService` en `TangentLineTool` y modularizar `TangentLineTool.js` (< 350 líneas)
* **Archivo y métodos afectados:** `tools/create/TangentLineTool.js` (`onMouseDown`, `_resolveTangentPair`, `_computeMetrics`) y `services/engines/osnap/TangentSolver.js`.
* **Problema detectado:**
  1. `TangentLineTool.js` tiene 449 líneas, superando el límite de 350 líneas de `ARCHITECTURE.md §5`.
  2. En `onMouseDown` se usa `{ ...this.service, entities: [ent] }`, lo que destruye los métodos del prototipo de `CADService`.
* **Solución requerida:** Permitir pasar `candidateEntities` opcional a `TangentSolver.pickCurvedTargetAt(cadService, point, tolerance, layerManager, candidateEntities)` sin clonar `this.service`, y extraer la resolución iterativa de pares tangentes a `TangentSolver.solveConvergentPair(...)`, dejando `TangentLineTool.js` bajo ~310 líneas.
* **Criterio de aceptación:** `TangentLineTool.js` tiene menos de 350 líneas y nunca realiza spread `{ ...this.service }`.

## [OK] DIB-02: Extraer clase base intermedia `MultiVertexTool` para `PolylineTool`, `SplineTool` y `BezierTool`
* **Archivos afectados:** `tools/create/PolylineTool.js`, `tools/curve/SplineTool.js`, `tools/curve/BezierTool.js` (y nuevo `tools/MultiVertexTool.js`).
* **Problema detectado:** `BezierTool.js` tiene 370 líneas (superando el límite de 350 líneas) y las tres herramientas de trazado multivértice duplican `redoVertices`, `_getCursorDirection()`, `onContextMenu()`, `clearPreviews()` y el ciclo `onUndo`/`onRedo` de vértices.
* **Solución requerida:** Crear `MultiVertexTool extends BaseTool` con la gestión común de vértices, `redoVertices`, dirección de cursor y cancelación/finalización contextual, dejando `BezierTool.js` por debajo de ~260 líneas y reduciendo la duplicación en `PolylineTool` y `SplineTool`.
* **Criterio de aceptación:** `BezierTool.js` queda por debajo de 300 líneas y el manejo de historial local de vértices vive en un único lugar.

## [OK] DIB-03: Unificar cálculo de métricas polares (`computeSegmentMetrics`) y consolidar `EntityCommands.js`
* **Archivos afectados:** `tools/BaseTool.js`, `tools/create/LineTool.js`, `tools/create/TangentLineTool.js` y `services/commands/EntityCommands.js`.
* **Problema detectado:**
  1. `_computeMetrics(fromPt, toPt)` está duplicado en `LineTool.js` y `TangentLineTool.js`.
  2. En `EntityCommands.js`, `AddLineCommand` y `AddPointCommand` duplican la lógica de `AddEntityCommand`, `ImportSVGCommand.getDescription()` referencia la propiedad inexistente `this.importedEntities`, e `ImportSVGCommand.undo()` omite `layerManager.syncZOrder()`.
* **Solución requerida:** Mover `computeSegmentMetrics(fromPt, toPt)` a `BaseTool` (o helper geométrico), hacer que `AddLineCommand` y `AddPointCommand` extiendan `AddEntityCommand` (conservando sus nombres de clase por compatibilidad), limpiar `this.importedEntities` y añadir `layerManager?.syncZOrder()` en `ImportSVGCommand.undo()`.
* **Criterio de aceptación:** Sin duplicación de cálculo de ángulo/longitud ni lógica repetida de inserción/undo en `EntityCommands.js`.

## [OK] DIB-04: Desacoplar manipulación directa del DOM en `ToolManager.js` y `BaseTool.js`
* **Archivos y métodos afectados:** `tools/ToolManager.js` (`updateToolButtonsUI`) y `tools/BaseTool.js` (`setPrompt`, `exitToSelect`, `get paper`).
* **Problema detectado:** `ToolManager.updateToolButtonsUI()` consulta y muta clases CSS del DOM (`.toolbar-submenu`, `[data-tool]`) directamente desde la capa de herramientas (`ARCHITECTURE.md §4`), y `BaseTool` mantiene fallbacks de acceso directo al DOM (`getElementById`) y al global `paper`.
* **Solución requerida:** Delegar la actualización de botones de herramientas mediante un callback/listener UI registrado en `cadRuntime` (`this.runtime.onToolChanged?.(name)`), delegar el foco del canvas/consola en `consoleManager`/`cadRuntime`, y exigir `this.runtime.paper` sin fallback global implícito.
* **Criterio de aceptación:** `ToolManager.js` no contiene llamadas a `document.querySelectorAll` y `BaseTool.js` no depende del global `paper` ni manipula elementos DOM directamente.

## [PENDIENTE] DIB-05: Resetear `isAsymmetric` en `BezierHandleController.reset()` y evitar deriva en escala de nodos guía
* **Archivo y métodos afectados:** `tools/curve/helpers/BezierHandleController.js` (`reset`, `renderPreview`).
* **Problema detectado:**
  1. `reset()` no restablece `this.isAsymmetric = false`, por lo que el modo asimétrico persiste entre sesiones distintas de `BezierTool` tras cancelar o reiniciar la herramienta.
  2. `renderPreview()` actualiza el tamaño de `circleOut` y `circleIn` mutando `dot.bounds.width` / `height` repetidamente en cada frame de `mousemove`.
* **Solución requerida:** Restablecer `this.isAsymmetric = false` dentro de `reset()` y escalar `circleOut`/`circleIn` de forma determinista respecto a su diámetro actual (`const curW = dot.bounds.width; if (curW > 0) dot.scale((r * 2) / curW)`).
* **Criterio de aceptación:** Al reiniciar `BezierTool`, los tiradores arrancan siempre en modo simétrico y los marcadores circulares mantienen tamaño exacto a cualquier nivel de zoom.

## [PENDIENTE] DIB-06: Extraer clase base `MultiPointPathTool` para unificar trazados multipunto (`PolylineTool`, `SplineTool`, `BezierTool`)
* **Archivos y métodos afectados:** `tools/create/PolylineTool.js`, `tools/curve/SplineTool.js`, `tools/curve/BezierTool.js` (y nueva clase intermedia `tools/MultiPointPathTool.js`).
* **Problema detectado:** `PolylineTool`, `SplineTool` y `BezierTool` duplican casi íntegramente `_getCursorDirection()`, `_finishActivePath()`, `onConfirmDefault()`, `onKeyDown('Enter')`, `onContextMenu()` y `cancel()`.
* **Solución requerida:** Crear `MultiPointPathTool extends BaseTool` encapsulando la gestión común de `activePath` multipunto, cierre, finalización y manejo de `Enter`/clic derecho, dejando en cada subclase únicamente su geometría específica (vértices rectos, `catmull-rom` o tiradores Bézier).
* **Criterio de aceptación:** Ninguna de las tres herramientas repite `_getCursorDirection` ni `_finishActivePath`, manteniendo idéntico comportamiento de consola, undo/redo y cierre.

## [PENDIENTE] DIB-07: Eliminar duplicación de `_computeMetrics` en `TangentLineTool` y reemplazar literales de capas/DOM en herramientas y `EntityCommands`
* **Archivos afectados:** `tools/create/TangentLineTool.js`, `tools/BaseTool.js`, `services/commands/EntityCommands.js`.
* **Problema detectado:** `TangentLineTool._computeMetrics()` duplica `BaseTool.computeSegmentMetrics()`; `BaseTool.getHudLayer()` y `TangentLineTool` usan strings `'hudLayer'`/`'drawLayer'` en vez de `CANVAS_LAYERS`; `BaseTool.exitToSelect()` consulta `document.getElementById('cmdInput')`/`'cadCanvas'` directamente; y `EntityCommands.js` usa `'0'` y `typeof paper !== 'undefined'`.
* **Solución requerida:** Reemplazar `TangentLineTool._computeMetrics()` por `this.computeSegmentMetrics()`, usar `CANVAS_LAYERS` y `DEFAULT_LAYER_ID`, delegar el foco de canvas/consola en `this.runtime.consoleManager` / `this.runtime.focusCanvas?.()` desde `BaseTool.exitToSelect()`, y resolver `paper` desde `this.service.paper || this.service.runtime?.paper` en `EntityCommands.js`.
* **Criterio de aceptación:** Sin métodos de métricas duplicados ni strings mágicos de capas o IDs de DOM hardcoded en `BaseTool`, `TangentLineTool` y `EntityCommands`.


# [OK] Backlog de Auditoría — Área 6: Selección
**Archivos auditados:** `SelectionManager.js`, `TransformCommands.js`, `SelectTool.js`, `SelectKeyHandler.js`, `BoxSelectHandler.js`, `CommandSelectionHandler.js`, `SelectionMenuHandler.js`, `SelectionMenuPopover.js`.

---

## [OK] EDI-01: Corregir `TransformEntityCommand.getDescription()` en `TransformCommands.js`
* **Archivo y método afectado:** `services/commands/TransformCommands.js` (`TransformEntityCommand.getDescription`).
* **Problema detectado:** `TransformEntityCommand.getDescription()` es un copia-pega de `MoveCommand.getDescription()` que lee `this.moveData` (inexistente en `TransformEntityCommand`), reportando siempre `"MOVER — 1 entidad"` en el historial y consola en lugar del nombre y acción de la entidad paramétrica (`this.entity`).
* **Solución requerida:** Reescribir `TransformEntityCommand.getDescription()` usando `this.entity?.name || 'Entidad paramétrica'` con etiqueta apropiada (`tag: 'TRANSFORMAR'` o `'EDITAR'`, `label: entityName`, `historyLabel: 'Transformación de ...'`).
* **Criterio de aceptación:** Al modificar un grip paramétrico y hacer Undo/Redo, el historial y la consola muestran el nombre real de la entidad transformada.

## [OK] EDI-02: Limpiar tiradores huérfanos en `SelectionManager.deselectEntity()` y consolidar purgas
* **Archivo y métodos afectados:** `services/SelectionManager.js` (`deselectEntity`, `deselectEntities`, `purgeLayerSelection`, `purgeEntitiesSelection`).
* **Problema detectado:**
  1. `deselectEntity()` y `deselectEntities()` limpian `selectedSegments` de la entidad deseleccionada, pero omiten limpiar `selectedHandles` asociados a sus segmentos.
  2. `purgeLayerSelection()` y `purgeEntitiesSelection()` duplican exactamente el mismo bloque de filtrado sobre los 4 arrays de selección.
* **Solución requerida:** Filtrar también `this.selectedHandles` por `h?.segment?.path !== entity` en `deselectEntity`/`deselectEntities`, y extraer un helper privado `_purgeByPredicate(keepEntityFn)` compartido por `purgeLayerSelection` y `purgeEntitiesSelection`.
* **Criterio de aceptación:** Deseleccionar una entidad nunca deja tiradores residuales en `selectedHandles`, y `SelectionManager.js` reduce su tamaño bajo ~390 líneas sin duplicación.

## [OK] SEL-01: Eliminar boilerplate `_getPaper()` repetido y desacoplar inputs/constantes en `tools/select/*` (Selección)
* **Archivos afectados:** `tools/select/SelectKeyHandler.js`, `tools/select/SelectTool.js`, `tools/select/BoxSelectHandler.js`, `tools/select/CommandSelectionHandler.js`, `tools/select/SelectionMenuHandler.js`.
* **Problema detectado:**
  1. `SelectKeyHandler.onKeyDown()` consulta IDs específicos del DOM (`cmdInput`, `cmdInputFloating`).
  2. Los archivos de selección en `tools/select/` duplican el mismo acceso a `paper` con fallback al global `paper`.
  3. `BoxSelectHandler`, `CommandSelectionHandler` y `SelectionMenuHandler` usan literales `'hudLayer'` y `'0'` en lugar de `CANVAS_LAYERS.HUD` y `DEFAULT_LAYER_ID`.
* **Solución requerida:** Usar `this.runtime.consoleManager?.isConsoleInputElement?.(event.target)` en `SelectKeyHandler`, resolver `this.runtime.paper` sin fallback global implícito `typeof paper !== 'undefined'`, y reemplazar `'hudLayer'` / `'0'` por `CANVAS_LAYERS.HUD` / `DEFAULT_LAYER_ID`.
* **Criterio de aceptación:** Ningún archivo de selección en `tools/select/` accede a IDs de DOM de consola, literales `'hudLayer'`/`'0'` ni al global `paper`.

## [OK] SEL-02: Unificar selección de tramos en modo edición (`CommandSelectionHandler` -> `SegmentEditHandler`)
* **Archivos y métodos afectados:** `tools/select/CommandSelectionHandler.js` (`_selectEditModeEdge`) y `tools/select/SegmentEditHandler.js` (`selectEdgeAt`).
* **Problema detectado:** `CommandSelectionHandler.js` alcanza las 382 líneas (superando el límite de 350 de `ARCHITECTURE.md §5`) y duplica la lógica de detección y selección de tramos en modo edición en lugar de delegarla en `SegmentEditHandler`.
* **Solución requerida:** Extraer `_selectEditModeEdge` desde `CommandSelectionHandler` hacia `SegmentEditHandler.selectEdgeAt` y delegar la llamada, dejando `CommandSelectionHandler.js` por debajo de 350 líneas.
* **Criterio de aceptación:** `CommandSelectionHandler.js` tiene < 350 líneas y toda la selección de aristas en modo edición pasa por `SegmentEditHandler.selectEdgeAt`.

## [OK] SEL-03: Acotar `BoxSelectHandler.js` (< 350 líneas) y sanitizar texto en `SelectionMenuPopover.js`
* **Archivos y métodos afectados:** `tools/select/BoxSelectHandler.js` (`_curveIntersectsBox`, `_lineIntersectsBox`) y `tools/select/SelectionMenuPopover.js` (`open`).
* **Problema detectado:**
  1. `BoxSelectHandler.js` tiene 367 líneas, superando el límite de 350 líneas definido en `ARCHITECTURE.md §5`.
  2. `SelectionMenuPopover.open()` interpola `item.name` e `item.sublabel` (nombres editables de entidad y capa) directamente en `row.innerHTML` sin escapar caracteres HTML.
* **Solución requerida:** Extraer los predicados geométricos puros de intersección curva/segmento contra `Rectangle` (`_curveIntersectsBox`, `_lineIntersectsBox`) hacia un helper geométrico o `OsnapGeometryMath.js` para dejar `BoxSelectHandler.js` bajo ~290 líneas, y asignar `textContent` en los `<span>` de nombre/subetiqueta dentro de `SelectionMenuPopover.open()`.
* **Criterio de aceptación:** `BoxSelectHandler.js` tiene < 350 líneas y `SelectionMenuPopover` renderiza nombres de capas/entidades con `<`, `>` o `&` sin romper el DOM.


# Backlog de Auditoría — Área 7: Subedición
**Archivos auditados:** `SelectionDragHandler.js`, `MixedDragSession.js`, `MixedDragSnapshot.js`, `SegmentEditHandler.js`, `HandleSelectionHandler.js`, `ParametricGripHandler.js`, `EditModeMenuResolver.js`.

---

## [PENDIENTE] SUB-01: Eliminar boilerplate `_getPaper()` repetido y desacoplar cursor/constantes en `tools/select/*` (Subedición)
* **Archivos afectados:** `tools/select/ParametricGripHandler.js`, `tools/select/EditModeMenuResolver.js`, `tools/select/HandleSelectionHandler.js`, `tools/select/MixedDragSession.js`, `tools/select/SegmentEditHandler.js`, `tools/select/SelectionDragHandler.js`.
* **Problema detectado:**
  1. `ParametricGripHandler.handleHover()` muta `document.body.style.cursor` directamente (`ARCHITECTURE.md §4`).
  2. Los handlers de subedición en `tools/select/` duplican el mismo acceso a `paper` con fallback al global `paper`.
  3. `EditModeMenuResolver` y `SegmentEditHandler` usan literales `'hudLayer'` y `'0'` en lugar de `CANVAS_LAYERS.HUD` y `DEFAULT_LAYER_ID`.
* **Solución requerida:** Delegar el cursor en `this.runtime.setCursor?.(cursor)` (restaurando al salir del hover de grip), resolver `this.runtime.paper` sin fallback global implícito `typeof paper !== 'undefined'`, y reemplazar `'hudLayer'` / `'0'` por `CANVAS_LAYERS.HUD` / `DEFAULT_LAYER_ID`.
* **Criterio de aceptación:** Ningún archivo de subedición en `tools/select/` accede a `document.body.style.cursor`, literales `'hudLayer'`/`'0'` ni al global `paper`.


# Backlog de Auditoría — Área 8: Modificación
**Archivos auditados:** `MoveTool.js`, `ExtendTool.js`, `TrimTool.js`, `PointTool.js`, `PointCoordsTool.js`, `DivisionSelectionHandler.js`, `EditCommands.js`, `ExtendMath.js`, `CircleIntersectionMath.js`.

---

## [OK] MOD-01: Sincronizar orden Z en `TrimCommand.undo()` y unificar reconstrucción de segmentos en `EditCommands.js`
* **Archivo y métodos afectados:** `services/commands/EditCommands.js` (`TrimCommand.execute`, `TrimCommand.undo`, `ExtendCommand.applySegments`).
* **Problema detectado:**
  1. `TrimCommand.undo()` restaura `this.originalPath` sin invocar `layerManager?.syncZOrder()`, pudiendo alterar el orden visual entre capas.
  2. La rutina de sincronizar longitud de `path.segments` y clonar `{ point, handleIn, handleOut }` está duplicada entre `ExtendCommand.applySegments()` y `ExtendTool.restorePathToBackup()`.
* **Solución requerida:** Llamar a `layerManager?.syncZOrder()` en `TrimCommand.execute()` y `TrimCommand.undo()`, y extraer un helper puro `applyPathSegmentsSnapshot(paperInst, path, segmentsData)` reutilizable por `ExtendCommand` y `ExtendTool`.
* **Criterio de aceptación:** Deshacer un recorte mantiene intacto el Z-order de todas las capas y no existe código duplicado de restauración de segmentos.

## [OK] MOD-02: Inyectar `paperInst` en `CircleIntersectionMath.js`
* **Archivo y funciones afectados:** `services/engines/CircleIntersectionMath.js` (`intersectCircleCircle`, `intersectCircleWithBezierCurve`, `intersectCircleWithPath`).
* **Problema detectado:** `CircleIntersectionMath.js` utiliza el global `new paper.Point(...)` directamente en lugar de recibir la instancia `paperInst` inyectada (`ARCHITECTURE.md §5`).
* **Solución requerida:** Añadir `paperInst` como primer parámetro (con fallback controlado `const p = paperInst || globalThis.paper`) en las funciones exportadas y actualizar sus llamadas en `GeometryEngine.js`.
* **Criterio de aceptación:** `CircleIntersectionMath.js` funciona sin depender del global implícito `paper`.

## [PENDIENTE] MOD-03: Modularizar `ExtendTool.js` (643 líneas) y `MoveTool.js` (458 líneas) bajo el límite de 350 líneas
* **Archivos afectados:** `tools/modify/ExtendTool.js`, `services/engines/ExtendMath.js`, `tools/transform/MoveTool.js` y `tools/BaseTool.js`.
* **Problema detectado:** `ExtendTool.js` (643 líneas) y `MoveTool.js` (458 líneas) superan ampliamente el límite de 350 líneas de `ARCHITECTURE.md §5`.
* **Solución requerida:**
  1. Mover `applyBezierExtension()` y la resolución de geometría/estilo de preview de extensión desde `ExtendTool.js` hacia `services/engines/ExtendMath.js` (actualmente 215 líneas), dejando `ExtendTool.js` bajo ~340 líneas.
  2. Unificar `_clearVisualGuides()` y la resolución puntual de OSNAP en `BaseTool` / `MixedDragSession` para reducir `MoveTool.js` por debajo de 350 líneas.
* **Criterio de aceptación:** Tanto `ExtendTool.js` como `MoveTool.js` quedan por debajo de 350 líneas sin alterar su comportamiento de consola ni undo/redo.

## [PENDIENTE] MOD-04: Dividir responsabilidades en `DivisionSelectionHandler.js` (507 líneas) y compactar `PointTool.js` (396 líneas)
* **Archivos afectados:** `tools/point/DivisionSelectionHandler.js`, nuevo helper `tools/point/DivisionStartPointMarker.js` y `tools/point/PointTool.js`.
* **Problema detectado:**
  1. `DivisionSelectionHandler.js` (507 líneas) mezcla la máquina de estados del comando `DIVIDIR` con el renderizado de marcadores de punto de inicio en `hudLayer` (usando además los literales `'hudLayer'` y `'0'`).
  2. `PointTool.js` (396 líneas) triplica el mismo bloque de avance de pasos `divide` en `onConfirmDefault()`, `onContextMenu()` y `onKeyDown()`.
* **Solución requerida:** Extraer el renderizado y snap de puntos de inicio a `tools/point/DivisionStartPointMarker.js` (usando `CANVAS_LAYERS.HUD` y `DEFAULT_LAYER_ID`), dejando `DivisionSelectionHandler.js` bajo ~330 líneas, y extraer un helper `_advanceDivideStep()` en `PointTool.js` para reducirlo bajo ~330 líneas.
* **Criterio de aceptación:** Ningún archivo de `tools/point/` ni `PointTool.js` supera las 350 líneas.

## [PENDIENTE] MOD-05: Acotar `TrimTool.js` (351 líneas) y eliminar fallbacks globales a `paper` en `EditCommands.js` y `CircleIntersectionMath.js`
* **Archivos afectados:** `tools/modify/TrimTool.js`, `services/commands/EditCommands.js` y `services/engines/CircleIntersectionMath.js`.
* **Problema detectado:**
  1. `TrimTool.js` tiene 351 líneas (> 350) e incluye un fallback encubierto a `this.service.geometryEngine?.performBoxTrim` en `onMouseUp()` (`ARCHITECTURE.md §5`).
  2. `EditCommands.js` usa `typeof paper !== 'undefined'` y literales `'0'`, y `CircleIntersectionMath.js` conserva `|| globalThis.paper`.
* **Solución requerida:** Invocar directamente `this.service.performBoxTrim(...)` y compactar `TrimTool.js` bajo ~330 líneas; resolver `paper` únicamente desde `this.service.runtime?.paper` (exigiendo `paperInst` como parámetro en `applyPathSegmentsSnapshot` y `CircleIntersectionMath`) y reemplazar `'0'` por `DEFAULT_LAYER_ID`.
* **Criterio de aceptación:** `TrimTool.js` tiene < 350 líneas sin acceso directo a `geometryEngine`, y ni `EditCommands.js` ni `CircleIntersectionMath.js` referencian el global `paper`.


# [OK] Backlog de Auditoría — Área 9: Consola
**Archivos auditados:** `ConsoleManager.js`, `FixedConsoleUI.js`, `FloatingConsoleUI.js`, `CommandAutocomplete.js`, `ConsoleLogRenderer.js`, `console.css`.

---

## [OK] CON-01: Corregir flujo de `_executeCatalogCommand` y ciclo de vida en `ConsoleManager` / `ConsoleLogRenderer`
* **Archivos y métodos afectados:** `ui/console/ConsoleManager.js` (`_executeCatalogCommand`, `cleanup`) y `ui/console/ConsoleLogRenderer.js` (`cleanup`).
* **Problema detectado:**
  1. En `ConsoleManager._executeCatalogCommand()`, la rama `commandId === 'clear'` carece de `return;` final y la rama de importación omite `this.focusInput()`.
  2. `ConsoleLogRenderer` crea un `ResizeObserver` y un `requestAnimationFrame` (`_scrollRafId`) sin método `cleanup()` que los libere cuando `ConsoleManager.cleanup()` se ejecuta.
* **Solución requerida:** Añadir `return;` en la rama `clear` y `this.focusInput()` en la rama de importación; implementar `ConsoleLogRenderer.cleanup()` (`disconnect()` + `cancelAnimationFrame`) e invocarlo desde `ConsoleManager.cleanup()`.
* **Criterio de aceptación:** Todos los comandos de catálogo retornan limpiamente con foco restaurado y `ConsoleManager.cleanup()` no deja observers ni timers activos.

## [OK] CON-02: Desacoplar `FloatingConsoleUI.bringToFront()` de `#verticalToolbar`
* **Archivo y método afectado:** `ui/console/FloatingConsoleUI.js` (`bringToFront`).
* **Problema detectado:** `FloatingConsoleUI.bringToFront()` consulta `document.getElementById('verticalToolbar')` y modifica los `z-index` internos de `.flyout-menu`, acoplando la consola flotante con la estructura DOM de `ToolbarComponent`.
* **Solución requerida:** Gestionar la jerarquía de capas flotantes mediante tokens CSS (`--z-floating-panel`) o delegando el evento de foco de panel a `UIManager` / `document.dispatchEvent(new CustomEvent('cad:panel-focus', ...))`.
* **Criterio de aceptación:** `FloatingConsoleUI.js` no contiene referencias a `#verticalToolbar` ni `.flyout-menu`.

## [PARCIAL] CON-03: Reducir `ConsoleManager.js` (471), `CommandAutocomplete.js` (410) y `FloatingConsoleUI.js` (396) bajo 350 líneas
* **Archivos afectados:** `ui/console/ConsoleManager.js`, `ui/console/CommandAutocomplete.js`, `ui/console/FloatingConsoleUI.js`.
* **Problema detectado:** Los tres archivos superan el límite de 350 líneas definido en `ARCHITECTURE.md §5`.
* **Solución requerida:**
  1. Extraer la lógica de drag & 8-way resize de `FloatingConsoleUI.js` a un helper reutilizable `ui/components/FloatingWindowBehavior.js` (reduciendo `FloatingConsoleUI.js` a ~250 líneas).
  2. Simplificar alias legacy y consolidar handlers en `ConsoleManager.js` bajo ~350 líneas.
  3. Compactar el template/estilos inline y helpers de posicionamiento de `CommandAutocomplete.js` bajo ~340 líneas.
* **Criterio de aceptación:** Ningún archivo de `ui/console/` supera las 350 líneas.

## [OK] CON-04: Guardar y remover explícitamente todos los listeners en `FloatingConsoleUI` y eliminar fallback DOM en `ConsoleManager.handleCancel()`
* **Archivos y métodos afectados:** `ui/console/FloatingConsoleUI.js` (`initEvents`, `initDraggable`, `initResizers`, `destroy`) y `ui/console/ConsoleManager.js` (`handleCancel`).
* **Problema detectado:**
  1. En `FloatingConsoleUI`, los listeners de `btnClose` (`click`), `inputWrapper` (`click`), `header` (`pointerdown`) y `.resize-handle` (`pointerdown`) se registran con funciones anónimas y no se remueven en `destroy()` (`ARCHITECTURE.md §5`).
  2. `ConsoleManager.handleCancel()` consulta `document.getElementById('cadCanvas')` directamente como fallback en lugar de delegar en `this.runtime`.
* **Solución requerida:**
  1. Almacenar las referencias `bound` de `btnClose` e `inputWrapper` (y delegar drag/resize en el ciclo `destroy()` del helper de ventana flotante) para remover todos los listeners en `FloatingConsoleUI.destroy()`.
  2. Reemplazar `this.runtime.canvasElement || document.getElementById('cadCanvas')` en `ConsoleManager.handleCancel()` por `this.runtime.focusCanvas?.()` o `this.runtime.canvasElement?.focus()`.
* **Criterio de aceptación:** `FloatingConsoleUI.destroy()` remueve explícitamente todos sus listeners y `ConsoleManager.js` no contiene llamadas a `document.getElementById`.


# Backlog de Auditoría — Área 10: Viewport
**Archivos auditados:** `CanvasViewportManager.js`, `cadTheme.js`.

---

## [PENDIENTE] VPT-01: Modularizar `CanvasViewportManager.js` (762 líneas) bajo el límite de 350 líneas
* **Archivos afectados:** `services/CanvasViewportManager.js`, nuevos helpers `services/viewport/ViewportGridRenderer.js` y `services/viewport/ViewportCameraAnimator.js`.
* **Problema detectado:** `CanvasViewportManager.js` alcanza las 762 líneas (`ARCHITECTURE.md §5`), mezclando enrutamiento de puntero, caché de grilla y animaciones de cámara.
* **Solución requerida:** Extraer `drawGrid` y `_gridCache` a `ViewportGridRenderer.js`, y extraer `resetView`, `zoomReset` y `animateViewportTo` a `ViewportCameraAnimator.js`, manteniendo intacta la interfaz pública de `CanvasViewportManager`.
* **Criterio de aceptación:** Ningún archivo del subsistema viewport supera las 350 líneas y todas las llamadas existentes a `canvasViewportManager.*` siguen funcionando sin cambios.

## [OK] VPT-02: Garantizar inserción de `gridGroup` en `drawLayer` y eliminar código muerto/parches en `CanvasViewportManager.js`
* **Archivo y métodos afectados:** `services/CanvasViewportManager.js` (`drawGrid`, `toggleGrid`, `_handleContextMenu`, `_handleCmdInputKeydown`).
* **Problema detectado:**
  1. `new paper.Group()` en `drawGrid()` se inserta en `project.activeLayer` en lugar de `this.drawLayer`, arriesgando quedar dentro de `hudLayer` si cambia la capa activa.
  2. `_handleContextMenu()` contiene un `if (currentToolMode === 'trim')` redundante (ya gestionado por `TrimTool.onContextMenu`) y `_handleCmdInputKeydown()` es código muerto.
  3. `toggleGrid()` manipula `document.getElementById('btnGrid')` directamente (`ARCHITECTURE.md §4`).
* **Solución requerida:** Insertar `gridGroup` explícitamente en `this.drawLayer` (`insert: false` + `this.drawLayer.insertChild(0, this.gridGroup)`), eliminar la rama `trim` y `_handleCmdInputKeydown`, y delegar el estado visual de `#btnGrid` a `this.runtime.uiManager?.syncGridButtonState?.(this.isGridVisible)`.
* **Criterio de aceptación:** La grilla siempre reside al fondo de `drawLayer` y `CanvasViewportManager` no contiene lógica específica de herramientas ni referencias a botones del DOM.

## [PENDIENTE] VPT-03: Inyectar `paper` en `SnapMarkerRenderer.js` y `CanvasViewportManager.js`
* **Archivos afectados:** `ui/SnapMarkerRenderer.js` y `services/CanvasViewportManager.js`.
* **Problema detectado:** Ambos archivos dependen de la variable global `paper` en lugar de usar la instancia inyectada (`group._project?._scope` o `this.runtime?.paper`), incumpliendo `ARCHITECTURE.md §5`.
* **Solución requerida:** Resolver `const p = group?._project?._scope || globalThis.paper` en `SnapMarkerRenderer.render()` y `this.paper` en `CanvasViewportManager`.
* **Reorganización de carpetas (al ejecutar este ítem):** Trasladar `ui/SnapMarkerRenderer.js` y `ui/TangentPreviewRenderer.js` hacia `services/renderers/` actualizando sus `import`, dejando `ui/` exclusivo para componentes DOM/HTML.
* **Criterio de aceptación:** Ningún método de renderizado de viewport o marcadores OSNAP depende del identificador global `paper`.

## [PENDIENTE] VPT-04: Evitar mutación de `project.activeLayer` en `TangentPreviewRenderer` y eliminar fallbacks DOM directos en `CanvasViewportManager`
* **Archivos y métodos afectados:** `services/renderers/TangentPreviewRenderer.js` (`syncTangentMarker`, `syncAlternatives`) y `services/CanvasViewportManager.js` (`initPaper`, `_clientToProject`, `handleCanvasResize`, `toggleGrid`, `cleanup`).
* **Problema detectado:**
  1. `TangentPreviewRenderer` llama a `hudLayer.activate()` y luego restaura `drawLayer.activate()`, mutando `project.activeLayer` durante el renderizado auxiliar en lugar de crear los grupos con `insert: false` e insertarlos directamente en `hudLayer` (`hudLayer.addChild(...)`).
  2. `CanvasViewportManager` consulta múltiples veces `document.getElementById('cadCanvas')`, `document.getElementById('mainViewport')` y conserva un fallback `document.getElementById('btnGrid')` en `toggleGrid()` (`ARCHITECTURE.md §4` y `§5`).
  3. En `CanvasViewportManager.js`, se repite 4 veces la misma secuencia de actualización de overlays post-zoom (`updatePointEntitiesScale`, `updateEntitiesStroke`, `renderBezierHandles`, `refreshSnapMarkerScale`) entre `handleCanvasResize`, `handleMagicMouseWheel` y `_syncOverlaysAfterViewportChange`.
* **Solución requerida:**
  1. En `TangentPreviewRenderer`, construir `tangentMarkerGroup` y `altPreviewGroup` con `{ insert: false }` e insertarlos con `hudLayer.addChild(...)` sin llamar a `activate()`.
  2. Inyectar `canvasElement` / `viewportElement` desde `CADRuntime` (eliminando los `document.getElementById` repetidos y el fallback `#btnGrid` en `toggleGrid()`).
  3. Unificar la actualización de escala de puntos/trazos/handles/snaps en `_syncOverlaysAfterViewportChange()` y reutilizarlo en `handleMagicMouseWheel()` y `handleCanvasResize()`.
* **Criterio de aceptación:** `TangentPreviewRenderer` nunca modifica `project.activeLayer`, y `CanvasViewportManager` no contiene llamadas a `document.getElementById` ni bloques duplicados de actualización de overlays.


# [OK] Backlog de Auditoría — Área 11: Input HUD
**Archivos auditados:** `InputDispatcher.js`, `CommandInputParser.js`, `ShortcutResolver.js`, `HUDManager.js`, `TooltipManager.js`.

---

## [OK] INP-01: Eliminar parche de `trim`, delegar `selectAll` y verificar alias `cadUI` en `InputDispatcher.js`
* **Archivo y métodos afectados:** `services/input/InputDispatcher.js` (`handleGlobalKeydown`, `_handleFunctionKeys`).
* **Problema detectado:**
  1. `handleGlobalKeydown()` contiene una rama acoplada a `currentToolMode === 'trim'` en el manejo de `Enter` / `Espacio` que duplica el flujo estándar de `ConsoleManager.handleExecute('')` -> `TrimTool.onConfirmDefault()`.
  2. El atajo `Ctrl+A` manipula manualmente arrays internos de `SelectionManager` en lugar de invocar `selectionManager.selectAll()`.
  3. `Ctrl+B` invoca `cadRuntime?.cadUI?.toggleSidebar?.()` mientras el estándar del proyecto es `cadRuntime?.uiManager`.
  4. El archivo alcanza 382 líneas (sobre el límite de 350 de `ARCHITECTURE.md §5`).
* **Solución requerida:** Remover la rama `trim`, extraer `selectAll()` a `SelectionManager`, unificar la referencia a `uiManager` (o confirmar alias en `CADRuntime`) y encapsular la detección de input de consola en `consoleManager.isInputElement(el)`, dejando `InputDispatcher.js` bajo 330 líneas.
* **Criterio de aceptación:** `InputDispatcher.js` queda por debajo de 350 líneas, sin acoplamiento a herramientas concretas ni IDs DOM de consola.

## [OK] INP-02: Estandarizar instancia `paper` inyectada en `HUDManager.js` y `CommandInputParser.js`
* **Archivos afectados:** `ui/HUDManager.js` y `services/input/CommandInputParser.js`.
* **Problema detectado:** `HUDManager.js` utiliza el global `paper` directamente en 5 métodos (`updateHUD`, `_resolveFeedbackColors`, `updateFeedbackLabels`, `renderSnapMarker`, `updateDragRubberBand`) en lugar de resolver `this.runtime?.paper` (`ARCHITECTURE.md §5`).
* **Solución requerida:** Añadir un getter privado `_getPaper()` en `HUDManager` (`return this.runtime?.paper || globalThis.paper`) y utilizarlo consistentemente en todos sus métodos de proyección y dibujo.
* **Criterio de aceptación:** Ningún método de `HUDManager.js` referencia directamente al identificador global `paper`.

## [OK] INP-03: Evitar mutación de `project.activeLayer` en `HUDManager.renderSnapMarker()` y reemplazar strings mágicos de capas
* **Archivo y métodos afectados:** `ui/HUDManager.js` (`_handlePointerMove`, `_resolveFeedbackColors`, `renderSnapMarker`, `updateDragRubberBand`).
* **Problema detectado:**
  1. `renderSnapMarker()` invoca `hudLayer.activate()` y restaura `drawLayer.activate()`, mutando `project.activeLayer` durante el renderizado auxiliar en lugar de crear `snapMarkersGroup` con `{ insert: false }` e insertarlo en `hudLayer`.
  2. `HUDManager` utiliza literales hardcodeados `'hudLayer'`, `'drawLayer'` y `'0'` en lugar de las constantes `CANVAS_LAYERS` y `DEFAULT_LAYER_ID`, y consulta `document.getElementById('cadCanvas')` directamente en `_handlePointerMove`.
  3. En `updateDragRubberBand()`, usa `CAD_THEME.selection.line.strokeColor` en lugar del token semántico `CAD_THEME.rubberBand.strokeColor`.
* **Solución requerida:**
  1. Crear `snapMarkersGroup` con `{ insert: false }` en `renderSnapMarker()` e insertarlo en `hudLayer` sin llamar a `.activate()`.
  2. Reemplazar los literales `'hudLayer'`, `'drawLayer'` y `'0'` por `CANVAS_LAYERS.HUD`, `CANVAS_LAYERS.DRAW` y `DEFAULT_LAYER_ID`, resolver el canvas desde `this.runtime.canvasElement` y usar `CAD_THEME.rubberBand.strokeColor` en `updateDragRubberBand()`.
* **Criterio de aceptación:** `HUDManager.js` no muta `project.activeLayer`, no contiene literales de capa ni llamadas directas a `document.getElementById('cadCanvas')`.


# [OK] Backlog de Auditoría — Área 12: Shell UI
**Archivos auditados:** `UIManager.js`, `ToolbarComponent.js`, `HeaderToolbarComponent.js`, `IconRenderer.js`, `icons.js`, `styles.css`, `ui-controls.css`, `index.html`.

---

## [OK] UI-01: Modularizar `UIManager.js` (641 líneas) bajo el límite de 350 líneas
* **Archivos afectados:** `modules/UIManager.js`, nuevos helpers `ui/controllers/ToolbarDockController.js` y `ui/controllers/SidebarLayoutController.js`.
* **Problema detectado:** `UIManager.js` alcanza 641 líneas (`ARCHITECTURE.md §5`), mezclando bindings de comandos/herramientas con la física de docking de la barra flotante y el layout/colapsado del panel lateral.
* **Solución requerida:** Extraer la gestión de arrastre/acople/columnas de `#verticalToolbar` a `ToolbarDockController.js` y el colapsado/redimensionamiento horizontal y vertical de `#rightSidebar` a `SidebarLayoutController.js`, manteniendo intacta la API pública de `UIManager`.
* **Criterio de aceptación:** `UIManager.js` y ambos controllers quedan por debajo de 350 líneas cada uno.

## [OK] UI-02: Corregir bindings rotos, fuga de listeners y llamadas obsoletas a `window.Iconify`
* **Archivos afectados:** `modules/UIManager.js` y `ui/components/HeaderToolbarComponent.js`.
* **Problema detectado:**
  1. `UIManager.bindTogglesAndActions()` enlaza `#btnCmdOk` a `viewportManager.executeCommandLine()` (inexistente).
  2. `UIManager.cleanup()` omite remover `document.removeEventListener('contextmenu', this._onDocumentMouseDown, true)` y usa fase de burbujeo en `mousedown` en lugar de captura (`true`).
  3. `UIManager._handleGlobalKeyDown()` consulta `#myCanvas` en lugar de `#cadCanvas`, y `bindHeaderControls()` usa el global `paper` en lugar de `this.runtime.paper`.
  4. `UIManager.js` y `HeaderToolbarComponent.js` invocan `window.Iconify?.scan(...)`, redundante con el `MutationObserver` de `IconRenderer.js`.
* **Solución requerida:** Limpiar `#btnCmdOk` o conectarlo a `consoleManager.handleExecute`, corregir `removeEventListener(..., true)` en `cleanup()`, actualizar `#cadCanvas` / `this.runtime.paper` y remover referencias a `window.Iconify`.
* **Criterio de aceptación:** `cleanup()` libera el 100% de listeners globales registrados y no quedan referencias a `window.Iconify`, `#myCanvas` ni `executeCommandLine`.

## [OK] UI-03: Cerrar contenedor HTML en `ToolbarComponent.js` y limpiar código muerto en `icons.js`
* **Archivos afectados:** `ui/toolbar/ToolbarComponent.js`, `icons/icons.js`, `css/styles.css`.
* **Problema detectado:**
  1. `ToolbarComponent.render()` omite el `</div>` de cierre de la barra inferior de control antes de `#verticalToolbar`.
  2. `icons.js` define un `const ICON_REGISTRY = {}` no exportado ni utilizado al final del archivo.
  3. `styles.css` define `--cad-resizerAccent: #FF0000` en `:root` en discrepancia con `#44AA00` de `CAD_THEME.ui.resizerAccent`.
* **Solución requerida:** Añadir el `</div>` faltante en `ToolbarComponent.js`, eliminar el bloque muerto de `icons.js` y sincronizar `--cad-resizerAccent: #44aa00` en `styles.css`.
* **Criterio de aceptación:** HTML válido en `ToolbarComponent.render()`, sin variables sin usar en `icons.js` ni valores CSS desincronizados respecto a `cadTheme.js`.

## [OK] UI-04: Eliminar confirmación nativa `window.confirm`, inline `oncontextmenu` y `z-index` hardcoded en Shell UI
* **Archivos y métodos afectados:** `ui/UIManager.js` (`bindHeaderControls`, `bringFloatingToolbarToFront`), `ui/components/HeaderToolbarComponent.js` (`render`), `css/ui-controls.css`.
* **Problema detectado:**
  1. `UIManager.bindHeaderControls()` invoca `window.confirm(...)` directamente al pulsar `#btnHeaderNew`, acoplando la lógica de confirmación a un diálogo bloqueante nativo en lugar de delegarlo a un modal/callback de UI o al flujo de consola.
  2. `HeaderToolbarComponent.render()` mantiene `oncontextmenu="return false;"` inline en `#btnHeaderVisibility` y `#btnHeaderLock`, duplicando la prevención de menú contextual que `UIManager.bindHeaderControls()` ya ejecuta mediante `e.preventDefault()`.
  3. `UIManager.bringFloatingToolbarToFront()` asigna valores mágicos a `style.zIndex` (`'130'`, `'140'`, `'100'`) en lugar de gestionar el apilamiento mediante clases o tokens CSS.
* **Solución requerida:**
  1. Reemplazar `window.confirm` por un helper de confirmación de UI no bloqueante (o hook configurable) manteniendo limpio `UIManager.js`.
  2. Eliminar `oncontextmenu="return false;"` inline de `HeaderToolbarComponent.render()`.
  3. Reemplazar las asignaciones inline de `style.zIndex` en `bringFloatingToolbarToFront()` por clases de apilamiento en `css/ui-controls.css`.
* **Criterio de aceptación:** Cero llamadas a `window.confirm`, cero atributos `oncontextmenu` inline en `HeaderToolbarComponent.js` y cero `style.zIndex` hardcoded en `UIManager.js`.


# Backlog de Auditoría — Área 13: I/O Imágenes
**Archivos auditados:** `IOService.js`, `SvgExportHelper.js`, `ImageGripHelper.js`.

---

## [OK] IO-01: Sincronizar `raster.opacity` en `ImageGripHelper.setOpacity()` y limpiar grips de arista
* **Archivos afectados:** `entities/ImageGripHelper.js`.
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
  2. Duplica la generación de nombres con `_getNextEntityStartIndex('Curva')` en lugar de reutilizar `runtime.generateNextEntityName`, y manipula manualmente `cadService.selectedEntities` en vez de usar la API pública de `cadService` / `selectionManager`.
  3. El archivo alcanza 393 líneas (por encima del umbral de 350 líneas en `ARCHITECTURE.md §5`).
* **Solución requerida:**
  1. Eliminar el cierre automático `ent.closed = true` en `importSVGToCanvas()`.
  2. Reutilizar `runtime.generateNextEntityName` y la API pública de selección (`cadService.selectEntities` o `selectEntity`), reduciendo `IOService.js` por debajo de 350 líneas.
* **Criterio de aceptación:** Los SVGs con trazados abiertos con relleno mantienen su geometría original y `IOService.js` tiene < 350 líneas.

## [PENDIENTE] IO-03: Cumplir reglas de capas (`pointsLayer`, capas ocultas) y encapsulación en `SvgExportHelper.js` e `IOService.js`
* **Archivos y métodos afectados:** `services/io/SvgExportHelper.js` (`_exportSelectedEntities`, `_exportFullProject`, `saveSVGBlob`), `services/io/IOService.js` (`importImageToCanvas`, `importSVGToCanvas`).
* **Problema detectado:**
  1. `SvgExportHelper._exportSelectedEntities` y `_exportFullProject` usan literales `'hudLayer'` y `'nodesLayer'` en lugar de las constantes `CANVAS_LAYERS`, omiten desacoplar `pointsLayer` en `_exportFullProject` (lo que exporta también los marcadores de entidades punto al SVG), y en `_exportFullProject` restauran `detachedItems` en orden directo en lugar de inverso (`for (let i = detachedItems.length - 1; i >= 0; i--)`), pudiendo alterar el z-order de las capas.
  2. `_exportFullProject` no excluye entidades pertenecientes a capas ocultas (`visible === false`), exportando geometría oculta al SVG.
  3. `SvgExportHelper.saveSVGBlob()` utiliza `window.showSaveFilePicker` y `prompt(...)` nativos bloqueantes, y `IOService.importImageToCanvas()` / `importSVGToCanvas()` violan `ARCHITECTURE.md §2` al ejecutar `raster.sendToBack()` / `runtime.gridGroup?.sendToBack()` y al asignar `ent.data.layerId` manualmente sin pasar por `layerManager.assignEntityToLayer(ent)` (lo que rompe estilos `BYLAYER` al importar un SVG).
* **Solución requerida:**
  1. Unificar la lógica común de limpieza y restauración de capas/grupos auxiliares en `SvgExportHelper` usando `CANVAS_LAYERS` (`HUD`, `NODES`, `POINTS`), restaurando en orden inverso y filtrando entidades en capas ocultas en exportación completa.
  2. Registrar cada entidad importada en `IOService.importSVGToCanvas()` mediante `layerManager.assignEntityToLayer(ent)` (en lugar de setear `data.layerId` a mano) y eliminar manipulaciones manuales de z-order de grilla en `importImageToCanvas()`.
  3. Reemplazar el `prompt()` bloqueante de fallback en `saveSVGBlob()` por descarga directa con `defaultFileName` o callback de UI desacoplado.
* **Criterio de aceptación:** Exportar a SVG no incluye capas auxiliares ni entidades de capas ocultas, conserva el z-order exacto de capas al restaurar, los SVG importados aplican correctamente estilos `BYLAYER` y `SvgExportHelper` no usa `prompt()` bloqueante.


# Backlog de Auditoría — Área 14: Núcleo
**Archivos auditados:** `app.js`, `CADService.js`, `EntityFactory.js`, `CommandHistory.js`, `StyleCommands.js`, `cadCommands.js`, `demoScene.js`.

---

## [OK] CORE-01: Estandarizar referencia `uiManager` en `app.js` y limpiar código muerto en `CADRuntime.js`
* **Archivos afectados:** `app.js` y `CADRuntime.js`.
* **Problema detectado:**
  1. `app.js` asigna `window.cadRuntime.cadUI = window.cadUI` pero omite `window.cadRuntime.uiManager = window.cadUI`, dejando inactivas las llamadas a `runtime?.uiManager` en `CADService` y `StyleCommands`.
  2. `CADRuntime.js` contiene asignaciones redundantes en el constructor (`this.gridGroup = null`, `this.controlHandlesGroup = null`), una referencia obsoleta a `window.Iconify.scan(...)` en `setTool()`, y `closeAllMenus()` buscando selectores CSS inexistentes en lugar de delegar a `uiManager?.closeAllFlyouts?.()`.
* **Solución requerida:** Exponer `cadRuntime.uiManager` en `app.js` (manteniendo `cadUI` como alias temporal si es necesario), remover las inicializaciones redundantes y `window.Iconify` en `CADRuntime.js`, y delegar el cierre de menús a `uiManager?.closeAllFlyouts?.()`.
* **Criterio de aceptación:** `cadRuntime.uiManager` apunta a la instancia activa de `UIManager` y `CADRuntime.js` no contiene selectores CSS muertos ni referencias a `window.Iconify`.

## [PENDIENTE] CORE-02: Desacoplar `CommandHistory.js` del global `paper` y limpiar `cadCommands.js`
* **Archivos afectados:** `services/CommandHistory.js`, `services/CADService.js`, `services/commands/cadCommands.js`.
* **Problema detectado:**
  1. `CommandHistory.undo()` y `redo()` invocan directamente al global `paper.view.update()` en lugar de mantener el historial agnóstico de la vista.
  2. `cadCommands.js` re-exporta duplicadamente `StyleCommands.js` (`export *` + exportación nombrada idéntica).
* **Solución requerida:** Mover `this._getPaper()?.view?.update()` al suscriptor `_handleHistoryTransaction` en `CADService.js` para transacciones `undo`/`redo`, dejar `CommandHistory.js` libre de dependencias de `paper` y eliminar la re-exportación duplicada en `cadCommands.js`.
* **Normalización de nombre (al ejecutar este ítem):** Renombrar `services/commands/cadCommands.js` a `services/commands/index.js` para alinear el formato `camelCase`/`PascalCase` de la carpeta.
* **Criterio de aceptación:** `CommandHistory.js` no contiene referencias a `paper` y `cadCommands.js` no tiene exports duplicados.

## [PARCIAL] CORE-03: Modularizar `CADService.js` (391 líneas) y `CADRuntime.js` (450 líneas) bajo 350 líneas
- **Archivos afectados:** `services/CADService.js`, `CADRuntime.js`, `services/EntityFactory.js`.
- **Estado actual:** `services/EntityFactory.js` (143 líneas) ya fue extraído y `CADRuntime.js` quedó sin referencias globales a `paper` ni literales de capas. Queda pendiente bajar ambos archivos de 350 líneas eliminando los métodos puente de retrocompatibilidad en `CADService.js` (bloqueado hasta migrar consumidores en `ROADMAP-03` / `ROADMAP-06`) y limpiando `CADRuntime.js` (bloqueado por `CONF-01` y `ROADMAP-07`).
- **Criterio de aceptación:** `CADService.js` y `CADRuntime.js` tienen cada uno menos de 350 líneas una vez retirados los delegados de transición.

## [OK] CORE-04: Encapsular baja de entidades en `DeleteLayerCommand` y evitar mutar `activeLayer` al crear puntos
* **Archivos y métodos afectados:** `services/commands/LayerCommands.js` (`DeleteLayerCommand.execute`, `DeleteLayerCommand.undo`) y `services/CADService.js` (`createPointEntity`).
* **Problema detectado:**
  1. `DeleteLayerCommand` manipula directamente `cadService.entities.splice` y `.push` en lugar de usar métodos oficiales de `CADService` (`ARCHITECTURE.md §1`).
  2. `cadService.createPointEntity()` muta `paper.project.activeLayer` (`targetLayer.activate()` / `drawLayer.activate()`) en vez de insertar directamente en `pointsLayer` (`TOOLS_GUIDELINES.md §2`).
* **Solución requerida:** Exponer métodos de baja/restauración de entidades en `CADService` para ser consumidos por `DeleteLayerCommand`, y en `createPointEntity()` insertar la entidad punto directamente en `pointsLayer` sin cambiar `activeLayer`.
* **Criterio de aceptación:** `LayerCommands.js` no muta `cadService.entities` directamente y `createPointEntity()` deja intacto `paper.project.activeLayer`.

## [OK] CORE-05: Eliminar referencias al global `paper` y strings mágicos de capas en `CADService.js`, `CADRuntime.js`, `StyleCommands.js` y `demoScene.js`
* **Archivos y métodos afectados:** `services/CADService.js` (`_getPaper`), `CADRuntime.js` (`constructor`, `drawLayer`, `nodesLayer`, `pointsLayer`, `hudLayer`), `services/commands/StyleCommands.js` (`_applyState`, `_applySnapshots`), `services/demoScene.js` (`populateentities`).
* **Problema detectado:**
  1. `CADService._getPaper()`, `CADRuntime` (constructor) y `StyleCommands.js` (`UpdateEntityPropertyCommand`, `UpdateDefaultSettingsCommand`, `EntityVisibilityLockCommand`) conservan el fallback encubierto `typeof paper !== 'undefined' ? paper : null`, violando `ARCHITECTURE.md §5` (*"Prohibido invocar `paper` o `window.paper`... sin encubrimiento de errores"*).
  2. `CADRuntime.js` (getters `drawLayer`, `nodesLayer`, `pointsLayer`, `hudLayer`), `StyleCommands.js` (`layerId || '0'`) y `demoScene.js` (`layers['pointsLayer']`, `layerId: '0'`) usan literales hardcodeados en lugar de `CANVAS_LAYERS` y `DEFAULT_LAYER_ID` de `config/cadConstants.js`.
  3. `demoScene.js` duplica la asignación a capa (`cadService.registerEntity(entity, { layerId: '0' })`, `pointsLayer.addChild(entity)` y `layerManager.assignEntityToLayer(entity, '0')`), mientras `registerEntity` en `CADService.js` solo acepta un parámetro (`registerEntity(entity)`).
* **Solución requerida:**
  1. Exigir la instancia `paper` inyectada en `CADService`, `CADRuntime` y `StyleCommands` sin fallback al global `paper`.
  2. Reemplazar los literales de capas y capa por defecto por `CANVAS_LAYERS` y `DEFAULT_LAYER_ID` en `CADRuntime.js`, `StyleCommands.js` y `demoScene.js`.
  3. Limpiar en `demoScene.js` la firma obsoleta `registerEntity(entity, { layerId: '0' })` y delegar la asignación visual/lógica a `layerManager.assignEntityToLayer(entity, DEFAULT_LAYER_ID)` + `cadService.registerEntity(entity)`.
* **Criterio de aceptación:** Cero referencias al global `paper` en los módulos del núcleo y cero literales `'drawLayer'`, `'nodesLayer'`, `'pointsLayer'`, `'hudLayer'` o `'0'` fuera de `config/cadConstants.js`.

## [PENDIENTE] CORE-06: Normalizar nombre de `populateentities` en `demoScene.js`
* **Archivos y métodos afectados:** `services/demoScene.js` (`populateentities`), `app.js`.
* **Problema detectado:**
  1. En `services/demoScene.js` la función exportada se llama `populateentities` en minúsculas en lugar de `populateEntities` (`camelCase`).
* **Solución requerida:**
  1. Renombrar `populateentities` a `populateEntities` en `services/demoScene.js` y actualizar su importación/llamada en `app.js`.
* **Criterio de aceptación:** `demoScene.js` exporta `populateEntities` en `camelCase`.


# Backlog de Auditoría — Área 15: Contexto Config
**Archivos auditados:** `CADRuntime.js`, `cadConstants.js`, `cadCatalog.js`, `DistanceTool.js`.

---

## [PENDIENTE] CONF-01: Desacoplar manipulación directa del DOM en `CADRuntime.js`
* **Archivos y métodos afectados:** `CADRuntime.js` (`setTool`, `toggleSnapMaster`, `toggleSnapFilter`, `toggleGrid`, `toggleOrtho`, `syncToolCursor`).
* **Problema detectado:**
  1. `CADRuntime.js` manipula directamente clases y atributos de elementos DOM (`document.querySelectorAll('.cad-button')`, `#btnSnap`, `#btnGrid`, `#btnOrtho`, `#chip...`, `uiMeta.buttonId`, `uiMeta.iconId`) mezclando orquestación de lógica CAD con presentación de barra de herramientas (`ARCHITECTURE.md §4`).
* **Solución requerida:**
  1. Delegar la actualización visual de botones activos, iconos de flyout y chips OSNAP desde `CADRuntime` hacia `this.uiManager` (exponiendo métodos `syncActiveToolUI(toolName)` y `syncOsnapUI(isMasterEnabled, snapFilters)` en `UIManager`).
* **Criterio de aceptación:** `CADRuntime.js` no consulta IDs o selectores de botones/chips del DOM.


# Backlog de Auditoría — Área 16: Motores Renderers
**Archivos auditados:** `GeometryEngine.js`, `TrimEngine.js`, `SelectionRenderer.js`, `BezierHandlesRenderer.js`, `ParametricGripRenderer.js`, `PointLayerRenderer.js`.

---

## [PENDIENTE] MOTO-01: Modularizar `GeometryEngine.js` (611 líneas), eliminar muestreo duplicado y desacoplar globales
- **Archivos afectados:** `services/engines/GeometryEngine.js` y nuevo módulo `services/engines/TrimEngine.js`.
- **Problema detectado:**
  1. `GeometryEngine.js` alcanza las 611 líneas, superando el límite de 350 líneas de `ARCHITECTURE.md §5`.
  2. `_isSubIntervalSelectedByBox()` ejecuta dos veces el mismo bucle de muestreo `getPointAt()` (`samplePts` y `orderedPts`) en selección por cruce.
  3. Referencia directamente los globales `paper.Path`, `paper.view.zoom` y `window.cadRuntime?.layerManager` en lugar de usar `this.service._getPaper()` y `this.service.runtime`.
- **Solución requerida:** Extraer la lógica de recorte (`performTrim`, `performBoxTrim` y sus helpers privados) hacia `services/engines/TrimEngine.js` (< 350 líneas), manteniendo delegados públicos en `GeometryEngine.js`, reutilizar el array de puntos muestreados en `_isSubIntervalSelectedByBox()` y resolver `paper`/`runtime` desde `this.service`.
- **Criterio de aceptación:** Tanto `GeometryEngine.js` como `TrimEngine.js` quedan por debajo de 350 líneas, sin referencias a `window.cadRuntime` o `paper` global y sin bucles de muestreo duplicados.

## [PENDIENTE] MOTO-02: Usar `CANVAS_LAYERS` en `DivisionSelectionHandler.js` y extraer el renderizado de marcadores de inicio 
* **Archivos y métodos afectados:** `tools/point/DivisionSelectionHandler.js` (`_getHudLayer`, `isEntitySelectable`, `renderStartPointMarkers`, `clearStartPointMarkers`).
* **Problema detectado:**
  1. `DivisionSelectionHandler.js` alcanza las **507 líneas**, superando el límite de 300–350 líneas de `ARCHITECTURE.md §5` al mezclar máquina de estados de selección con renderizado Paper.js de marcadores en `hudLayer`.
  2. `_getHudLayer()` e `isEntitySelectable()` usan literales `'hudLayer'` y `'0'` en lugar de `CANVAS_LAYERS.HUD` y `DEFAULT_LAYER_ID`.
* **Solución requerida:**
  1. Reemplazar `'hudLayer'` y `'0'` por `CANVAS_LAYERS.HUD` y `DEFAULT_LAYER_ID`.
  2. Delegar el renderizado y limpieza de los marcadores de punto de inicio (`renderStartPointMarkers`, `clearStartPointMarkers`, `_resolveSelectedPointStyle`) al renderer o helper de HUD para bajar `DivisionSelectionHandler.js` por debajo de 350 líneas.
* **Criterio de aceptación:** `DivisionSelectionHandler.js` tiene < 350 líneas y utiliza `CANVAS_LAYERS` y `DEFAULT_LAYER_ID` sin literales hardcodeados.

## [OK] REND-01: Corregir caché de viewport, purgar selección de entidades ocultas y limpiar fallback global en renderers
- **Archivos afectados:** `services/renderers/SelectionRenderer.js` y `services/renderers/ParametricGripRenderer.js`.
- **Problema detectado:**
  1. `SelectionRenderer.updateEntitiesStroke()` intenta invalidar `cadRuntime.canvasViewportManager.previousViewState`, propiedad inexistente (el nombre correcto en `CADRuntime` es `viewportManager`).
  2. Cuando `isVisible` es `false` en `updateEntitiesStroke()`, oculta `ent.visible = false` pero no purga la entidad si permanecía en `service.selectedEntities` o `service.editingEntities`.
  3. `ParametricGripRenderer.render()` conserva el fallback al global `typeof paper !== 'undefined' ? paper : null`.
- **Solución requerida:** Corregir la referencia a `cadRuntime?.viewportManager`, purgar de `selectionManager` las entidades que pasen a estado no visible o no interactivo, y exigir la instancia `paper` inyectada en `ParametricGripRenderer.js` (reduciendo `SelectionRenderer.js` bajo 300 líneas si se extrae el estilizado de trazos).
- **Criterio de aceptación:** Ningún archivo de `services/renderers/` accede al global `paper`, ocultar/bloquear entidades purga su selección activa y `viewportManager.previousViewState` se invalida correctamente.

## [OK] REND-02: Eliminar fallback global `paper`, literales de capas y mutación de `activeLayer` en `PointLayerRenderer.js` y `SelectionRenderer.js`
* **Archivos y métodos afectados:** `services/renderers/PointLayerRenderer.js` (`constructor`, `_getPaper`, `ensurePointsLayer`), `services/renderers/SelectionRenderer.js` (`renderBezierHandles`).
* **Problema detectado:**
  1. `PointLayerRenderer._getPaper()` conserva el fallback encubierto `typeof paper !== 'undefined' ? paper : null` (violando `ARCHITECTURE.md §5`) en lugar de recibir `paperInst` validado desde `SelectionRenderer`.
  2. `PointLayerRenderer.ensurePointsLayer()` y `SelectionRenderer.renderBezierHandles()` usan literales hardcodeados (`'pointsLayer'`, `'drawLayer'`, `'nodesLayer'`, `'hudLayer'`) en lugar de `CANVAS_LAYERS` de `config/cadConstants.js`, y `ensurePointsLayer()` muta temporalmente `paper.project.activeLayer` al crear `pointsLayer` en lugar de usar `new paperInst.Layer({ name: CANVAS_LAYERS.POINTS, insert: false })` + `project.addLayer(...)`.
  3. `SelectionRenderer.updateEntitiesStroke()` usa `'0'` hardcodeado en lugar de `DEFAULT_LAYER_ID` y muta `service.editingEntities` / `service.selectedSegments` directamente en el fallback de `renderBezierHandles()` en lugar de delegar exclusivamente en `SelectionManager`.
* **Solución requerida:**
  1. Inyectar `paperInst` en `PointLayerRenderer` y eliminar `typeof paper !== 'undefined'`.
  2. Reemplazar los literales de capas y capa por defecto por `CANVAS_LAYERS` y `DEFAULT_LAYER_ID`, y crear `pointsLayer` con `insert: false` sin tocar `activeLayer`.
  3. Delegar la limpieza de edición en `SelectionRenderer.renderBezierHandles()` exclusivamente a los métodos oficiales de `SelectionManager`.
* **Criterio de aceptación:** Ningún archivo de `services/renderers/` accede al global `paper`, usa strings mágicos de capas ni muta `activeLayer` o arrays internos de selección.



# Roadmap de Evolución (Post-Saneamiento)

* **[OK] [ROADMAP-01] Clases de entidades — Etapa 1 (Base, Punto y Círculo):** Crear `entities/BaseEntity.js`, `PointEntity.js` y `CircleEntity.js` por composición sobre `paper.Item` (`paperItem.data.entity = this`), encapsulando centro, radio e invariantes sin alterar aún `CADService.entities`.
* **[OK][ROADMAP-02] Clases de entidades — Etapa 2 (Lineales y Curvas):** Crear `LineEntity.js`, `PolylineEntity.js`, `SplineEntity.js` y `BezierEntity.js` encapsulando manipulación de vértices, cierre, suavizado y manijas Bézier.
- **[PARCIAL][ROADMAP-03] Clases de entidades — Etapa 3 (Corte en motores y servicio):** Migrar `OsnapEngine`, `GeometryEngine` y `SelectionRenderer` para consumir los métodos de las clases de entidad y almacenar instancias de clase en `CADService.entities`.
  - **Hecho:** Todas las entidades creadas o importadas nacen envueltas con su clase de dominio (`paperItem.data.entity` vía `EntityFactory`, `CADService` y `EntityCommands`), y los motores `OsnapEngine`, `GeometryEngine` y `SelectionRenderer` ya consumen dichas clases de dominio.
  - **Falta:** Hacer que `CADService.entities` almacene directamente instancias de `BaseEntity` en lugar de `paper.Item` (requiere migrar previamente los consumidores restantes como `SelectionManager`, `PropertyPanelUI`, `TransformCommands`, `TrimEngine` e `IOService`).
  * **[ROADMAP-04] Herramienta `CopyTool` y carpeta `tools/shared/`:** Construir `tools/CopyTool.js` componiendo `CommandSelectionHandler` y clonado de entidades (`entity.clone()`), y reubicar `MixedDragSession`, `BoxSelectHandler` y `SelectionMenuHandler` en `tools/shared/` cuando los consuman múltiples herramientas.
* **[ROADMAP-05] Muestras de color personalizadas:** Crear `ui/components/ColorSwatchManager.js` (< 350 líneas) acoplado a `ColorPickerPopover` para persistir paletas personalizadas del usuario.
* **[ROADMAP-06] Absorción de `controllers/` y limpieza de delegados en corte de entidades:** En `ROADMAP-01`, migrar `controllers/ImageGripHelper.js` a `entities/RasterEntity.js` eliminando la carpeta `controllers/`; en `ROADMAP-03`, eliminar los métodos delegados temporales `create*Entity()` de `CADService.js`; y en `ROADMAP-04`, mover `BoxSelectHandler`, `CommandSelectionHandler`, `SelectionMenuHandler`, `SelectionMenuPopover`, `MixedDragSession` y `MixedDragSnapshot` hacia `tools/shared/`.
* **[ROADMAP-07] Consolidación de contexto raíz (`CADRuntime.js` -> `core/CADContext.js`):** Una vez saneados los consumidores globales (`DIB-04`, `EDI-03`, `UI-01`), recortar la lógica residual de `CADRuntime.js` (< 350 líneas) y moverlo a `core/CADContext.js`, dejando en la raíz del proyecto únicamente `index.html` y `app.js`.