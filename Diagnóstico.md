# Diagnóstico de calidad del código

Paser Mini 3.5.0, commit `a297a26`, 23 de diciembre de 2026. Alcance: `README.md`, `TODO.md`, `src/` y los controles de calidad. No se modificó ningún archivo de `src/` durante el diagnóstico.

> **Actualización:** los hallazgos A1 a A4 y M1 a M7 y los detalles menores ya están resueltos. El resto del documento describe el estado inicial; lo hecho está en el [historial](docs/work-history-2026-12-23.md).

## Conclusión

**El proyecto está por encima de la media en robustez y pruebas, pero todavía no cumple un estándar alto de Clean Code y SOLID.** La base es buena y no necesita una reescritura.

Lo que lo separa de un acabado profesional es:

1. **Un defecto de seguridad**: la API key de Gemini puede imprimirse en la consola o en los registros de CI.
2. **Dos defectos funcionales**: `glob` y `grep` recortan resultados sin avisar, y el modelo predeterminado de Groq ya no existe.
3. **Deuda de diseño**: adaptadores duplicados, funciones demasiado largas y capas que dependen unas de otras en ambos sentidos.
4. **Controles que no miden** complejidad, cobertura ni ciclos. ESLint pasa sin avisos aunque haya funciones de complejidad 27.

| Área | Estado | Motivo principal |
| --- | --- | --- |
| Pruebas | Muy bien | 888 pruebas, 0 fallos, 91,3 % de líneas |
| Robustez (cancelación, cierre, reintentos) | Muy bien | Plazos, reversión del historial y escritura atómica de configuración |
| Seguridad | Bien, con un fallo serio | Buen aislamiento, pero hay una fuga de credencial (A1) |
| Legibilidad | Regular | 31 funciones superan una complejidad de 12 |
| SOLID | Regular | `ChatManager` y adaptadores |
| Tipado | Regular | 136 diagnósticos aceptados y modo no estricto |
| Presentación del repositorio | Regular | CI en rojo según el README, informes sueltos en la raíz |

## Mediciones

| Comprobación | Resultado |
| --- | --- |
| `npm run lint` | Sin errores ni avisos |
| `npm run typecheck` | Sin diagnósticos nuevos; 136 aceptados (32 en `src/`, 104 en pruebas) |
| `tsc --strict` | Unos 1.190 errores en `src/` |
| `npm test` | 888 de 888, en 126 s |
| La misma suite en 4 procesos, con cobertura | 888 de 888, en 81 s |
| `npm audit` | 1 vulnerabilidad moderada (`semver`, ReDoS), con corrección disponible |
| Complejidad mayor que 12 | 31 funciones |
| Funciones de más de 50 líneas | 16 |
| Archivos de más de 300 líneas útiles | 4 |

Los umbrales (12, 50 y 300) son los elegidos para este diagnóstico; el proyecto no define ninguno. La cobertura no incluye `evalWorker.js`, que se ejecuta dentro del sandbox, ni `appRoot.js`, que nadie importa.

## Lo que está bien hecho

Conviene conservarlo al refactorizar:

- **Cierre ordenado**: `ApplicationLifecycle` libera los recursos con un plazo total y vacía los registros al final.
- **Rutas seguras**: `pathValidator.js` resuelve enlaces simbólicos segmento a segmento y protege `.git`, `.aws` y similares.
- **Sandbox real** para `run`: Bubblewrap, sin red y con límites de recursos.
- **Transacciones del historial**: si una petición falla, `BaseAdapter.sendMessage` restaura el estado anterior.
- **Contrato único de herramientas**: `toolDefinitions.js` alimenta el parser, la validación, el prompt y la ejecución.
- **Inyección de dependencias** en la mayoría de las herramientas, lo que permite probar sin red.
- **Pruebas aisladas**: copia temporal del proyecto, `HOME` propio y sin credenciales.

## Hallazgos

### Prioridad alta

#### A1. La API key de Gemini puede acabar en la salida de error

