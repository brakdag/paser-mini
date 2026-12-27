import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import SearchTools from "../src/tools/searchTools.js";
import PathValidator from "../src/utils/pathValidator.js";

/**
 * @param {string} result - Line of the answer of grep.
 * @returns {{file: string, line: number, content: string}|{warning: string}} Its parts.
 */
function parseResult(result) {
  if (result.startsWith("[warning] ")) return { warning: result.slice(10) };
  const [, file, line, content] = /^(.+?):(\d+): (.*)$/.exec(result);
  return { file, line: Number(line), content };
}

/**
 * Creates a temporary project root with the given files, removed after the test.
 * @param {import("node:test").TestContext} t - The test context used for cleanup.
 * @param {Record<string, string|Buffer>} files - File names mapped to their contents.
 * @param {object} [options] - Other options of the tools.
 * @returns {Promise<{root: string, grep: (query: string, searchPath?: string) => Promise<object[]>, glob: (pattern: string) => Promise<string[]>}>}
 *   Project root and parsed searches.
 */
async function createProject(t, files, options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "search-tools-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await Promise.all(
    Object.entries(files).map(async ([name, content]) => {
      await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
      await fs.writeFile(path.join(root, name), content);
    }),
  );
  const tools = new SearchTools({ pathValidator: new PathValidator({ root }), ...options });
  return {
    root,
    async grep(query, searchPath) {
      const text = await tools.searchText(query, searchPath);
      return text === "No matches." ? [] : text.split("\n").map(parseResult);
    },
    async glob(pattern) {
      return JSON.parse(await tools.searchFilesPatternFixed(pattern));
    },
  };
}

/**
 * Lists the lines found, without the warnings.
 * @param {object[]} results - Results of a search.
 * @returns {string[]} File and line of each match.
 */
const places = (results) => results.filter(({ file }) => file).map(({ file, line }) => `${file}:${line}`);

const IGNORED = { ".gitignore": "dist/\n*.tmp\n*.gen.js\n", "dist/a.js": "needle", "x.tmp": "needle" };

