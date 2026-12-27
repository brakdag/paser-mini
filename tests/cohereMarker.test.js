import { test } from "node:test";
import assert from "node:assert/strict";
import CohereAdapter from "../src/infrastructure/cohere/adapter.js";
import SmartToolParser from "../src/core/smartParser.js";
import { generateSystemInstruction } from "../src/infrastructure/registry.js";
import stub from "./stub.js";

test("Cohere uses a wire marker and returns executable tool calls", async () => {
  const adapter = new CohereAdapter({
    ui: stub({}),
    configManager: {
      get(key, fallback) {
        return key === "rpm_limit" ? 60000000 : fallback;
      },
    },
  });
  adapter.startChat("fixture", generateSystemInstruction(["read"]));
  const payloads = [];
  /**
   * Captures the request and returns a call in wire format.
   * @param {string} _url - Request route.
   * @param {object} payload - Request payload.
   * @returns {Promise<object>} Offline reply.
   */
  adapter.client.post = async (_url, payload) => {
    payloads.push(structuredClone(payload));
    return { data: { message: { content: [{ text: '@@call:read("a.txt")' }] } } };
  };
  const reply = await adapter.sendMessage("Example: Əread(1)");
  const [call] = new SmartToolParser().extractToolCalls(reply);
  assert.equal(call.error, null);
  assert.deepEqual(call.data, { name: "read", args: { path: "a.txt" } });
  await adapter.sendMessage("result");
  assert.doesNotMatch(JSON.stringify(payloads), /Ə/);
  assert.match(payloads[0].messages[0].content, /use the marker @@call: before its name/);
  assert.equal(payloads[1].messages[2].content, '@@call:read("a.txt")');
});
