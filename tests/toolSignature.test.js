import { test } from "node:test";
import assert from "node:assert/strict";
import SmartToolParser from "../src/core/smartParser.js";
import { generateSystemInstruction } from "../src/infrastructure/registry.js";
import TOOL_DEFINITIONS from "../src/infrastructure/toolDefinitions.js";
import { mcpSignature, toolSignature } from "../src/infrastructure/toolSignature.js";
import { PROTECTED_NAMES } from "../src/utils/pathValidator.js";

const NAMES = Object.keys(TOOL_DEFINITIONS);
const SAMPLES = { issue_number: 1, lines: 5, ms: 1000, action: "detect", crop: [0, 0, 1, 1] };

/**
 * @param {string} name - Tool name.
 * @returns {Array<{name: string, optional: boolean}>} Arguments, as the prompt shows them.
 */
function promptArguments(name) {
  const [, list] = new RegExp(`^${name}\\((.*?)\\)`, "m").exec(generateSystemInstruction([name]));
  return list
    .split(", ")
    .filter(Boolean)
    .map((text) => ({ name: text.replace("?", ""), optional: text.endsWith("?") }));
}

/**
 * @param {string} name - Tool name.
 * @param {Array<{name: string}>} given - Arguments to write. The others are skipped.
 * @returns {import("../src/core/smartParser.js").ToolCall} Parsed call.
 */
function call(name, given) {
  const values = promptArguments(name).map((argument) =>
    given.some((other) => other.name === argument.name)
      ? JSON.stringify(SAMPLES[argument.name] ?? "value")
      : "undefined",
  );
  return new SmartToolParser().parseCall(`${name}(${values.join(", ")})`);
}

test("the prompt marks as optional exactly the arguments that a call can leave out", () => {
  NAMES.forEach((name) => {
    const required = promptArguments(name).filter(({ optional }) => !optional);
    // The arguments that `bin` needs depend on the action, and its description says which.
    const given = name === "bin" ? [...required, { name: "path" }] : required;
    assert.equal(call(name, given).error, null, name);
    required.forEach((missing) => {
      const { error } = call(
        name,
        given.filter((argument) => argument !== missing),
      );
      assert.match(String(error), /^Validation: /, `${name} without ${missing.name}`);
    });
  });
});

test("the prompt is short, because every request includes it", () => {
  const size = generateSystemInstruction(NAMES).length;
  assert.ok(size < 4000, `The prompt has ${size} characters. Shorten a description before adding another`);
});

test("the prompt says what the parser and the tools really do", () => {
  const prompt = generateSystemInstruction(NAMES);
  const parser = new SmartToolParser();
  const [example, ...others] = parser.extractToolCalls(/^\* To call a tool.*$/m.exec(prompt)[0]);
  assert.deepEqual(example.data, { name: "write", args: { path: "notes.txt", content: "Hello" } });
  // The other mentions of the marker are not calls, and the escapes of the prompt write it inside an argument.
  others.forEach(({ data }) => assert.equal(data, null));
  const [open, close] = /write Ə and ə as (\S+) and (\S+)\./.exec(prompt).slice(1);
  assert.equal(parser.parseCall(`write("a.txt", "${open}${close}")`).data.args.content, "Əə");
  PROTECTED_NAMES.forEach((name) => assert.ok(prompt.includes(name), name));
  assert.equal(generateSystemInstruction([]), "No tools available.");
});