describe("grep", () => {
  it("answers with lines that say where to read, and with the quotes of the file", async (t) => {
    const { root } = await createProject(t, { "a.js": "one\n  call(\"two\", 'x\\n');\n", "b.js": "two" });
    const tools = new SearchTools({ pathValidator: new PathValidator({ root }) });
    assert.equal(await tools.searchText("two"), "a.js:2: call(\"two\", 'x\\n');\nb.js:1: two");
    assert.equal(await tools.searchText("absent"), "No matches.");
    assert.equal(await tools.searchText(" "), "No matches.");
  });

  it("finds text with special characters, alternatives and regular expressions", async (t) => {
    const { grep } = await createProject(t, {
      "code.js": [
        "items[0] = items0;",
        "main();",
        "domain(1);",
        "includes(name)",
        "let a: string | null;",
        "return 42;",
        "  import x",
        "import y",
        "C++ and $HOME",
        "path C:\\Users and \\d+",
        "a string here (null) colour",
        "version ^1.7.4",
      ].join("\n"),
    });
    const queries = {
      "items[0]": [1],
      "main()": [2],
      "includes(": [4],
      "string | null": [5],
      "C++": [9],
      $HOME: [9],
      "C:\\Users": [10],
      // Models write these out of habit.
      "main()|includes(": [2, 4],
      "absent|return": [6],
      // They find nothing as they look, so the other reading is tried.
      "colou?r": [11],
      "^1.7.4": [12],
      "return \\d+": [6],
      "^import": [8],
      "import .*": [7, 8],
      "(main|includes)\\(": [2, 3, 4],
      "MAIN\\(\\)|ITEMS0": [1, 2],
      "[xy]$": [7, 8],
    };
    const found = await Promise.all(Object.keys(queries).map((query) => grep(query)));
    Object.entries(queries).forEach(([query, lines], index) => {
      assert.deepEqual(
        places(found[index]),
        lines.map((line) => `code.js:${line}`),
        query,
      );
    });
    assert.deepEqual(await grep(" "), []);
  });

  it("covers folders called log, old encodings and hidden files, but not binary ones", async (t) => {
    const { grep } = await createProject(t, {
      "log/server.txt": "needle",
      ".github/ci.yml": "needle",
      "latin1.txt": Buffer.from("a\xf1o needle\r\n", "latin1"),
      "image.png": Buffer.from("\0needle"),
    });
    const results = await grep("needle");
    assert.deepEqual(places(results), [".github/ci.yml:1", "latin1.txt:1", "log/server.txt:1"]);
    assert.equal(results[1].content, "año needle");
    assert.deepEqual(places(await grep("AÑO")), ["latin1.txt:1"]);
  });

  it("follows .gitignore, says what it left out, and searches it when asked to", async (t) => {
    const { grep } = await createProject(t, {
      ...IGNORED,
      ".paser-mini/log/session.log": "needle",
      "node_modules/pkg/index.js": "needle",
      "src/.gitignore": "!keep.gen.js\n",
      "src/b.tmp": "needle",
      "src/a.gen.js": "needle",
      "src/keep.gen.js": "needle",
    });
    assert.deepEqual(await grep("needle"), [{ file: "src/keep.gen.js", line: 1, content: "needle" }]);
    assert.deepEqual(await grep("absent"), [
      {
        warning:
          "No matches. Not searched, unless you give their path: .paser-mini/, dist/, node_modules/, src/a.gen.js, src/b.tmp, x.tmp.",
      },
    ]);
    const asked = ["dist", "x.tmp", "node_modules/pkg", ".paser-mini/log", "src/a.gen.js"];
    const found = await Promise.all(asked.map((place) => grep("needle", place)));
    found.forEach((results, index) => assert.equal(places(results).length, 1, asked[index]));
    // The rules above still apply to a folder that they do not leave out.
    assert.deepEqual(places(await grep("needle", "src")), ["src/keep.gen.js:1"]);
    await assert.rejects(grep("needle", "missing"), /Path not found: missing/);
  });

  it("counts every match and names the other files when there are too many", async (t) => {
    const lines = Array.from({ length: 12 }, (_, index) => `needle ${index}`).join("\n");
    const { grep } = await createProject(t, { "a.txt": lines, "b.txt": "needle", "c.txt": lines, "d.txt": "x" });
    const results = await grep("needle");
    assert.equal(places(results).length, 10);
    assert.deepEqual(results.slice(10), [
      { warning: "Truncated: showing 10 of 25 matches. Also in: b.txt (1), c.txt (12)." },
    ]);
    assert.deepEqual((await grep("needle", "b.txt")).length, 1);
  });

  it("shows the part of a very long line where the match is", async (t) => {
    const { grep } = await createProject(t, { "min.js": `${"x".repeat(5000)}needle${"y".repeat(5000)}` });
    const [{ content }] = await grep("needle");
    assert.ok(content.length < 1100);
    assert.match(content, /^\.\.\. x+needley+\.\.\. \(truncated\)$/);
  });

  it("stops a regular expression that never ends, without blocking the terminal", async (t) => {
    const { grep } = await createProject(t, { "a.txt": `${"a".repeat(60)}!` }, { timeoutMs: 400 });
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
    }, 20);
    t.after(() => clearInterval(timer));
    await assert.rejects(grep("^(a+)+$"), /regular expression takes too long/);
    assert.ok(ticks > 5, `the event loop only ran ${ticks} times`);
  });

  it("skips files with credentials, but not their templates", async (t) => {
    const files = [".env", ".env.local", ".envrc", "prod.env", ".env.example", "a.txt"];
    const { grep } = await createProject(t, Object.fromEntries(files.map((name) => [name, "KEY=needle\n"])));
    assert.deepEqual(places(await grep("needle")), [".env.example:1", "a.txt:1"]);
    await assert.rejects(grep("needle", ".env"), /may contain credentials/);
  });

  it("does not follow links, which could lead out of the project", async (t) => {
    const { root, grep, glob } = await createProject(t, { "a.txt": "x" });
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "search-outside-"));
    t.after(() => fs.rm(outside, { recursive: true, force: true }));
    await fs.writeFile(path.join(outside, "secret.txt"), "needle");
    await fs.symlink(path.join(outside, "secret.txt"), path.join(root, "link.txt"));
    await fs.symlink(outside, path.join(root, "folder"));
    assert.deepEqual(await grep("needle"), []);
    assert.deepEqual(await glob("*.txt"), ["a.txt", "link.txt"]);
    await assert.rejects(grep("needle", "link.txt"), /outside of project root/);
  });
});

