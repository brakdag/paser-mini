import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { PassThrough } from "node:stream";
import { TerminalInput } from "../src/core/terminalInput.js";
import { screenOf, startChat, Terminal } from "./terminalHarness.js";
import stub from "./stub.js";

const MODULE = new URL("../src/core/terminalInput.js", import.meta.url).href;
const UI_MODULE = new URL("../src/core/terminalUI.js", import.meta.url).href;
const ENTER = "\r";
const UP_ARROW = "\x1b[A";
const BACKSPACE = "\x7f";
const END_OF_INPUT = "\x04";
const CTRL_C = "\x03";

/**
 * @param {string} text - Clipboard text, with the line breaks that the terminal sends.
 * @returns {string} Keys that a terminal sends when the application asked it to mark pasted text.
 */
const paste = (text) => `\x1b[200~${text}\x1b[201~`;

/**
 * Runs code with a TerminalInput called `input`, already started.
 * @param {object} t - Test context.
 * @param {string} code - Module code.
 * @param {object} [options] - Terminal options.
 * @returns {Terminal} Running program.
 */
function inputProgram(t, code, options) {
  const program = `import { TerminalInput } from ${JSON.stringify(MODULE)};
    const input = new TerminalInput();
    input.init();
    ${code}`;
  return new Terminal(t, ["--input-type=module", "-e", program], options);
}

/** Collects every submitted line with its complete text, until the input ends. */
const COLLECT = `
  const received = [];
  for (let line = await input.requestInput(); line !== null; line = await input.requestInput()) {
    received.push(input.expandPastes(line));
  }
  input.close();
  process.stdout.write("RECEIVED" + JSON.stringify(received) + "END");`;

/** @type {Array<[string, string, string]>} Each case submits one message. */
const messages = [
  ["several lines", paste("one\r  two\r\rthree\r"), "one\n  two\n\nthree"],
  ["every kind of line break", paste("a\r\nb\nc\u2028d"), "a\nb\nc\nd"],
  ["text around it", `look: ${paste("one\rtwo")} what is it?`, "look: one\ntwo what is it?"],
  ["two pastes", `${paste("a\rb")} and ${paste("c\rd")}`, "a\nb and c\nd"],
  ["one line, which can still be edited", `${paste("hello\r")}${BACKSPACE}!`, "hell!"],
  ["an erased closing bracket", `${paste("a\rb")}${BACKSPACE}`, "a\nb"],
  ["keys such as Ctrl+D, Ctrl+Z and Tab inside", paste("a\x04b\x1ac\td\re"), "a b c\td\ne"],
  ["control sequences", paste("a\x1b]0;title\x07b\rc"), "a ]0;title b\nc"],
  ["the previous message, from the history", UP_ARROW, "a ]0;title b\nc"],
  ["a mention that is not a paste", "[Pasted #99: 2 lines]", "[Pasted #99: 2 lines]"],
];

test("a pasted text is one message and waits for Enter", { timeout: 15000 }, async (t) => {
  const h = inputProgram(t, COLLECT);
  await h.until(/> /);
  h.process.write(messages.map(([, keys]) => keys + ENTER).join("") + END_OF_INPUT);
  const received = JSON.parse((await h.until(/RECEIVED(.*)END/s))[1]);
  assert.deepEqual(
    Object.fromEntries(messages.map(([label], index) => [label, received[index]])),
    Object.fromEntries(messages.map(([label, , expected]) => [label, expected])),
  );
  assert.equal(received.length, messages.length);
});

