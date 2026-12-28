import { test } from "node:test";
import assert from "node:assert/strict";
import { contextSettings, estimateContextTokens } from "../src/infrastructure/contextBudget.js";
import planContext from "../src/infrastructure/contextPlan.js";

const OUTPUT = 100;
const CHARS_PER_TOKEN = 4;

/**
 * @param {string} contextTurn - Turn.
 * @param {Array<[string, string]>} messages - Role and text of each message.
 * @returns {object[]} Messages of that turn.
 */
const turn = (contextTurn, messages) => messages.map(([role, content]) => ({ role, content, contextTurn }));

/**
 * @param {string} name - Word that identifies the text.
 * @param {number} [length] - Characters.
 * @returns {string} Long text that starts and ends with its name.
 */
const long = (name, length = 4000) => `<${name}>${".".repeat(length)}</${name}>`;

/**
 * @param {object[]} messages - Conversation.
 * @param {number} limit - Tokens.
 * @returns {object[]} What the model receives.
 */
const plan = (messages, limit) =>
  planContext(messages, contextSettings(limit, OUTPUT, CHARS_PER_TOKEN), "Rules").messages;

/**
 * @param {object[]} messages - Messages of a request.
 * @returns {number} Tokens that it takes, with everything that it reserves.
 */
const cost = (messages) => estimateContextTokens(messages, "Rules", CHARS_PER_TOKEN) + OUTPUT + 500;

const conversation = [
  ...turn("first", [
    ["user", "Request 1"],
    ["assistant", "Call 1"],
    ["user", long("old result 1")],
    ["assistant", "Answer 1"],
  ]),
  ...turn("second", [
    ["user", "Request 2"],
    ["assistant", "Call 2"],
    ["user", long("old result 2")],
    ["assistant", "Answer 2"],
  ]),
  ...turn("now", [
    ["user", long("request")],
    ["assistant", long("call")],
    ["user", long("result 1")],
    ["assistant", "Another call"],
    ["user", long("result 2")],
    ["assistant", "Last call"],
    ["user", long("last result")],
  ]),
];

test("what does not fit is lost in order: older tools, older turns, tools, steps, and at last what was said", () => {
  // From the first thing that is lost to the last one.
  const order = [
    long("old result 1"),
    long("old result 2"),
    "Request 1",
    "Request 2",
    long("result 1"),
    long("result 2"),
    long("call"),
    long("last result"),
    long("request"),
  ];
  const seen = new Set();
  for (let limit = cost(conversation); limit > 600; limit -= 50) {
    const sent = plan(conversation, limit);
    const texts = sent.map(({ content }) => content);
    // With less than this, not even the shortest version fits.
    assert.ok(limit < 1000 || cost(sent) <= limit, `${cost(sent)} of ${limit}`);
    const complete = order.map((text) => texts.some((content) => content.includes(text)));
    const kept = complete.indexOf(true);
    const firstKept = kept < 0 ? order.length : kept;
    assert.ok(complete.slice(firstKept).every(Boolean), `${limit}: ${complete}`);
    seen.add(firstKept);
    // The model always knows its last step, and that there were others.
    assert.ok(texts.includes("Last call"));
    const isMissing = !texts.some((content) => content.startsWith("<call>"));
    assert.equal(/You have already worked on this\./.test(texts.join()), isMissing);
    const hasStart = texts.some((content) => content.endsWith("Request 1"));
    assert.equal(/The oldest part of this conversation/.test(texts.join()), !hasStart);
  }
  // Some of them are lost together, to make room for the next requests.
  assert.ok(seen.has(0) && seen.has(2) && seen.has(order.length), `${[...seen]}`);
});

test("the conversation of Gemini loses the same as the others", () => {
  const ofGemini = conversation.map(({ role, content, contextTurn }) => ({
    role: role === "assistant" ? "model" : role,
    parts: [{ text: content }],
    contextTurn,
  }));
  [1500, 3000, 6000].forEach((limit) => {
    const texts = plan(conversation, limit).map(({ content }) => content);
    const textsOfGemini = plan(ofGemini, limit).map(({ parts }) => parts.map(({ text }) => text).join("\n\n"));
    // Its messages have some more characters around the text.
    assert.deepEqual(
      textsOfGemini.map((text) => text.slice(0, 30)),
      texts.map((text) => text.slice(0, 30)),
    );
  });
});

test("the last result and what was said are not shortened more than necessary", () => {
  [1500, 2500].forEach((limit) => {
    const messages = turn("now", [
      ["user", "Request"],
      ["assistant", "Call"],
      ["user", long("result", 20_000)],
    ]);
    const total = cost(plan(messages, limit));
    assert.ok(total <= limit && total > limit - 5, `${total} of ${limit}`);
  });
});

