import { inspect } from "node:util";
import terminalText from "./terminalText.js";

/** Errors of the language, which only a defect in the code produces. The others explain a problem to the user. */
const DEFECTS = [TypeError, ReferenceError, RangeError];

/**
 * @param {Error} error - Failure.
 * @returns {string} Its message, or its stack if it is a defect, says nothing or diagnostics are on.
 */
function explain(error) {
  const isDefect = DEFECTS.some((Type) => error instanceof Type);
  const isDiagnosing = !["off", undefined, ""].includes(process.env.PASER_MINI_LOG_LEVEL);
  return isDefect || isDiagnosing || !error.message ? error.stack || error.message : error.message;
}

/**
 * Describes a failure for the console. HTTP errors hold their request, including
 * credentials, so only messages, stacks and statuses are reported, never the error object.
 * @param {unknown} error - Failure of any type.
 * @param {Set<unknown>} [seen] - Failures already described, to stop on cycles.
 * @returns {string} Explanation, HTTP status and nested failures.
 */
export default function describeError(error, seen = new Set()) {
  if (!(error instanceof Error)) return typeof error === "string" ? terminalText(error) : inspect(error, { depth: 0 });
  seen.add(error);
  const status = "response" in error ? /** @type {{status?: number}} */ (error.response)?.status : undefined;
  const nested = [error.cause, ...(error instanceof AggregateError ? error.errors : [])]
    .filter((entry) => entry !== undefined && !seen.has(entry))
    .map((entry) => `Caused by: ${describeError(entry, seen)}`);
  return [`${terminalText(explain(error))}${status ? ` (HTTP ${status})` : ""}`, ...nested].join("\n");
}
