/** Colour and style sequences, the only ones that cannot move the cursor or act outside the text. */
// eslint-disable-next-line no-control-regex -- Escape sequences are the subject of this filter.
const STYLES = /(\x1b\[[\d;:]*m)/;
const RESET = "\x1b[0m";

/**
 * Disarms control characters other than newlines and tabs. The rest of each sequence stays
 * visible: removing it could hide part of the text from the user.
 * @param {string} text - Untrusted text.
 * @returns {string} Printable text.
 */
const disarm = (text) => text.replace(/\r\n?/g, "\n").replace(/(?![\n\t])\p{Cc}/gu, " ");

/**
 * Prepares text from a model, a tool or a file to be shown in a terminal, where control
 * sequences could write to the clipboard, change the title or erase other output.
 * Apply it before adding the interface's own colours.
 * @param {unknown} text - Untrusted text.
 * @param {object} [options] - Filter options.
 * @param {boolean} [options.keepStyles] - Whether colours stay, as in the output of a command.
 * @returns {string} Text that is safe to print.
 */
export default function terminalText(text, { keepStyles = false } = {}) {
  const parts = String(text).split(STYLES);
  const styles = keepStyles && parts.length > 1;
  // Odd positions hold the style sequences captured by the separator.
  const clean = parts.map((part, index) => {
    if (index % 2 === 0) return disarm(part);
    return styles ? part : "";
  });
  return clean.join("") + (styles ? RESET : "");
}