test("a rejected call says which one it was and how to write it", () => {
  const parser = new SmartToolParser();
  /** @type {Array<[string, RegExp]>} */
  const cases = [
    ['read("a.txt", "one")', /^Validation: from: .*number.*\. Use read\(path, from\?: number, to\?: number\)$/],
    ['copy("a.txt")', /^Validation: destination: Required\. Use copy\(origin, destination\)$/],
    ['mkdir("a", "b")', /^Parse error: mkdir accepts at most 1 arguments, got 2\. Use mkdir\(path\)$/],
    ['write("a.txt", "open', /^Parse error: .+\. Use write\(path, content\)$/],
    ['bin("look", "a")', /\. Use bin\(action: "inspect"\|"extract"\|.*endianness\?: "LE"\|"BE", .*\)$/],
    ['ls(".")', /^Unknown tool: ls$/],
    ["constructor()", /^Unknown tool: constructor$/],
    ["", /^Empty call$/],
  ];
  cases.forEach(([raw, expected]) => assert.match(parser.parseCall(raw).error, expected, raw));
});

test("a signature can say what each argument accepts", () => {
  /**
   * @param {string} name - Tool name.
   * @returns {string} Signature with types.
   */
  const detailed = (name) => toolSignature(name, TOOL_DEFINITIONS[name].fields, { withTypes: true });
  assert.equal(detailed("grep"), "grep(query, path?)");
  assert.equal(detailed("url"), "url(url)");
  assert.equal(detailed("inspect"), "inspect(path?, command?)");
  assert.equal(detailed("img"), "img(path, crop?: number[])");
  assert.equal(detailed("update"), "update(filePath, nodePath, value)");
  assert.equal(detailed("tree"), "tree()");
});

test("the signature of an MCP tool comes from the schema of its server", () => {
  const schema = {
    type: "object",
    required: ["color", "comments"],
    $defs: {
      Color: { type: "string", enum: ["red", "blue"] },
      Node: { type: "object", properties: { value: {}, next: { $ref: "#/$defs/Node" } } },
    },
    properties: {
      color: { $ref: "#/$defs/Color" },
      when: { anyOf: [{ type: "string" }, { type: "null" }] },
      comments: {
        type: "array",
        items: {
          type: "object",
          properties: { path: { type: "string" }, line: { type: "integer" } },
          required: ["path"],
        },
      },
      mixed: { type: "array", items: { type: ["string", "number"] } },
      exact: { const: true },
      flag: { type: "boolean" },
      nothing: { type: "null" },
    },
  };
  assert.equal(
    mcpSignature("mcp_x", schema),
    'mcp_x(color: "red"|"blue", when?, comments: {path, line?: number}[], mixed?: (string|number)[], exact?: true, flag?: boolean, nothing?: null)',
  );
  // A definition can contain itself.
  const recursive = mcpSignature("mcp_x", { ...schema, properties: { node: { $ref: "#/$defs/Node" } } });
  assert.match(recursive, /^mcp_x\(node\?: \{value\?, next\?: \{value\?, next\?/);
  assert.ok(recursive.length < 100);
});

test("an MCP schema that is long, incomplete or wrong does not prevent the start", () => {
  const values = Array.from({ length: 300 }, (_, index) => `value-${index}`);
  const fields = Object.fromEntries(values.map((name) => [name, { type: "string" }]));
  const long = { properties: { pick: { type: "string", enum: values }, all: { type: "object", properties: fields } } };
  assert.equal(mcpSignature("mcp_x", long), "mcp_x(pick?, all?: object)");
  assert.equal(mcpSignature("mcp_x", {}), "mcp_x()");
  assert.equal(mcpSignature("mcp_x", { properties: null, required: null }), "mcp_x()");
  const wrong = {
    required: "a",
    properties: {
      a: null,
      b: true,
      c: { type: 5 },
      d: { enum: "x" },
      e: { enum: [] },
      f: { anyOf: "x" },
      g: { type: "array", items: 3 },
      h: { $ref: "https://example.test/schema" },
      i: { $ref: "#/$defs/Missing" },
      j: { type: "object", properties: { k: {} }, required: 1 },
    },
  };
  assert.equal(mcpSignature("mcp_x", Object(wrong)), "mcp_x(a?, b?, c?, d?, e?, f?, g?: any[], h?, i?, j?: {k?})");
});