test("the terminal marks pastes only while the chat reads from it", { timeout: 15000 }, async (t) => {
  const h = inputProgram(
    t,
    `const mark = (name) => process.stdout.write(name + ";");
     mark("chat");
     input.clearScreen();
     mark("cleared");
     await input.withTerminal({ write() {}, resize() {} }, async () => mark("remote shell"));
     mark("back");
     input.close();
     mark("closed");`,
  );
  await h.exit;
  const events = h.output.match(/\x1b\[\?2004[hl]|\x1bc|[a-z ]+(?=;)/g); // eslint-disable-line no-control-regex
  const on = "\x1b[?2004h";
  const off = "\x1b[?2004l";
  assert.deepEqual(events, [on, "chat", "\x1bc", on, "cleared", off, "remote shell", on, "back", off, "closed"]);
});

test("the chat goes on after Ctrl+Z and fg", { timeout: 15000 }, async (t) => {
  const h = inputProgram(t, COLLECT);
  await h.until(/> /);
  h.process.write("before\x1a");
  // Nothing stops here because no shell controls this terminal: the signal of fg is enough. It is repeated
  // because the first one is lost if it arrives before readline listens to it.
  await h.until(/before.*\x1b\[\?2004l/s); // eslint-disable-line no-control-regex
  const signal = setInterval(() => h.process.kill("SIGCONT"), 50);
  t.after(() => clearInterval(signal));
  await h.until(/\x1b\[\?2004l.*\x1b\[\?2004h.*before/s); // eslint-disable-line no-control-regex
  clearInterval(signal);
  h.process.write(` and after${ENTER}${END_OF_INPUT}`);
  assert.equal((await h.until(/RECEIVED(.*)END/s))[1], '["before and after"]');
});

test("without a conversation, Ctrl+C exits at once, also if the end of a paste never arrives", async (t) => {
  const h = inputProgram(t, `process.on("SIGINT", () => process.exit(7)); await input.requestInput();`);
  await h.until(/> /);
  h.process.write("\x1b[200~unfinished\r");
  h.process.write(CTRL_C);
  assert.equal((await h.exit).exitCode, 7);
});

test("the prompt shows again what was being typed, without erasing the output", { timeout: 15000 }, async (t) => {
  const pending = "a pending message that takes three rows";
  const h = inputProgram(
    t,
    `process.stdin.on("keypress", async (text) => {
       if (text !== "#") return;
       input.clearCurrentLine();
       process.stdout.write("ANSWER\\n");
       process.stdout.write("GOT" + (await input.requestInput()) + "END");
       input.close();
     });
     process.stdout.write("ready");`,
    { cols: 20 },
  );
  await h.until(/ready/);
  // Erasing one character makes readline remember how many rows it drew.
  h.process.write(`${pending}!${BACKSPACE}#`);
  const [, shown] = await h.until(/ANSWER\r\n(.*#)/s);
  assert.equal(shown.includes("\x1b[1A") || shown.includes("\x1b[2A"), false, "the cursor must not go back up");
  assert.match(shown.replaceAll("\r\n", ""), /> a pending message that takes three rows#/);
  h.process.write(ENTER);
  assert.equal((await h.until(/GOT(.*)END/s))[1], `${pending}#`);
});

test("a line submitted while the agent works interrupts it and waits; a model change goes first", async (t) => {
  const { createInterface } = readline;
  t.mock.method(readline, "createInterface", () =>
    createInterface({ input: new PassThrough(), output: new PassThrough(), terminal: false }),
  );
  t.mock.method(process.stdout, "write", () => true);
  const input = new TerminalInput();
  t.after(() => input.close());
  input.init();
  const interruptions = [];
  const ran = [];
  input.commandHandler = stub({
    isNonBlocking(line) {
      return line === "/config";
    },
    async runNonBlocking(line) {
      ran.push(line);
    },
    interruptTurn(line) {
      interruptions.push(line);
      return line.startsWith("/models");
    },
  });
  ["one", "", "/config", " two ", "/models 1"].forEach((line) => input.rl.emit("line", line));
  assert.deepEqual(interruptions, ["one", "two", "/models 1"]);
  assert.deepEqual(input.inputQueue, ["/models 1", "one", "two"]);
  assert.deepEqual(ran, ["/config"]);
  // Without a turn, the chat runs the same command and then shows its prompt again.
  input.inputQueue.length = 0;
  const next = input.requestInput("");
  input.rl.emit("line", "/config");
  assert.equal(await next, "/config");
  assert.deepEqual(ran, ["/config"]);
});

test("a message sent during a response cancels it, and the model receives both", { timeout: 40000 }, async (t) => {
  // The first reply never ends: only a cancellation closes it.
  const h = await startChat(t, [null, "Final reply"], { args: ["--no-system-instruction"] });
  h.type("First question");
  await h.until(/Endless reply/);
  h.process.write(`${paste("/exit\rsecond question\r")}${ENTER}`);
  await h.cancelled;
  await h.until(/<assistant> Final reply/);
  // The pasted text is a message, although it starts with the name of a command.
  assert.deepEqual(h.requests, ["First question", "First question\n\n/exit\nsecond question"]);
  // Clearing the screen resets the terminal, so the marks have to be requested again.
  h.type("/clear");
  await h.until(/\x1bc\x1b\[\?2004h/); // eslint-disable-line no-control-regex
  h.type("/exit");
  assert.equal((await h.exit).exitCode, 0);
  assert.ok(h.output.lastIndexOf("\x1b[?2004l") > h.output.lastIndexOf("\x1b[?2004h"));
});

test("what is typed during a response has its own row, and leaves nothing behind", { timeout: 40000 }, async (t) => {
  const h = await startChat(t, [null, "Final reply"], { args: ["--no-system-instruction"] });
  h.type("First question");
  await h.until(/Endless reply/);
  h.process.write("second question");
  await h.until(/second question$/, () => h.screen);
  assert.match(h.screen, /<user> First question\nEndless reply\n> second question$/);
  h.process.write(ENTER);
  await h.until(/<assistant> Final reply/);
  assert.match(
    h.screen,
    /<user> First question\n[^\n]*Agent interrupted[^\n]*\n[^\n]*<user> second question\n[^\n]*<assistant> Final reply/,
  );
});

test("Ctrl+C stops the response, and the conversation goes on with what was typed", { timeout: 20000 }, async (t) => {
  const h = await startChat(t, [null, "Final reply"], { args: ["--no-system-instruction"] });
  h.type("First question");
  await h.until(/Endless reply/);
  h.process.write("second");
  await h.until(/> second$/, () => h.screen);
  h.process.write(CTRL_C);
  await h.cancelled;
  await h.until(/<user> First question\n[^\n]*Interrupted\.\n> second$/, () => h.screen);
  // This notice takes the place of the response, and disappears in turn.
  assert.match(h.output, /Stopping\. Press Ctrl\+C again to exit\./);
  h.type(" question");
  await h.until(/<assistant> Final reply/);
  assert.deepEqual(h.requests, ["First question", "First question\n\nsecond question"]);
});

test("Ctrl+C has to be repeated to exit, without another key in between", { timeout: 20000 }, async (t) => {
  const h = await startChat(t, [], { args: ["--no-system-instruction"] });
  // The question of a command is left without an answer.
  h.type("/connect");
  await h.until(/Provider: /);
  h.process.write(`1${CTRL_C}`);
  await h.until(/┘\n>$/, () => h.screen);
  h.process.write(`not sent${CTRL_C}`);
  await h.until(/┘\n[^\n]*Press Ctrl\+C again to exit\.\n> not sent$/, () => h.screen);
  // What follows a Ctrl+C in a pasted text is still a pasted text, and not a command.
  h.process.write(paste(`one${CTRL_C}\r! touch pasted\r`));
  await h.until(/([^\n]*Press Ctrl[^\n]*\n){2}> not sent\[Pasted #1: 2 lines\]$/, () => h.screen);
  h.process.write(CTRL_C);
  await h.until(/([^\n]*Press Ctrl[^\n]*\n){3}> not sent\[Pasted #1: 2 lines\]$/, () => h.screen);
  h.process.write(CTRL_C);
  assert.equal((await h.exit).exitCode, 130);
  assert.match(h.screen, /([^\n]*Press Ctrl[^\n]*\n){3}Paser Mini interrupted\n/);
  assert.doesNotMatch(h.screen, /not sent|Invalid provider/);
  assert.equal(existsSync(path.join(h.project, "pasted")), false);
  assert.deepEqual(h.requests, []);
});

test("the terminal says what it is waiting for, with what is typed below", { timeout: 20000 }, async (t) => {
  const reply = Promise.withResolvers();
  const h = await startChat(t, [() => reply.promise], { args: ["--no-system-instruction"] });
  h.type("Question");
  await h.until(/<user> Question\n[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Waiting for the model$/, () => h.screen);
  h.process.write("next");
  await h.until(/<user> Question\n[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Waiting for the model\n> next$/, () => h.screen);
  // What is shown meanwhile goes above.
  reply.resolve("First reply");
  await h.until(/<user> Question\n[^\n]*<assistant> First reply\n> next$/, () => h.screen);
  h.process.write(`\x15! echo one; sleep 300${ENTER}`);
  await h.until(/<user> ! echo one; sleep 300\n[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Running your command$/, () => h.screen);
  h.type("/usage");
  await h.until(/Token Usage[^]*┘\n[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Running your command$/, () => h.screen);
  h.type("/clear");
  await h.until(/^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Running your command$/, () => h.screen);
  h.process.write(CTRL_C);
  await h.until(/Interrupted\.\n>$/, () => h.screen);
  assert.doesNotMatch(h.screen, /Waiting|Running|Stopping/);
});

const MENU = ["", "┌──────┐", "│ M    │", "├──────┤", "│ 0. x │", "└──────┘"];
const PANEL = ["", "┌───────┐", "│ P     │", "├───────┤", "│ a   b │", "└───────┘"];

/** @type {Array<[string, string, string[]]>} Case, step, and what is on the screen after it. */
const typing = [
  ["typed while waiting, in two rows", 'type("hi, how is it going?")', ["> hi, how is it goin", "g?"]],
  ["the response arrives", 'say("One two ")', ["One two", "> hi, how is it goin", "g?"]],
  ["it goes on", 'say("One two three ")', ["One two three", "> hi, how is it goin", "g?"]],
  ["it ends", 'say("")', [""]],
  ["a key at the beginning", 'press("home"); type("O")', ["> Ohi, how is it goi", "ng?"]],
  ["another response", 'say("One two three 4 ")', ["One two three 4", "> Ohi, how is it goi", "ng?"]],
  ["a key in the middle", 'type("h")', ["One two three 4", "> Ohhi, how is it go", "ing?"]],
  ["the screen is full", 'say("One two three 4 \\nB\\nC\\nD\\nE ")', ["E", "> Ohhi, how is it go", "ing?"]],
  ["another output", 'ui.displayThought("note")', ["🗬  note", ""]],
  ["the response again", 'say("A\\nB\\nC\\nD ")', ["🗬  note", "A", "B", "C", "D", "> Ohhi, how is it go", "ing?"]],
  ["Enter", 'press("return")', ["🗬  note", "A", "B", "C", "D"]],
  ["a paste", 'paste("x\\ny")', ["🗬  note", "A", "B", "C", "D", "> [Pasted #1: 2 line", "s]"]],
  [
    "more rows than the ones left",
    'type(" and something else")',
    ["🗬  note", "", "> [Pasted #1: 2 line", "s] and something els", "e"],
  ],
  ["a line that does not fit in the screen", 'type("x".repeat(60)); say("A\\nB\\nC\\nD\\nE ")', ["🗬  note", "E"]],
  [
    "it fits again",
    'for (let i = 0; i < 60; i += 1) press("backspace")',
    ["🗬  note", "E", "> [Pasted #1: 2 line", "s] and something els", "e"],
  ],
  ["the end of the response", 'say("")', ["🗬  note", ""]],
  [
    "a change before the prompt",
    'press("home"); type("!")',
    ["🗬  note", "> ![Pasted #1: 2 lin", "es] and something el", "se"],
  ],
  [
    "the output of a command, and what follows",
    'press("end"); ui.displayMessage("one\\ntwo"); ui.displayThought("three")',
    ["🗬  note", "one", "two", "🗬  three", ""],
  ],
  [
    "a menu, and what follows",
    'press("home"); press("end"); ui.displayMenu("M", ["x"]); ui.displayThought("four")',
    ["🗬  note", "one", "two", "🗬  three", ...MENU, "🗬  four", ""],
  ],
  [
    "a panel, and what follows",
    'press("home"); press("end"); ui.displayInfoPanel("P", [["a", "b"]]); ui.displayThought("five")',
    ["🗬  note", "one", "two", "🗬  three", ...MENU, "🗬  four", ...PANEL, "🗬  five", ""],
  ],
  [
    "the typed text goes to a file",
    "process.stdout.isTTY = false; say('A ')",
    ["🗬  note", "one", "two", "🗬  three", ...MENU, "🗬  four", ...PANEL, "🗬  five", "A"],
  ],
  [
    "text that arrives after closing",
    "process.stdout.isTTY = true; ui.close(); say('late ')",
    ["🗬  note", "one", "two", "🗬  three", ...MENU, "🗬  four", ...PANEL, "🗬  five", "late"],
  ],
];

/**
 * Runs steps in a small terminal, and compares what is on the screen after each one.
 * @param {object} t - Test context.
 * @param {Array<[string, string, string[]]>} steps - Case, code and expected rows.
 */
async function checkScreens(t, steps) {
  const program = `import TerminalUI from ${JSON.stringify(UI_MODULE)};
    const ui = new TerminalUI();
    ui.initInput();
    // Time only passes when a step says it.
    let tick = () => {};
    globalThis.setInterval = (run) => {
      tick = run;
      return { unref: () => run };
    };
    globalThis.clearInterval = (run) => {
      if (run === tick) tick = () => {};
    };
    const say = (text) => ui.previewResponse(text);
    const key = (text, name, ctrl = false) => process.stdin.emit("keypress", text, { name, ctrl, sequence: text });
    const type = (text) => Array.from(text).forEach((char) => key(char, char));
    const press = (name) => key(undefined, name);
    const paste = (text) => { press("paste-start"); type(text); press("paste-end"); };
    process.stdout.write("before\\n");
    ${steps.map(([, step]) => `${step}; process.stdout.write("\\x1b]step\\x07");`).join("\n")}
    process.exit();`;
  const size = { cols: 20, rows: 6 };
  const h = new Terminal(t, ["--input-type=module", "-e", program], size);
  assert.equal((await h.exit).exitCode, 0, h.output);
  const outputs = h.output.split("\x1b]step\x07");
  steps.forEach(([name, , expected], index) => {
    const screen = screenOf(outputs.slice(0, index + 1).join(""), size.cols, size.rows);
    assert.deepEqual(screen, ["before", ...expected], name);
  });
}

test("a response and what is typed meanwhile never share a row", { timeout: 15000 }, (t) => checkScreens(t, typing));

test("what is happening is shown while there is no response", { timeout: 15000 }, async (t) => {
  await checkScreens(t, [
    ["something starts", 'ui.showActivity("Busy")', ["⠋ Busy"]],
    ["a key", 'type("hi")', ["⠋ Busy", "> hi"]],
    ["half a word of the response", 'say("On")', ["⠋ Busy", "> hi"]],
    ["the response", 'say("One two three four ")', ["One two three four", "> hi"]],
    ["the response is lost", 'say("")', ["⠋ Busy", "> hi"]],
    ["another output", 'ui.displayThought("note"); await null', ["🗬  note", "⠋ Busy", "> hi"]],
    ["Ctrl+Z", 'key("\\x1a", "z", true); process.stdout.write("$ fg\\n")', ["🗬  note", "$ fg", ""]],
    ["it goes on", 'process.emit("SIGCONT"); await null', ["🗬  note", "$ fg", "⠋ Busy", "> hi"]],
    [
      "a tool with a long argument of several lines",
      'ui.startToolMonitoring("run", "a\\n" + "b".repeat(60))',
      ["🗬  note", "$ fg", "⠋ Running run (a bb", "b".repeat(19), `${"b".repeat(17)})`, "> hi"],
    ],
    [
      "the tool ends",
      'ui.displayToolStatus = () => ui.displayThought("x"); ui.endToolMonitoring("run", true, "a"); await null',
      ["🗬  note", "$ fg", "🗬  x", ""],
    ],
    [
      "Ctrl+Z and fg with nothing typed",
      'press("backspace"); press("backspace"); ui.showActivity("Busy"); key("\\x1a", "z", true); process.emit("SIGCONT"); await null',
      ["🗬  note", "$ fg", "🗬  x", "⠋ Busy"],
    ],
    [
      "an output after closing",
      'ui.showActivity("Busy"); ui.close(); ui.displayThought("y"); await null',
      ["🗬  note", "$ fg", "🗬  x", "🗬  y", ""],
    ],
  ]);
});

test("the spinner moves without touching anything else", { timeout: 15000 }, async (t) => {
  await checkScreens(t, [
    ["something starts", 'ui.showActivity("Busy")', ["⠋ Busy"]],
    ["it moves", "tick()", ["⠙ Busy"]],
    ["Enter with nothing typed", 'press("return"); press("return"); tick()', ["⠹ Busy"]],
    ["a key", 'type("hi"); tick(); type(",")', ["⠸ Busy", "> hi,"]],
    ["a second row", 'type(" how is it going?"); tick()', ["⠼ Busy", "> hi, how is it goin", "g?"]],
    ["the cursor in the first row", 'press("home"); tick(); type("O")', ["⠴ Busy", "> Ohi, how is it goi", "ng?"]],
    [
      "outputs that move the screen",
      'for (const text of ["one", "two", "three", "four"]) ui.displayMessage(text); await null; tick()',
      ["one", "two", "three", "four", "⠦ Busy", "> Ohi, how is it goi", "ng?"],
    ],
    ["the line is sent", 'press("return"); tick()', ["one", "two", "three", "four", "⠧ Busy"]],
    [
      "a notice of two rows",
      'ui.showActivity("b".repeat(30)); type("hi"); tick()',
      ["one", "two", "three", "four", `⠇ ${"b".repeat(17)}`, "b".repeat(13), "> hi"],
    ],
    [
      "another width",
      "process.stderr.columns = 19; tick()",
      ["one", "two", "three", "four", `⠏ ${"b".repeat(16)}`, "b".repeat(14), "> hi"],
    ],
    ["the response", 'tick(); say("One two "); tick()', ["one", "two", "three", "four", "One two", "> hi"]],
    ["the end", 'say(""); ui.showActivity(""); tick()', ["one", "two", "three", "four", ""]],
    [
      "Ctrl+Z",
      'ui.showActivity("Busy"); key("\\x1a", "z", true); process.stdout.write("$ fg\\n"); tick()',
      ["one", "two", "three", "four", "$ fg", ""],
    ],
  ]);
});

test("a response starts again below what the shell wrote after Ctrl+Z", { timeout: 15000 }, async (t) => {
  await checkScreens(t, [
    ["the response arrives", 'say("One\\nTwo "); type("hi")', ["One", "Two", "> hi"]],
    // Nothing stops here because no shell controls this terminal, so the step also does the part of the shell.
    ["Ctrl+Z", 'key("\\x1a", "z", true); process.stdout.write("\\nshell$ fg\\n")', ["One", "Two", "shell$ fg", ""]],
    ["it goes on", 'process.emit("SIGCONT")', ["One", "Two", "shell$ fg", "> hi"]],
    ["more text", 'say("One\\nTwo three ")', ["One", "Two", "shell$ fg", "One", "Two three", "> hi"]],
    ["the end", 'say("")', ["One", "Two", "shell$ fg", ""]],
  ]);
});