- **Dónde**: `src/infrastructure/gemini/adapter.js:201`, `:360` y `:378`; `src/core/applicationLifecycle.js:85`.
- **Causa**: la clave viaja en la URL (`?key=...`). El error conserva la respuesta de Axios, que contiene esa URL, y `runProcess` imprime el objeto completo.
- **Comprobado**: con una clave ficticia y un HTTP 400 simulado, el texto que genera `console.error` contiene la clave. Con Groq, Cohere y OpenRouter no apareció.
- **Impacto**: afecta a los errores que llegan a `runProcess`, como en el modo pipeline o GitHub. Ahí la clave puede quedar en un log de CI. El chat interactivo solo muestra `error.message`.
- **Solución**: enviar la clave en la cabecera `x-goog-api-key`, imprimir solo nombre, mensaje y estado, y añadir una prueba de regresión.

#### A2. `glob` y `grep` recortan a 10 resultados sin avisar

- **Dónde**: `src/tools/searchTools.js:73` y `:201`.
- **Comprobado** en `glob`: con 25 archivos coincidentes devuelve 10, sin ninguna indicación. En `grep` el recorte se ve en el código.
- **Impacto**: el agente puede concluir que un archivo o un uso no existe. En `glob`, además, el orden depende de la lectura concurrente del disco.
- **Solución**: ordenar los resultados y devolver un aviso como `[truncated] 10 of 25`.

#### A3. El modelo predeterminado de Groq está retirado

