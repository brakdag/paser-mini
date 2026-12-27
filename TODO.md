# TODO

## Tareas pendientes

Propuestas de la revisión completa del 2026-12-26, sobre `10b96d6`. D27 a D31, D33, D36, D37, D54, D56 y D58 ya están [corregidas](docs/work-history-2026-12-26.md), igual que [D32, D34, D35, D40 y D59](docs/work-history-2026-12-27.md).

**Estado al 2026-12-27:** 1.376 pruebas aprobadas y 96,01 % de líneas cubiertas. En seguridad solo queda D57, de prioridad baja.

**Para retomar:** no quedan tareas de prioridad alta. Conviene seguir con D55, D60 y D61, que son chicas, y después D42, que completa a D40. Los modelos predeterminados existen, pero todavía no se probaron con un pedido real, porque para eso hay que usar las claves de la persona (D62).

**Al terminar una tarea:** sale de este archivo y pasa al historial del día, `docs/work-history-AAAA-MM-DD.md`, y el cambio se anota en `CHANGELOG.md`. Cómo correr las pruebas y los controles está en `docs/development.md`.

**Evidencia:** las fallas se reprodujeron con el código real, en proyectos temporales, con claves ficticias y sin llamar a ningún proveedor. Lo que solo se leyó dice «por lectura».

**Tamaño:** S, un archivo y su prueba; M, varios archivos; L, cambio de diseño.

**Orden sugerido:** seguridad, fallas, tokens y mantenimiento. Dentro de cada grupo, primero las de prioridad alta y tamaño S.

### Seguridad

- [ ] **D57 · Baja · S · `diff` sigue un `.git` que apunta a otro repositorio.**
  - **Problema:** si el `.git` del proyecto es un archivo o tiene enlaces hacia otro repositorio del usuario, `diff` muestra los archivos de ese repositorio. Quien prepare el proyecto tiene que adivinar la ruta, y el contenido solo llega al modelo.
  - **Dónde:** `gitDiffAll` en `src/tools/gitTools.js`.
  - **Propuesta:** aceptar un índice de afuera solo si reconoce al proyecto, como ocurre en los worktrees enlazados y en los submódulos. Probarlo con contenedores, donde cambian las rutas absolutas.

### Fallas comprobadas

