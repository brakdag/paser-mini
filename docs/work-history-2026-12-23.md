# Historial del TODO archivado — 2026-12-23

Correcciones de la revisión del 2026-12-23 sobre `9b71c1f`: T00, S01–S02, B01–B06, M01–M10, D01 y D02. También se retiraron de la documentación vigente las referencias a Docker y Poolside.

**Cierre:** lint y tipos sin errores y 875 pruebas aprobadas, repartidas en cuatro partes con `scripts/test.js`. La línea base de tipos bajó de 150 a 148 diagnósticos.

**D01:** `npm audit fix` quedó en un bucle y se cortó. En su lugar se usó `npm update --package-lock-only` sobre los paquetes afectados y luego `npm install --ignore-scripts`. `npm audit --omit=dev` pasó de 2 críticas y 7 altas a 0 críticas y 1 alta (`zod`), más 4 moderadas. `package.json` no cambió.

**Límite:** B02 se comprobó con respuestas simuladas, no contra la API real de Cohere.

A continuación se conservan las instrucciones tal como se usaron.

## Reglas

1. Hacé solo la tarea asignada. No refactorices ni cambies otros archivos.
2. Antes de empezar, comprobá que las tareas de **Depende de** estén marcadas `[x]`.
3. En los bloques `diff`, las líneas con `-` se quitan y las líneas con `+` se agregan. Las demás son contexto para ubicarse. No copies los signos. Los números de línea pueden variar: buscá por texto.
4. Si el texto con `-` no existe en el archivo, **detenete e informalo**. No improvises.
5. No uses `node --test` directamente: escribiría en tu `.paser-mini`. Usá siempre `node scripts/test.js`.
6. No debilites ni borres pruebas para que pasen. No regeneres `typecheck-baseline.json`, salvo que la tarea lo pida.
7. No hagas commit ni push, salvo que el usuario lo pida.
8. Comprobación final de cada tarea: `npm run lint`, `npm run typecheck` y la prueba de la tarea. Al terminar un grupo, `npm run check`. Si falla por `ETIMEDOUT` con la máquina cargada, repetí ese archivo solo.

## Orden y grupos

T00 va primero. Después, los grupos A, B y C pueden hacerse en paralelo porque no comparten archivos. Dentro de cada grupo, seguí el orden. El cierre va al final y en solitario: M09 regenera la línea base de tipos y D01 cambia `node_modules`. Si trabajás en paralelo, los errores de lint o tipos en archivos de otro grupo no son tuyos: informalos y no los toques.

| Grupo | Orden |
| --- | --- |
| Inicio | T00 |
| A | B01 → M07 → B06 → S01 → M03 → M04 → M06 |
| B | B03 → M10 → S02 → B04 → B05 |
| C | B02 → M01 → M08 → M02 → M05 → D02 |
| Cierre | M09 → D01 |

## Tareas completadas

### T00 · P1 · Permitir correr pruebas individuales en el runner aislado

- [x] **Completada**
- **Depende de:** —
- **Problema:** `npm test` corre siempre todo (unos 2 a 3 minutos). Las demás tareas necesitan correr un solo archivo.
- **Archivos:** `scripts/test.js`

**Paso 1.** Aplicar estos cambios:

````diff
--- scripts/test.js
+++ scripts/test.js
@@ -33,5 +33,6 @@ try {
   });
   console.log(`Isolated test project: ${project}`);
-  const child = spawn(process.execPath, ["--test", "--test-isolation=none", "--test-timeout=60000", "tests/**/*.test.js"], {
+  const patterns = process.argv.length > 2 ? process.argv.slice(2) : ["tests/**/*.test.js"];
+  const child = spawn(process.execPath, ["--test", "--test-isolation=none", "--test-timeout=60000", ...patterns], {
     cwd: project, env, stdio: "inherit", timeout: 180000, killSignal: "SIGKILL",
   });
````

**Paso 2.** Correr `node scripts/test.js tests/zipTools.test.js`. Resultado esperado: solo las 2 pruebas de ese archivo y `fail 0`.

**Paso 3.** Correr `npm run lint` y `npm run typecheck`. Los dos deben terminar sin errores.

**Paso 4.** Marcar esta tarea con `[x]`.

### B03 · P1 · Los repositorios `*.github.io` se resuelven mal

- [x] **Completada**
- **Depende de:** T00
- **Problema:** `#resolveRepo` quita el primer `.git`: `user/user.github.io` termina en `user/userhub.io`. Hay que quitarlo solo al final.
- **Archivos:** `src/tools/githubTools.js`, `tests/regression.B03.test.js`

**Paso 1.** Aplicar estos cambios:

````diff
--- src/tools/githubTools.js
+++ src/tools/githubTools.js
@@ -67,5 +67,5 @@ export default class GithubTools {
       .replace("git@github.com:", "")
       .replace("https://github.com/", "")
-      .replace(".git", "");
+      .replace(/\.git$/, "");
   }
````

**Paso 2.** Crear `tests/regression.B03.test.js` con este contenido:

````js
import { test } from "node:test";
import assert from "node:assert/strict";
import GithubTools from "../src/tools/githubTools.js";

test("B03 repository names keep .git inside the name and drop only the suffix", async t => {
  const previous = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = "offline-token";
  t.after(() => { if (previous === undefined) delete process.env.GITHUB_TOKEN; else process.env.GITHUB_TOKEN = previous; });
  const urls = [];
  const tool = new GithubTools({ client: { async get(url) { urls.push(url); return { data: [], headers: {} }; } } });
  const names = ["user/user.github.io", "https://github.com/user/user.github.io.git", "git@github.com:user/user.github.io.git", "owner/repo.git"];
  for (let i = 0; i < names.length; i += 1) await tool.listIssues(names[i]);
  assert.deepEqual(urls, [
    "/repos/user/user.github.io/issues", "/repos/user/user.github.io/issues",
    "/repos/user/user.github.io/issues", "/repos/owner/repo/issues",
  ]);
});
````

**Paso 3.** Correr `node scripts/test.js tests/regression.B03.test.js`. Resultado esperado: `fail 0`.

**Paso 4.** Correr `npm run lint` y `npm run typecheck`. Los dos deben terminar sin errores.

**Paso 5.** Marcar esta tarea con `[x]`.

### M10 · P2 · Las etiquetas de GitHub no se codifican en la URL

- [x] **Completada**
- **Depende de:** T00
- **Problema:** `removeLabel` falla con nombres que contienen `/`, `?` o `#`.
- **Archivos:** `src/tools/githubTools.js`, `tests/regression.M10.test.js`

**Paso 1.** Aplicar estos cambios:

````diff
--- src/tools/githubTools.js
+++ src/tools/githubTools.js
@@ -240,5 +240,5 @@ export default class GithubTools {
     const { targetRepo, headers } = await this.#prepareRequest(repo);
     await this.#client.delete(
-      `/repos/${targetRepo}/issues/${issueNumber}/labels/${label}`,
+      `/repos/${targetRepo}/issues/${issueNumber}/labels/${encodeURIComponent(label)}`,
       { headers },
     );
````

**Paso 2.** Crear `tests/regression.M10.test.js` con este contenido:

````js
import { test } from "node:test";
import assert from "node:assert/strict";
import GithubTools from "../src/tools/githubTools.js";

test("M10 label names are encoded as one URL segment", async t => {
  const previous = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = "offline-token";
  t.after(() => { if (previous === undefined) delete process.env.GITHUB_TOKEN; else process.env.GITHUB_TOKEN = previous; });
  const urls = [];
  const tool = new GithubTools({ client: { async delete(url) { urls.push(url); } } });
  await tool.removeLabel(3, "a/b?c#d e", "owner/repo");
  assert.deepEqual(urls, ["/repos/owner/repo/issues/3/labels/a%2Fb%3Fc%23d%20e"]);
});
````

**Paso 3.** Correr `node scripts/test.js tests/regression.M10.test.js`. Resultado esperado: `fail 0`.

**Paso 4.** Correr `npm run lint` y `npm run typecheck`. Los dos deben terminar sin errores.

**Paso 5.** Marcar esta tarea con `[x]`.

### M09 · P2 · Los reintentos de GitHub pueden duplicar issues y comentarios

- [x] **Completada**
- **Depende de:** T00
- **Problema:** `axios-retry` repite también los `POST` tras un corte de red. **Decisión:** reintentar solo métodos idempotentes y respuestas 429.
- **Archivos:** `src/tools/githubTools.js`, `tests/regression.M09.test.js`

**Paso 1.** Aplicar estos cambios:

````diff
--- src/tools/githubTools.js
+++ src/tools/githubTools.js
@@ -3,4 +3,13 @@ import axiosRetry from "axios-retry";
 import GitTools from "./gitTools.js";
 
+/**
+ * Retries idempotent requests and rate limits, never a write with an unknown outcome.
+ * @param {object} error - The Axios error.
+ * @returns {boolean} Whether the request can be repeated safely.
+ */
+export function shouldRetryRequest(error) {
+  return axiosRetry.isIdempotentRequestError(error) || error.response?.status === 429;
+}
+
 /**
  * Tools for interacting with the GitHub API.
@@ -31,12 +40,5 @@ export default class GithubTools {
       retries: 3,
       retryDelay: axiosRetry.exponentialDelay,
-      /**
-       * Determines if the request should be retried based on the error.
-       * @param {Error} error - The error object encountered during the request.
-       * @returns {boolean} True if the request should be retried.
-       */
-      retryCondition: (error) =>
-        axiosRetry.isNetworkOrIdempotentRequestError(error) ||
-        error.response?.status === 429,
+      retryCondition: shouldRetryRequest,
     });
````

**Paso 2.** Crear `tests/regression.M09.test.js` con este contenido:

````js
import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldRetryRequest } from "../src/tools/githubTools.js";

test("M09 a POST with an unknown outcome is not repeated", () => {
  const lost = { code: "ECONNRESET", config: { method: "post" } };
  assert.equal(shouldRetryRequest(lost), false);
  assert.equal(shouldRetryRequest({ ...lost, config: { method: "get" } }), true);
  assert.equal(shouldRetryRequest({ config: { method: "post" }, response: { status: 429 } }), true);
  assert.equal(shouldRetryRequest({ config: { method: "post" }, response: { status: 503 } }), false);
});
````

**Paso 3.** Correr `node scripts/typecheck.js --write-baseline` y revisar `git diff typecheck-baseline.json`: solo deben **desaparecer** dos entradas de `src/tools/githubTools.js`. Si aparece una nueva, deshacer y revisar el código.

**Paso 4.** Correr `node scripts/test.js tests/regression.M09.test.js`. Resultado esperado: `fail 0`.

**Paso 5.** Correr `npm run lint` y `npm run typecheck`. Los dos deben terminar sin errores.

**Paso 6.** Marcar esta tarea con `[x]`.

### B01 · P1 · El modelo no recibe las descripciones de las herramientas MCP

- [x] **Completada**
- **Depende de:** T00
- **Problema:** Se guarda solo `inputSchema` y se pierde `tool.description`; el catálogo muestra `status`. El parser también tomaba claves del esquema como argumentos cuando faltaba `properties`.
- **Archivos:** `src/core/smartParser.js`, `src/infrastructure/McpManager.js`, `src/infrastructure/registry.js`, `tests/regression.B01.test.js`

**Paso 1.** Aplicar estos cambios:

