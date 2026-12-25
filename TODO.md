# TODO

## Tareas pendientes

- [ ] **D26 · Dar lugar para pensar a los modelos de NVIDIA y avisar cuando se quedan sin límite.**
  - **Problema:** algunos modelos gastan todo el límite de salida pensando y devuelven el texto vacío. `paser-mini` lo informa como `Empty response from Nvidia` y repite el mismo pedido con el mismo límite, hasta cinco veces, así que vuelve a fallar.
  - **Dónde:** `src/infrastructure/nvidia/modelProfiles.js`, donde Nemotron 3.5 super no figura entre los modelos que piensan y usa el límite general de 4096. El reintento está en `src/infrastructure/openAICompatibleAdapter.js`.
  - **Visto en:** `nvidia/nemotron-3.5-super-vl-120b-a12b`, el 2026-12-25, al pasar 42 recibos a una tabla. Un pedido directo a la API terminó con `finish_reason: length`, 4096 tokens de razonamiento y ninguno de respuesta.
  - **Con más límite:** con `max_tokens` en 16384 completó la tarea en 20 de 22 corridas. Las otras 2 llegaron cortadas y sin aviso, porque el adaptador acepta `length` como un final normal.
  - **Esperado:** un límite con lugar para pensar en ese modelo, y un aviso cuando la respuesta llega cortada o vacía por el límite, como ya hace Gemini. Si llegó vacía por el límite, no repetir el mismo pedido.
  - **A revisar:** si los 8192 tokens de los otros modelos que piensan alcanzan, y si `/think` puede servir también para NVIDIA.

## Historial

Los trabajos completados y sus verificaciones se conservan en:

- [D25, respuestas vacías y llamadas rechazadas por Gemini — 2026-12-25](docs/work-history-2026-12-25.md).
- [Correcciones, diagnóstico D01–D24 y versión 4.0.0 — 2026-12-23](docs/work-history-2026-12-23.md).
- [Comando `/paste` y estabilización de pruebas — 2026-12-20](docs/work-history-2026-12-20.md).
- [Checklist completo archivado — 2026-11-12](docs/work-history-2026-11-12.md).
- [Cierre de A01–A07 y F01–F04 — 2026-11-10](docs/work-history-2026-11-10.md).
- [Historial anterior — 2026-11-09](docs/work-history-2026-11-09.md).
