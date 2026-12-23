import { test } from "node:test";
import assert from "node:assert/strict";
import GitHubModeOrchestrator from "../src/core/githubModeOrchestrator.js";
import GitHubUI from "../src/core/githubUI.js";

test("S02 GitHub mode ignores untrusted issues and comments", async () => {
  const issues = ["NONE", "CONTRIBUTOR", undefined, "OWNER"].map((association, index) => ({
    number: index + 1,
    title: "Task",
    body: "#ai-assistance",
    author_association: association,
  }));
  const prompts = [];
  const runner = new GitHubModeOrchestrator("system", {}, false, {
    repo: "owner/repo",
    configManager: {},
    githubApi: {
      async getAuthenticatedUser() {
        return { login: "bot" };
      },
      async listIssues() {
        return issues;
      },
      async getIssueComments() {
        return [
          { id: 1, body: "trusted text", user: { login: "a" }, author_association: "MEMBER" },
          { id: 2, body: "hostile text", user: { login: "b" }, author_association: "NONE" },
        ];
      },
      async addLabel() {
        return "ok";
      },
      async removeLabel() {
        return "ok";
      },
      async postComment() {
        return "ok";
      },
    },
    async sessionFactory() {
      return {
        async runOnce(text) {
          prompts.push(text);
        },
        requestExit() {},
      };
    },
  });
  await runner.run();
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /Issue #4/);
  assert.match(prompts[0], /trusted text/);
  assert.doesNotMatch(prompts[0], /hostile text/);
});

test("S02 GitHub mode never enables shell access from configuration", () => {
  const ui = new GitHubUI(1, "owner/repo", {});
  ui.setBashEnabled(true);
  assert.equal(ui.bashEnabled, false);
});