````diff
--- src/core/smartParser.js
+++ src/core/smartParser.js
@@ -145,5 +145,5 @@ class SmartToolParser {
       let finalArgs = {};
       if (typeof schema === "object" && schema !== null) {
-        const keySource = mcpSchema ? (mcpSchema.properties || schema) : schema;
+        const keySource = mcpSchema ? (mcpSchema.properties || {}) : schema;
         const keys = Object.keys(keySource);
         if (args.length > keys.length) {
--- src/infrastructure/McpManager.js
+++ src/infrastructure/McpManager.js
@@ -260,5 +260,8 @@ class McpManager {
           return result;
         };
-        schemas[name] = tool.inputSchema;
+        schemas[name] = {
+          ...tool.inputSchema,
+          ...(tool.description ? { description: tool.description } : {}),
+        };
       });
       if (closed || this.stopping) throw new Error("MCP connection closed during discovery");
--- src/infrastructure/registry.js
+++ src/infrastructure/registry.js
@@ -139,5 +139,5 @@ export function generateSystemInstruction(availableToolNames, mcpSchemas = {}) {
       if (!schema) return "";
       const args = Object.keys(schema.properties || {}).join(",");
-      const desc = schema.description ? schema.description.split(". ")[0] : "status";
+      const desc = schema.description ? schema.description.replace(/\s+/g, " ").trim().split(". ")[0] : "status";
       return `${name}(${args}) ${desc}`;
     })
