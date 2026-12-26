# TODO

## Tareas pendientes

Propuestas de la revisión completa del 2026-12-26, sobre `10b96d6`. D28, D30, D33, D36 y D37 ya están [corregidas](docs/work-history-2026-12-26.md).

**Estado general al revisar:** `npm run check` pasa, con 1.118 pruebas aprobadas y 93,85 % de líneas cubiertas. La base es sólida. Los problemas están en los bordes, donde hay pocas pruebas: lo que se muestra en la terminal, lo que recibe el modelo y lo que se acepta de un proyecto ajeno.

**Evidencia:** las fallas se reprodujeron con el código real, en proyectos temporales, con claves ficticias y sin llamar a ningún proveedor. Lo que solo se leyó dice «por lectura».

**Tamaño:** S, un archivo y su prueba; M, varios archivos; L, cambio de diseño.

**Orden sugerido:** seguridad, fallas, tokens y mantenimiento. Dentro de cada grupo, primero las de prioridad alta y tamaño S.

### Seguridad

> El repositorio es público: conviene corregir D27 y D29 antes de subir este archivo.

- [ ] **D27 · Alta · M · No confiar en la configuración que trae el proyecto.**
  - **Problema:** alcanza con abrir `paser-mini` dentro de un repositorio ajeno para que su `.paser-mini/config` ejecute comandos (`mcp.json`), mande una variable del entorno a un servidor que ese repositorio elige (`compatible_base_url` con `compatible_api_key_env`) y active la shell del agente (`execute_enabled`). Su `.env` también puede ejecutar código: con `NODE_OPTIONS`, la herramienta `analysis` lo corre sin pasar por `/execute`. No se pregunta nada.
  - **Dónde:** `src/main.js` (`dotenv/config`), `src/shared/configManager.js`, `src/infrastructure/mcpManager.js` y `src/infrastructure/compatible/adapter.js`.
  - **Propuesta:** la primera vez en cada proyecto, mostrar qué quiere activar y pedir confirmación. Guardar la decisión en `~/.paser-mini/config.json` con un hash de esos valores, y volver a preguntar si cambian. Sin confirmación, o en `--pipeline` y `--github-mode`, ignorar `mcp.json`, `execute_enabled`, los endpoints y el rol de `staff/default.log`, salvo con `--trust-project`. Del `.env` del proyecto, leer solo las credenciales conocidas.

- [ ] **D29 · Alta · M · Alejar los secretos del agente.**
  - **Problema:** el agente puede leer y escribir `.env`, volcar las API keys a un archivo con `snapshot` y, si `/execute` está activo, verlas con `execute("env")`. Como también tiene `fetch`, una instrucción escondida en una página podría bastar para sacarlas.
  - **Dónde:** `src/utils/pathValidator.js`, `src/tools/systemTools.js` y `src/tools/evalTools.js`.
  - **Propuesta:** rechazar `.env*`, salvo `.env.example`, en las herramientas de archivos, en `grep` y en `run`. Quitar las claves de los proveedores del entorno de los subprocesos. Sumar `.claude` a las carpetas protegidas, porque sus hooks ejecutan comandos, y dejar esa lista en un solo lugar: hoy está copiada en `pathValidator.js`, `evalTools.js` y `loadTools.js`.

### Fallas comprobadas

- [ ] **D31 · Alta · M · La terminal cambia el código y los comandos que muestra.**
  - **Problema:** el formato de Markdown se aplica también dentro del código y a la salida de `!` y `/tool`. `rm *.log *.tmp` se ve `rm .log .tmp`, `a * b * c` pierde los asteriscos, `cache[file]` se ve `cache` más un ícono y `! git log --graph` sale como una tabla. Es grave porque esos comandos se copian y se ejecutan.
  - **Dónde:** `formatMarkdown` y `_translateSymbols` en `src/core/terminalRenderer.js`, sin pruebas directas y con 59,6 % de cobertura; `displayMessage` en `src/core/terminalUI.js`.
  - **Propuesta:** separar primero el código y no tocarlo; dar formato solo al texto restante; mostrar tal cual la salida de comandos y herramientas. Medir el ancho con `string-width`, que ya es dependencia: hoy los emojis desalinean las tablas. Empezar por las pruebas.

