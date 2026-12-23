import { describe, it } from "node:test";
import assert from "node:assert";
import InspectTools from "../src/tools/inspectTools.js";

describe("inspectTools", () => {
  it("should throw if no session is active and no path provided", async () => {
    const inspectTools = new InspectTools();
    await assert.rejects(
      async () => inspectTools.inspect(),
      /Either 'path' to start or 'command' to interact must be provided/,
    );
  });
});

it("close resolves pending prompt polling and handles asynchronous spawn failure", async () => {
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    stdin: new PassThrough(),
    kill() {
      return true;
    },
  });
  const inspector = new InspectTools({
    spawnProcess() {
      return child;
    },
  });
  const pending = inspector.inspect("src/main.js");
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  child.emit("error", new Error("spawn fixture"));
  assert.match(await pending, /Process exited during startup.*spawn fixture/s);
  await inspector.close();
  await inspector.close();
});

it("close during debugger stabilization prevents a later command write", async (t) => {
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    stdin: new PassThrough(),
    kill() {
      return true;
    },
  });
  const commands = [];
  child.stdin.on("data", (data) => commands.push(data.toString()));
  const inspector = new InspectTools({
    spawnProcess() {
      return child;
    },
  });
  const pending = inspector.inspect("src/main.js", "cont");
  child.stdout.emit("data", Buffer.from("debug> "));
  t.mock.timers.tick(50);
  await Promise.resolve();
  await inspector.close();
  t.mock.timers.tick(200);
  assert.match(await pending, /Process terminated/);
  assert.deepEqual(commands, []);
});

/**
 * Creates a fake inspector child whose stdin writes are recorded.
 * @returns {Promise<{child: object, commands: string[]}>} Fake child and written commands.
 */
async function fakeInspector() {
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    stdin: new PassThrough(),
    killed: false,
    kill() {
      return true;
    },
  });
  const commands = [];
  child.stdin.on("data", (data) => commands.push(data.toString()));
  return { child, commands };
}

/**
 * Yields to the event loop so pending stream events are delivered.
 * @returns {Promise<void>} Completion after one macrotask.
 */
function tick() {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

it("starts a session and reports readiness when no command is given", async () => {
  const { child } = await fakeInspector();
  const inspector = new InspectTools({
    spawnProcess() {
      return child;
    },
  });
  const started = inspector.inspect("src/main.js");
  await tick();
  child.stdout.emit("data", Buffer.from("Debugger listening\ndebug> "));
  assert.equal(await started, "Inspect session started.");
  await inspector.close();
});

it("routes commands to an active session, ignoring the path, and ends it on exit", async () => {
  const { child, commands } = await fakeInspector();
  const inspector = new InspectTools({
    spawnProcess() {
      return child;
    },
  });
  const started = inspector.inspect("src/main.js");
  await tick();
  child.stdout.emit("data", Buffer.from("debug> "));
  await started;
  const reply = inspector.inspect("ignored.js", "print 1");
  await tick();
  child.stdout.emit("data", Buffer.from("1\ndebug> "));
  assert.equal(await reply, "1");
  assert.deepEqual(commands, ["print 1\n"]);
  assert.equal(await inspector.inspect(undefined, "exit"), "Node inspect session terminated.");
  await assert.rejects(inspector.inspect(undefined, "again"), /No active node inspect session/);
});

it("rejects commands when no session exists or the inspector process was killed", async () => {
  const { child } = await fakeInspector();
  const inspector = new InspectTools({
    spawnProcess() {
      return child;
    },
  });
  await assert.rejects(inspector.inspect(undefined, "x"), /No active node inspect session/);
  const started = inspector.inspect("src/main.js");
  await tick();
  child.stdout.emit("data", Buffer.from("debug> "));
  await started;
  child.killed = true;
  await assert.rejects(inspector.inspect(undefined, "next"), /Inspect process has terminated/);
  await inspector.close();
});

it("waits for the debugger to stabilise before a startup command and marks a command that ends the process", async () => {
  const { child, commands } = await fakeInspector();
  child.stdin.removeAllListeners("data");
  child.stdin.on("data", (data) => {
    commands.push(data.toString());
    setImmediate(() => {
      child.stdout.emit("data", Buffer.from("result\n"));
      child.emit("close");
    });
  });
  const inspector = new InspectTools({
    spawnProcess() {
      return child;
    },
  });
  const started = Date.now();
  const pending = inspector.inspect("src/main.js", "cont");
  await tick();
  child.stdout.emit("data", Buffer.from("debug> "));
  assert.equal(await pending, "result\n\n[Process terminated]");
  assert.ok(Date.now() - started >= 190, "startup command waits about 200 ms before writing");
  assert.deepEqual(commands, ["cont\n"]);
  await inspector.close();
});
