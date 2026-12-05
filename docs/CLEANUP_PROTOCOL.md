# CLEANUP_PROTOCOL.md — Limpieza Archivo por Archivo

Complemento operativo de `ARCHITECTURE.md` para sanear el proyecto de forma incremental, verificable y sin rebotes.

## 1. Regla del Archivo Único
* Trabajamos **de a 1 archivo por turno** (excepción: si hay un contrato directo en la misma línea de llamada y ambos archivos están adjuntos).
* **Sin rebotes:** si al revisar el archivo aparece un problema en otro archivo, se anota en una línea corta como `[PENDIENTE EN OTRO ARCHIVO]` al cierre del turno y **no se abre ni se toca en ese momento**.
* **Sin archivos nuevos innecesarios:** solo se crea un archivo nuevo cuando es indispensable para cumplir el límite de líneas de `ARCHITECTURE.md §5` o una extracción ya definida.

## 2. Checklist Fijo por Archivo (Solo lo que aplica)
En cada archivo revisamos únicamente:
1. **`window.*` y `paper` global:** eliminar accesos directos a `window` o `paper` global; usar dependencias inyectadas o `this.runtime` / `this.service`.
2. **Duplicación `service` vs. `runtime` y `BaseEntity.unwrap(...)`:** unificar rutas de acceso y evitar conversiones o fallbacks redundantes entre `BaseEntity` y `paper.Item`.
3. **Strings mágicos y fallbacks ocultos:** reemplazar literales (`'0'`, nombres de capas) por constantes y quitar fallbacks que oculten datos faltantes o errores.
4. **Higiene directa:** eliminar código muerto, logs temporales y listeners sin remover (`cleanup()` / `destroy()`).

* **Búsquedas globales para avanzar rápido:** cuando haga falta confirmar si un patrón, símbolo, referencia o legado sigue vivo o qué otros puntos afecta antes de cerrar un cambio, podemos apoyarnos en búsquedas globales para verificar en segundos y no avanzar a ciegas ni abrir archivos de más.

## 3. Cierre de Archivo (`CERRADO`)
Un archivo pasa a **`CERRADO`** cuando:
* Tiene su `Unified Diff` válido y listo para aplicar (respetando `ARCHITECTURE.md §6.2`).
* No quedan parches temporales ni código sin usar.
* Se indica qué prueba concreta realizar en la aplicación.
* **No-regresión:** un archivo `CERRADO` no se vuelve a abrir salvo que una prueba real muestre un fallo en él.

## 4. Ritmo de Trabajo
* En cada turno: adjuntá **1 archivo** (o indicá el próximo archivo a cerrar).
* Respuesta directa: qué se limpia, el diff (previo plan breve y tu aprobación si preferís paso a paso, o directo si pedís el diff) y qué probar.
* Cierre de turno con contador simple: `Cerrados: X | Pendiente en otros archivos: ...`.