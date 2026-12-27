import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import JsonTools from "../src/tools/jsonTools.js";

const CONFIG = `{
    "name": "demo",
    "files": ["src", "docs"],
    "scripts": {
        "test": "node --test"
    },
    "empty": {},
    "nested": [
        { "id": 1, "on": true },
        { "id": 2 }
    ]
}
`;

/**
 * Applies an update to a real file.
 * @param {object} t - Test context.
 * @param {string} text - Contents before.
 * @param {string} node - Path to the value.
 * @param {unknown} value - New value.
 * @returns {Promise<string>} Contents after.
 */
async function update(t, text, node, value) {
  const dir = await fs.mkdtemp(path.join(process.cwd(), "tests/tmp-edit-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "data.json");
  await fs.writeFile(file, text);
  await new JsonTools().updateJsonNode(file, node, value);
  return fs.readFile(file, "utf8");
}

/** @type {Array<[string, string, unknown, string, string]>} What changes in CONFIG, and nothing else. */
const changes = [
  ["a text", "name", 'other "name"', '"name": "demo"', '"name": "other \\"name\\""'],
  ["a list on one line", "files", ["src"], '["src", "docs"]', '["src"]'],
  ["an element of that list", "files.1", "lib", '["src", "docs"]', '["src", "lib"]'],
  ["a new element of that list", "files.2", "lib", '["src", "docs"]', '["src", "docs", "lib"]'],
  ["a new name", "scripts.lint", "eslint .", '"node --test"\n', '"node --test",\n        "lint": "eslint ."\n'],
  ["a new name in an object on one line", "nested.1.on", false, '{ "id": 2 }', '{ "id": 2, "on": false }'],
  ["a new name in an empty object", "empty.a", 1, '"empty": {}', '"empty": {\n        "a": 1\n    }'],
  ["a text by an object", "name", { a: [1] }, '"demo"', '{\n        "a": [\n            1\n        ]\n    }'],
  [
    "an object on one line",
    "nested.0",
    { id: 3, tags: ["x", null], o: {} },
    '{ "id": 1, "on": true }',
    '{ "id": 3, "tags": ["x", null], "o": {} }',
  ],
];
changes.forEach(([label, node, value, before, after]) => {
  test(`update changes ${label} and leaves the rest of the file as it was`, async (t) => {
    assert.equal(CONFIG.split(before).length, 2);
    assert.equal(
      await update(t, CONFIG, node, value),
      CONFIG.replace(before, () => after),
    );
  });
});

test("update keeps the line breaks, the tabs, and a file on one line", async (t) => {
  const windows = '{\r\n\t"a": 1\r\n}\r\n';
  assert.equal(await update(t, windows, "b", { c: 2 }), '{\r\n\t"a": 1,\r\n\t"b": {\r\n\t\t"c": 2\r\n\t}\r\n}\r\n');
  assert.equal(await update(t, '{"a":1,"b":[1]}', "b.1", { c: 2 }), '{"a":1,"b":[1,{"c":2}]}');
  assert.equal(await update(t, '{"a":{}}\n', "a.b", [1]), '{"a":{"b":[1]}}\n');
  assert.equal(await update(t, "[]", "0", "x"), '["x"]');
  assert.equal(await update(t, '{\n  "a": 1\n}\n', "", { b: 2 }), '{\n  "b": 2\n}\n');
});

test("a list that does not fit on one line is split", async (t) => {
  const names = Array.from({ length: 12 }, (_, index) => `folder-${index}`);
  const text = await update(t, CONFIG, "files", names);
  assert.match(text, /"files": \[\n {8}"folder-0",\n/);
  assert.deepEqual(JSON.parse(text).files, names);
});

test("unusual files give the same data as before, although the format can change", async (t) => {
  // JSON uses the last one of a repeated name, and fills the gaps of a list with null.
  assert.equal(await update(t, '{"a": 1, "a": 2}', "a", 3), '{"a": 1, "a": 3}');
  assert.deepEqual(JSON.parse(await update(t, '{\n "a": [1]\n}\n', "a.3", 4)), { a: [1, null, null, 4] });
  assert.equal(await update(t, '{\n "a": [1]\n}\n', "a.3", 4), '{\n "a": [\n  1,\n  null,\n  null,\n  4\n ]\n}\n');
  const special = await update(t, '{ "__proto__": { "x": 1 }, "n": -1.5e3, "\\u2028": "\u2028" }', "n", 0);
  assert.equal(special, '{ "__proto__": { "x": 1 }, "n": 0, "\\u2028": "\u2028" }');
});