@@ -150,5 +150,5 @@ export function generateSystemInstruction(availableToolNames, mcpSchemas = {}) {
     .replace(
       "{TOOL_CATALOG}",
-      combinedCatalog ? ` ${combinedCatalog} ` : "No tools available.",
+      () => (combinedCatalog ? ` ${combinedCatalog} ` : "No tools available."),
     )
     .replaceAll("[[S]]", _S)
````

**Paso 2.** Crear `tests/regression.B01.test.js` con este contenido:

````js
import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import mcpManager, { McpManager } from "../src/infrastructure/McpManager.js";
import { generateSystemInstruction } from "../src/infrastructure/registry.js";
import SmartToolParser from "../src/core/smartParser.js";

test("B01 MCP tool descriptions reach the prompt and do not become arguments", async t => {
  t.mock.method(Client.prototype, "connect", async () => {});
  t.mock.method(Client.prototype, "close", async () => {});
  t.mock.method(Client.prototype, "listTools", async () => ({ tools: [
    { name: "price", description: "Costs $& in\nUSD. More detail", inputSchema: { type: "object", properties: { item: {} } } },
    { name: "ping", description: "Checks the server", inputSchema: { type: "object" } },
  ] }));
  const manager = new McpManager({ createStdioTransport() { return { stderr: new PassThrough() }; } });
  await manager.connectServer("shop", { command: "fake" });
  const prompt = generateSystemInstruction(["mcp_shop_price", "mcp_shop_ping"], manager.getSchemas());
  assert.match(prompt, /mcp_shop_price\(item\) Costs \$& in USD/);
  assert.match(prompt, /mcp_shop_ping\(\) Checks the server/);

  t.mock.method(mcpManager, "getSchemas", () => manager.getSchemas());
  const parser = new SmartToolParser();
  assert.deepEqual(parser.parseCall('mcp_shop_price("tea")').data.args, { item: "tea" });
  assert.match(parser.parseCall('mcp_shop_ping("extra")').error, /at most 0 arguments/);
  await manager.shutdown();
});
````

**Paso 3.** Correr `node scripts/test.js tests/regression.B01.test.js`. Resultado esperado: `fail 0`.

**Paso 4.** Correr `npm run lint` y `npm run typecheck`. Los dos deben terminar sin errores.

**Paso 5.** Marcar esta tarea con `[x]`.

### M07 · P2 · `/mcp on` informa "ENABLED" aunque falle la conexión

- [x] **Completada**
- **Depende de:** T00
- **Problema:** `McpManager` registra el error pero no lo expone. **Decisión:** guardar el último error por servidor en `errors` y mostrarlo.
- **Archivos:** `src/core/commandHandlers/system.js`, `src/infrastructure/McpManager.js`, `tests/regression.M07.test.js`

**Paso 1.** Aplicar estos cambios:

````diff
--- src/core/commandHandlers/system.js
+++ src/core/commandHandlers/system.js
@@ -403,5 +403,9 @@ class SystemCommands {
           promptManager.saveCache();
 
-          ui.displayInfo(`MCP server '${targetServer}' is now ${desiredState ? "ENABLED" : "DISABLED"}.`);
+          if (desiredState && !mcpManager.clients.has(targetServer)) {
+            ui.displayError(`MCP server '${targetServer}' is enabled but not connected: ${mcpManager.errors.get(targetServer) || "unknown error"}`);
+          } else {
+            ui.displayInfo(`MCP server '${targetServer}' is now ${desiredState ? "ENABLED" : "DISABLED"}.`);
+          }
         } catch (e) {
           ui.displayError(`Failed to toggle MCP server: ${e.message}`);
--- src/infrastructure/McpManager.js
+++ src/infrastructure/McpManager.js
@@ -26,4 +26,5 @@ class McpManager {
     this.clients = new Map();
     this.registrations = new Map();
+    this.errors = new Map();
     this.pending = Promise.resolve();
     this.connecting = new Set();
@@ -267,4 +268,5 @@ class McpManager {
       if (closed || this.stopping) throw new Error("MCP connection closed during discovery");
       this.clients.set(serverName, client);
+      this.errors.delete(serverName);
       this.registrations.set(serverName, {
         names: Object.keys(tools), safeName: safeServerName, config: JSON.stringify(resolvedConfig),
@@ -273,4 +275,5 @@ class McpManager {
       Object.assign(this.schemas, schemas);
     } catch (err) {
+      this.errors.set(serverName, err.message);
       logger.error(`[McpManager] Failed to connect to ${serverName}: ${err.message}`);
       try {
````

**Paso 2.** Crear `tests/regression.M07.test.js` con este contenido:

````js
import { test } from "node:test";
import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import SystemCommands from "../src/core/commandHandlers/system.js";
import mcpManager from "../src/infrastructure/McpManager.js";
import promptManager from "../src/core/systemPromptManager.js";

[true, false].forEach(connected => {
  test(`M07 /mcp on reports the real connection state: ${connected}`, async t => {
    t.mock.method(fsp, "readFile", async () => JSON.stringify({ mcpServers: { demo: { command: "fake", enabled: false } } }));
    t.mock.method(fsp, "writeFile", async () => {});
    t.mock.method(mcpManager, "connectServer", async () => {
      if (connected) mcpManager.clients.set("demo", {});
      else mcpManager.errors.set("demo", "spawn fake ENOENT");
    });
    t.mock.method(promptManager, "rebuildCache", async () => ({ systemInstruction: "", filteredTools: {}, pureMode: false }));
    t.mock.method(promptManager, "saveCache", () => {});
    t.after(() => { mcpManager.clients.delete("demo"); mcpManager.errors.delete("demo"); });
    const infos = [];
    const errors = [];
    const ui = { displayInfo(text) { infos.push(text); }, displayError(text) { errors.push(text); } };
    await SystemCommands.handleMcp({ async updateSystemContext() { return undefined; } }, ui, "on 1");
    if (connected) {
      assert.deepEqual(errors, []);
      assert.match(infos.at(-1), /now ENABLED/);
    } else {
      assert.match(errors[0], /enabled but not connected: spawn fake ENOENT/);
      assert.ok(!infos.some(text => text.includes("now ENABLED")));
    }
  });
});
````

**Paso 3.** Correr `node scripts/test.js tests/regression.M07.test.js`. Resultado esperado: `fail 0`.

**Paso 4.** Correr `npm run lint` y `npm run typecheck`. Los dos deben terminar sin errores.

**Paso 5.** Marcar esta tarea con `[x]`.

### B06 · P1 · El modelo no sabe que `execute` existe al reiniciar

- [x] **Completada**
- **Depende de:** T00
- **Problema:** `execute_enabled` persiste, pero el catálogo siempre oculta `execute`. **Decisión:** listarla siempre con la aclaración `[requires user to enable /execute]`. Así no depende de la caché ni de `/reset`.
- **Archivos:** `docs/local-tools.md`, `src/infrastructure/registry.js`, `tests/regression.B06.test.js`

**Paso 1.** Aplicar estos cambios:

````diff
--- docs/local-tools.md
+++ docs/local-tools.md
@@ -76,5 +76,5 @@ Expressions, interpolation, spread arguments and incomplete blocks are rejected.
 parameter order and implementation. It replaces `registry_positional.json`.
 The parser, validator, executable registry and generated prompt use this catalog.
-`execute` remains hidden until `/execute` enables shell access.
+`execute` is listed as requiring `/execute` and is rejected until the user enables it.
 
 For a guided console session, type `/run fastfetch` or `/run git status`.
--- src/infrastructure/registry.js
+++ src/infrastructure/registry.js
@@ -129,6 +129,6 @@ const systemInstrData = JSON.parse(
 export function generateSystemInstruction(availableToolNames, mcpSchemas = {}) {
   const filteredCatalog = Object.entries(TOOL_DEFINITIONS)
-    .filter(([name, definition]) => !definition.requiresBash && availableToolNames.includes(name))
-    .map(([name, definition]) => `${name}(${definition.parameters.join(",")}) ${definition.description}`)
+    .filter(([name]) => availableToolNames.includes(name))
+    .map(([name, definition]) => `${name}(${definition.parameters.join(",")}) ${definition.description}${definition.requiresBash ? " [requires user to enable /execute]" : ""}`)
     .join("\n");
````

**Paso 2.** Crear `tests/regression.B06.test.js` con este contenido:

````js
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateSystemInstruction } from "../src/infrastructure/registry.js";

test("B06 the catalog always lists execute with its activation requirement", () => {
  const prompt = generateSystemInstruction(["read", "execute"]);
  assert.match(prompt, /execute\(command\).*\[requires user to enable \/execute\]/);
  assert.doesNotMatch(prompt, /read\(path\).*requires user/);
});
````

**Paso 3.** Correr `node scripts/test.js tests/regression.B06.test.js`. Resultado esperado: `fail 0`.

**Paso 4.** Correr `npm run lint` y `npm run typecheck`. Los dos deben terminar sin errores.

**Paso 5.** Marcar esta tarea con `[x]`.

### S01 · P1 · `/execute off` no impide que el agente ejecute código

- [x] **Completada**
- **Depende de:** B06
- **Problema:** `eslint` ejecuta el `eslint.config.js` del proyecto, que el agente puede escribir, e `inspect` ejecuta archivos. **Decisión:** las dos exigen `/execute`, igual que `execute`.
- **Archivos:** `docs/ARCHITECTURE.md`, `docs/local-tools.md`, `src/core/commandHandlers/system.js`, `src/core/executionEngine.js`, `src/infrastructure/toolDefinitions.js`, `tests/regression.S01.test.js`

**Paso 1.** Aplicar estos cambios:

````diff
--- docs/ARCHITECTURE.md
+++ docs/ARCHITECTURE.md
@@ -28,6 +28,6 @@ Containment depends on the tool; the application as a whole is not sandboxed:
 - **Path Policy**: File tools are restricted to the project root and cannot modify `.git`, `.paser-mini`, `.codex`, `.agents` or `.aws` (`src/utils/pathValidator.js`).
 - **JavaScript Execution**: The `run` tool uses Bubblewrap with separate namespaces, no network, resource limits and a five-second deadline. The project remains writable.
-- **Shell Access**: `execute` is disabled until the user enables it with `/execute`; its commands run with the user's permissions, outside any sandbox.
-- **Other Subprocesses**: Debugger commands and code loaded by analysis or documentation tools also run with the user's permissions.
+- **Shell Access**: `execute`, `eslint` and `inspect` are disabled until the user enables them with `/execute`; they run with the user's permissions, outside any sandbox.
+- **Other Subprocesses**: TypeScript analysis and JSDoc run as subprocesses with the user's permissions.
 
 See the [path policy](local-tools.md#project-path-policy) and [run execution policy](local-tools.md#run-execution-policy) for details and limits.
--- docs/local-tools.md
+++ docs/local-tools.md
@@ -76,5 +76,6 @@ Expressions, interpolation, spread arguments and incomplete blocks are rejected.
 parameter order and implementation. It replaces `registry_positional.json`.
 The parser, validator, executable registry and generated prompt use this catalog.
-`execute` is listed as requiring `/execute` and is rejected until the user enables it.
+`execute`, `eslint` and `inspect` can run code with user permissions. They are listed as
+requiring `/execute` and are rejected until the user enables it.
 
 For a guided console session, type `/run fastfetch` or `/run git status`.
--- src/core/commandHandlers/system.js
+++ src/core/commandHandlers/system.js
@@ -75,6 +75,6 @@ class SystemCommands {
 
     const stateChangeMsg = targetStatus
-      ? "SYSTEM UPDATE: Bash access has been enabled. You now have access to the tool `execute(command: string)`, which allows you to execute shell commands in the project root."
-      : "SYSTEM UPDATE: Bash access has been disabled. The tool `execute` is no longer available.";
+      ? "SYSTEM UPDATE: /execute is enabled. The tools `execute`, `eslint` and `inspect` are available and run with user permissions."
+      : "SYSTEM UPDATE: /execute is disabled. The tools `execute`, `eslint` and `inspect` are not available.";
     
     chatManager.assistant.injectMessage("server", ui.formatSystemMessage(stateChangeMsg));
--- src/core/executionEngine.js
+++ src/core/executionEngine.js
@@ -2,4 +2,5 @@ import { normalizeToolResult, toolResultText } from "./toolResult.js";
 import ToolAttemptTracker from "./toolTracker.js";
 import getToolDetail from "./toolDetailExtractor.js";
+import TOOL_DEFINITIONS from "../infrastructure/toolDefinitions.js";
 
 /**
@@ -41,6 +42,6 @@ class ExecutionEngine {
       return "Pure Mode active. Tool execution is strictly disabled.";
     }
-    if (name === "execute" && !this.ui.bashEnabled) {
-      return "Bash access is disabled for security. Please ask the user to run /execute to activate it.";
+    if (Object.hasOwn(TOOL_DEFINITIONS, name) && TOOL_DEFINITIONS[name].requiresBash && !this.ui.bashEnabled) {
+      return `${name} can run code with user permissions and is disabled. Please ask the user to run /execute to activate it.`;
     }
     if (!Object.hasOwn(this.tools, name) || typeof this.tools[name] !== "function") {
--- src/infrastructure/toolDefinitions.js
+++ src/infrastructure/toolDefinitions.js
@@ -22,9 +22,10 @@ function binaryArguments(args) {
  * @param {((args: unknown[]) => unknown[])|null} [options.adaptArguments] - Implementation signature adapter.
  * @param {Record<string, string>} [options.aliases] - Legacy argument names.
+ * @param {boolean} [options.requiresBash] - Whether the tool can run code with user permissions and needs /execute.
  * @returns {object} Shared tool contract.
  */
-function define(description, moduleKey, method, schema, { parameters = Object.keys(schema.shape), adaptArguments = null, aliases = {} } = {}) {
+function define(description, moduleKey, method, schema, { parameters = Object.keys(schema.shape), adaptArguments = null, aliases = {}, requiresBash = false } = {}) {
   return Object.freeze({ description, moduleKey, method, schema, parameters: Object.freeze(parameters), adaptArguments,
-    aliases: Object.freeze(aliases), requiresBash: moduleKey === "systemTools" && method === "execute" });
+    aliases: Object.freeze(aliases), requiresBash });
 }
 
@@ -39,7 +40,7 @@ const TOOL_DEFINITIONS = {
   replace: define("Search and replace string", "fileTools", "replace", SCHEMAS.replace),
   analysis: define("Run static analysis for JS/TS codebase", "systemTools", "analyzeCode", SCHEMAS.analysis),
-  eslint: define("Run ESLint", "systemTools", "lintCode", SCHEMAS.eslint),
+  eslint: define("Run ESLint", "systemTools", "lintCode", SCHEMAS.eslint, { requiresBash: true }),
   doc: define("Generate HTML documentation using JSDoc", "systemTools", "generateDocs", SCHEMAS.doc),
-  execute: define("Execute a shell command with user permissions", "systemTools", "execute", SCHEMAS.execute),
+  execute: define("Execute a shell command with user permissions", "systemTools", "execute", SCHEMAS.execute, { requiresBash: true }),
   grep: define("Search string in path", "searchTools", "searchText", SCHEMAS.grep),
   glob: define("Search files by pattern", "searchTools", "searchFilesPatternFixed", SCHEMAS.glob),
@@ -88,5 +89,5 @@ const TOOL_DEFINITIONS = {
   run: define("Execute JavaScript in a disposable Linux sandbox: project files only, no network, 5s deadline; requires Bubblewrap", "evalTools", "executeJS", SCHEMAS.run),
   img: define("Visualizes an image.", "utilTools", "seeImage", SCHEMAS.img),
-  inspect: define("Debug NodeJS code using built-in inspect repl", "inspectTools", "inspect", SCHEMAS.inspect),
+  inspect: define("Debug NodeJS code using built-in inspect repl", "inspectTools", "inspect", SCHEMAS.inspect, { requiresBash: true }),
   ast: define("Analyze JavaScript AST", "astTools", "analyze", SCHEMAS.ast),
   metrics: define("Get current process memory and CPU usage", "perfTools", "metrics", SCHEMAS.metrics),
````

**Paso 2.** Crear `tests/regression.S01.test.js` con este contenido:

````js
import { test } from "node:test";
import assert from "node:assert/strict";
import ExecutionEngine from "../src/core/executionEngine.js";
import SmartToolParser from "../src/core/smartParser.js";

test("S01 tools able to run code stay blocked until /execute is enabled", async () => {
  const calls = [];
  const ui = { bashEnabled: false, startToolMonitoring() {}, endToolMonitoring() {} };
  const tools = Object.fromEntries(["execute", "eslint", "inspect", "read"].map(name => [name, async () => { calls.push(name); return "ok"; }]));
  const engine = new ExecutionEngine(tools, new SmartToolParser(), ui);
  /** @type {Array<[string, object]>} */
  const requests = [["execute", { command: "id" }], ["eslint", { path: "a.js" }], ["inspect", { path: "a.js" }]];
  for (let i = 0; i < requests.length; i += 1) {
    const blocked = await engine.executeToolCall(...requests[i]);
    assert.equal(blocked.success, false);
    assert.match(String(blocked.result), /run \/execute/);
  }
  assert.deepEqual(calls, []);
  assert.equal((await engine.executeToolCall("read", { path: "a.js" })).success, true);
  ui.bashEnabled = true;
  for (let i = 0; i < requests.length; i += 1) {
    assert.equal((await engine.executeToolCall(...requests[i])).success, true);
  }
  assert.deepEqual(calls, ["read", "execute", "eslint", "inspect"]);
});
````

**Paso 3.** Correr `node scripts/test.js tests/regression.S01.test.js`. Resultado esperado: `fail 0`.

**Paso 4.** Correr `npm run lint` y `npm run typecheck`. Los dos deben terminar sin errores.

**Paso 5.** Marcar esta tarea con `[x]`.

### S02 · P1 · `--github-mode` acepta issues de cualquier autor

- [x] **Completada**
- **Depende de:** T00
- **Problema:** Cualquiera que escriba `#ai-assistance` dirige al agente. **Decisión:** usar solo issues y comentarios con `author_association` `OWNER`, `MEMBER` o `COLLABORATOR`, y dejar siempre apagado `execute`.
- **Archivos:** `docs/runtime.md`, `src/core/githubModeOrchestrator.js`, `src/core/githubUI.js`, `tests/githubMode.test.js`, `tests/regression.S02.test.js`

**Paso 1.** Aplicar estos cambios:

````diff
--- docs/runtime.md
+++ docs/runtime.md
@@ -124,5 +124,8 @@ rewriting is available.
 processes each eligible issue through one complete agent turn, and exits. It uses
 `GITHUB_TOKEN` and the repository's Git remote. Pull requests and issues already
-labeled `paser-processing` are skipped. Issues and comments are paginated.
+labeled `paser-processing` are skipped. Only issues and comments whose GitHub
+`author_association` is `OWNER`, `MEMBER` or `COLLABORATOR` are used. Shell access
+stays disabled in this mode, even if `execute_enabled` is saved. Issues and comments
+are paginated.
 
 Sessions use the configured provider, model, temperature and identities; without
--- src/core/githubModeOrchestrator.js
+++ src/core/githubModeOrchestrator.js
@@ -5,4 +5,6 @@ import ConfigManager from "./configManager.js";
 import createSession from "./sessionFactory.js";
 
+const TRUSTED_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
+
 /**
  * Processes a finite snapshot of triggered issues, recording completed input versions.
@@ -55,4 +57,5 @@ class GitHubModeOrchestrator {
       const issue = issues[index];
       if (!issue.pull_request && issue.state !== "closed" &&
+          TRUSTED_ASSOCIATIONS.has(issue.author_association) &&
           (issue.body || "").includes(this.triggerHashtag) &&
           !(issue.labels || []).some((label) => (label.name || label) === this.processingLabel)) {
@@ -83,5 +86,6 @@ class GitHubModeOrchestrator {
       if (!this.botLogin) this.botLogin = (await this.githubApi.getAuthenticatedUser()).login;
       const comments = await this.githubApi.getIssueComments(number, this.repo);
-      const inputs = comments.filter((comment) => comment.user?.login !== this.botLogin);
+      const inputs = comments.filter((comment) => comment.user?.login !== this.botLogin &&
+        TRUSTED_ASSOCIATIONS.has(comment.author_association));
       const version = createHash("sha256").update(JSON.stringify([
         issue.title || "", issue.body || "", inputs.map((comment) => [comment.id, comment.body || ""]),
--- src/core/githubUI.js
+++ src/core/githubUI.js
@@ -148,10 +148,10 @@ class GitHubUI {
 
   /**
-   * Sets whether bash execution is enabled for this UI instance.
-   * @param {boolean} enabled - The enabled state of bash execution.
+   * Keeps shell access disabled in GitHub mode, regardless of saved configuration.
+   * @param {boolean} _enabled - Ignored configuration value.
    * @returns {void}
    */
-  setBashEnabled(enabled) {
-    this.bashEnabled = enabled;
+  setBashEnabled(_enabled) {
+    this.bashEnabled = false;
   }
 
--- tests/githubMode.test.js
+++ tests/githubMode.test.js
@@ -20,5 +20,5 @@ function harness(options = {}) {
   const sessions = [];
   const answers = options.answers || ["Issue resolved"];
-  const issues = options.issues || [{ number: 7, title: "Example", body: "#ai-assistance Please help", labels: [] }];
+  const issues = options.issues || [{ number: 7, title: "Example", body: "#ai-assistance Please help", author_association: "OWNER", labels: [] }];
   const config = {
     get(key, fallback = null) {
@@ -132,5 +132,5 @@ test("unchanged issues skip work across invocations; a new human comment trigger
   await h.runner.run();
   assert.equal(h.events.length, previous);
-  h.comments.push({ id: 99, body: "Please also review this", user: { login: "developer" } });
+  h.comments.push({ id: 99, body: "Please also review this", user: { login: "developer" }, author_association: "OWNER" });
   await h.runner.run();
   assert.equal(h.sessions.length, 2);
@@ -143,8 +143,8 @@ test("edited body and comment invalidate completion, and another author's marker
   h.issues[0].body += " Updated";
   await h.runner.run();
-  h.comments.push({ id: 99, body: "Original comment", user: { login: "human" } });
+  h.comments.push({ id: 99, body: "Original comment", user: { login: "human" }, author_association: "OWNER" });
   await h.runner.run();
   const marker = h.comments.at(-1).body;
-  h.comments.splice(0, h.comments.length, { id: 100, body: marker, user: { login: "human" } });
+  h.comments.splice(0, h.comments.length, { id: 100, body: marker, user: { login: "human" }, author_association: "OWNER" });
   await h.runner.run();
   assert.equal(h.sessions.length, 4);
@@ -153,9 +153,9 @@ test("edited body and comment invalidate completion, and another author's marker
 test("pull requests, closed, untriggered and already labeled issues are ignored", async () => {
   const h = harness({ issues: [
-    { number: 1, body: "#ai-assistance", pull_request: {} },
-    { number: 2, body: "#ai-assistance", state: "closed" },
-    { number: 3, body: "No trigger" },
-    { number: 4, body: "#ai-assistance", labels: [{ name: "paser-processing" }] },
-    { number: 5, body: "#ai-assistance", labels: ["paser-processing"] },
+    { number: 1, body: "#ai-assistance", author_association: "OWNER", pull_request: {} },
+    { number: 2, body: "#ai-assistance", author_association: "OWNER", state: "closed" },
+    { number: 3, body: "No trigger", author_association: "OWNER" },
+    { number: 4, body: "#ai-assistance", author_association: "OWNER", labels: [{ name: "paser-processing" }] },
+    { number: 5, body: "#ai-assistance", author_association: "OWNER", labels: ["paser-processing"] },
   ] });
   await h.runner.run();
@@ -175,5 +175,5 @@ test("model failure posts an error, removes the label and remains retryable", as
 
 test("failed issue does not prevent the next issue from being processed", async () => {
-  const h = harness({ issues: [{ number: 1, body: "#ai-assistance" }, { number: 2, body: "#ai-assistance" }], answers: [new Error("First failed"), "Second completed"] });
+  const h = harness({ issues: [1, 2].map(number => ({ number, body: "#ai-assistance", author_association: "OWNER" })), answers: [new Error("First failed"), "Second completed"] });
   await assert.rejects(h.runner.run(), AggregateError);
   assert.deepEqual(h.events.filter(([kind]) => kind === "unlabel").map((entry) => entry[1]), [1, 2]);
@@ -286,5 +286,5 @@ test("real CLI --github-mode finishes in a subprocess with fake GitHub and model
           source: \`export default class FakeGitHub {
             async getAuthenticatedUser() { return { login: 'bot' }; }
-            async listIssues() { return [{ number: 1, title: 'Offline', body: '#ai-assistance' }]; }
+            async listIssues() { return [{ number: 1, title: 'Offline', body: '#ai-assistance', author_association: 'OWNER' }]; }
             async getIssueComments() { return []; }
             async addLabel() { console.log('LABEL'); }
@@ -327,5 +327,5 @@ test("real CLI --github-mode finishes in a subprocess with fake GitHub and model
 test("a comment edit with the same ID invalidates the previous completion receipt", async () => {
   const h = harness({ answers: ["Initial review", "Edited review"] });
-  const comment = { id: 99, body: "Original", user: { login: "human" } };
+  const comment = { id: 99, body: "Original", user: { login: "human" }, author_association: "OWNER" };
   h.comments.push(comment);
   await h.runner.run();
````

**Paso 2.** Crear `tests/regression.S02.test.js` con este contenido:

````js
import { test } from "node:test";
import assert from "node:assert/strict";
import GitHubModeOrchestrator from "../src/core/githubModeOrchestrator.js";
import GitHubUI from "../src/core/githubUI.js";

test("S02 GitHub mode ignores untrusted issues and comments", async () => {
  const issues = ["NONE", "CONTRIBUTOR", undefined, "OWNER"].map((association, index) => ({
    number: index + 1, title: "Task", body: "#ai-assistance", author_association: association,
  }));
  const prompts = [];
  const runner = new GitHubModeOrchestrator("system", {}, false, {
    repo: "owner/repo", configManager: {},
    githubApi: {
      async getAuthenticatedUser() { return { login: "bot" }; },
      async listIssues() { return issues; },
      async getIssueComments() {
        return [
          { id: 1, body: "trusted text", user: { login: "a" }, author_association: "MEMBER" },
          { id: 2, body: "hostile text", user: { login: "b" }, author_association: "NONE" },
        ];
      },
      async addLabel() { return "ok"; }, async removeLabel() { return "ok"; }, async postComment() { return "ok"; },
    },
    async sessionFactory() { return { async runOnce(text) { prompts.push(text); }, requestExit() {} }; },
  });
  await runner.run();
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /Issue #4/);
  assert.match(prompts[0], /trusted text/);
  assert.doesNotMatch(prompts[0], /hostile text/);
});

test("S02 GitHub mode never enables shell access from configuration", () => {
  const ui = new GitHubUI(1, "owner/repo", {});
  ui.setBashEnabled(true);
  assert.equal(ui.bashEnabled, false);
});
````

**Paso 3.** Correr `node scripts/test.js tests/regression.S02.test.js tests/githubMode.test.js`. Resultado esperado: `fail 0`.

**Paso 4.** Correr `npm run lint` y `npm run typecheck`. Los dos deben terminar sin errores.

**Paso 5.** Marcar esta tarea con `[x]`.

### B04 · P1 · Con `-m`, un error de API cierra la aplicación

- [x] **Completada**
- **Depende de:** T00
- **Problema:** `run()` relanza el error del mensaje inicial. **Decisión:** usar el mismo manejo de errores que en los turnos siguientes.
- **Archivos:** `src/core/chatManager.js`, `tests/regression.B04.test.js`

**Paso 1.** Aplicar estos cambios:

````diff
--- src/core/chatManager.js
+++ src/core/chatManager.js
@@ -352,4 +352,24 @@ class ChatManager {
   }
 
+  /**
+   * Reports a failed interactive turn and leaves the session available.
+   * @param {Error & {response?: {status?: number}, code?: string}} error - Turn failure.
+   */
+  _reportTurnError(error) {
+    if (error.name === "UserInterruptException") {
+      logger.info("Turn interrupted by user input");
+      this.ui.displayInfo("Agent interrupted. Processing new request...");
+    } else if (error.name === "APIError") {
+      const statusCode = error.response?.status || error.code || error.name;
+      this.ui.displayError(
+        `AI connection error (${statusCode}): ${error.message}. The session remains active; please try again in a moment.`,
+      );
+    } else if (error.name !== "TurnLimitError") {
+      // TurnProcessor already displayed turn limits.
+      this.ui.displayError(`Critical error in processTurn: ${error.message}`);
+      logger.error(`Critical error: ${error.message}`, { stack: error.stack });
+    }
+  }
+
   /**
    * Starts the main chat loop and initializes memory/system contexts.
@@ -379,6 +399,5 @@ class ChatManager {
         await this.processTurn(initialInput);
       } catch (error) {
-        if (!["UserInterruptException", "TurnLimitError"].includes(error.name)) throw error;
-        if (error.name === "UserInterruptException") this.ui.displayInfo("Agent interrupted. Processing new request...");
+        this._reportTurnError(error);
       }
     }
@@ -406,18 +425,5 @@ class ChatManager {
         }
       } catch (e) {
-        if (e.name === "UserInterruptException") {
-          logger.info("Turn interrupted by user input");
-          this.ui.displayInfo("Agent interrupted. Processing new request...");
-        } else if (e.name === "TurnLimitError") {
-          // The processor already displayed the reason; leave input available.
-        } else if (e.name === "APIError") {
-          const statusCode = e.response?.status || e.code || e.name;
-          this.ui.displayError(
-            `AI connection error (${statusCode}): ${e.message}. The session remains active; please try again in a moment.`,
-          );
-        } else {
-          this.ui.displayError(`Critical error in processTurn: ${e.message}`);
-          logger.error(`Critical error: ${e.message}`, { stack: e.stack });
-        }
+        this._reportTurnError(e);
       }
     }
````

**Paso 2.** Crear `tests/regression.B04.test.js` con este contenido:

````js
import { test } from "node:test";
import assert from "node:assert/strict";
import ChatManager from "../src/core/chatManager.js";
import GeminiAdapter from "../src/infrastructure/gemini/adapter.js";

test("B04 an API error in the initial message keeps the session available", async () => {
  const errors = [];
  const messages = [];
  const inputs = ["next", null];
  const configManager = { get(key, fallback) { return key === "rpm_limit" ? 60000000 : fallback; }, save() {}, setTemporary() {} };
  const ui = {
    inputQueue: [], setBashEnabled() {}, setCommandHandler() {}, setRenderingMode() {},
    setIdentities(_user, model) { this.model = model; },
    displayChatMessage(_nick, text) { messages.push(text); },
    displayError(text) { errors.push(text); }, displayInfo() {}, initInput() {}, close() {},
    requestInput() { return inputs.shift(); }, getLogOpenedString() { return "log"; },
  };
  const assistant = new GeminiAdapter({ ui, configManager });
  assistant.retryHandler.maxRetries = 1;
  let requests = 0;
  /** @returns {Promise<object>} One API failure, then a normal reply. */
  assistant.client.post = async () => {
    requests += 1;
    if (requests === 1) throw Object.assign(new Error("bad model"), { response: { status: 400 } });
    return { data: { candidates: [{ content: { parts: [{ text: "recovered" }] } }] } };
  };
  const manager = new ChatManager({
    assistant, ui, configManager, tools: {}, systemInstruction: "Test",
    user: { nickname: "user" }, model: { nickname: "bot", name: "fixture", temperature: 0.7 },
  });
  await manager.run("initial");
  assert.equal(requests, 2);
  assert.match(errors[0], /AI connection error \(400\): bad model/);
  assert.ok(messages.includes("recovered"));
});
````

**Paso 3.** Correr `node scripts/test.js tests/regression.B04.test.js`. Resultado esperado: `fail 0`.

**Paso 4.** Correr `npm run lint` y `npm run typecheck`. Los dos deben terminar sin errores.

**Paso 5.** Marcar esta tarea con `[x]`.

### B05 · P1 · Se pierde el apodo del agente

- [x] **Completada**
- **Depende de:** T00
- **Problema:** `nickname` guarda con otro `ConfigManager` y la sesión pisa el valor en el siguiente guardado. **Decisión:** guardar mediante la sesión.
- **Archivos:** `src/core/chatManager.js`, `src/tools/utilTools.js`, `tests/githubMode.test.js`, `tests/regression.B05.test.js`

**Paso 1.** Aplicar estos cambios:

````diff
--- src/core/chatManager.js
+++ src/core/chatManager.js
@@ -185,5 +185,5 @@ class ChatManager {
     memory.setMemoryContext(this);
     system.setContext(assistant, this);
-    util.setIdentityContext(this.model);
+    util.setIdentityContext(this.model, (key, value) => this.saveConfig(key, value));
   }
 
--- src/tools/utilTools.js
+++ src/tools/utilTools.js
@@ -20,4 +20,6 @@ export default class UtilTools {
   #executor;
 
+  #saveConfig = null;
+
   /**
    * Creates utilities with an injectable image command executor.
@@ -32,7 +34,9 @@ export default class UtilTools {
    * Injects the shared model identity object.
    * @param {object} model The shared model identity.
+   * @param {((key: string, value: unknown) => void)|null} [saveConfig] Session configuration writer.
    */
-  setIdentityContext(model) {
+  setIdentityContext(model, saveConfig = null) {
     this.#model = model;
+    this.#saveConfig = saveConfig;
   }
 
@@ -73,6 +77,6 @@ export default class UtilTools {
       this.#model.nickname = newNickname; // Instant mutation by reference
       
-      const config = new ConfigManager();
-      config.save(AGENT_NICKNAME_CONFIG_KEY, newNickname);
+      if (this.#saveConfig) this.#saveConfig(AGENT_NICKNAME_CONFIG_KEY, newNickname);
+      else new ConfigManager().save(AGENT_NICKNAME_CONFIG_KEY, newNickname);
       
       return `*** ${oldNickname} is now known as ${newNickname}`;
--- tests/githubMode.test.js
+++ tests/githubMode.test.js
@@ -96,5 +96,6 @@ test("GitHub runner uses configured identities/model, binds contexts, comments a
   assert.deepEqual(h.contexts.memory, [session]);
   assert.deepEqual(h.contexts.system, [session.assistant, session]);
-  assert.deepEqual(h.contexts.identity, [session.model]);
+  assert.equal(h.contexts.identity[0], session.model);
+  assert.equal(typeof h.contexts.identity[1], "function");
   assert.equal(h.events.filter(([kind]) => kind === "request").length, 1);
   assert.match(h.events.find(([kind]) => kind === "request")[2].contents[0].parts[0].text, /Issue #7: Example/);
````

**Paso 2.** Crear `tests/regression.B05.test.js` con este contenido:

````js
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ConfigManager from "../src/core/configManager.js";
import UtilTools from "../src/tools/utilTools.js";

test("B05 the agent nickname survives later saves by the same session", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paser-nickname-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const options = { globalDir: path.join(dir, "home"), localDir: path.join(dir, "project") };
  const config = new ConfigManager(options);
  const model = { nickname: "old" };
  const tools = new UtilTools();
  tools.setIdentityContext(model, (key, value) => config.save(key, value));
  await tools.setNickname("new");
  config.save("favorites", []);
  assert.equal(model.nickname, "new");
  assert.equal(new ConfigManager(options).get("agent_nickname"), "new");
});
````

**Paso 3.** Correr `node scripts/test.js tests/regression.B05.test.js tests/githubMode.test.js`. Resultado esperado: `fail 0`.

**Paso 4.** Correr `npm run lint` y `npm run typecheck`. Los dos deben terminar sin errores.

**Paso 5.** Marcar esta tarea con `[x]`.

### B02 · P1 · Cohere no puede usar herramientas

- [x] **Completada**
- **Depende de:** T00
- **Problema:** El prompt cambia `Ə` por `execute:`, pero el parser solo reconoce `Ə`. **Decisión:** enviar `@@call:` a Cohere y convertirlo a `Ə` en la respuesta. No se probó contra la API real.
- **Archivos:** `src/infrastructure/cohere/adapter.js`, `tests/regression.B02.test.js`

**Paso 1.** Aplicar estos cambios:

````diff
--- src/infrastructure/cohere/adapter.js
+++ src/infrastructure/cohere/adapter.js
@@ -9,4 +9,5 @@ import { normalizeRole, normalizeContent } from "../historyNormalizer.js";
 
 const BASE_URL = "https://api.cohere.com/v2";
+const WIRE_MARKER = "@@call:";
 const SCHWA = String.fromCharCode(399); // Uso el codigo Unicode para evitar que el parser local colapse
 
@@ -132,5 +133,7 @@ class CohereAdapter extends BaseAdapter {
     if (this.systemInstruction) {
       // Purga absoluta del token nativo en el system prompt para evitar que Cohere arroje 422
-      const cleanInstruction = this.systemInstruction.split(SCHWA).join('execute:');
+      const cleanInstruction = this.systemInstruction
+        .replace("the uppercase schwa symbol", `the marker ${WIRE_MARKER}`)
+        .replaceAll(SCHWA, WIRE_MARKER);
       messages.push({
         role: 'system',
@@ -143,5 +146,5 @@ class CohereAdapter extends BaseAdapter {
       .map(msg => ({
         role: msg.role === 'assistant' ? 'assistant' : 'user',
-        content: this.formatTextForPayload(msg.role, msg.content, msg.timestamp)
+        content: String(this.formatTextForPayload(msg.role, msg.content, msg.timestamp)).replaceAll(SCHWA, WIRE_MARKER)
       }));
 
@@ -202,5 +205,6 @@ class CohereAdapter extends BaseAdapter {
 
     const combined = `${textContent}${textContent && toolCallText ? '\n' : ''}${toolCallText}`;
-    const finalText = this.normalizeResponseText(this.immersionMode && this.renderingMode === "IRC" ? combined.trimEnd() : combined.trim());
+    const finalText = this.normalizeResponseText(this.immersionMode && this.renderingMode === "IRC" ? combined.trimEnd() : combined.trim())
+      .replaceAll(WIRE_MARKER, SCHWA);
 
     if (finalText) {
@@ -248,6 +252,4 @@ class CohereAdapter extends BaseAdapter {
 
     if (safeRole === 'assistant' && typeof safeContent === 'string') {
-      // Purga infalible de tokens locales para evitar fallos de codificacion
-      safeContent = safeContent.split(SCHWA).join('Action: ');
       safeContent = safeContent.split('[TOOL_EXEC]').join('[Executing Action]');
     }
````

**Paso 2.** Crear `tests/regression.B02.test.js` con este contenido:

````js
import { test } from "node:test";
import assert from "node:assert/strict";
import CohereAdapter from "../src/infrastructure/cohere/adapter.js";
import SmartToolParser from "../src/core/smartParser.js";
import { generateSystemInstruction } from "../src/infrastructure/registry.js";

test("B02 Cohere uses a wire marker and returns executable tool calls", async () => {
  const adapter = new CohereAdapter({
    ui: {}, configManager: { get(key, fallback) { return key === "rpm_limit" ? 60000000 : fallback; } },
  });
  adapter.startChat("fixture", generateSystemInstruction(["read"]));
  const payloads = [];
  /**
   * Captures the request and returns a call in wire format.
   * @param {string} _url - Request route.
   * @param {object} payload - Request payload.
   * @returns {Promise<object>} Offline reply.
   */
  adapter.client.post = async (_url, payload) => {
    payloads.push(structuredClone(payload));
    return { data: { message: { content: [{ text: '@@call:read("a.txt")' }] } } };
  };
  const reply = await adapter.sendMessage("Example: Əread(1)");
  const [call] = new SmartToolParser().extractToolCalls(reply);
  assert.equal(call.error, null);
  assert.deepEqual(call.data, { name: "read", args: { path: "a.txt" } });
  await adapter.sendMessage("result");
  assert.doesNotMatch(JSON.stringify(payloads), /Ə/);
  assert.match(payloads[0].messages[0].content, /use the marker @@call: before its name/);
  assert.equal(payloads[1].messages[2].content, '@@call:read("a.txt")');
});
````

**Paso 3.** Correr `node scripts/test.js tests/regression.B02.test.js`. Resultado esperado: `fail 0`.

**Paso 4.** Correr `npm run lint` y `npm run typecheck`. Los dos deben terminar sin errores.

**Paso 5.** Marcar esta tarea con `[x]`.

### M01 · P2 · `/paste` informa mal los errores y altera el texto

- [x] **Completada**
- **Depende de:** T00
- **Problema:** Los errores del turno aparecen como "Error reading clipboard" y se borra la sangría inicial.
- **Archivos:** `src/core/commandHandlers/paste.js`, `tests/regression.M01.test.js`

**Paso 1.** Aplicar estos cambios:

````diff
--- src/core/commandHandlers/paste.js
+++ src/core/commandHandlers/paste.js
@@ -16,19 +16,18 @@ class PasteCommands {
    */
   static async handlePaste(chatManager, ui, executor = execFilePromise) {
+    let content;
     try {
-      const { stdout } = await executor("xclip", ["-selection", "clipboard", "-o"]);
-      const content = stdout.trim();
-      if (!content) {
-        ui.displayError("Clipboard is empty.");
-        return true;
-      }
-      ui.displayChatMessage(chatManager.user.nickname, content);
-      const wrappedContent = `<clipboard>
-${content}
-</clipboard>`;
-      await chatManager.processTurn(wrappedContent);
+      ({ stdout: content } = await executor("xclip", ["-selection", "clipboard", "-o"]));
     } catch (e) {
       ui.displayError(`Error reading clipboard: ${e.message}`);
+      return true;
     }
+    if (!content.trim()) {
+      ui.displayError("Clipboard is empty.");
+      return true;
+    }
+    ui.displayChatMessage(chatManager.user.nickname, content);
+    // Turn failures belong to the chat loop, which reports them accurately.
+    await chatManager.processTurn(`<clipboard>\n${content}\n</clipboard>`);
     return true;
   }
````

**Paso 2.** Crear `tests/regression.M01.test.js` con este contenido:

````js
import { test } from "node:test";
import assert from "node:assert/strict";
import PasteCommands from "../src/core/commandHandlers/paste.js";

test("M01 /paste keeps indentation and leaves turn errors to the chat loop", async () => {
  const errors = [];
  const turns = [];
  const ui = { displayError(text) { errors.push(text); }, displayChatMessage() {} };
  /** @returns {Promise<{stdout: string}>} Clipboard fixture. */
  const clipboard = async () => ({ stdout: "    indented\n  code\n" });
  const manager = { user: { nickname: "user" }, async processTurn(text) { turns.push(text); } };
  await PasteCommands.handlePaste(manager, ui, clipboard);
  assert.ok(turns[0].includes("<clipboard>\n    indented\n  code\n"));

  /** @returns {Promise<never>} Provider failure. */
  manager.processTurn = async () => { throw Object.assign(new Error("quota"), { name: "APIError" }); };
  await assert.rejects(PasteCommands.handlePaste(manager, ui, clipboard), { name: "APIError", message: "quota" });
  assert.deepEqual(errors, []);
});
````

**Paso 3.** Correr `node scripts/test.js tests/regression.M01.test.js`. Resultado esperado: `fail 0`.

**Paso 4.** Correr `npm run lint` y `npm run typecheck`. Los dos deben terminar sin errores.

**Paso 5.** Marcar esta tarea con `[x]`.

### M08 · P2 · `/fav <n>` oculta el error real

- [x] **Completada**
- **Depende de:** T00
- **Problema:** El `catch` descarta el error y muestra el texto de uso.
- **Archivos:** `src/core/commandHandlers/favorites.js`, `tests/regression.M08.test.js`

**Paso 1.** Aplicar estos cambios:

````diff
--- src/core/commandHandlers/favorites.js
+++ src/core/commandHandlers/favorites.js
@@ -76,6 +76,6 @@ class FavoriteCommands {
         ui.displayError("Favorite index not found.");
       }
-    } catch {
-      ui.displayError("Usage: /fav <index> or /fav+ or /fav -<index>");
+    } catch (error) {
+      ui.displayError(`Could not load favorite: ${error.message}`);
     }
     return true;
````

**Paso 2.** Crear `tests/regression.M08.test.js` con este contenido:

````js
import { test } from "node:test";
import assert from "node:assert/strict";
import FavoriteCommands from "../src/core/commandHandlers/favorites.js";

test("M08 /fav <n> shows why the favorite could not be loaded", async () => {
  const errors = [];
  const manager = {
    configManager: { get() { return [{ provider: "GROQ", model: "m", temp: 0.5 }]; } },
    async switchProvider() { throw new Error("credential is missing"); },
  };
  await FavoriteCommands.handleFav(manager, { displayError(text) { errors.push(text); } }, ["/fav", "0"]);
  assert.deepEqual(errors, ["Could not load favorite: credential is missing"]);
});
````

**Paso 3.** Correr `node scripts/test.js tests/regression.M08.test.js`. Resultado esperado: `fail 0`.

**Paso 4.** Correr `npm run lint` y `npm run typecheck`. Los dos deben terminar sin errores.

**Paso 5.** Marcar esta tarea con `[x]`.

### M02 · P2 · `grep` y `glob` pierden resultados

- [x] **Completada**
- **Depende de:** T00
- **Problema:** Una carpeta sin permisos descarta todo; `**/*.js` omite la raíz; `grep` omite archivos con `:` en el nombre. **Decisión:** devolver lo accesible con un aviso al final.
- **Archivos:** `src/tools/searchTools.js`, `tests/regression.M02.test.js`

**Paso 1.** Aplicar estos cambios:

````diff
--- src/tools/searchTools.js
+++ src/tools/searchTools.js
@@ -32,4 +32,5 @@ export default class SearchTools {
   async searchFilesPatternFixed(pattern) {
     const results = [];
+    let skipped = 0;
     const regex = this.#globToRegex(pattern);
     const root = this.#paths.getRoot();
@@ -46,4 +47,8 @@ export default class SearchTools {
         // Entries may be deleted after their parent directory was listed.
         if (error.code === "ENOENT" && dir !== root) return;
+        if (["EACCES", "EPERM"].includes(error.code) && dir !== root) {
+          skipped += 1;
+          return;
+        }
         throw error;
       }
@@ -66,5 +71,7 @@ export default class SearchTools {
 
     await walk(root);
-    return JSON.stringify(results.slice(0, MAX_GREP_RESULTS));
+    const visible = results.slice(0, MAX_GREP_RESULTS);
+    if (skipped) visible.push(`[warning] ${skipped} unreadable directories skipped`);
+    return JSON.stringify(visible);
   }
 
@@ -76,8 +83,11 @@ export default class SearchTools {
   #globToRegex(glob) {
     let result = "";
-    const specialChars = '.+^${}()|[]"';
+    const specialChars = '.+^${}()|[]"\\';
     for (let i = 0; i < glob.length; i += 1) {
       const char = glob[i];
-      if (char === "*") {
+      if (glob.startsWith("**/", i)) {
+        result += "(?:.*/)?";
+        i += 2;
+      } else if (char === "*") {
         result += ".*";
       } else if (char === "?") {
@@ -108,5 +118,5 @@ export default class SearchTools {
       const targetPath = this.#paths.getSafePath(searchPath);
       const child = spawn("grep", [
-        "-rInH",
+        "-rInHZ",
         "--exclude-dir=.git",
         "--exclude-dir=node_modules",
@@ -118,4 +128,5 @@ export default class SearchTools {
 
       let stdoutData = "";
+      let stderrData = "";
       let timer;
 
@@ -140,4 +151,8 @@ export default class SearchTools {
       });
 
+      child.stderr.on("data", (data) => {
+        if (stderrData.length < 1000) stderrData += data.toString();
+      });
+
       child.on("error", (err) => {
         clearTimeout(timer);
@@ -153,5 +168,10 @@ export default class SearchTools {
           return resolve(this.#parseGrepOutput(stdoutData, rootPath));
         }
-        return reject(new Error(`Grep process exited with code ${code}`));
+        if (stdoutData) {
+          const results = JSON.parse(this.#parseGrepOutput(stdoutData, rootPath));
+          results.push({ warning: `Some paths were not searched: ${stderrData.trim().slice(0, 500)}` });
+          return resolve(JSON.stringify(results));
+        }
+        return reject(new Error(`Grep failed (code ${code}): ${stderrData.trim().slice(0, 500)}`));
       });
 
@@ -181,12 +201,12 @@ export default class SearchTools {
       .slice(0, MAX_GREP_RESULTS)
       .map((line) => {
-        const parts = line.split(":");
-        if (parts.length < 3) {
-          return null;
-        }
-
-        const filePath = parts[0];
-        const lineNum = parseInt(parts[1], 10);
-        const content = parts.slice(2).join(":");
+        // grep -Z separates the file name with NUL, so names may contain colons.
+        const separator = line.indexOf("\0");
+        const colon = line.indexOf(":", separator);
+        if (separator === -1 || colon === -1) return null;
+
+        const filePath = line.slice(0, separator);
+        const lineNum = parseInt(line.slice(separator + 1, colon), 10);
+        const content = line.slice(colon + 1);
 
         if (Number.isNaN(lineNum)) {
````

**Paso 2.** Crear `tests/regression.M02.test.js` con este contenido:

````js
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import SearchTools from "../src/tools/searchTools.js";
import PathValidator from "../src/utils/pathValidator.js";

test("M02 searches keep accessible results and report skipped directories", { skip: process.getuid?.() === 0 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "paser-search-"));
  const locked = path.join(root, "locked");
  t.after(async () => {
    await fs.chmod(locked, 0o700);
    await fs.rm(root, { recursive: true, force: true });
  });
  await fs.mkdir(locked);
  await fs.mkdir(path.join(root, "sub"));
  await fs.writeFile(path.join(root, "root.js"), "needle: one\n");
  await fs.writeFile(path.join(root, "sub", "in.js"), "other\n");
  await fs.writeFile(path.join(root, "x:y.txt"), "needle two\n");
  const search = new SearchTools({ pathValidator: new PathValidator({ root }) });
  assert.deepEqual(JSON.parse(await search.searchFilesPatternFixed("**/*.js")).sort(), ["root.js", "sub/in.js"]);

  await fs.chmod(locked, 0o000);
  const files = JSON.parse(await search.searchFilesPatternFixed("**/*.js"));
  assert.deepEqual(files.slice(0, 2).sort(), ["root.js", "sub/in.js"]);
  assert.match(files[2], /1 unreadable directories skipped/);

  const matches = JSON.parse(await search.searchText("needle"));
  assert.deepEqual(matches.filter(entry => entry.file).sort((a, b) => a.file.localeCompare(b.file)), [
    { file: "root.js", line: 1, content: "needle: one" },
    { file: "x:y.txt", line: 1, content: "needle two" },
  ]);
  assert.match(matches.at(-1).warning, /not searched/);
});
````

**Paso 3.** Correr `node scripts/test.js tests/regression.M02.test.js`. Resultado esperado: `fail 0`.

**Paso 4.** Correr `npm run lint` y `npm run typecheck`. Los dos deben terminar sin errores.

**Paso 5.** Marcar esta tarea con `[x]`.

### M03 · P2 · `run` pierde el valor final cuando el código usa `await`

- [x] **Completada**
- **Depende de:** T00
- **Problema:** **Decisión:** devolver el valor si el código es una sola expresión; con varias sentencias se exige `return`, y la descripción de la herramienta lo aclara.
- **Archivos:** `src/infrastructure/toolDefinitions.js`, `src/tools/evalWorker.js`, `tests/regression.M03.test.js`

**Paso 1.** Aplicar estos cambios:

````diff
--- src/infrastructure/toolDefinitions.js
+++ src/infrastructure/toolDefinitions.js
@@ -87,5 +87,6 @@ const TOOL_DEFINITIONS = {
     SCHEMAS.fetch,
   ),
-  run: define("Execute JavaScript in a disposable Linux sandbox: project files only, no network, 5s deadline; requires Bubblewrap", "evalTools", "executeJS", SCHEMAS.run),
+  run: define("Execute JavaScript in a disposable Linux sandbox: project files only, no network, 5s deadline; requires Bubblewrap. " +
+    "Multiple statements with await need an explicit return", "evalTools", "executeJS", SCHEMAS.run),
   img: define("Visualizes an image.", "utilTools", "seeImage", SCHEMAS.img),
   inspect: define("Debug NodeJS code using built-in inspect repl", "inspectTools", "inspect", SCHEMAS.inspect, { requiresBash: true }),
--- src/tools/evalWorker.js
+++ src/tools/evalWorker.js
@@ -146,4 +146,21 @@ class EvalTools {
   }
 
+  /**
+   * Wraps await code, returning a single expression's value automatically.
+   * Multiple statements must use return explicitly.
+   * @param {string} code - Source using await.
+   * @returns {string} Async source for the VM.
+   */
+  #wrapAwait(code) {
+    const expression = `(async () => (\n${code.trim().replace(/;+$/, "")}\n))()`;
+    try {
+      // Compile only: this detects whether the source is one expression.
+      const compiled = new vm.Script(expression);
+      return compiled ? expression : code;
+    } catch {
+      return `(async () => {\n${code}\n})()`;
+    }
+  }
+
   /**
    * Executes JavaScript code within the VM context.
@@ -157,5 +174,5 @@ class EvalTools {
     let result;
     try {
-      const wrappedCode = code.includes('await') ? `(async () => { ${code} })()` : code;
+      const wrappedCode = code.includes('await') ? this.#wrapAwait(code) : code;
       result = vm.runInContext(wrappedCode, this.#context, { timeout: 1000 });
````

**Paso 2.** Crear `tests/regression.M03.test.js` con este contenido:

````js
import { test } from "node:test";
import assert from "node:assert/strict";
import EvalTools from "../src/tools/evalTools.js";

["await Promise.resolve(42)", "await Promise.resolve(42);", "const x = await Promise.resolve(42); return x;"].forEach(code => {
  test(`M03 run returns the awaited value: ${code}`, async () => {
    assert.equal(JSON.parse(await new EvalTools().executeJS(code)).result, 42);
  });
});
````

**Paso 3.** Correr `node scripts/test.js tests/regression.M03.test.js`. Resultado esperado: `fail 0`.

**Paso 4.** Correr `npm run lint` y `npm run typecheck`. Los dos deben terminar sin errores.

**Paso 5.** Marcar esta tarea con `[x]`.

### M04 · P2 · `notify` no suena fuera de este repositorio

- [x] **Completada**
- **Depende de:** T00
- **Problema:** Busca el sonido en el proyecto del usuario e informa éxito aunque falte. **Decisión:** usar el archivo de la aplicación, sin shell, y fallar si ningún reproductor funciona.
- **Archivos:** `src/infrastructure/toolDefinitions.js`, `src/tools/notificationTools.js`, `tests/notificationTools.test.js`, `tests/regression.M04.test.js`

**Paso 1.** Aplicar estos cambios:

````diff
--- src/infrastructure/toolDefinitions.js
+++ src/infrastructure/toolDefinitions.js
@@ -70,5 +70,5 @@ const TOOL_DEFINITIONS = {
   remote: define("Get the current Git repository name", "gitTools", "getCurrentRepo", SCHEMAS.remote),
   patch: define("Apply a git patch", "gitTools", "applyPatch", SCHEMAS.patch),
-  notify: define("Start an asynchronous sound notification", "notificationTools", "notifyUser", SCHEMAS.notify),
+  notify: define("Play a sound notification", "notificationTools", "notifyUser", SCHEMAS.notify),
   scene: define("Insert a Fountain scene", "fountainTools", "insertSceneFountain", SCHEMAS.scene),
   zip: define("Lists all files in a ZIP archive", "zipTools", "listContents", SCHEMAS.zip, { aliases: { filePath: "path" } }),
--- src/tools/notificationTools.js
+++ src/tools/notificationTools.js
@@ -1,35 +1,45 @@
-import { exec } from "child_process";
-import { promisify } from "util";
-import PathValidator from "../utils/pathValidator.js";
+import { execFile } from "node:child_process";
+import { fileURLToPath } from "node:url";
+import { promisify } from "node:util";
 import logger from "../core/logger.js";
 
+const SOUND_PATH = fileURLToPath(new URL("../assets/type.wav", import.meta.url));
+const PLAYERS = ["aplay", "afplay", "play"];
+const PLAY_TIMEOUT_MS = 10000;
+
 /**
  * Notification utility tools for providing auditory and visual feedback.
  */
 export default class NotificationTools {
-  #execPromise;
+  #execute;
 
   /**
    * Creates a notification tool.
    * @param {object} [options] - Construction options.
-   * @param {(cmd: string) => Promise<unknown>} [options.executor] - Command runner.
-   *   Defaults to the real shell executor; tests inject a stub so the suite
-   *   never spawns audio processes or requires a sound device.
+   * @param {(file: string, args: string[], options: object) => Promise<unknown>} [options.executor] - Player runner.
+   *   Tests inject a stub so the suite never spawns audio processes.
    */
   constructor({ executor } = {}) {
-    this.#execPromise = executor || promisify(exec);
+    this.#execute = executor || promisify(execFile);
   }
 
   /**
-   * Notify the user with a sound and a log entry.
+   * Plays the bundled sound with the first working player.
    * @param {string} message - The notification message to log.
    * @returns {Promise<void>} Success is implicit.
-   * @throws {Error} If the notification process fails.
+   * @throws {Error} If no player can play the sound.
    */
   async notifyUser(message) {
-    const soundPath = PathValidator.getSafePath("src/assets/type.wav");
-    const cmd = `(aplay "${soundPath}" || afplay "${soundPath}" || play "${soundPath}") &`;
-    await this.#execPromise(cmd);
-    logger.info(`[NOTIFICATION]: ${message}`);
+    let lastError;
+    for (let i = 0; i < PLAYERS.length; i += 1) {
+      try {
+        await this.#execute(PLAYERS[i], [SOUND_PATH], { timeout: PLAY_TIMEOUT_MS });
+        logger.info(`[NOTIFICATION]: ${message}`);
+        return;
+      } catch (error) {
+        lastError = error;
+      }
+    }
+    throw new Error(`Could not play notification sound: ${lastError.message}`);
   }
 }
--- tests/notificationTools.test.js
+++ tests/notificationTools.test.js
@@ -1,4 +1,5 @@
 import { describe, it } from "node:test";
 import assert from "node:assert";
+import { existsSync } from "node:fs";
 import NotificationTools from "../src/tools/notificationTools.js";
 
@@ -8,9 +9,10 @@ describe("notificationTools", () => {
     /**
      * Records the issued command instead of spawning an audio process.
-     * @param {string} cmd - Command that would have run.
+     * @param {string} file - Player that would have run.
+     * @param {string[]} args - Player arguments.
      * @returns {Promise<{stdout: string, stderr: string}>} Stub result.
      */
-    const executor = async (cmd) => {
-      commands.push(cmd);
+    const executor = async (file, args) => {
+      commands.push([file, ...args]);
       return { stdout: "", stderr: "" };
     };
@@ -20,6 +22,6 @@ describe("notificationTools", () => {
 
     assert.strictEqual(commands.length, 1, "exactly one command is issued");
-    assert.match(commands[0], /aplay/);
-    assert.match(commands[0], /type\.wav/);
+    assert.equal(commands[0][0], "aplay");
+    assert.ok(existsSync(commands[0][1]), "the bundled sound exists");
   });
````

**Paso 2.** Crear `tests/regression.M04.test.js` con este contenido:

````js
import { test } from "node:test";
import assert from "node:assert/strict";
import NotificationTools from "../src/tools/notificationTools.js";

test("M04 notify falls back to the next player and reports when all fail", async () => {
  const players = [];
  const fallback = new NotificationTools({ async executor(file) {
    players.push(file);
    if (file === "aplay") throw new Error("aplay missing");
  } });
  await fallback.notifyUser("done");
  assert.deepEqual(players, ["aplay", "afplay"]);

  const unavailable = new NotificationTools({ async executor() { throw new Error("no player"); } });
  await assert.rejects(unavailable.notifyUser("done"), /Could not play notification sound: no player/);
});
````

**Paso 3.** Correr `node scripts/test.js tests/regression.M04.test.js tests/notificationTools.test.js`. Resultado esperado: `fail 0`.

**Paso 4.** Correr `npm run lint` y `npm run typecheck`. Los dos deben terminar sin errores.

**Paso 5.** Marcar esta tarea con `[x]`.

### M05 · P2 · Con streaming se pierde el mensaje de error del proveedor

- [x] **Completada**
- **Depende de:** T00
- **Problema:** El cuerpo del error llega como stream y nadie lo lee. **Decisión:** leer hasta 64 KiB, con 5 segundos de límite.
- **Archivos:** `src/infrastructure/compatibleChat.js`, `tests/regression.M05.test.js`

**Paso 1.** Aplicar estos cambios:

````diff
--- src/infrastructure/compatibleChat.js
+++ src/infrastructure/compatibleChat.js
@@ -1,2 +1,3 @@
+import { addAbortSignal } from "node:stream";
 import readChatStream from "./chatStream.js";
 import IRCFormatter from "../utils/ircFormatter.js";
@@ -43,4 +44,32 @@ export function normalizeApiError(error) {
 }
 
+/**
+ * Replaces a streamed error body with bounded JSON, so its message can be reported.
+ * @param {object} error - Axios error, possibly holding a response stream.
+ * @param {AbortSignal} [signal] - Caller cancellation.
+ * @returns {Promise<void>} The body was read, or left unavailable.
+ */
+async function readErrorBody(error, signal) {
+  const stream = error.response?.data;
+  if (!stream?.[Symbol.asyncIterator] || typeof stream.destroy !== "function") return;
+  const timeout = AbortSignal.timeout(5000);
+  addAbortSignal(signal ? AbortSignal.any([signal, timeout]) : timeout, stream);
+  const chunks = [];
+  let size = 0;
+  let data = null;
+  try {
+    // eslint-disable-next-line no-restricted-syntax -- Bounded read with automatic stream cleanup.
+    for await (const chunk of stream) {
+      chunks.push(Buffer.from(chunk));
+      size += chunk.length;
+      if (size > 64 * 1024) break;
+    }
+    data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
+  } catch {
+    // Keep the HTTP status message when the body is unavailable or is not JSON.
+  }
+  Object.assign(error.response, { data });
+}
+
 /**
  * Composes compatible wire transport with the adapter's own formatting/context policy.
@@ -90,4 +119,6 @@ export async function sendChatCompletion(adapter, message, role, { signal, budge
       return content;
     } catch (error) {
+      await readErrorBody(error, signal);
+      signal?.throwIfAborted();
       throw normalizeApiError(error);
     }
````

**Paso 2.** Crear `tests/regression.M05.test.js` con este contenido:

````js
import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import CompatibleAdapter from "../src/infrastructure/compatible/adapter.js";

/** @type {Array<[string, RegExp]>} */
const cases = [['{"error":{"message":"bad model"}}', /^bad model$/], ["<html>", /^HTTP 400$/]];
cases.forEach(([body, expected]) => {
  test(`M05 streamed error bodies keep the provider message: ${body}`, async () => {
    const config = { compatible_base_url: "http://localhost:9999/v1", model_name: "fixture", rpm_limit: 60000000 };
    const adapter = new CompatibleAdapter({
      ui: { previewResponse() {} },
      configManager: { get(key, fallback) { return key in config ? config[key] : fallback; } },
    });
    adapter.retryHandler.maxRetries = 1;
    adapter.startChat("fixture", "POLICY");
    /** @returns {Promise<never>} HTTP failure with an unread body. */
    adapter.client.post = async () => {
      throw Object.assign(new Error("HTTP 400"), { response: { status: 400, data: Readable.from([Buffer.from(body)]) } });
    };
    await assert.rejects(adapter.sendMessage("question"), (/** @type {{message: string, response: {status: number}}} */ error) => {
      assert.match(error.message, expected);
      assert.equal(error.response.status, 400);
      return true;
    });
  });
});
````

**Paso 3.** Correr `node scripts/test.js tests/regression.M05.test.js`. Resultado esperado: `fail 0`.

**Paso 4.** Correr `npm run lint` y `npm run typecheck`. Los dos deben terminar sin errores.

**Paso 5.** Marcar esta tarea con `[x]`.

### M06 · P2 · El parser rechaza llamadas seguidas de prosa común

- [x] **Completada**
- **Depende de:** T00
- **Problema:** `Əread("a").` seguido de texto, o de una línea con `-`, se toma como código. **Decisión:** un salto de línea o un punto con espacio terminan la llamada, salvo que siga otra llamada o un cierre suelto.
- **Archivos:** `src/core/smartParser.js`, `tests/regression.M06.test.js`

**Paso 1.** Aplicar estos cambios:

````diff
--- src/core/smartParser.js
+++ src/core/smartParser.js
@@ -178,4 +178,33 @@ class SmartToolParser {
   }
 
+  /**
+   * Finds the end of a complete call followed by a line break or a sentence period.
+   * Another call or unmatched closing syntax still belongs to the invalid call.
+   * @param {string} source - Text after the opening marker.
+   * @returns {number} Offset after the closing parenthesis, or -1.
+   */
+  _findProseCallEnd(source) {
+    let callEnd;
+    try {
+      const tokens = acorn.tokenizer(source, { ecmaVersion: 2020 });
+      if (tokens.getToken().type !== acorn.tokTypes.name) return -1;
+      if (tokens.getToken().type !== acorn.tokTypes.parenL) return -1;
+      let depth = 1;
+      while (depth > 0) {
+        const token = tokens.getToken();
+        if (token.type === acorn.tokTypes.eof) return -1;
+        if (token.type === acorn.tokTypes.parenL) depth += 1;
+        if (token.type === acorn.tokTypes.parenR) depth -= 1;
+        callEnd = token.end;
+      }
+    } catch {
+      return -1;
+    }
+    const rest = source.slice(callEnd);
+    if (!/^(?:\.(?:\s|$)|[ \t]*\r?\n)/.test(rest)) return -1;
+    if (/^\s*(?:[;)}\]]|[\p{ID_Start}$_][\p{ID_Continue}$]*\s*\()/u.test(rest)) return -1;
+    return callEnd;
+  }
+
   /**
    * Reads one call after its opening marker. Schwa is reserved everywhere in
@@ -197,5 +226,9 @@ class SmartToolParser {
     let end = closed ? limit + 1 : limit;
     let content = source.trim();
-    if (!closed) {
+    const proseEnd = closed ? -1 : this._findProseCallEnd(source);
+    if (proseEnd !== -1) {
+      content = source.slice(0, proseEnd).trim();
+      end = start + proseEnd;
+    } else if (!closed) {
       try {
         const expression = acorn.parseExpressionAt(source, 0, { ecmaVersion: 2020 });
````

**Paso 2.** Crear `tests/regression.M06.test.js` con este contenido:

````js
import { test } from "node:test";
import assert from "node:assert/strict";
import SmartToolParser from "../src/core/smartParser.js";

const parser = new SmartToolParser();

[".", ".\n\nThen I continue", "\n- list item", "\n`note`", "\n(note)"].forEach(suffix => {
  test(`M06 prose after a call is not code: ${JSON.stringify(suffix)}`, () => {
    const source = `Əread("a.txt")${suffix}`;
    const [call] = parser.extractToolCalls(source);
    assert.equal(call.error, null);
    assert.deepEqual(call.data, { name: "read", args: { path: "a.txt" } });
    assert.equal(parser.cleanResponse(source), suffix);
  });
});

['read("a")?.x', 'read("a").x', 'read("a")\nread("b")', 'read("a")\n)', 'read("a"; read("b")'].forEach(source => {
  test(`M06 code continuations are still rejected: ${JSON.stringify(source)}`, () => {
    assert.equal(parser.extractToolCalls(`Ə${source}`)[0].data, null);
  });
});
````

**Paso 3.** Correr `node scripts/test.js tests/regression.M06.test.js`. Resultado esperado: `fail 0`.

**Paso 4.** Correr `npm run lint` y `npm run typecheck`. Los dos deben terminar sin errores.

**Paso 5.** Marcar esta tarea con `[x]`.

### D02 · P2 · La documentación atribuye streaming a OpenRouter

- [x] **Completada**
- **Depende de:** —
- **Problema:** **Decisión:** corregir la lista; `openrouter/adapter.js` espera la respuesta completa.
- **Archivos:** `docs/cli-composition.md`

**Paso 1.** Aplicar estos cambios:

````diff
--- docs/cli-composition.md
+++ docs/cli-composition.md
@@ -82,5 +82,6 @@ Set `"streaming_enabled": false` in configuration if the server needs full JSON
 responses. Adapters with a different transport continue to use complete replies.
 The first streaming providers are those using `compatibleChat.js`: COMPATIBLE,
-Cerebras, Cloudflare, Groq, HuggingFace, OpenRouter and ZenMux.
+Cerebras, Cloudflare, Groq, HuggingFace and ZenMux. OpenRouter uses its own transport
+and waits for the complete reply.
 
 SSE text deltas must end with `data: [DONE]`. UTF-8 bytes and SSE lines can be
````

**Paso 2.** Correr `git diff docs/cli-composition.md` y confirmar que solo cambió esa lista.

**Paso 3.** Marcar esta tarea con `[x]`.

### D01 · P1 · Revisar las vulnerabilidades de dependencias

- [x] **Completada**
- **Depende de:** todas las anteriores
- **Problema:** `npm audit --omit=dev` informa 2 críticas (`cross-spawn`, `proxy-addr`) y 7 altas, entre ellas `axios` y el SDK de MCP.
- **Decisión:** aplicar solo actualizaciones compatibles. No migrar `zod` a la versión 4 en esta tarea.
- **Archivos:** `package-lock.json`; `package.json` solo si npm lo modifica.

**Paso 1.** Correr `npm audit --omit=dev` y guardar el resumen inicial.

**Paso 2.** Correr `npm audit fix --ignore-scripts`. **No** usar `--force`.

**Paso 3.** Revisar `git diff package.json`. Si cambió la versión mayor de una dependencia, detenerse e informarlo.

**Paso 4.** Correr `npm run check`. Si falla, informar la prueba y el error; no cambiar código para adaptarlo.

**Paso 5.** Correr otra vez `npm audit --omit=dev` y anotar aquí lo que queda sin resolver.

**Paso 6.** Marcar esta tarea con `[x]`. `bun.lock` no se actualiza con estos pasos; informarlo.

## Segunda tanda — V01 a V04

- **V01:** comprobado contra la API real con `command-a-03-2025`: el modelo llamó a `read` y respondió con el contenido, sin errores 422. El modelo por defecto `command-r-plus` ya no existe en Cohere y se reemplazó por el probado.
- **V02:** `zod` 4.6.7. `schemaValidator.js` conserva el mensaje "Required" para campos faltantes.
- **V03:** `minimatch` 11.0.22 mediante `overrides`; ESLint sigue en la versión 9. `npm audit --omit=dev` informa 0 vulnerabilidades. Queda una moderada de `semver`, solo en dependencias de desarrollo.
- **V04:** se retiraron `bun.lock`, `bun_install.sh` y sus referencias.

Se conservan las tareas originales:

- [x] **V01 · P2 · Verificar las herramientas de Cohere contra la API real.**
  - Alcance: B02 envía el marcador `@@call:` en lugar de `Ə`; solo se probó con respuestas simuladas.
  - Criterios: con `COHERE_API_KEY`, un modelo de Cohere lee un archivo con `read` y responde sin errores 422.
- [x] **V02 · P2 · Migrar `zod` a la versión 4.**
  - Alcance: queda una vulnerabilidad alta que solo se corrige con el cambio de versión mayor. Revisar `src/core/schemas.js`, `src/core/schemaValidator.js` y `src/infrastructure/toolDefinitions.js`.
  - Criterios: `npm audit --omit=dev` sin vulnerabilidades altas y `npm run check` aprobado.
- [x] **V03 · P2 · Resolver las 4 vulnerabilidades moderadas de `minimatch` y ESLint.**
  - Alcance: `npm audit fix` queda en un bucle con las dependencias actuales; no usarlo. Revisar `overrides` en `package.json`.
  - Criterios: resolverlas o registrar por qué no afectan a la aplicación.
- [x] **V04 · P2 · Retirar Bun del proyecto.**
  - Decisión del usuario (2026-12-23): se deja de usar Bun porque no mejora el rendimiento de este proyecto. `npm` queda como única vía de instalación.
  - Alcance: `bun.lock`, `bun_install.sh`, `.gitignore` y `RESUMEN.md`. No hay referencias en `src`, `tests`, `scripts`, `package.json`, `README.md` ni en CI.
  - No tocar: los archivos `docs/work-history-*.md`, que registran trabajo pasado.
  - Pasos:
    1. Correr `git rm bun.lock bun_install.sh`.
    2. Correr `ls bin/bunpani`. Si el binario existe, no borrarlo: avisar al usuario y esperar su respuesta. Si no existe, quitar la línea `bin/bunpani` de `.gitignore`.
    3. En `RESUMEN.md`, quitar `` `bin/bunpani` `` de la lista de archivos ignorados (sección 2).
    4. En `RESUMEN.md`, reemplazar el párrafo que empieza con "Two lockfiles exist" por: ``The only lockfile is `package-lock.json`. Install dependencies with `npm ci --ignore-scripts`.``
    5. En `RESUMEN.md`, sección 11, dejar la línea sobre el binario de 105.96 MB, pero cambiar "now git-ignored" por "since retired along with Bun".
    6. Correr `git grep -n -i -w -e bun -e bunpani -e bun_install -- . ':!package-lock.json' ':!docs/work-history-*' ':!TODO.md'`. Solo debe aparecer la línea del paso 5.
    7. Correr `npm run check`.
    8. Informar al usuario que `~/.local/bin/bunpani` es un enlace roto fuera del repositorio y que puede borrarlo con `rm ~/.local/bin/bunpani`. No borrarlo sin su permiso.
  - Criterios: el paso 6 no muestra otras referencias y `npm run check` termina sin errores.

## Tercera tanda — diagnóstico (D01 a D24) y C01

Tareas del [Diagnóstico.md](../Diagnóstico.md). Su numeración es propia: D01 y D02 no son las de la primera tanda.

- [x] **C01 · Ejecutar comandos de consola del usuario con `!`.** `! ls -la` (o `!ls -la`) reemplaza a `/run ls -la` como forma principal, siguiendo el estándar de Claude Code. `/run` se conserva como alias.
- [x] **D01 · Fuga de la API key de Gemini.** La clave viaja en la cabecera `x-goog-api-key` y los errores fatales ya no imprimen la petición (`src/utils/describeError.js`).
- [x] **D02 · Aviso de recorte en `glob` y `grep`.** Se mantiene el máximo de 10 resultados; el modelo recibe un aviso cuando hay más o la búsqueda se detuvo.
- [x] **D03 · Modelo predeterminado de Groq.** Ahora es `openai/gpt-oss-20b`, con `openai/gpt-oss-120b` como respaldo.
- [x] **D04 · CI.** Solo Node 26 y compilación de `node-pty`. Confirmado en verde en GitHub Actions el 2026-12-23.
- [x] **D05 · Adaptadores unificados.** Nueve proveedores heredan de `OpenAICompatibleAdapter`; Gemini y Cohere usan protocolos propios.
- [x] **D06 · `ChatManager` dividido.** Salieron `chatLoop.js`, `assistantStartup.js`, `turnCheckpoint.js` y `contextUsage.js`.
- [x] **D07 · Credenciales ausentes.** Un error local nombra la variable que falta, sin enviar ninguna petición; `/connect` conserva el proveedor actual.
- [x] **D08 · `handleMcp` y `handleSsh` divididas.** Pasaron a `commandHandlers/mcp.js` y `commandHandlers/ssh.js`, con un método por subcomando y sin cambios de comportamiento.
- [x] **D09 · Funciones más complejas divididas.** `webTools`, `McpManager`, `systemPromptManager`, `inspectTools` y `smartParser` cumplen los límites generales.
- [x] **D10 · Registro único de comandos.** `src/core/commandRegistry.js` define ejecución, `/help` y nombres reservados. También corrige que un mensaje como `constructor` se tomara por un comando.
- [x] **D11 · Capas separadas.** Lo común vive en `src/shared/`; infraestructura y herramientas ya no importan el núcleo, y ESLint lo impide. Los errores `Gemini*` pasaron a `Model*`.
- [x] **D12 · Deuda de tipos de `src/`.** Quedó en 0 con una clase `ApiError` común. Las 104 entradas restantes son de pruebas.
- [x] **D13 · Código sin uso y ubicación fija del log.** También se quitó la consulta inútil de Cerebras al arrancar, y OpenRouter avisa que solo lista modelos gratuitos.
- [x] **D14 · Límites de complejidad y cobertura mínima.** ESLint rechaza funciones de más de 12 de complejidad o 50 líneas y los ciclos de imports; la deuda existente está en `eslint.limits.js`. `npm run coverage` exige un 92 % de líneas y corre en la CI.
- [x] **D15 · Formato automático.** Prettier formatea el JavaScript (`npm run format`); `npm run check` y la CI lo comprueban.
- [x] **D16 · Repositorio ordenado.** Informes en `docs/audits/`, y nuevos `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md` y `.editorconfig`.
- [x] **D17 · Vulnerabilidad de `semver`.** Actualizado en el lockfile; `npm audit` informa 0 vulnerabilidades.
- [x] **D18 · Pruebas en paralelo.** `npm test` reparte la suite en cuatro grupos aislados: de 126 s a unos 58 s.
- [x] **D19 · Constructor sin escrituras.** `ChatManager` aplica el modo de visualización al iniciar y solo lo guarda cuando el usuario lo cambia.
- [x] **D20 · Nombres de archivo.** Todos los archivos de `src/` y `tests/` usan camelCase, incluso los que exportan una clase; los identificadores no cambian. La convención está en `docs/development.md`.
- [x] **D21 · Actualización automática de dependencias.** Dependabot revisa npm y GitHub Actions cada semana, y la CI ejecuta `npm audit` en un trabajo separado.
- [x] **D22 · Contenido ajeno al código.** Se quitó la copia de la norma ISO 9001 (`docs/library/iso_9001_2015/`), que tiene derechos de autor; `qms/` se conserva y remite a una copia con licencia.
- [x] **D23 · Versiones.** Versión 4.0.0, con su sección en `CHANGELOG.md` y la etiqueta `v4.0.0`; `CONTRIBUTING.md` explica cómo publicar las siguientes.
- [x] **D24 · Excepciones de tamaño.** Pasó a ser una regla permanente, sin tarea abierta: las excepciones de `eslint.limits.js` solo se bajan o se borran al tocar cada archivo (`docs/development.md`).

**Fuera de la lista:**

- Un proceso con la salida de errores cerrada quedaba en un bucle al 100 % de CPU e ignoraba SIGTERM. Corregido en `9ce31a0`, incluido en la 4.0.0.
- Se fusionaron los primeros PR de Dependabot, #81 a #86. Para `commander` 15, los alias `-si`, `-isi`, `-fsi` y `-nsi` se traducen a su nombre largo antes de interpretar los argumentos. La deuda de tipos bajó de 104 a 97 entradas, todas de pruebas.

**Cierre:** `npm run check` con 1087 pruebas aprobadas y CI en verde.
