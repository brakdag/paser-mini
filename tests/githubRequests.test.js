import { test } from "node:test";
import assert from "node:assert/strict";
import GithubTools, { shouldRetryRequest } from "../src/tools/githubTools.js";
import stub from "./stub.js";

test("repository names keep .git inside the name and drop only the suffix", async (t) => {
  const previous = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = "offline-token";
  t.after(() => {
    if (previous === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = previous;
  });
  const urls = [];
  const tool = new GithubTools({
    client: stub({
      async get(url) {
        urls.push(url);
        return { data: [], headers: {} };
      },
    }),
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

test("a POST with an unknown outcome is not repeated", () => {
  const lost = { code: "ECONNRESET", config: { method: "post" } };
  assert.equal(shouldRetryRequest(lost), false);
  assert.equal(shouldRetryRequest({ ...lost, config: { method: "get" } }), true);
  assert.equal(shouldRetryRequest({ config: { method: "post" }, response: { status: 429 } }), true);
  assert.equal(shouldRetryRequest({ config: { method: "post" }, response: { status: 503 } }), false);
});

test("label names are encoded as one URL segment", async (t) => {
  const previous = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = "offline-token";
  t.after(() => {
    if (previous === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = previous;
  });
  const urls = [];
  const tool = new GithubTools({
    client: stub({
      async delete(url) {
        urls.push(url);
      },
    }),
  });
  await tool.removeLabel(3, "a/b?c#d e", "owner/repo");
  assert.deepEqual(urls, ["/repos/owner/repo/issues/3/labels/a%2Fb%3Fc%23d%20e"]);
});
