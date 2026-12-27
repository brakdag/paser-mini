import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import SearchTools from "../src/tools/searchTools.js";
import PathValidator from "../src/utils/pathValidator.js";

test(
  "M02 searches keep accessible results and report skipped directories",
  { skip: process.getuid?.() === 0 },
  async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "paser-search-"));
    const locked = path.join(root, "locked");
    t.after(async () => {
      await fs.chmod(locked, 0o700);
      await fs.rm(root, { recursive: true, force: true });
    });
    await fs.mkdir(locked);
    await fs.mkdir(path.join(root, "sub"));
    await fs.writeFile(path.join(root, "root.js"), "needle: one\n");
    await fs.writeFile(path.join(root, "sub", "in.js"), "other\n");
    await fs.writeFile(path.join(root, "x:y.txt"), "needle two\n");
    const search = new SearchTools({ pathValidator: new PathValidator({ root }) });
    assert.deepEqual(JSON.parse(await search.searchFilesPatternFixed("**/*.js")).sort(), ["root.js", "sub/in.js"]);

    await fs.chmod(locked, 0o000);
    const files = JSON.parse(await search.searchFilesPatternFixed("**/*.js"));
    assert.deepEqual(files.slice(0, 2).sort(), ["root.js", "sub/in.js"]);
    assert.match(files[2], /Unreadable directories: locked\./);

    const matches = JSON.parse(await search.searchText("needle"));
    assert.deepEqual(
      matches.filter((entry) => entry.file).sort((a, b) => a.file.localeCompare(b.file)),
      [
        { file: "root.js", line: 1, content: "needle: one" },
        { file: "x:y.txt", line: 1, content: "needle two" },
      ],
    );
    assert.match(matches.at(-1).warning, /Unreadable directories: locked\./);
  },
);