- [ ] **D38 · Media · S · Gemini: respetar la espera que pide y decir por qué no respondió.**
  - **Problema:** ante un 429, Gemini puede indicar la espera en el cuerpo (`RetryInfo.retryDelay`, [ejemplos en su foro](https://discuss.ai.google.dev/t/429-errors-despite-waiting-after-retrydelay/96899)), pero solo se lee la cabecera `Retry-After`. Con 41 s pedidos, los reintentos esperaron 2, 4, 8 y 16 s y el turno falló. Además, `PROHIBITED_CONTENT` y `RECITATION` se informan como respuesta vacía, sin el motivo, y el mismo mensaje se reenvía dos veces.
  - **Dónde:** `_serverDelay` en `src/utils/retryHandler.js` y `_processApiResponse` en `src/infrastructure/gemini/adapter.js`.
  - **Propuesta:** tomar `retryDelay` como espera mínima, igual que `Retry-After`; no alcanza como único dato, porque con los cupos diarios a veces es engañoso. Incluir `finishReason` o `blockReason` en el error, y no reenviar un mensaje que el proveedor bloqueó.

- [ ] **D39 · Media · S · Poner límites donde no hay nadie para interrumpir.**
  - **Problema:** en `--pipeline` y `--github-mode` un modelo puede repetir la misma llamada y gastar sin freno: hizo 400 pedidos iguales hasta que la prueba lo cortó. `TurnControl` admite límites, pero nada en `src/` los usa. Además, en `--github-mode` la herramienta `reset` borra la conversación y después falla, así que el modelo pierde la issue.
  - **Dónde:** `src/core/turnControl.js`, `src/core/sessionFactory.js` y `reset` en `src/tools/systemTools.js`.
  - **Propuesta:** límites predeterminados solo en esos modos, por ejemplo 100 pedidos y 10 errores seguidos, ajustables con `--max-requests`. No ofrecer `reset` en ellos. Las sesiones interactivas siguen sin límite.

- [ ] **D55 · Media · S · Conservar los resultados si el proveedor falla después de una herramienta.**
  - **Problema:** D36 cubre las interrupciones del usuario. Si el pedido que lleva los resultados falla, por ejemplo con un 429, se descartan igual que antes, y el modelo puede repetir una escritura o un comentario ya publicado.
  - **Dónde:** `process` en `src/core/turnProcessor.js`.
  - **Propuesta:** usar la misma nota que D36, salvo cuando el proveedor rechazó el contenido: conservarlo haría fallar todos los pedidos siguientes.

- [ ] **D60 · Media · S · `url` puede agotar la memoria con una página grande.**
  - **Problema:** `elinks` usa unas 200 veces el tamaño de la página: 143 MB con 0,5 MB, 489 MB con 2 MB y 890 MB con 5 MB. Se aceptan descargas de hasta 10 MB. En un equipo de 1,8 GB, dos páginas de 5 MB a la vez lo dejaron sin memoria durante casi dos minutos.
  - **Dónde:** `#renderHtml` en `src/tools/webTools.js`.
  - **Propuesta:** pasarle a `elinks` solo el primer MB, con un aviso, o limitar su memoria con `prlimit`, como en `run`. Con el tope de D40, el modelo recibe 30.000 caracteres de todos modos.

- [ ] **D61 · Media · S · Con el plan para programadores de Z.AI, el modelo predeterminado no existe.**
  - **Problema:** con `ZAI_CODING_PLAN`, el primer pedido va a la dirección del plan con `glm-4.7-flash`, que solo existe en la general. El plan [admite](https://docs.z.ai/devpack/faq) GLM-5.4, GLM-5.3 y GLM-5.3-Flash. La lista de respaldo también ofrece `glm-5.2`, que tampoco está. Se comprobó la dirección y el modelo del pedido, sin enviarlo.
  - **Dónde:** `resolveBaseURL` en `src/infrastructure/zai/adapter.js`, y `src/core/sessionFactory.js`, que elige el modelo sin mirar la dirección.
  - **Propuesta:** con el plan activo, empezar con `glm-5.3-flash` y sumar esa lista a `npm run check:models`. Antes, decidir si conviene mantener la opción: Z.AI [limita el plan](https://docs.z.ai/devpack/tool/others#step-1-supported-tools) a las herramientas que admite.

- [ ] **D62 · Media · S · Comprobar que los modelos predeterminados responden.**
  - **Problema:** `npm run check:models` confirma que existen, no que funcionen. Los planes gratuitos se recortan sin aviso: un modelo puede seguir en el catálogo y rechazar los pedidos, o tardar demasiado.
  - **Dónde:** `scripts/checkModels.js` y `checkAvailability` en cada adaptador.
  - **Propuesta:** `npm run check:models -- --live`, que haga un pedido mínimo por cada proveedor con clave y muestre si responde, en cuánto tiempo y el error. Lo corre la persona a mano; la CI no usa claves.

### Menos tokens

- [ ] **D41 · Media · M · Un catálogo más corto y más claro.**
  - **Problema:** el prompt ofrece 53 herramientas, pero en el registro de este repositorio (103 sesiones, 860 llamadas) se usaron 10: `read`, `grep`, `replace`, `execute`, `list`, `glob`, `write`, `eslint`, `tail` y `remove`. `reloadTools` hasta rompe otras: deja `token`, `reset` y `nickname` fallando hasta reiniciar. Las firmas no indican qué es opcional ni qué valores se aceptan, así que el modelo lo descubre fallando. El texto dice que las herramientas devuelven `undefined`, pero recibe `[write] ✓ OK`.
  - **Dónde:** `src/infrastructure/toolDefinitions.js`, `registry.js` y `systemInstruction.json`.
  - **Propuesta:** quitar `reloadTools`, `reloadSchemas` y `metrics`, y revisar las de uso puntual (`scene`, `qr`, `notify`, `validate`). Generar las firmas desde Zod, por ejemplo `grep(query, path?)`, también para MCP. Hacer opcional `repo` en `post`, como en las demás. Corregir el texto y aclarar que la Ə se puede escribir como `\u018f`.

- [ ] **D42 · Media · S · Leer solo las líneas necesarias.**
  - **Problema:** `read` envía el archivo entero para ver 20 líneas y rechaza los de más de 100 KB con `File too large`, sin decir qué hacer. De esos, solo se puede leer el final con `tail`.
  - **Dónde:** `src/tools/fileTools.js` y `src/shared/schemas.js`.
  - **Propuesta:** `read(path, from?, to?)`, con el total de líneas en la respuesta y un error que sugiera el rango. Con eso, `read` puede pasar al tope común de D40 y leer por partes los resultados guardados. Devolver `grep` como `archivo:línea: texto` en vez de JSON: con 10 resultados ocupó un 27 % menos.

- [ ] **D43 · Media · M · Medir los tokens reales.**
  - **Problema:** el lema es «Cada token cuenta», pero no se cuentan: se descarta el `usage` que informan los proveedores y se muestra una estimación por caracteres.
  - **Propuesta:** guardar entrada, salida, razonamiento y caché de cada pedido, y mostrar el total del turno y de la sesión con `/usage`. Sirve de base para D41 y D44.

- [ ] **D44 · Media · M · Medir si el agente completa tareas.**
  - **Problema:** las pruebas verifican el código, no al agente. Cambiar el prompt, el catálogo o el protocolo de la Ə es hoy una apuesta, y D25 mostró que ese protocolo choca con las llamadas nativas de Gemini.
  - **Propuesta:** entre 10 y 15 tareas chicas con verificación automática, corridas a mano contra modelos reales y fuera de la CI, que informen éxito, pedidos, tokens y tiempo. Con esos datos, decidir si conviene ofrecer llamadas nativas por proveedor.

### Mantenimiento

- [ ] **D45 · Media · S · Quitar la caché del prompt.**
  - **Problema:** no ahorra tiempo y puede servir un prompt viejo. Usarla tarda unos 5 ms y armar el prompt, 4 ms. `registry.js`, que genera el texto, no está entre sus dependencias: después de modificarlo siguió saliendo el anterior.
  - **Dónde:** `src/core/systemPromptManager.js`.
  - **Propuesta:** eliminar la huella, la validación y el guardado, y conservar `/reload`.

- [ ] **D46 · Media · S · Arrancar más rápido.**
  - **Problema:** abrir y cerrar `paser-mini` tarda 2,4 s en esta máquina, casi todo en cargar módulos.
  - **Propuesta:** cargar el SDK de MCP solo si hay servidores activos y usar `module.enableCompileCache()`. Simulado con módulos vacíos, y ya sin `ora` (D48), baja primero a 1,8 s y después a 1,6 s.

- [ ] **D47 · Media · M · Completar o quitar la memoria.**
  - **Problema:** `push` guarda recuerdos en `memento.log`, pero nada los lee: no hay herramienta para consultarlos, no llegan al prompt, el rango no se usa y `grep` solo mira esa carpeta si se le da la ruta.
  - **Dónde:** `src/tools/memoryTools.js` y `src/tools/mementoManager.js`.
  - **Propuesta:** agregar `recall(texto)` e incluir los de mayor rango al iniciar, o quitar `push`.

- [ ] **D48 · Baja · S · Borrar el código sin uso.**
  - **Sin llamadas:** `_enforcePayloadLimit`, `formatChatMessage`, `handleInsertSceneFountain`, `updateModelNickname`, y `addSpacing` y `updateQueueCount` de `GitHubUI`. `setTemperature` solo se usa en pruebas.
  - **Sin efecto:** el spinner, porque `noSpinner` siempre es `true`, y con él la dependencia `ora`; `currentChannel`, que se escribe y no se lee; `ServiceDegradedError` y el prefijo `ø`, que nadie produce.
  - **Archivos:** `tests/guardian*.js` y `tests/errores/`, que ninguna prueba usa y tres configuraciones excluyen.
  - **A decidir:** `github_instruction`, en `systemInstruction.json`, nunca llega al modelo. Conectarla al modo GitHub o borrarla.

- [ ] **D49 · Media · L · Describir los contratos principales.**
  - **Problema:** 337 parámetros y propiedades están documentados como `object`, así que el control de tipos casi no protege a `ui`, `assistant` ni a la sesión. Con `--strict` hay 1.111 errores en `src/`, y 685 son propiedades desconocidas.
  - **Propuesta:** definir `Ui`, `Assistant`, `Session` y `ConfigStore` con `@typedef`, y hacer que `TerminalUI`, `PipelineUI` y `GitHubUI` cumplan el primero. Después, activar `strict` por carpeta, empezando por `utils` (21 errores) y `shared` (42).

- [ ] **D50 · Baja · M · Menos comentarios y más útiles.**
  - **Problema:** un tercio de `src/` son comentarios, porque ESLint exige JSDoc hasta en las funciones flecha. Hay 71 líneas que dicen «Always true» o «True if the operation succeeded» en comandos que devuelven `true` incluso cuando fallan.
  - **Propuesta:** quitar `ArrowFunctionExpression` de la regla, hacer que los comandos no devuelvan nada y borrar los comentarios que repiten el nombre. Permitir `for...of`: por prohibirlo hay bucles con índice evitables y tres excepciones a la regla.

- [ ] **D51 · Media · S · Poner al día la documentación.**
  - **Datos viejos:** los proveedores son once, no doce (`operations.md`, `runtime.md` y `tool-results.md`). `runtime.md` describe las respuestas vacías como eran antes de D25. En `operations.md` falta `xclip`, que usa `/paste`, y el sonido ya no se busca en el proyecto.
  - **Mapa para agentes:** `robots.txt` y `sitemap.xml` citan 12 rutas que no existen, y `ARCHITECTURE.md` manda a leerlos. Reemplazarlos por un `AGENTS.md` breve con comandos, convenciones y reglas.
  - **Licencia:** `docs/cleanCode.md` es una copia de [clean-code-javascript](https://github.com/ryanmcdermott/clean-code-javascript), con licencia MIT, sin su aviso. Dejar un enlace o agregar el aviso.
  - **Idioma:** `documentation_policy.md` exige planes en inglés y en `docs/plans/`, que no existe, mientras que el TODO, el diagnóstico y el historial están en español. Ajustar la política a lo que se hace.

- [ ] **D52 · Baja · S · Controles más rápidos y CI más prolija.**
  - **Local:** `npm run check` tarda 3 minutos en esta máquina. Con `--cache`, Prettier baja de 17 a 5 s, y ESLint en `src/tools`, de 32 a 12 s. Usarla solo en local: `no-cycle` y otras reglas miran varios archivos y necesitan la corrida completa de la CI.
  - **CI:** limitar `push` a `main`, porque cada PR de una rama propia corre dos veces, y fijar las acciones por SHA.
  - **Paquete:** agregar `"private": true`, o `files` si se va a publicar: hoy `npm pack` incluye 289 archivos, con las pruebas y `qms/`. Quitar `versionCode`, que nada usa.
  - **Pruebas:** 20 archivos llevan el nombre de una tarea, como `regression.B01` o `auditBacklog`. Pasarlos al archivo de su módulo.

- [ ] **D53 · Baja · S · Detalles.**
  - [ ] `--version` no existe, y `paser-mini "hola"` ignora el mensaje sin avisar.
  - [ ] Los errores previstos, como la falta de credenciales en `--pipeline`, muestran un stack.
  - [ ] Ante un pedido demasiado grande, el aviso dice «try again in a moment», que no ayuda. Dar un consejo según el tipo de error.
  - [ ] `/config` muestra `RPM Limit N/A`, pero se aplican 15 por minuto, incluso con un servidor local.
  - [ ] `tree()` devuelve `"Diagn\303\263stico.md"` y después `read` no lo encuentra. Usar `git ls-files -z`.
  - [ ] `update` reescribe todo el JSON con dos espacios y sin salto final. Conservar el formato del archivo.
  - [ ] `search` falla si los resultados contienen la palabra «captcha».
  - [ ] No se muestra el texto que el modelo escribe después de una llamada.
  - [ ] Lo que se escribe mientras llega una respuesta se mezcla con ella en la pantalla y, al interrumpirla, queda un renglón de más.
  - [ ] `session.log` se crea legible para otros usuarios del equipo y crece sin límite. Usar permisos `0600` y rotarlo.
  - [ ] `/connect .` se conecta al primer proveedor de la lista.
  - [ ] `/trunc` puede cortar un emoji por la mitad y dejar un texto inválido. Usar `toWellFormed()`, como en D40.
  - [ ] Por lectura: `/models` puede esperar 10 minutos si el catálogo no responde, y en Cloudflare no hay límite.
  - [ ] Por lectura: sin `mcp.json`, `/mcp` muestra un error en lugar de «no hay servidores».

### Ideas para decidir

Son funciones nuevas, no fallas. Falta elegir cuáles valen la pena.

- **`/execute ask`:** mostrar cada comando y pedir confirmación, como punto medio entre `on` y `off`. Puede usar la misma pregunta que D27.
- **`Ctrl+C` cancela el turno** y, si se repite, cierra. Hoy cierra la aplicación. Desde D35 es fácil de hacer, y serviría para cortar un `!` propio sin salir.
- **Mostrar que está trabajando:** mientras espera al modelo no se ve nada, y Gemini, el proveedor inicial, no muestra la respuesta a medida que llega.
- **Contexto lleno:** detectar el rechazo por tamaño y ofrecer recortar o resumir. Hoy `/trunc` empieza desactivado y, si el historial ya no entra, cada mensaje nuevo falla.
- **Leer el `AGENTS.md` del proyecto,** el formato que ya comparten varios agentes. Tendría que pasar por la aprobación de D27.
- **`/undo`:** restaurar los archivos que cambió el último turno. `/rewrite` no deshace cambios en disco.
- **`--continue`:** retomar la última conversación.
- **Usar el ESLint y el TypeScript del proyecto** cuando existan, en vez de las versiones incluidas.

## Historial

Los trabajos completados y sus verificaciones se conservan en:

- [D32, D34, D35, D40 y D59, búsquedas con `grep` y `glob`, pegado de texto, mensajes durante una respuesta, comandos que no se detenían, tope para los resultados y control de los modelos predeterminados — 2026-12-27](docs/work-history-2026-12-27.md).
- [D27 a D31, D33, D36, D37, D54, D56 y D58, confianza por proyecto, credenciales, repositorios git, cabeceras web, modelos predeterminados, terminal, formato de las respuestas, `/execute`, codificación, interrupciones y respuestas cortadas — 2026-12-26](docs/work-history-2026-12-26.md).
- [D25 y D26, respuestas vacías, llamadas rechazadas y límite de salida — 2026-12-25](docs/work-history-2026-12-25.md).
- [Correcciones, diagnóstico D01–D24 y versión 4.0.0 — 2026-12-23](docs/work-history-2026-12-23.md).
- [Comando `/paste` y estabilización de pruebas — 2026-12-20](docs/work-history-2026-12-20.md).
- [Checklist completo archivado — 2026-11-12](docs/work-history-2026-11-12.md).
- [Cierre de A01–A07 y F01–F04 — 2026-11-10](docs/work-history-2026-11-10.md).
- [Historial anterior — 2026-11-09](docs/work-history-2026-11-09.md).
