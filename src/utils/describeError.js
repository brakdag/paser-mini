import { inspect } from "node:util";
import terminalText from "./terminalText.js";

/**
 * Describes a failure for the console. HTTP errors hold their request, including
 * credentials, so only stacks and statuses are reported, never the error object.
 * @param {unknown} error - Failure of any type.
 * @param {Set<unknown>} [seen] - Failures already described, to stop on cycles.
 * @returns {string} Stack, HTTP status and nested failures.
 */
export default function describeError(error, seen = new Set()) {
  if (!(error instanceof Error)) return typeof error === "string" ? terminalText(error) : inspect(error, { depth: 0 });
  seen.add(error);
  const status = "response" in error ? /** @type {{status?: number}} */ (error.response)?.status : undefined;
  const nested = [error.cause, ...(error instanceof AggregateError ? error.errors : [])]
    .filter((entry) => entry !== undefined && !seen.has(entry))
    .map((entry) => `Caused by: ${describeError(entry, seen)}`);
  return [`${terminalText(error.stack || error.message)}${status ? ` (HTTP ${status})` : ""}`, ...nested].join("\n");
}
