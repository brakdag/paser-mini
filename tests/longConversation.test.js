import { test } from "node:test";
import assert from "node:assert/strict";
import { startChat } from "./terminalHarness.js";

test("a conversation that does not fit goes on by itself, and all of it is saved", { timeout: 30000 }, async (t) => {
  const limit = 6000;
  const answers = ['Let me see. Əread("big.txt")', "It is a list.", "It is still a list."];
  /**
   * Accepts a request by its size, like a server of the user.
   * @param {string} _last - Last message.
   * @param {object[]} messages - All of them.
   * @returns {string|object} Answer or rejection.
   */
  const answer = (_last, messages) => {
    const tokens = Math.ceil(JSON.stringify(messages).length / 3);
    if (tokens <= limit) return answers.shift();
    const message = `request (${tokens} tokens) exceeds the available context size (${limit} tokens), try increasing it`;
    return { status: 400, body: { error: { code: 400, message, type: "exceed_context_size_error" } } };
  };
  const lines = Array.from({ length: 800 }, (_, index) => `line ${index} of the file`);
  const h = await startChat(t, Array(8).fill(answer), { files: { "big.txt": lines.join("\n") } });
  h.type("What is in big.txt?");
  await h.until(/It is a list\./);
  // The request, the result of the tool, which is rejected, and a shorter version.
  assert.equal(h.requests.length, 3);
  assert.match(h.requests[1], /line 400 of the file/);
  assert.match(h.requests[2], /line 0 of the file.*\[Context truncated\].*line 799 of the file/s);
  assert.match(
    h.output,
    /The whole conversation does not fit in fixture, which receives it with some long texts shortened\. Nothing is erased\./,
  );
  assert.doesNotMatch(h.output, /exceeds the available context size/);
  h.type("/config");
  await h.until(/~\d+ tokens \(what the model accepts\)/);
  h.type("/exit");
  await h.exit;

  const next = h.reopen("--continue", "Are", "you", "sure?");
  await next.until(/It is still a list\./);
  assert.match(JSON.stringify(h.conversations[3]), /line 400 of the file/);
});
