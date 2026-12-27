# TODO

## Tareas pendientes

Propuestas de la revisión completa del 2026-12-26, sobre `10b96d6`. D27 a D31, D33, D36, D37, D54, D56 y D58 ya están [corregidas](docs/work-history-2026-12-26.md), igual que [D32, D34, D35, D38 a D43, D45, D46, D48 a D53, D55, D57, D59, D60 y D64 a D73](docs/work-history-2026-12-27.md).

**Estado al 2026-12-27:** 1.698 pruebas aprobadas y 97,17 % de líneas cubiertas. En seguridad no queda ninguna tarea.

**Para retomar:** no quedan tareas de prioridad alta. Las que quedan esperan una decisión (D63) o las claves de la persona. D47 y D61 pasaron a las ideas, porque por ahora no hacen falta. Las de las claves son D44 y D62, que ya tienen su herramienta: hasta entonces no se sabe si los modelos predeterminados responden, ni si el catálogo nuevo funciona mejor.

**Al terminar una tarea:** sale de este archivo y pasa al historial del día, `docs/work-history-AAAA-MM-DD.md`, y el cambio se anota en `CHANGELOG.md`. Cómo correr las pruebas y los controles está en `docs/development.md`.

**Evidencia:** las fallas se reprodujeron con el código real, en proyectos temporales, con claves ficticias y sin llamar a ningún proveedor. Lo que solo se leyó dice «por lectura».

**Tamaño:** S, un archivo y su prueba; M, varios archivos; L, cambio de diseño.

**Orden sugerido:** seguridad, fallas, tokens y mantenimiento. Dentro de cada grupo, primero las de prioridad alta y tamaño S.

### Fallas comprobadas

- [ ] **D62 · Media · S · Probar los modelos predeterminados con pedidos reales.** `npm run check:models -- --live` le hace una pregunta corta a cada proveedor con clave y muestra si responde, cuánto tarda y el error. Usa las claves de la persona, así que lo corre ella. Con el resultado, cambiar los que no respondan.

### Menos tokens

- [ ] **D44 · Media · S · Medir el agente con modelos reales.** `npm run evaluate -- --provider groq --repeat 3` le pide 14 tareas chicas y muestra éxito, pedidos, tokens y llamadas mal escritas. Usa las claves de la persona, así que lo corre ella. Con esos datos, decidir si conviene ofrecer llamadas nativas por proveedor: D25 mostró que el protocolo de la Ə choca con las de Gemini. Para saber si D41 mejoró el prompt, comparar con el anterior:

  ```bash
  git worktree add /tmp/antes 80b8b6d && ln -s "$PWD/node_modules" /tmp/antes/node_modules
  node -e 'import("/tmp/antes/src/infrastructure/registry.js").then(({ AVAILABLE_TOOLS: t, generateSystemInstruction: g }) => { console.log(g(Object.keys(t))); process.exit(); })' > /tmp/antes.txt
  npm run evaluate -- --provider groq --repeat 3 --prompt /tmp/antes.txt
  npm run evaluate -- --provider groq --repeat 3
  ```

### Mantenimiento

- [ ] **D63 · Baja · S · Decidir si cada parámetro necesita una descripción.** ESLint la exige, y 109 solo repiten el nombre, como `@param {string} name - Tool name`. La alternativa es pedir solo el tipo, con `require-param-description` y `require-returns-description` apagadas, y activar `informative-docs`, que marca las descripciones que no dicen nada.

### Ideas para decidir

Son funciones nuevas o que por ahora no se usan. Falta elegir cuáles valen la pena.

