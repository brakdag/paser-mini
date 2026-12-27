import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeToolResult } from "../src/core/toolResult.js";
import { createTools } from "../src/infrastructure/registry.js";
import GithubTools from "../src/tools/githubTools.js";
import stub from "./stub.js";

["issues", "comments"].forEach((resource) => {
  test(`GitHub ${resource} lists every page using a fixed resource URL`, async (t) => {
    const previous = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = "offline-token";
    t.after(() => {
      if (previous === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = previous;
    });
    const calls = [];
    const tool = new GithubTools({
      client: stub({
        async get(url, options) {
          calls.push([url, options.params]);
          return options.params.page === 1
            ? { data: [{ id: 1 }], headers: { link: '<https://api.github.com/next>; rel="next"' } }
            : { data: [{ id: 2 }], headers: {} };
        },
      }),
    });
    const result =
      resource === "issues" ? await tool.listIssues("owner/repo") : await tool.getIssueComments(7, "owner/repo");
    assert.deepEqual(result, [{ id: 1 }, { id: 2 }]);
    assert.deepEqual(
      calls.map((entry) => entry[1].page),
      [1, 2],
    );
    assert.ok(calls.every((entry) => entry[1].per_page === 100));
    assert.equal(calls[0][0], calls[1][0]);
    assert.equal(calls[0][0], `/repos/owner/repo/issues${resource === "comments" ? "/7/comments" : ""}`);
    if (resource === "issues") assert.equal(calls[0][1].state, "open");
  });
});

test("the model receives what matters of each issue, as text", async (t) => {
  const previous = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = "offline-token";
  t.after(() => {
    if (previous === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = previous;
  });
  // GitHub sends `type` in every issue, also when the organization does not use it.
  const common = { id: 9, node_id: "I_x", url: "https://api.github.com/x", type: null, reactions: { "+1": 0 } };
  const user = { login: "ana", id: 1, avatar_url: "https://avatars.githubusercontent.com/u/1" };
  const issue = {
    ...common,
    number: 12,
    title: "Crash",
    user,
    labels: [{ id: 3, name: "bug", color: "ff0000" }, "ui"],
    assignees: [user],
    comments: 2,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-02T10:00:00Z",
    body: "It fails\nalways",
  };
  const pull = {
    ...common,
    number: 13,
    title: "Fix",
    user: null,
    labels: [],
    comments: 0,
    body: null,
    pull_request: {},
  };
  const github = new GithubTools({
    client: stub({
      async get() {
        return { data: [issue, pull] };
      },
    }),
  });
  const { issues } = createTools(async () => github);
  const outcome = normalizeToolResult(await issues("owner/repo"));
  assert.ok(outcome.content.every(({ type }) => type === "text"));
  assert.deepEqual(
    outcome.content.map(({ text }) => JSON.parse(text)),
    [
      {
        number: 12,
        title: "Crash",
        author: "ana",
        labels: ["bug", "ui"],
        assignees: ["ana"],
        comments: 2,
        created: "2026-12-01T10:00:00Z",
        updated: "2026-12-02T10:00:00Z",
        body: "It fails\nalways",
      },
      { number: 13, title: "Fix", pull_request: true, labels: [], comments: 0 },
    ],
  );
});

test("GitHub pagination also handles full pages without Link headers", async (t) => {
  const previous = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = "offline-token";
  t.after(() => {
    if (previous === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = previous;
  });
  const tool = new GithubTools({
    client: stub({
      async get(_url, { params }) {
        return { data: params.page === 1 ? Array.from({ length: 100 }, (_, id) => ({ id })) : [{ id: 100 }] };
      },
    }),
  });
  assert.equal((await tool.listIssues("owner/repo")).length, 101);
});

test("GitHub pagination refuses malformed and unbounded responses", async (t) => {
  const previous = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = "offline-token";
  t.after(() => {
    if (previous === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = previous;
  });
  const invalid = new GithubTools({
    client: stub({
      async get() {
        return { data: {} };
      },
    }),
  });
  await assert.rejects(invalid.listIssues("owner/repo"), /Invalid GitHub list response/);
  let calls = 0;
  const endless = new GithubTools({
    client: stub({
      async get() {
        calls += 1;
        return { data: [], headers: { link: '<next>; rel="next"' } };
      },
    }),
  });
  await assert.rejects(endless.getIssueComments(1, "owner/repo"), /exceeded 1000 pages/);
  assert.equal(calls, 1000);
});
