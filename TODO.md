# TODO

## Tareas pendientes

Las tareas D01 a D23 del [Diagnóstico.md](Diagnóstico.md) están terminadas. Queda un detalle menor:

- [ ] **D24 · Excepciones de tamaño.** Reducir las de `eslint.limits.js` al tocar cada archivo.

## Completadas sin archivar

- [x] **D21 · Actualización automática de dependencias.** Dependabot revisa npm y GitHub Actions cada semana, y la CI ejecuta `npm audit` en un trabajo separado.
- [x] **D20 · Nombres de archivo.** Todos los archivos de `src/` y `tests/` usan camelCase, incluso los que exportan una clase; los identificadores no cambian. La convención está en `docs/development.md`.
- [x] **D23 · Versiones.** Versión 4.0.0, con su sección en `CHANGELOG.md` y la etiqueta `v4.0.0`; `CONTRIBUTING.md` explica cómo publicar las siguientes.
- [x] **D22 · Contenido ajeno al código.** Se quitó la copia de la norma ISO 9001 (`docs/library/iso_9001_2015/`), que tiene derechos de autor; `qms/` se conserva y remite a una copia con licencia.
- [x] **D01 · Fuga de la API key de Gemini.** La clave viaja en la cabecera `x-goog-api-key` y los errores fatales ya no imprimen la petición (`src/utils/describeError.js`).
- [x] **D02 · Aviso de recorte en `glob` y `grep`.** Se mantiene el máximo de 10 resultados; el modelo recibe un aviso cuando hay más o la búsqueda se detuvo.
- [x] **D03 · Modelo predeterminado de Groq.** Ahora es `openai/gpt-oss-20b`, con `openai/gpt-oss-120b` como respaldo.
- [x] **D04 · CI.** Solo Node 26 y compilación de `node-pty`. Confirmado en verde en GitHub Actions el 2026-12-23.
- [x] **D05 · Adaptadores unificados.** Nueve proveedores heredan de `OpenAICompatibleAdapter`; Gemini y Cohere usan protocolos propios.
- [x] **D06 · `ChatManager` dividido.** Salieron `chatLoop.js`, `assistantStartup.js`, `turnCheckpoint.js` y `contextUsage.js`.
- [x] **D07 · Credenciales ausentes.** Un error local nombra la variable que falta, sin enviar ninguna petición; `/connect` conserva el proveedor actual.
- [x] **D17 · Vulnerabilidad de `semver`.** Actualizado en el lockfile; `npm audit` informa 0 vulnerabilidades.
- [x] **D13 · Código sin uso y ubicación fija del log.** También se quitó la consulta inútil de Cerebras al arrancar, y OpenRouter avisa que solo lista modelos gratuitos.
- [x] **D19 · Constructor sin escrituras.** `ChatManager` aplica el modo de visualización al iniciar y solo lo guarda cuando el usuario lo cambia.
- [x] **D08 · `handleMcp` y `handleSsh` divididas.** Pasaron a `commandHandlers/mcp.js` y `commandHandlers/ssh.js`, con un método por subcomando y sin cambios de comportamiento.
- [x] **D18 · Pruebas en paralelo.** `npm test` reparte la suite en cuatro grupos aislados: de 126 s a unos 58 s.
- [x] **D14 · Límites de complejidad y cobertura mínima.** ESLint rechaza funciones de más de 12 de complejidad o 50 líneas y los ciclos de imports; la deuda existente está en `eslint.limits.js`. `npm run coverage` exige un 92 % de líneas y corre en la CI.
- [x] **D16 · Repositorio ordenado.** Informes en `docs/audits/`, y nuevos `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md` y `.editorconfig`.
- [x] **D15 · Formato automático.** Prettier formatea el JavaScript (`npm run format`); `npm run check` y la CI lo comprueban.
- [x] **D12 · Deuda de tipos de `src/`.** Quedó en 0 con una clase `ApiError` común. Las 104 entradas restantes son de pruebas.
- [x] **D09 · Funciones más complejas divididas.** `webTools`, `McpManager`, `systemPromptManager`, `inspectTools` y `smartParser` cumplen los límites generales.
- [x] **D10 · Registro único de comandos.** `src/core/commandRegistry.js` define ejecución, `/help` y nombres reservados. También corrige que un mensaje como `constructor` se tomara por un comando.
- [x] **D11 · Capas separadas.** Lo común vive en `src/shared/`; infraestructura y herramientas ya no importan el núcleo, y ESLint lo impide. Los errores `Gemini*` pasaron a `Model*`.
- [x] **C01 · Ejecutar comandos de consola del usuario con `!`.** `! ls -la` (o `!ls -la`) reemplaza a `/run ls -la` como forma principal, siguiendo el estándar de Claude Code. `/run` se conserva como alias.

## Historial

Los trabajos completados y sus verificaciones se conservan en:

- [Correcciones de seguridad, defectos y dependencias — 2026-12-23](docs/work-history-2026-12-23.md).
- [Comando `/paste` y estabilización de pruebas — 2026-12-20](docs/work-history-2026-12-20.md).
- [Checklist completo archivado — 2026-11-12](docs/work-history-2026-11-12.md).
- [Cierre de A01–A07 y F01–F04 — 2026-11-10](docs/work-history-2026-11-10.md).
- [Historial anterior — 2026-11-09](docs/work-history-2026-11-09.md).