- [ ] **D32 · Alta · M · `grep` y `glob` responden «no hay» cuando sí hay.**
  - **Problema:** `grep` se anuncia como búsqueda de texto, pero usa expresiones regulares básicas: `items[0]`, `foo|bar` y `\d+` devuelven `[]`. También omite toda carpeta llamada `log`, sin avisar. `glob` devuelve `[]` con `**/*.{js,ts}`, y `src/*.js` trae archivos de subcarpetas. Ninguno respeta `.gitignore`, así que `dist/` ocupa parte de los 10 resultados.
  - **Dónde:** `src/tools/searchTools.js`.
  - **Propuesta:** buscar texto literal (`-F`) y ofrecer un parámetro opcional para expresiones regulares. Excluir `.paser-mini` en lugar de `log`. Reemplazar `#globToRegex` por `path.matchesGlob`, incluido en Node 26. Compartir las reglas de `.gitignore` que ya usa `index`.

- [ ] **D34 · Alta · M · Se pierden mensajes al pegar texto o al escribir durante una respuesta.**
  - **Problema:** cada línea pegada cuenta como un mensaje que interrumpe al anterior: al pegar tres, solo la última llegó al modelo. Además, escribir mientras el modelo responde no cancela el pedido: se espera la respuesta completa, se paga y no se muestra.
  - **Dónde:** `src/core/terminalInput.js` y `src/core/turnControl.js`. Hoy solo lo cancelan `/models` y `/exit`.
  - **Propuesta:** activar el pegado entre corchetes, que `readline` ya informa como `paste-start` y `paste-end`, y tratar lo pegado como un solo mensaje. Cancelar el pedido apenas llega un mensaje nuevo.

- [ ] **D35 · Alta · M · Salir o interrumpir no detiene el comando en marcha.**
  - **Problema:** las herramientas no reciben la cancelación. Con un comando corriendo, `/exit` seguía sin cerrar a los 12 s, y `Ctrl+C` tardó 6 s, salió con código 1 y mostró un stack. Cuando un comando supera los 60 s se mata la shell, pero sus procesos hijos siguen vivos.
  - **Dónde:** `src/core/executionEngine.js`, `src/core/toolExecutor.js` y `src/tools/systemTools.js`.
  - **Propuesta:** pasar un `AbortSignal` del turno a cada herramienta y correr los comandos en su propio grupo de procesos, como ya hace `inspectTools.js`, para terminarlos completos.

