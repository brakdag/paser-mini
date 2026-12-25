# Historial del TODO archivado — 2026-12-25

**D25 · No borrar el mensaje del usuario cuando el modelo devuelve vacío.** Terminada.

- **Causa en Gemini:** el modelo escribe bien la llamada, por ejemplo `Əlist(".")ə`, pero la API la toma como una llamada nativa mal formada. Devuelve el texto vacío, `finishReason: MALFORMED_FUNCTION_CALL` y la llamada dentro de `finishMessage`. Así fueron 13 de las 14 respuestas vacías registradas.
- **Recuperación:** `src/infrastructure/gemini/rejectedCalls.js` saca la llamada de `finishMessage` y la devuelve como texto común. El parser la valida como a cualquier otra: si llegó cortada, no se ejecuta y el modelo recibe el error. Otras sintaxis, como `call:default_api:list{...}`, no se recuperan.
- **Reenvío:** ante una respuesta vacía sin nada para recuperar, `TurnProcessor` repite el mismo mensaje hasta dos veces, y después informa el error. Vale también para los resultados de las herramientas. Solo un `finishReason: SAFETY` descarta el mensaje.
- **Verificación:** formato, lint y tipos sin errores, y 1.097 pruebas aprobadas. Contra la API real, con `gemini-3.5-flash-lite` y `--pipeline`, dos corridas que antes se cortaban sin usar ninguna herramienta terminaron bien.

**D26 · Dar lugar para pensar a los modelos de NVIDIA y avisar cuando se quedan sin límite.** Terminada.

- **Causa:** Nemotron 3.5 Super cuenta el razonamiento dentro de `max_tokens` y usaba el límite general de 4096. Al pasar 42 recibos a una tabla razonó entre 11.600 y 13.200 tokens, así que devolvía el texto vacío y `paser-mini` repetía el mismo pedido.
- **Límite y nivel:** `src/infrastructure/nvidia/modelProfiles.js` le da 32768 tokens y traduce `/think` a `reasoning_effort`, que solo acepta `none`, `low` y `high`. En esa tarea `low` y `high` razonaron casi lo mismo; `none` tardó 19 y 41 segundos en vez de unos 180, con más errores.
- **Aviso:** `OpenAICompatibleAdapter` distingue el final `length`. Si quedó texto, lo conserva y avisa que está cortado. Si no quedó nada, informa la causa y no reintenta. Vale para todos los proveedores que usan ese adaptador.
- **`/think`:** los niveles pasaron a `src/shared/thinkingLevels.js`, porque ya no son solo de Gemini.
- **Sin comprobar:** los otros modelos de NVIDIA que piensan siguen con 8192 tokens. No se midió si alcanza; si no alcanza, ahora el aviso lo dice.