describe("glob", () => {
  const FILES = ["README.md", ".eslintrc.json", ".github/ci.yml", "src/a.js", "src/b.ts", "src/sub/c.js", "test/a.js"];

  it("follows the usual rules of a pattern", async (t) => {
    const { glob } = await createProject(t, Object.fromEntries(FILES.map((name) => [name, ""])));
    const patterns = {
      "**/*.{js,ts}": ["src/a.js", "src/b.ts", "src/sub/c.js", "test/a.js"],
      "src/*.js": ["src/a.js"],
      "src/**/*.js": ["src/a.js", "src/sub/c.js"],
      "./src/[ab].*": ["src/a.js", "src/b.ts"],
      "/src/?.ts": ["src/b.ts"],
      // Without a slash it is a name, in any folder.
      "*.js": ["src/a.js", "src/sub/c.js", "test/a.js"],
      "readme*": ["README.md"],
      "*lint*": [".eslintrc.json"],
      "**/*.yml": [".github/ci.yml"],
      ".github/*": [".github/ci.yml"],
      "*": FILES.toSorted(),
      "src/a.js": ["src/a.js"],
      "*.py": [],
    };
    const found = await Promise.all(Object.keys(patterns).map(glob));
    Object.entries(patterns).forEach(([pattern, files], index) => assert.deepEqual(found[index], files, pattern));
    await assert.rejects(glob("tests/**/*.js"), /Path not found: tests/);
  });

  it("follows .gitignore, unless the pattern names the folder", async (t) => {
    const { glob } = await createProject(t, { ...IGNORED, "a.js": "" });
    assert.deepEqual(await glob("**/*.js"), ["a.js"]);
    assert.deepEqual(await glob("dist/*.js"), ["dist/a.js"]);
    assert.deepEqual(await glob("*.py"), [
      "[warning] No matches. Not searched, unless you give their path: dist/, x.tmp.",
    ]);
  });

  it("sorts the matches and reports how many there are beyond 10", async (t) => {
    const names = Array.from({ length: 12 }, (_, index) => `f${String(index).padStart(2, "0")}.txt`);
    const { glob } = await createProject(t, Object.fromEntries(names.toReversed().map((name) => [name, ""])));
    const results = await glob("*.txt");
    assert.deepEqual(results.slice(0, 10), names.slice(0, 10));
    assert.deepEqual(results.slice(10), ["[warning] truncated: showing 10 of 12 matches; use a narrower pattern"]);
    assert.deepEqual(await glob("f0*.txt"), names.slice(0, 10));
  });

  it("goes on when a folder disappears or cannot be opened, and says which", async (t) => {
    const { glob } = await createProject(t, { "a.txt": "", "gone/b.txt": "", "private/c.txt": "" });
    const { readdir } = fs;
    t.mock.method(fs, "readdir", async (directory, ...options) => {
      const code = { gone: "ENOENT", private: "EACCES" }[path.basename(directory)];
      if (code) throw Object.assign(new Error(code), { code });
      return readdir(directory, ...options);
    });
    assert.deepEqual(await glob("*.txt"), ["a.txt", "[warning] Unreadable directories: private."]);
    t.mock.method(fs, "readdir", async () => {
      throw Object.assign(new Error("Access denied"), { code: "EACCES" });
    });
    await assert.rejects(glob("*.txt"), { code: "EACCES" });
  });
});
