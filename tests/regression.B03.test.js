import { test } from "node:test";
import assert from "node:assert/strict";
import GithubTools from "../src/tools/githubTools.js";

test("B03 repository names keep .git inside the name and drop only the suffix", async (t) => {
  const previous = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = "offline-token";
  t.after(() => {
    if (previous === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = previous;
  });
  const urls = [];
  const tool = new GithubTools({
    client: {
      async get(url) {
        urls.push(url);
        return { data: [], headers: {} };
      },
    },
  });
  const names = [
    "user/user.github.io",
    "https://github.com/user/user.github.io.git",
    "git@github.com:user/user.github.io.git",
    "owner/repo.git",
  ];
  for (let i = 0; i < names.length; i += 1) await tool.listIssues(names[i]);
  assert.deepEqual(urls, [
    "/repos/user/user.github.io/issues",
    "/repos/user/user.github.io/issues",
    "/repos/user/user.github.io/issues",
    "/repos/owner/repo/issues",
  ]);
});
