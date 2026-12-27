import { existsSync, realpathSync } from "node:fs";
import { enableCompileCache } from "node:module";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Importing the entry point is inert; process termination belongs to the executable.
if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  // Node keeps here the compiled modules, so that the next start does not compile them again. It must be set before
  // loading them, and that is why the application is in another file.
  enableCompileCache(path.join(homedir(), ".paser-mini", "compile-cache"));
  const { default: start } = await import("./app.js");
  process.exit(await start());
}
