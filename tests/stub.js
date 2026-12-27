/**
 * Any part of an object, also of the objects inside it.
 * @template T
 * @typedef {T extends (...args: never[]) => unknown ? T : T extends object ? {[K in keyof T]?: Part<T[K]>} : T} Part
 */

/**
 * Gives an incomplete object the type that the code expects where it is used. The type control still checks the
 * members that it has, so a test notices when a contract changes.
 * @template T
 * @param {Part<NoInfer<T>>} part - Members that the test needs.
 * @returns {T} The same object.
 */
export default function stub(part) {
  return /** @type {T} */ (part);
}
