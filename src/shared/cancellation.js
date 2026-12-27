import { AsyncLocalStorage } from "node:async_hooks";

/** Time to stop after a cancellation. A command uses most of it between its two signals. */
const STOP_TIMEOUT_MS = 3000;

/** @type {AsyncLocalStorage<AbortSignal>} */
const signals = new AsyncLocalStorage();

/**
 * Finds the cancellation of the turn, or of the session, that is running the caller. It does not have to
 * travel through the arguments of every tool.
 * @returns {AbortSignal|undefined} Signal, if somebody can cancel the caller.
 */
export function currentSignal() {
  return signals.getStore();
}

/**
 * Runs an operation that somebody can cancel. The operation finds the signal with currentSignal() and
 * should stop and return, or throw, as usual. If it does not do it in time, the caller goes on without it.
 * @template T
 * @param {() => T|Promise<T>} operation - Operation to run.
 * @param {AbortSignal} [signal] - Cancellation; without one, the operation keeps that of the caller.
 * @param {number} [stopTimeoutMs] - Time to stop after the cancellation; Infinity waits for as long as it takes.
 * @returns {Promise<T>} Result of the operation.
 * @throws {unknown} The error of the operation, or a TimeoutError if it did not stop in time.
 */
export async function runCancellable(operation, signal, stopTimeoutMs = STOP_TIMEOUT_MS) {
  if (!signal) return operation();
  signal.throwIfAborted();
  const late = Promise.withResolvers();
  let timer;
  /** Starts counting the time to stop. */
  const onAbort = () => {
    if (stopTimeoutMs === Infinity) return;
    timer = setTimeout(() => late.reject(new DOMException("It did not stop in time", "TimeoutError")), stopTimeoutMs);
  };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([signals.run(signal, async () => operation()), late.promise]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}