- **Usar las notas de `push` (era D47).** Se guardan en `memento.log` y nada las lee. Se conservan para más adelante: no se le pedía al modelo que las leyera porque tendía a reescribir o borrar el archivo. Hoy puede leerlo y buscar en él, pero no cambiarlo, salvo con un comando si `/execute` está activo. Para empezar alcanza con decir, en la descripción de `push`, que se buscan con `grep`.
- **El plan para programadores de Z.AI (era D61).** La opción se mantiene, pero por ahora no se usa. Con `ZAI_CODING_PLAN`, el primer pedido va con `glm-4.7-flash`, que el plan [no incluye](https://docs.z.ai/devpack/faq): solo tiene `glm-5.3-flash`, `glm-5.3` y `glm-5.4`. Hay que elegir el modelo según la dirección, que decide `resolveBaseURL` en `src/infrastructure/zai/adapter.js`, y sumar esa lista a `npm run check:models`.
- **`/execute ask`:** mostrar cada comando y pedir confirmación, como punto medio entre `on` y `off`. Puede usar la misma pregunta que D27.
- **Gemini: mostrar la respuesta a medida que llega.** Es el proveedor inicial, y desde D65 dice que está esperando, pero la respuesta aparece completa al final. Con `streamGenerateContent` llegaría por partes. Hay que probarlo con una clave real: cambian el control de seguridad, las llamadas rechazadas y el conteo de tokens.
- **Contexto lleno:** detectar el rechazo por tamaño y ofrecer recortar o resumir. Hoy `/trunc` empieza desactivado y, si el historial ya no entra, cada mensaje nuevo falla. Es más probable desde D70, porque una conversación larga puede pasar a un modelo con menos lugar. El error ya propone `/trunc`, `/reset` u otro modelo, y después de `/trunc` la conversación sigue, comprobado con un modelo simulado. Falta que no haya que hacerlo a mano. El límite suele venir en el error, como `Limit 8000, Requested 12203` en Groq, y la conversación completa puede quedar guardada aparte, como hace `/reset` desde D72.
- **Leer el `AGENTS.md` del proyecto,** el formato que ya comparten varios agentes. Tendría que pasar por la aprobación de D27.
- **`/undo`:** restaurar los archivos que cambió el último turno. `/rewrite` no deshace cambios en disco.
- **Usar el ESLint y el TypeScript del proyecto** cuando existan, en vez de las versiones incluidas.

## Historial

Los trabajos completados y sus verificaciones se conservan en:

- [D32, D34, D35, D38 a D43, D45, D46, D48 a D53, D55, D57, D59, D60 y D64 a D73, y partes de D44 y D62: búsquedas con `grep` y `glob`, pegado de texto, mensajes durante una respuesta, comandos que no se detenían, `Ctrl+C`, aviso de lo que se está esperando, estado de los servidores MCP, cambio de proveedor sin perder la conversación, `--continue`, esperas y bloqueos de Gemini, límites sin supervisión, tope para los resultados, lectura por líneas, resultados que se perdían al fallar el proveedor, control de los modelos predeterminados, memoria de `url`, prompt y catálogo de herramientas, tokens reales, arranque, código sin uso, repositorios ajenos, medición del agente, documentación y controles — 2026-12-27](docs/work-history-2026-12-27.md).
- [D27 a D31, D33, D36, D37, D54, D56 y D58, confianza por proyecto, credenciales, repositorios git, cabeceras web, modelos predeterminados, terminal, formato de las respuestas, `/execute`, codificación, interrupciones y respuestas cortadas — 2026-12-26](docs/work-history-2026-12-26.md).
- [D25 y D26, respuestas vacías, llamadas rechazadas y límite de salida — 2026-12-25](docs/work-history-2026-12-25.md).
- [Correcciones, diagnóstico D01–D24 y versión 4.0.0 — 2026-12-23](docs/work-history-2026-12-23.md).
- [Comando `/paste` y estabilización de pruebas — 2026-12-20](docs/work-history-2026-12-20.md).
- [Checklist completo archivado — 2026-11-12](docs/work-history-2026-11-12.md).
- [Cierre de A01–A07 y F01–F04 — 2026-11-10](docs/work-history-2026-11-10.md).
- [Historial anterior — 2026-11-09](docs/work-history-2026-11-09.md).
