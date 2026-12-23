import { test } from "node:test";
import assert from "node:assert/strict";
import GithubTools from "../src/tools/githubTools.js";

test("M10 label names are encoded as one URL segment", async (t) => {
  const previous = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = "offline-token";
  t.after(() => {
    if (previous === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = previous;
  });
  const urls = [];
  const tool = new GithubTools({
    client: {
      async delete(url) {
        urls.push(url);
      },
    },
  });
  await tool.removeLabel(3, "a/b?c#d e", "owner/repo");
  assert.deepEqual(urls, ["/repos/owner/repo/issues/3/labels/a%2Fb%3Fc%23d%20e"]);
});
