# Historial del TODO archivado — 2026-12-25

**D25 · No borrar el mensaje del usuario cuando el modelo devuelve vacío.** Terminada.

- **Causa en Gemini:** el modelo escribe bien la llamada, por ejemplo `Əlist(".")ə`, pero la API la toma como una llamada nativa mal formada. Devuelve el texto vacío, `finishReason: MALFORMED_FUNCTION_CALL` y la llamada dentro de `finishMessage`. Así fueron 13 de las 14 respuestas vacías registradas.
- **Recuperación:** `src/infrastructure/gemini/rejectedCalls.js` saca la llamada de `finishMessage` y la devuelve como texto común. El parser la valida como a cualquier otra: si llegó cortada, no se ejecuta y el modelo recibe el error. Otras sintaxis, como `call:default_api:list{...}`, no se recuperan.
- **Reenvío:** ante una respuesta vacía sin nada para recuperar, `TurnProcessor` repite el mismo mensaje hasta dos veces, y después informa el error. Vale también para los resultados de las herramientas. Solo un `finishReason: SAFETY` descarta el mensaje.
- **Verificación:** formato, lint y tipos sin errores, y 1.097 pruebas aprobadas. Contra la API real, con `gemini-3.5-flash-lite` y `--pipeline`, dos corridas que antes se cortaban sin usar ninguna herramienta terminaron bien.