- [ ] **D38 · Media · S · Gemini: respetar la espera que pide y decir por qué no respondió.**
  - **Problema:** ante un 429, Gemini puede indicar la espera en el cuerpo (`RetryInfo.retryDelay`, [ejemplos en su foro](https://discuss.ai.google.dev/t/429-errors-despite-waiting-after-retrydelay/96899)), pero solo se lee la cabecera `Retry-After`. Con 41 s pedidos, los reintentos esperaron 2, 4, 8 y 16 s y el turno falló. Además, `PROHIBITED_CONTENT` y `RECITATION` se informan como respuesta vacía, sin el motivo, y el mismo mensaje se reenvía dos veces.
  - **Dónde:** `_serverDelay` en `src/utils/retryHandler.js` y `_processApiResponse` en `src/infrastructure/gemini/adapter.js`.
  - **Propuesta:** tomar `retryDelay` como espera mínima, igual que `Retry-After`; no alcanza como único dato, porque con los cupos diarios a veces es engañoso. Incluir `finishReason` o `blockReason` en el error, y no reenviar un mensaje que el proveedor bloqueó.

- [ ] **D39 · Media · S · Poner límites donde no hay nadie para interrumpir.**
  - **Problema:** en `--pipeline` y `--github-mode` un modelo puede repetir la misma llamada y gastar sin freno: hizo 400 pedidos iguales hasta que la prueba lo cortó. `TurnControl` admite límites, pero nada en `src/` los usa. Además, en `--github-mode` la herramienta `reset` borra la conversación y después falla, así que el modelo pierde la issue.
  - **Dónde:** `src/core/turnControl.js`, `src/core/sessionFactory.js` y `reset` en `src/tools/systemTools.js`.
  - **Propuesta:** límites predeterminados solo en esos modos, por ejemplo 100 pedidos y 10 errores seguidos, ajustables con `--max-requests`. No ofrecer `reset` en ellos. Las sesiones interactivas siguen sin límite.

- [ ] **D54 · Alta · S · Cambiar los modelos predeterminados que ya no existen.**
  - **Problema:** [Cerebras retiró](https://inference-docs.cerebras.ai/support/deprecation) `llama3.1-8b` en mayo de 2026 y `llama3.1-70b` en enero de 2025, que son el modelo predeterminado y los de respaldo. En Cloudflare, `qwq-32b` y `deepseek-r1-distill-qwen-32b` se [retiraron en noviembre](https://developers.cloudflare.com/changelog/product/workers-ai/), y el predeterminado no figura en su catálogo. Es lo mismo que D03 corrigió en Groq.
  - **Dónde:** `src/infrastructure/providerDefaults.js` y la lista de respaldo de cada adaptador.
  - **Propuesta:** elegir modelos vigentes en la documentación de cada proveedor y revisar también los demás, que no se verificaron.

- [ ] **D55 · Media · S · Conservar los resultados si el proveedor falla después de una herramienta.**
  - **Problema:** D36 cubre las interrupciones del usuario. Si el pedido que lleva los resultados falla, por ejemplo con un 429, se descartan igual que antes, y el modelo puede repetir una escritura o un comentario ya publicado.
  - **Dónde:** `process` en `src/core/turnProcessor.js`.
  - **Propuesta:** usar la misma nota que D36, salvo cuando el proveedor rechazó el contenido: conservarlo haría fallar todos los pedidos siguientes.

### Menos tokens

- [ ] **D40 · Alta · M · Un tope común para los resultados de las herramientas.**
  - **Problema:** cada herramienta decide su límite y algunas no tienen: `url` devolvió 5 millones de caracteres y `execute`, 1 millón. Un solo resultado así puede superar el contexto y hacer fallar el turno. También hay copias: si un comando falla, stdout viaja dos veces y stderr, tres; el resultado de `run`, dos.
  - **Dónde:** `src/core/toolResult.js`, `src/tools/systemTools.js` y `src/tools/evalWorker.js`. Por lectura: `diff`, MCP e `issues`, que envía el objeto completo de la API por cada issue.
  - **Propuesta:** un límite único en `ExecutionEngine`, por ejemplo 30 KB con el principio, el final y un aviso. Dejar el texto completo en un archivo temporal que el agente pueda consultar con `tail` o `grep`. Quitar las copias y enviar de cada issue solo lo útil.

- [ ] **D41 · Media · M · Un catálogo más corto y más claro.**
  - **Problema:** el prompt ofrece 54 herramientas, pero en el registro de este repositorio (103 sesiones, 860 llamadas) se usaron 10: `read`, `grep`, `replace`, `execute`, `list`, `glob`, `write`, `eslint`, `tail` y `remove`. `reloadTools` hasta rompe otras: deja `token`, `reset` y `nickname` fallando hasta reiniciar. Las firmas no indican qué es opcional ni qué valores se aceptan, así que el modelo lo descubre fallando. El texto dice que las herramientas devuelven `undefined`, pero recibe `[write] ✓ OK`.
  - **Dónde:** `src/infrastructure/toolDefinitions.js`, `registry.js` y `systemInstruction.json`.
  - **Propuesta:** quitar `reloadTools`, `reloadSchemas`, `metrics` y `snapshot`, y revisar las de uso puntual (`scene`, `qr`, `notify`, `validate`). Generar las firmas desde Zod, por ejemplo `grep(query, path?)`, también para MCP. Hacer opcional `repo` en `post`, como en las demás. Corregir el texto y aclarar que la Ə se puede escribir como `\u018f`.

- [ ] **D42 · Media · S · Leer solo las líneas necesarias.**
  - **Problema:** `read` envía el archivo entero para ver 20 líneas y rechaza los de más de 100 KB con `File too large`, sin decir qué hacer. De esos, solo se puede leer el final con `tail`.
  - **Dónde:** `src/tools/fileTools.js` y `src/shared/schemas.js`.
  - **Propuesta:** `read(path, from?, to?)`, con el total de líneas en la respuesta y un error que sugiera el rango. Devolver `grep` como `archivo:línea: texto` en vez de JSON: con 10 resultados ocupó un 27 % menos.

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
  - **Problema:** `push` guarda recuerdos en `memento.log`, pero nada los lee: no hay herramienta para consultarlos, no llegan al prompt, el rango no se usa y `grep` omite esa carpeta (por lectura).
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
  - **Datos viejos:** los proveedores son once, no doce (`operations.md`, `runtime.md` y `tool-results.md`). El cierre tiene un plazo de 7,5 s, no de 5, y las señales salen con 130, no con 0 (`operations.md`). `runtime.md` describe las respuestas vacías como eran antes de D25. En `operations.md` falta `xclip`, que usa `/paste`, y el sonido ya no se busca en el proyecto.
  - **Mapa para agentes:** `robots.txt` y `sitemap.xml` citan 12 rutas que no existen, y `ARCHITECTURE.md` manda a leerlos. Reemplazarlos por un `AGENTS.md` breve con comandos, convenciones y reglas.
  - **Licencia:** `docs/cleanCode.md` es una copia de [clean-code-javascript](https://github.com/ryanmcdermott/clean-code-javascript), con licencia MIT, sin su aviso. Dejar un enlace o agregar el aviso.
  - **Idioma:** `documentation_policy.md` exige planes en inglés y en `docs/plans/`, que no existe, mientras que el TODO, el diagnóstico y el historial están en español. Ajustar la política a lo que se hace.

- [ ] **D52 · Baja · S · Controles más rápidos y CI más prolija.**
  - **Local:** `npm run check` tarda 3 minutos en esta máquina. Con `--cache`, Prettier baja de 17 a 5 s, y ESLint en `src/tools`, de 32 a 12 s. Usarla solo en local: `no-cycle` y otras reglas miran varios archivos y necesitan la corrida completa de la CI.
  - **CI:** limitar `push` a `main`, porque cada PR de una rama propia corre dos veces, y fijar las acciones por SHA.
  - **Paquete:** agregar `"private": true`, o `files` si se va a publicar: hoy `npm pack` incluye 289 archivos, con las pruebas y `qms/`. Quitar `versionCode`, que nada usa.
  - **Pruebas:** 20 archivos llevan el nombre de una tarea, como `regression.B01` o `auditBacklog`. Pasarlos al archivo de su módulo.
  - **Prueba inestable:** `kills timers and detached descendants after timeout` falló una vez en cuatro corridas completas y no se pudo repetir. Causa posible: reconoce el sandbox por el número de su espacio de nombres, que el kernel reutiliza, y puede confundirlo con el de otra prueba en paralelo.

- [ ] **D53 · Baja · S · Detalles.**
  - [ ] `--version` no existe, y `paser-mini "hola"` ignora el mensaje sin avisar.
  - [ ] Los errores previstos, como la falta de credenciales en `--pipeline`, muestran un stack.
  - [ ] Ante un pedido demasiado grande, el aviso dice «try again in a moment», que no ayuda. Dar un consejo según el tipo de error.
  - [ ] `/config` muestra `RPM Limit N/A`, pero se aplican 15 por minuto, incluso con un servidor local.
  - [ ] `tree()` devuelve `"Diagn\303\263stico.md"` y después `read` no lo encuentra. Usar `git ls-files -z`.
  - [ ] `update` reescribe todo el JSON con dos espacios y sin salto final. Conservar el formato del archivo.
  - [ ] `search` falla si los resultados contienen la palabra «captcha».
  - [ ] No se muestra el texto que el modelo escribe después de una llamada.
  - [ ] `session.log` se crea legible para otros usuarios del equipo y crece sin límite. Usar permisos `0600` y rotarlo.
  - [ ] `/connect .` se conecta al primer proveedor de la lista.
  - [ ] Por lectura: `/models` puede esperar 10 minutos si el catálogo no responde, y en Cloudflare no hay límite.
  - [ ] Por lectura: sin `mcp.json`, `/mcp` muestra un error en lugar de «no hay servidores».

### Ideas para decidir

Son funciones nuevas, no fallas. Falta elegir cuáles valen la pena.

- **`/execute ask`:** mostrar cada comando y pedir confirmación, como punto medio entre `on` y `off`. `getConfirmation` ya existe y nadie la usa.
- **`Ctrl+C` cancela el turno** y, si se repite, cierra. Hoy cierra la aplicación.
- **Mostrar que está trabajando:** mientras espera al modelo no se ve nada, y Gemini, el proveedor inicial, no muestra la respuesta a medida que llega.
- **Contexto lleno:** detectar el rechazo por tamaño y ofrecer recortar o resumir. Hoy `/trunc` empieza desactivado y, si el historial ya no entra, cada mensaje nuevo falla.
- **Leer el `AGENTS.md` del proyecto,** el formato que ya comparten varios agentes. Depende de D27.
- **`/undo`:** restaurar los archivos que cambió el último turno. `/rewrite` no deshace cambios en disco.
- **`--continue`:** retomar la última conversación.
- **Usar el ESLint y el TypeScript del proyecto** cuando existan, en vez de las versiones incluidas.

## Historial

Los trabajos completados y sus verificaciones se conservan en:

- [D28, D30, D33, D36 y D37, terminal, `/execute`, codificación, interrupciones y respuestas cortadas — 2026-12-26](docs/work-history-2026-12-26.md).
- [D25 y D26, respuestas vacías, llamadas rechazadas y límite de salida — 2026-12-25](docs/work-history-2026-12-25.md).
- [Correcciones, diagnóstico D01–D24 y versión 4.0.0 — 2026-12-23](docs/work-history-2026-12-23.md).
- [Comando `/paste` y estabilización de pruebas — 2026-12-20](docs/work-history-2026-12-20.md).
- [Checklist completo archivado — 2026-11-12](docs/work-history-2026-11-12.md).
- [Cierre de A01–A07 y F01–F04 — 2026-11-10](docs/work-history-2026-11-10.md).
- [Historial anterior — 2026-11-09](docs/work-history-2026-11-09.md).
