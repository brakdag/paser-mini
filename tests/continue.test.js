import { test } from "node:test";
import assert from "node:assert/strict";
import { startChat } from "./terminalHarness.js";

test("--continue recovers the conversation of a process that was killed", { timeout: 30000 }, async (t) => {
  const h = await startChat(t, ["Hi.", 'Working. Əexecute("sleep 5")', "Back again."], {
    config: { execute_enabled: true },
  });
  h.type("hello");
  await h.until(/Hi\./);
  h.type("do something long");
  await h.until(/Running execute/);
  h.process.kill("SIGKILL");
  await h.exit;

  const next = h.reopen("--continue", "go", "on");
  await next.until(/Back again\.[^]*> $/);
  assert.match(next.output, /Going on with the conversation of .* COMPATIBLE will receive all of it, ~\d+ tokens\./);
  assert.match(next.screen, /<user> do something long\n.*<assistant> Working\./);
  assert.match(h.requests[2], /before you received the results of execute: .*\]\n\ngo on$/);
  next.type("/exit");
  assert.equal((await next.exit).exitCode, 0);
  assert.match(next.output, /To go on with this conversation: paser-mini --continue/);
});

test(
  "--continue explains that there is nothing to go on with, and a session without messages says nothing",
  { timeout: 30000 },
  async (t) => {
    const h = await startChat(t, []);
    h.type("/exit");
    assert.equal((await h.exit).exitCode, 0);
    assert.doesNotMatch(h.output, /--continue/);
    const next = h.reopen("--continue");
    assert.equal((await next.exit).exitCode, 1);
    assert.match(
      next.output.replace(/\r\n/g, ""),
      /^Paser Mini error: There is no conversation to go on with in .*project$/,
    );
  },
);
