# TODO

## Tareas pendientes

- [ ] **D25 · No borrar el mensaje del usuario cuando el modelo devuelve `null` o vacío.**
  - **Problema:** una respuesta vacía se trata igual que un bloqueo del guardrail. Se descarta el mensaje del usuario y se envía en su lugar `Model Error: Safety or Empty response. Please rephrase.`, así que el modelo sigue sin saber qué se le pidió. Algunos modelos contestan vacío por razones desconocidas, sin que el mensaje viole nada.
  - **Dónde:** `#sendInitialRequest` en `src/core/turnProcessor.js`, que maneja juntos `ModelSafetyError` y `ModelEmptyResponseError`. `#sendToolResults` hace lo mismo con los resultados de las herramientas.
  - **Visto en:** `gemini-3.1-flash-lite` con `--pipeline`, el 2026-12-24, ante pedidos inofensivos y en varias corridas.
  - **Causa en Gemini (confirmada en 6 respuestas):** no es el guardrail. Llega `finishReason: MALFORMED_FUNCTION_CALL`, con el texto vacío y la llamada en `finishMessage`, por ejemplo `Malformed function call: call:Əread("carta_vecinos.txt")ə`. El modelo quiso usar una herramienta y mezcló el protocolo de la Ə con las llamadas nativas de Gemini.
  - **Esperado:** conservar el mensaje del usuario ante una respuesta vacía. Descartarlo solo si el bloqueo está confirmado, por ejemplo con `finishReason: SAFETY`.
  - **Idea a evaluar:** reenviar el mismo mensaje una o dos veces y, si sigue vacío, avisar al usuario y terminar el turno. En `MALFORMED_FUNCTION_CALL`, ver si conviene recuperar la llamada desde `finishMessage`.

## Historial

Los trabajos completados y sus verificaciones se conservan en:

- [Correcciones, diagnóstico D01–D24 y versión 4.0.0 — 2026-12-23](docs/work-history-2026-12-23.md).
- [Comando `/paste` y estabilización de pruebas — 2026-12-20](docs/work-history-2026-12-20.md).
- [Checklist completo archivado — 2026-11-12](docs/work-history-2026-11-12.md).
- [Cierre de A01–A07 y F01–F04 — 2026-11-10](docs/work-history-2026-11-10.md).
- [Historial anterior — 2026-11-09](docs/work-history-2026-11-09.md).