- **Dónde**: `src/infrastructure/providerDefaults.js` y la lista de respaldo de `groq/adapter.js`.
- **Causa**: Groq apagó `llama3-8b-8192` y `llama3-70b-8192` el 30 de agosto de 2025, y `mixtral-8x7b-32768` el 20 de marzo de 2025 ([Groq: Model Deprecation](https://console.groq.com/docs/deprecations)).
- **Impacto**: `/connect groq` selecciona un modelo inexistente.
- **Solución**: elegir uno de la lista actual de Groq. Los sustitutos que se recomendaban entonces también se retiraron en agosto de 2026 para los planes gratuito y de desarrollo. Conviene revisar los demás proveedores: aquí solo se verificó Groq.

#### A4. La CI está en rojo de forma conocida

- **Dónde**: nota del `README.md` y `.github/workflows/checks.yml`.
- **Causa**: la CI instala con `--ignore-scripts`, así que `node-pty` no se compila y falla `sshSession.test.js`. Es lo que afirma el README; no se pudo consultar GitHub porque la credencial local de `gh` no es válida.
- **Impacto**: una CI siempre roja oculta los fallos nuevos, y es lo primero que ve un visitante.
- **Solución**: añadir `npm rebuild node-pty` al workflow y quitar la explicación del README.

### Prioridad media

#### M1. Adaptadores duplicados (DRY, abierto/cerrado)

Groq, Cerebras, HuggingFace, ZenMux y Cloudflare repiten constructor, cliente HTTP, `injectMessage`, `popLastMessage`, `hardReset`, `getHistory` y `_handleApiError`. `getHistory` y `popLastMessage` están escritos en 11 adaptadores. `compatibleChat.js` ya comparte el envío, pero como funciones que reciben el adaptador y modifican su estado.

**Solución**: una clase `OpenAICompatibleAdapter` entre `BaseAdapter` y estos proveedores. Cada uno quedaría en su URL, su variable de entorno y sus excepciones reales:

```js
export default class GroqAdapter extends OpenAICompatibleAdapter {
  static config = {
    label: "Groq",
    baseURL: "https://api.groq.com/openai/v1",
    apiKeyEnv: "GROQ_API_KEY",
    fallbackModels: [/* ... */],
  };
}
```

#### M2. `ChatManager` tiene demasiadas responsabilidades

`src/core/chatManager.js` (532 líneas) se ocupa del bucle de entrada, el arranque, el cambio de proveedor, la configuración, los apodos, la reescritura de turnos, SSH y los tokens. También modifica el interior de otros objetos, por ejemplo `turnProcessor.api.assistant` (línea 168) y `engine.toolTracker.attempts` (línea 488).

Además, **su constructor escribe en disco**: la línea 78 llama a `setRenderingMode`, que guarda `rendering_mode`. Se comprobó con un configurador simulado.

**Solución**: extraer `ProviderSwitcher` y `TurnHistory`, ofrecer métodos como `turnProcessor.setAssistant()` y separar "aplicar el modo" de "guardarlo".

#### M3. Funciones demasiado largas o complejas

| Función | Complejidad | Propuesta |
| --- | --- | --- |
| `webTools.js:369` `fetchRaw` | 27 | Separar descarga, caché y búsqueda |
| `McpManager.js:176` `_connectServer` | 26 | Separar transporte, descubrimiento y registro |
| `commandHandlers/system.js:350` `handleMcp` | 24 | Una función por acción (`on`, `off`, borrar, listar) |
| `smartParser.js:66` `_evaluateAST` | 24 | Tabla de evaluadores por tipo de nodo |
| `toolExecutor.js:31` `execute` | 22 | Un manejador por tipo de acción |
| `systemPromptManager.js:72` `buildPrompt` | 21 | Separar la caché de la construcción |
| `inspectTools.js:134` `inspect` | 21 | Separar iniciar, enviar y cerrar |
| `commandHandlers/system.js:294` `handleSsh` | 21 | Una función por subcomando |

`renderWeb` también repite el bloque de archivo temporal para PDF y HTML, y `handleMcp` repite la secuencia de recarga del prompt.

#### M4. Las capas dependen unas de otras en ambos sentidos

`ARCHITECTURE.md` afirma que el núcleo no se acopla a los proveedores. En la práctica, `core` importa `infrastructure` y `tools`, y ambos importan `core`. Ejemplos: `smartParser.js` importa `McpManager.js`, `toolDefinitions.js` importa `core/schemas.js`, y `turnProcessor.js` trata errores llamados `GeminiSafetyError`.

**Solución**:

- Mover `logger`, `exceptions`, `configManager` y `schemas` a una carpeta `shared/`.
- Usar nombres neutros, como `ModelSafetyError`.
- Inyectar el catálogo MCP en el parser.

#### M5. No se valida la falta de credenciales

Sin la variable de entorno, los adaptadores envían `Authorization: Bearer undefined`, y Cloudflare construye una URL con `accounts/undefined`. El usuario recibe un error confuso del proveedor. `CompatibleAdapter` sí valida una credencial configurada y sirve de modelo.

**Solución**: fallar al conectar con un mensaje como `GROQ_API_KEY is not configured`.

#### M6. El sistema de comandos no tiene una única fuente

`commandHandler.js` combina un mapa exacto, otro de prefijos y varias expresiones regulares, y repite a mano la lista de nombres reservados. También tiene un contrato incumplido: `handle("/q")` devuelve `undefined` en lugar de `true`. No falla hoy porque `TerminalInput` intercepta antes la salida.

**Solución**: un registro con `{ name, aliases, usage, handler }` del que salgan el despacho, los nombres reservados y `/help`.

#### M7. El tipado acepta demasiada deuda

El inventario evita regresiones, pero no garantiza corrección. Bastan pocos cambios para vaciar la parte de `src/`: la mayoría de sus 32 diagnósticos son propiedades añadidas a `Error`. Una clase `ApiError` con `response` y `code` resolvería buena parte. Después se puede activar `strict` por carpetas, empezando por `utils/`.

### Prioridad baja

- **Código sin uso en `src/`**: `utils/appRoot.js`, `ApiCommunicator.recover`, `ChatManager.stopExecution`, `SystemCommands.handleNick`, y en `TerminalUI` `displayLogOpened`, `setUserNickname`, `updateMonitoring` y `displayPanel`. `countTokens` solo aparece en los adaptadores y en las pruebas.
- **Petición inútil en Cerebras**: al iniciar consulta el límite de contexto, con hasta 5 s de espera, y nadie lee `maxContextTokens`.
- **Ubicación fija**: `terminalUI.js:411` muestra "San Rafael Mendoza Argentina" a todos los usuarios. Debería eliminarse o ser configurable.
- **Filtro oculto**: OpenRouter solo lista modelos `:free` (`openrouter/adapter.js:327`) y no lo indica.
- **Registro incorrecto**: `cohere/adapter.js:93` anota `/v2/v2/chat`; la petición real es correcta.
- **Comentarios que no aportan**: el 30 % de las líneas de `src/` son comentarios, y en `commandHandler.js` son más de la mitad. Es consecuencia de exigir JSDoc en cada función flecha.
- **Nombres de archivo mezclados**: `TerminalRenderer.js` junto a `terminalUI.js`. Conviene una sola convención.
- **Estilo**: `turnProcessor.js` usa comillas simples y queda un comentario en español en `gemini/adapter.js:109`.
- **Documentación**: `ARCHITECTURE.md` presenta la detección de repeticiones como activa, pero está desactivada en las sesiones normales, según `runtime.md`.
- **Dependencias**: `globals` solo se usa en la configuración de ESLint y debería estar en `devDependencies`. `eslint`, `typescript` y `jsdoc` sí se usan en ejecución.

## Principios SOLID

| Principio | Valoración | Evidencia |
| --- | --- | --- |
| Responsabilidad única | Parcial | Buenas piezas pequeñas (`TurnControl`, `RequestBudget`); fallan `ChatManager` y `SystemCommands` |
| Abierto/cerrado | Parcial | Añadir una herramienta es sencillo; añadir un proveedor obliga a copiar código |
| Sustitución de Liskov | Parcial | `BaseAdapter` define el contrato, pero abundan las comprobaciones `if (assistant.setX)` |
| Segregación de interfaces | Débil | `GitHubUI` implementa métodos que no aplican o que lanzan errores |
| Inversión de dependencias | Parcial | Buena en herramientas; el núcleo importa instancias globales |

## Qué falta en los controles

1. **Complejidad**: activar `complexity`, `max-lines-per-function`, `max-depth` y `max-params` con los límites actuales, y bajarlos poco a poco.
2. **Ciclos y capas**: añadir `import-x/no-cycle` e `import-x/no-restricted-paths`. La regla de ciclos no dio avisos al probarla, pero falta validar que resuelva bien los imports.
3. **Cobertura mínima**: Node ya la incluye. Un umbral del 90 % en líneas pasaría hoy. Los puntos débiles son `qrTools.js` (44 %), `TerminalRenderer.js` (58 %), `favorites.js` (66 %) y `system.js` (68 %).
4. **Formato automático**: `eslint-config-prettier` desactiva reglas de estilo, pero Prettier no está instalado. Nadie controla el formato. Falta también `.editorconfig`.
5. **Pruebas más rápidas**: una sola prueba de `systemTools` tarda 48 de los 126 s. Repartir la suite en procesos ya reduce la espera.
6. **Seguridad en CI**: añadir `npm audit` y Dependabot o Renovate.

## Presentación del repositorio

- Mover `report_1.md`, `report_2.md`, sus respuestas y `RESUMEN.md` a `docs/audits/`.
- Añadir `CHANGELOG.md`, `CONTRIBUTING.md` y `SECURITY.md`. Este último importa porque la herramienta ejecuta comandos.
- Etiquetar las versiones: `package.json` indica 3.5.0, pero no hay etiquetas de Git.
- Usar siempre mensajes de commit descriptivos. Conviven `feat: ...` con otros como "funciando" o "check".
- Valorar si `qms/` y la copia de la norma ISO 9001 deben estar aquí. Conviene revisar los derechos de redistribución de esa norma.

## Plan recomendado

| Fase | Trabajo | Resultado |
| --- | --- | --- |
| 1. Corregir | A1 a A4, `npm audit fix` | Sin fuga de clave, búsquedas fiables y CI en verde |
| 2. Limpiar | Código sin uso, ubicación fija, Prettier, orden de la raíz | Aspecto uniforme sin cambiar el comportamiento |
| 3. Proteger | Reglas de complejidad, cobertura mínima, `no-cycle` | La deuda deja de crecer |
| 4. Simplificar | M1, M3, M5 y M6 | Menos código y proveedores fáciles de añadir |
| 5. Reestructurar | M2, M4 y M7 | Capas claras y tipado estricto progresivo |

Cada fase debería ir en commits pequeños, con `npm run check` en verde. Es preferible completar la fase 3 antes de la 4: así cada refactorización se puede medir.
