import { isUtf8 } from "node:buffer";
import fs from "node:fs/promises";

/**
 * Reads a file that will be written back as UTF-8. Decoding another encoding loses its accented
 * letters, so writing the result would damage the whole file, not only the edited part.
 * @param {string} safePath - Validated path.
 * @returns {Promise<string>} Complete text.
 * @throws {Error} If the file is not UTF-8.
 */
export async function readEditableText(safePath) {
  const bytes = await fs.readFile(safePath);
  if (!isUtf8(bytes)) {
    throw new Error("File is not UTF-8 and was not changed. Convert it first, for example with iconv.");
  }
  return bytes.toString("utf8");
}

/**
 * Decodes a file to show it. Text in another encoding stays legible and carries a warning.
 * @param {Buffer} bytes - File contents.
 * @returns {{text: string, warning: string}} Text, and a line to show before it when it is not UTF-8.
 * @throws {Error} If the file is binary.
 */
export function decodeForReading(bytes) {
  if (isUtf8(bytes)) return { text: bytes.toString("utf8"), warning: "" };
  if (bytes.includes(0)) throw new Error("Binary file: use bin or img instead.");
  const text = new TextDecoder("windows-1252").decode(bytes);
  return { text, warning: "[warning] Not UTF-8: shown as Windows-1252. replace, sed and update will not edit it.\n" };
}
