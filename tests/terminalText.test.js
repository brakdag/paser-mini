import { test } from "node:test";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import PipelineUI from "../src/core/pipelineUI.js";
import TerminalUI from "../src/core/terminalUI.js";
import describeError from "../src/utils/describeError.js";
import terminalText from "../src/utils/terminalText.js";

/** Clipboard, window title, clear screen, cursor movement, an 8-bit sequence and loose control characters. */
const HOSTILE = "a\x1b]52;c;ZWNobyBoaQ==\x07b\x1b]0;title\x1b\\c\x1b[2Jd\x1b[1;1He\x9b2Jf\x07g\x08h\x1b";
const SHOWN = "a ]52;c;ZWNobyBoaQ== b ]0;title \\c [2Jd [1;1He 2Jf g h";

/**
 * @param {string} output - Everything written to a terminal or log.
 * @returns {string} The same output without the colours that the interface adds.
 */
// eslint-disable-next-line no-control-regex -- Terminal escape sequences are the subject under test.
const withoutStyles = (output) => output.replace(/\x1b\[[\d;]*m/g, "");

/** @param {string} output - Text that must hold no control characters other than newlines and tabs. */
function assertPrintable(output) {
  assert.doesNotMatch(withoutStyles(output), /(?![\n\t])\p{Cc}/u);
}

/**
 * @returns {{stream: Writable, chunks: string[]}} In-memory stream and the text written to it.
 */
function memoryStream() {
  const chunks = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(String(chunk));
      callback();
    },
  });
  return { stream, chunks };
}

test("terminal text disarms control sequences without hiding any visible character", () => {
  assert.equal(terminalText(HOSTILE).trimEnd(), SHOWN);
  assert.equal(terminalText("\tif (año) {\r\n\t\t漢字 🦊\n\t}"), "\tif (año) {\n\t\t漢字 🦊\n\t}");
  // A lone carriage return would let the end of a line cover its beginning.
  assert.equal(terminalText("rm -rf /\recho hello"), "rm -rf /\necho hello");
  assert.equal(terminalText("\x1b[1;31mred\x1b[0m"), "red");
  assert.equal(terminalText(0.7), "0.7");
});

test("command output can keep its colours, which end with the text, but no other sequence", () => {
  assert.equal(terminalText("\x1b[1;32mok", { keepStyles: true }), "\x1b[1;32mok\x1b[0m");
  assert.equal(terminalText("plain", { keepStyles: true }), "plain");
  const split = terminalText(`\x1b]52;c;\x1b[31mAAAA\x07${HOSTILE}`, { keepStyles: true });
  assertPrintable(split);
  assert.ok(split.includes("]52;c;\x1b[31mAAAA"));
});

/** @type {Array<[string, (ui: TerminalUI) => unknown]>} */
const outputs = [
  ["displayChatMessage", (ui) => ui.displayChatMessage(HOSTILE, HOSTILE)],
  ["displaySystemMessage", (ui) => ui.displaySystemMessage(HOSTILE)],
  ["displayMessage", (ui) => ui.displayMessage(HOSTILE)],
  ["displayRawMessage", (ui) => ui.displayRawMessage(HOSTILE)],
  ["displayThought", (ui) => ui.displayThought(HOSTILE)],
  ["displayInfo", (ui) => ui.displayInfo(HOSTILE)],
  ["displayError", (ui) => ui.displayError(HOSTILE)],
  ["displayInfoPanel", (ui) => ui.displayInfoPanel(HOSTILE, [[HOSTILE, HOSTILE]])],
  ["displayMenu", (ui) => ui.displayMenu(HOSTILE, [HOSTILE])],
  ["displayToolStatus", (ui) => ui.displayToolStatus(HOSTILE, true, HOSTILE)],
];

test("every display method of the terminal is covered by the filter test", () => {
  const methods = Object.getOwnPropertyNames(TerminalUI.prototype).filter((name) => name.startsWith("display"));
  assert.deepEqual(methods.sort(), outputs.map(([name]) => name).sort());
});

outputs.forEach(([name, display]) => {
  test(`${name} never sends control sequences to the terminal or the session log`, (t) => {
    const ui = new TerminalUI();
    t.after(() => ui.close());
    ui.setIdentities({ nickname: "user" }, { nickname: HOSTILE });
    let output = "";
    let log = "";
    t.mock.method(process.stdout, "write", (text) => {
      output += text;
      return true;
    });
    t.mock.method(ui, "writeToLog", (text) => {
      log += text;
    });
    display(ui);
    t.mock.restoreAll();
    assert.ok(withoutStyles(output).includes(SHOWN));
    assertPrintable(output);
    assertPrintable(log);
  });
});

[false, true].forEach((isTTY) => {
  test(`a pipeline filters its diagnostics and ${isTTY ? "a reply shown in a terminal" : "leaves a redirected reply intact"}`, async (t) => {
    const output = memoryStream();
    const diagnostic = memoryStream();
    const ui = new PipelineUI({
      output: Object.assign(output.stream, { isTTY }),
      diagnostic: diagnostic.stream,
    });
    t.after(() => ui.close());
    ui.displayThought(HOSTILE);
    ui.displayChatMessage(ui.model.nickname, HOSTILE);
    await ui.publish();
    assert.equal(diagnostic.chunks.join("").trimEnd(), SHOWN);
    assert.equal(output.chunks.join("").trimEnd(), isTTY ? SHOWN : HOSTILE);
  });
});

test("fatal error reports carry no control sequences from a provider message", () => {
  const cause = new Error(HOSTILE);
  assertPrintable(describeError(new AggregateError([new Error(HOSTILE, { cause })], HOSTILE)));
  assert.equal(describeError(HOSTILE).trimEnd(), SHOWN);
});
