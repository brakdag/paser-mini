import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import ts from "typescript";

/** Folders where every diagnostic of the strict mode is an error. They do not depend on the others. */
const STRICT_FOLDERS = ["src"];

/** Free memory to run both controls at the same time. They take 850 MB together, and 550 one after the other. */
const PARALLEL_MEMORY = 1200 * 1024 * 1024;

/**
 * Checks some folders in strict mode, except that the caught errors do not have to be checked before using them.
 * @param {string} root - Project containing jsconfig.json.
 * @param {string[]} folders - Relative paths.
 * @returns {string[]} Diagnostics of those folders, as the compiler writes them.
 */
export function collectStrictErrors(root, folders) {
  const { config } = ts.readConfigFile(path.join(root, "jsconfig.json"), ts.sys.readFile);
  const include = folders.map((folder) => `${folder}/**/*.js`);
  const compilerOptions = { ...config.compilerOptions, strict: true, useUnknownInCatchVariables: false };
  const parsed = ts.parseJsonConfigFileContent({ ...config, include, compilerOptions }, ts.sys, root);
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const host = {
    ...ts.createCompilerHost(parsed.options),
    getCurrentDirectory() {
      return root;
    },
  };
  return (
    parsed.fileNames
      .flatMap((file) => program.getSemanticDiagnostics(program.getSourceFile(file)))
      // TS7016 is about a dependency that does not describe its types, not about this code.
      .filter(({ code }) => code !== 7016)
      .map((diagnostic) => ts.formatDiagnostic(diagnostic, host).trim())
  );
}

/**
 * Checks every configured JS file and groups diagnostics independently of line numbers.
 * @param {string} root - Project containing jsconfig.json.
 * @returns {Array<{file: string, code: number, message: string, source: string, count: number}>} Diagnostic inventory.
 */
export function collectDiagnostics(root) {
  const configPath = path.join(root, "jsconfig.json");
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const fatal = [
    ...parsed.errors,
    ...program.getOptionsDiagnostics(),
    ...program.getGlobalDiagnostics(),
    ...program.getSyntacticDiagnostics(),
  ];
  if (fatal.length) throw new Error(ts.formatDiagnostics(fatal, ts.createCompilerHost(parsed.options)));
  const diagnostics = program.getSemanticDiagnostics();
  const groups = new Map();
  diagnostics.forEach((diagnostic) => {
    const file = diagnostic.file ? path.relative(root, diagnostic.file.fileName).replaceAll(path.sep, "/") : "<config>";
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n").replaceAll(root, "<root>");
    // Configuration, syntax and missing dependencies are never accepted as debt.
    if (!diagnostic.file || diagnostic.code === 2307 || file.startsWith("../")) {
      throw new Error(`${file}: TS${diagnostic.code}: ${message}`);
    }
    const entry = {
      file,
      code: diagnostic.code,
      message,
      source: diagnostic.file.text.slice(diagnostic.start, diagnostic.start + diagnostic.length),
    };
    const key = JSON.stringify(entry);
    const existing = groups.get(key);
    if (existing) existing.count += 1;
    else groups.set(key, { ...entry, count: 1 });
  });
  return [...groups.keys()].sort().map((key) => groups.get(key));
}

/**
 * Compares the exact reviewed inventory, including multiplicity and source expression.
 * @param {object[]} actual - Current diagnostics.
 * @param {object[]} expected - Reviewed diagnostics.
 * @returns {{added: object[], removed: object[]}} Changes requiring review.
 */
export function compareBaseline(actual, expected) {
  const actualKeys = new Set(actual.map((entry) => JSON.stringify(entry)));
  const expectedKeys = new Set(expected.map((entry) => JSON.stringify(entry)));
  return {
    added: actual.filter((entry) => !expectedKeys.has(JSON.stringify(entry))),
    removed: expected.filter((entry) => !actualKeys.has(JSON.stringify(entry))),
  };
}

/**
 * Runs the strict control in another thread, because each control takes half a minute and does not need the other.
 * @param {string} root - Project containing jsconfig.json.
 * @returns {Promise<string[]>} Diagnostics of the strict folders.
 */
async function startStrictControl(root) {
  const [errors] = await once(new Worker(new URL(import.meta.url), { workerData: { strictRoot: root } }), "message");
  return errors;
}

/**
 * Runs the ratchet; baseline updates are explicit and require diff review.
 * @returns {Promise<void>} Completion, with the exit code of the process set.
 */
async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.some((arg) => arg !== "--write-baseline"))
    throw new Error("Usage: node scripts/typecheck.js [--write-baseline]");
  const root = fileURLToPath(new URL("../", import.meta.url)).replace(/\/$/u, "");
  const baselinePath = path.join(root, "typecheck-baseline.json");
  const isWriting = args.includes("--write-baseline");
  const strictControl = !isWriting && os.freemem() > PARALLEL_MEMORY ? startStrictControl(root) : null;
  const diagnostics = collectDiagnostics(root);
  if (isWriting) {
    fs.writeFileSync(baselinePath, `${JSON.stringify({ typescript: ts.version, diagnostics }, null, 2)}\n`);
    console.log("Baseline written. Review every change before committing.");
    return;
  }
  const strict = (await strictControl) ?? collectStrictErrors(root, STRICT_FOLDERS);
  strict.forEach((error) => console.error(`STRICT ${error}`));
  if (strict.length) process.exitCode = 1;
  const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
  if (baseline.typescript !== ts.version)
    throw new Error("TypeScript version changed; review the baseline with the new compiler.");
  const { added, removed } = compareBaseline(diagnostics, baseline.diagnostics);
  if (added.length || removed.length) {
    added.forEach((entry) => console.error(`NEW ${entry.file} TS${entry.code} (${entry.count}): ${entry.message}`));
    removed.forEach((entry) =>
      console.error(`RESOLVED/CHANGED ${entry.file} TS${entry.code} (${entry.count}): ${entry.message}`),
    );
    process.exitCode = 1;
  } else if (!strict.length) {
    console.log(
      `Types: no new diagnostics; ${diagnostics.reduce((sum, entry) => sum + entry.count, 0)} reviewed existing diagnostics. See docs/typechecking.md.`,
    );
  }
}

if (workerData?.strictRoot) {
  parentPort?.postMessage(collectStrictErrors(workerData.strictRoot, STRICT_FOLDERS));
} else if (isMainThread && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
