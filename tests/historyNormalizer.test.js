import { test } from "node:test";
import assert from "node:assert/strict";
import { neutralConversation, normalizeRole, normalizeContent } from "../src/infrastructure/historyNormalizer.js";

test("history roles map identities and preserve API roles", () => {
  assert.equal(normalizeRole("Ana", "Ana", "Bot"), "user");
  assert.equal(normalizeRole("Bot", "Ana", "Bot"), "assistant");
  assert.equal(normalizeRole("model", "Ana", "Bot"), "assistant");
  assert.equal(normalizeRole("server", "Ana", "Bot"), "user");
  assert.equal(normalizeRole("system", "Ana", "Bot"), "system");
});

test("a nickname that is also a role does not change who wrote a message", () => {
  const roles = ["user", "assistant", "model", "server", "system"];
  const expected = ["user", "assistant", "assistant", "user", "system"];
  [
    ["assistant", "Bot"],
    ["system", "Bot"],
    ["Ana", "user"],
    ["assistant", "user"],
  ].forEach(([user, agent]) =>
    assert.deepEqual(
      roles.map((role) => normalizeRole(role, user, agent)),
      expected,
      `${user} and ${agent}`,
    ),
  );
});

test("thought filtering removes assistant thoughts while preserving user source", () => {
  const source = "<thought>private reasoning</thought> Answer <THOUGHT>second</THOUGHT>";
  assert.equal(normalizeContent(source, "assistant"), "Answer");
  assert.equal(normalizeContent(source, "user"), source);
  assert.equal(normalizeContent("ordinary text", "assistant"), "ordinary text");
});

test("image normalization preserves MIME type, base64 data and resolution", () => {
  assert.deepEqual(normalizeContent({ mime_type: "image/png", data: "YWJj", resolution: "640x480" }, "user"), [
    { type: "text", text: "Image resolution: 640x480" },
    { type: "image_url", image_url: { url: "data:image/png;base64,YWJj" } },
  ]);
});

test("the conversation of any provider has one shape, without the prompt and independent of the original", () => {
  const blocks = [{ type: "image", mimeType: "image/png", data: "YWJj" }];
  const turn = { timestamp: "10:01", contextTurn: "first" };
  const inGemini = [
    { role: "user", parts: [{ text: "Hola" }], ...turn },
    { role: "model", parts: [{ text: "Chau" }], ...turn },
    {
      role: "user",
      parts: [{ inline_data: { mime_type: "image/png", data: "YWJj" } }],
      sourceContent: blocks,
      ...turn,
    },
  ];
  const inOthers = [
    { role: "system", content: "Prompt" },
    { role: "developer", content: "More prompt" },
    { role: "user", content: "Hola", ...turn },
    { role: "assistant", content: "Chau", ...turn },
    { role: "user", content: blocks, ...turn },
  ];
  const expected = inOthers.slice(2);
  assert.deepEqual(neutralConversation(inGemini), expected);
  assert.deepEqual(neutralConversation(inOthers), expected);
  const [, , { content }] = neutralConversation(inOthers);
  Object(content)[0].data = "changed";
  assert.equal(blocks[0].data, "YWJj");
});