test("the start of a request does not change every time, so the provider can read it from its cache", () => {
  /** @type {object[]} */
  const messages = turn("old", [
    ["user", "Old request"],
    ["assistant", "Old answer"],
  ]);
  messages.push(...turn("now", [["user", "Request"]]));
  const requests = Array.from({ length: 60 }, (_, index) => {
    messages.push(...turn("now", [["assistant", `Call ${index}`], ["user", long(`result ${index}`, 400)]])); // prettier-ignore
    return plan(messages, 4000).map((message) => JSON.stringify(message));
  });
  requests.forEach((request, index) => {
    const total = cost(request.map((message) => JSON.parse(message)));
    assert.ok(total <= 4000, `${index}: ${total}`);
  });
  const reused = requests.slice(1).filter((request, index) => {
    const previous = requests[index];
    return previous.every((message, position) => message === request[position]);
  });
  assert.ok(reused.length > 45, `${reused.length} of 59`);
});

test("a very long last result does not push out what the model has done", () => {
  /** @type {Array<[string, string]>} */
  const texts = [["user", "Request"]];
  for (let index = 0; index < 10; index += 1) texts.push(["assistant", `Call ${index}`], ["user", `Result ${index}`]);
  const messages = turn("now", [...texts, ["assistant", "Last call"], ["user", long("last", 40_000)]]);
  const sent = plan(messages, 3000);
  assert.equal(sent.length, messages.length);
  assert.deepEqual(sent.slice(0, -1), messages.slice(0, -1));
  assert.match(sent.at(-1).content, /^<last>\.+\n\[Context truncated\]\n\.+<\/last>$/);
});

/** @type {Array<[string, object, (message: object) => string]>} */
const shapes = [
  ["a text", { content: "Go on" }, ({ content }) => content],
  [
    "blocks",
    { content: [{ type: "text", text: "Go on" }] },
    ({ content }) => content.map(({ text }) => text).join("\n\n"),
  ],
  ["blocks of Gemini", { parts: [{ text: "Go on" }] }, ({ parts }) => parts.map(({ text }) => text).join("\n\n")],
];
shapes.forEach(([name, message, textOf]) => {
  test(`the model learns that the oldest turns are missing, in ${name}`, () => {
    const system = { role: "system", content: "Rules" };
    const older = { role: "user", content: long("old"), contextTurn: "old" };
    const current = { role: "user", ...message, contextTurn: "now" };
    const before = structuredClone(current);
    const messages = [system, older, current];
    const sent = plan(messages, 800);
    assert.equal(sent.length, 2);
    assert.equal(sent[0], system);
    assert.match(
      textOf(sent[1]),
      /^\[The oldest part of this conversation does not fit.*session\.log or ask the user\.\]\n\nGo on$/,
    );
    assert.deepEqual(messages, [system, older, before]);
    // If nothing is missing, there is nothing to say.
    assert.deepEqual(plan(messages, 5000), messages);
    assert.doesNotMatch(JSON.stringify(plan([system, { ...older, contextTurn: "now" }, current], 800)), /does not fit/);
  });
});

shapes.forEach(([name, message, textOf]) => {
  test(`the model learns that its first steps are missing, in ${name}`, () => {
    // The output of a command of the user goes before the question about it.
    const output = { role: "user", content: "Output", contextTurn: "now" };
    const request = { role: "user", ...message, contextTurn: "now" };
    const steps = Array.from({ length: 40 }, (_, index) => [
      { role: "assistant", content: `Call ${index}`, contextTurn: "now" },
      { role: "user", content: `Result ${index}`, contextTurn: "now" },
    ]).flat();
    const { messages: sent, removed } = planContext(
      [output, request, ...steps],
      contextSettings(1300, OUTPUT, CHARS_PER_TOKEN),
      "Rules",
    );
    assert.match(
      textOf(sent[1]),
      /^Go on\n\n\[You have already worked on this\..*session\.log if you need to know what you did\.\]$/,
    );
    // Each step leaves with its result, so that the roles still alternate.
    assert.ok(removed > 10 && removed % 2 === 0, String(removed));
    assert.equal(sent[0], output);
    assert.deepEqual(sent.slice(2), steps.slice(removed));
  });
});

test("an image does not take the room of the rest because of its size", () => {
  /**
   * @param {number} length - Size of the image in base64.
   * @returns {object[]} Question about an image, in the shape of the history and in the ones of two providers.
   */
  const questions = (length) =>
    [
      { content: [{ type: "image", mimeType: "image/png", data: "A".repeat(length) }] },
      { content: [{ type: "image_url", image_url: { url: `data:image/png;base64,${"A".repeat(length)}` } }] },
      { parts: [{ inline_data: { mime_type: "image/png", data: "A".repeat(length) } }] },
    ].map((message) => ({ role: "user", ...message, contextTurn: "now" }));
  questions(1_000_000).forEach((question, index) => {
    const messages = [...conversation, question];
    assert.equal(cost(messages), cost([...conversation, questions(10)[index]]));
    assert.deepEqual(plan(messages, cost(messages)), messages);
    // The image stays, and only as much as necessary is left out to make room for it.
    const sent = plan(messages, cost(messages) - 1);
    assert.equal(sent.at(-1), question);
    assert.equal(sent.length, messages.length);
  });
});
