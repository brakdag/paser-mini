import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { runCancellable } from "../src/shared/cancellation.js";
import runCommand from "../src/utils/runCommand.js";
import { Terminal } from "./terminalHarness.js";

const MODULE = new URL("../src/utils/runCommand.js", import.meta.url).href;

/**
 * @param {string} command - Shell command.
 * @param {object} [options] - Command options.
 * @returns {ReturnType<typeof runCommand>} Its output.
 */
const shell = (command, options) => runCommand(command, [], { shell: true, ...options });

/**
 * @param {string|number} pid - Process identifier.
 * @returns {boolean} Whether it is alive. Nobody may have collected yet one that has ended.
 */
function isRunning(pid) {
  try {
    return !/^\d+ \(.*\) Z/s.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch {
    return false;
  }
}

test("a command returns both outputs, and its input is empty", async () => {
  assert.deepEqual(await shell("cat; printf out; printf err >&2"), { stdout: "out", stderr: "err" });
  const env = { GREETING: "hello", PATH: process.env.PATH };
  assert.equal((await shell('printf "$GREETING $PWD"', { env, cwd: "/" })).stdout, "hello /");
});

test("a failure keeps the output and says how the command ended", async () => {
  await assert.rejects(shell("printf partial; printf reason >&2; exit 7"), {
    message: "Exit code 7\nreason",
    code: 7,
    signal: null,
    stdout: "partial",
    stderr: "reason",
  });
  await assert.rejects(shell("kill -KILL $$"), { message: "Ended by SIGKILL", code: null, signal: "SIGKILL" });
  await assert.rejects(runCommand("no-such-program", []), { message: /ENOENT/, code: "ENOENT", stdout: "" });
});

test("too much output stops the command and keeps the beginning", async () => {
  const { stdout, message } = await shell("echo $$; exec yes", { maxBuffer: 1000 }).catch((error) => error);
  assert.match(message, /^Stopped because stdout exceeded 1000 characters/);
  assert.equal(stdout.length, 1000);
  assert.equal(isRunning(parseInt(stdout, 10)), false);
});

/** Milliseconds for the processes of a command to start and print something, also in a busy computer. */
const TIME_TO_START = 2000;

/** Each command prints the identifiers of the processes that have to end with it. */
const families = {
  "child in the background": "sleep 300 & echo $!; sleep 300",
  "orphan that gave up its output": "(sleep 300 >/dev/null 2>&1 & echo $!); sleep 300",
  "process with a clean environment": "env -i sh -c 'echo $$; exec sleep 300'; echo next",
  "process in its own session": "setsid sh -c 'echo $$; exec sleep 300' & sleep 300",
  "processes that ignore SIGTERM": "trap '' TERM; (sleep 300 >/dev/null 2>&1 & echo $!); echo $$; sleep 300",
};

test("when its time runs out, a command ends with every process that it started", { timeout: 15000 }, async () => {
  const outcomes = await Promise.all(
    Object.entries(families).map(async ([label, command]) => {
      const { message, killed, stdout } = await shell(command, { timeout: TIME_TO_START }).catch((error) => error);
      const pids = stdout.trim().split("\n");
      return [label, { message, killed, numbers: pids.every(Number), running: pids.filter(isRunning) }];
    }),
  );
  const expected = { message: "Stopped after 2 s", killed: true, numbers: true, running: [] };
  assert.deepEqual(
    Object.fromEntries(outcomes),
    Object.fromEntries(Object.keys(families).map((label) => [label, expected])),
  );
});

test("a stopped shell does not go on with the rest of the line", async () => {
  // With many processes to stop, the shell would have time to continue if it were not the first one.
  const command = "for i in $(seq 100); do sleep 300 & done; echo ready; sleep 300; echo next";
  const { stdout } = await shell(command, { timeout: TIME_TO_START }).catch((error) => error);
  assert.equal(stdout, "ready\n");
});

test("a command that ended well leaves the services that it started", async (t) => {
  const { stdout } = await shell("sleep 300 >/dev/null 2>&1 & echo $!");
  t.after(() => process.kill(Number(stdout), "SIGKILL"));
  assert.equal(isRunning(stdout.trim()), true);
});

test("an interruption stops the command and keeps what it had printed", async () => {
  const controller = new AbortController();
  const running = runCancellable(() => shell("echo $$; sleep 300; echo next"), controller.signal);
  setTimeout(() => controller.abort(), TIME_TO_START);
  const { message, stdout, killed } = await running.catch((error) => error);
  assert.equal(message, "Interrupted by the user");
  assert.equal(killed, undefined);
  assert.match(stdout, /^\d+\n$/);
  assert.equal(isRunning(stdout.trim()), false);
});

test("a command can still ask for something in the terminal, as sudo does", { timeout: 15000 }, async (t) => {
  const program = `import runCommand from ${JSON.stringify(MODULE)};
    const script = "printf 'Password: ' > /dev/tty; read answer < /dev/tty; echo $answer";
    const { stdout } = await runCommand("sh", ["-c", script]);
    process.stdout.write("RECEIVED " + stdout);`;
  const h = new Terminal(t, ["--input-type=module", "-e", program]);
  await h.until(/Password: /);
  h.type("secret");
  await h.until(/RECEIVED secret/);
});
