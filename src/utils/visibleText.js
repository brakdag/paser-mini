/**
 * Writes as escapes the characters that cannot be seen and the ones that change the direction of a text. The user
 * decides by reading it, so nothing can be hidden in it.
 * @param {string} text - Untrusted text.
 * @returns {string} The same text, where only line breaks and tabs are invisible.
 */
export default function visibleText(text) {
  return text.replace(/(?![\n\t])\p{C}/gu, (char) => `\\u{${Number(char.codePointAt(0)).toString(16)}}`);
}
