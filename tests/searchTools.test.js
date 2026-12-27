import { describe, it } from "node:test";
import assert from "node:assert";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import SearchTools from "../src/tools/searchTools.js";
import PathValidator from "../src/utils/pathValidator.js";

const searchTools = new SearchTools();

const GREP_TRUNCATED = "Truncated: showing 10 matches; more exist. Use a more specific query or path.";
const GREP_LINE_LIMIT =
  "Search stopped after 50 matching lines; results are incomplete. Use a more specific query or path.";

/**
 * Creates a temporary project root with the given files, removed after the test.
 * @param {import("node:test").TestContext} t - The test context used for cleanup.
 * @param {Record<string, string>} files - File names mapped to their contents.
 * @returns {Promise<SearchTools>} Search tools bound to the temporary root.
 */
async function createProject(t, files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "search-tools-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await Promise.all(Object.entries(files).map(([name, content]) => fs.writeFile(path.join(root, name), content)));
  return new SearchTools({ pathValidator: new PathValidator({ root }) });
}

describe("searchTools", () => {
  it("should return empty array for empty query", async () => {
    const result = await searchTools.searchText("");
    assert.strictEqual(result, "[]");
  });

  it("should return JSON array for valid query", async () => {
    const result = await searchTools.searchFilesPatternFixed("*.json");
    const parsed = JSON.parse(result);
    assert.ok(Array.isArray(parsed));
  });

  it("continues matching when a listed directory disappears", async (t) => {
    t.mock.method(fs, "readdir", async (dir) => {
      if (dir === PathValidator.getRoot()) {
        return [
          {
            name: "gone",
            /** @returns {boolean} Whether the entry is a directory. */
            isDirectory: () => true,
          },
          {
            name: "kept.json",
            /** @returns {boolean} Whether the entry is a directory. */
            isDirectory: () => false,
          },
        ];
      }
      throw Object.assign(new Error("Directory disappeared"), { code: "ENOENT" });
    });

    assert.deepStrictEqual(JSON.parse(await searchTools.searchFilesPatternFixed("*.json")), ["kept.json"]);
  });

  it("propagates directory access errors", async (t) => {
    t.mock.method(fs, "readdir", async () => {
      throw Object.assign(new Error("Access denied"), { code: "EACCES" });
    });

    await assert.rejects(() => searchTools.searchFilesPatternFixed("*.json"), { code: "EACCES" });
  });

  it("glob sorts matches and reports truncation beyond 10", async (t) => {
    const files = Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => [`file${String(i + 1).padStart(2, "0")}.txt`, "x"]),
    );
    const tools = await createProject(t, files);

    assert.deepStrictEqual(JSON.parse(await tools.searchFilesPatternFixed("*.txt")), [
      ...Object.keys(files).sort().slice(0, 10),
      "[warning] truncated: showing 10 of 12 matches; use a narrower pattern",
    ]);
  });

  it("glob shows no truncation notice at 10 or fewer matches", async (t) => {
    const tools = await createProject(t, { "a.txt": "x", "b.txt": "x", "c.txt": "x" });

    assert.deepStrictEqual(JSON.parse(await tools.searchFilesPatternFixed("*.txt")), ["a.txt", "b.txt", "c.txt"]);
  });

  it("grep reports truncation beyond 10 matches", async (t) => {
    const lines = Array.from({ length: 12 }, (_, i) => `needle ${i}`).join("\n");
    const tools = await createProject(t, { "data.txt": `${lines}\n` });

    const results = JSON.parse(await tools.searchText("needle"));
    assert.strictEqual(results.length, 11);
    assert.ok(results.slice(0, 10).every((item) => item.file === "data.txt"));
    assert.deepStrictEqual(results[10], { warning: GREP_TRUNCATED });
  });

  it("grep shows no warning at 10 or fewer matches", async (t) => {
    const tools = await createProject(t, { "data.txt": "needle 1\nneedle 2\nneedle 3\n" });

    const results = JSON.parse(await tools.searchText("needle"));
    assert.strictEqual(results.length, 3);
    assert.ok(results.every((item) => item.file === "data.txt"));
  });

  it("grep reports exactly one warning when stopped by the line limit", async (t) => {
    const lines = Array.from({ length: 60 }, (_, i) => `needle ${i}`).join("\n");
    const tools = await createProject(t, { "data.txt": `${lines}\n` });

    const results = JSON.parse(await tools.searchText("needle"));
    const warnings = results.filter((item) => item.warning !== undefined);
    assert.deepStrictEqual(warnings, [{ warning: GREP_LINE_LIMIT }]);
    assert.strictEqual(results.length, 11);
  });

  it("grep skips files with credentials, but not their templates", async (t) => {
    const files = [".env", ".env.local", ".envrc", "prod.env", ".env.example", "a.txt"];
    const tools = await createProject(t, Object.fromEntries(files.map((name) => [name, "KEY=needle\n"])));

    const found = JSON.parse(await tools.searchText("needle")).map((item) => item.file);
    assert.deepStrictEqual(found.sort(), [".env.example", "a.txt"]);
    await assert.rejects(tools.searchText("needle", ".env"), /may contain credentials/);
  });
});
