import { createHash } from "node:crypto";
import GithubTools from "../tools/githubTools.js";
import GitHubUI from "./githubUI.js";
import ConfigManager from "../shared/configManager.js";
import createSession from "./sessionFactory.js";

/** @import {SettingsStore, Tools} from "../shared/contracts.js" */
/** @import {ApiEntry} from "../tools/githubTools.js" */
/** @typedef {(issue: number, text: string, repo?: string|null) => Promise<unknown>} Publish */
/** @typedef {Pick<GithubTools, "getAuthenticatedUser"|"listIssues"|"getIssueComments"> & Record<"addLabel"|"removeLabel"|"postComment", Publish>} GitHubApi */
/** @typedef {Parameters<typeof createSession>[0]} SessionOptions */
/** @typedef {Pick<Awaited<ReturnType<typeof createSession>>, "runOnce"|"requestExit">} OneTurnSession */

const TRUSTED_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

/**
 * @param {ApiEntry} entry - Issue or comment.
 * @returns {boolean} Whether its author can give work to the agent.
 */
const isTrusted = ({ author_association: association = "" }) => TRUSTED_ASSOCIATIONS.has(association);

/**
 * Processes a finite snapshot of triggered issues, recording completed input versions.
 */
class GitHubModeOrchestrator {
  /**
   * Initializes the finite GitHub runner with injectable external dependencies.
   * @param {string} systemInstruction - The session prompt.
   * @param {Tools} tools - Available tools.
   * @param {boolean} [pureMode] - Whether tools are disabled.
   * @param {object} [options] - Client, configuration and session factory overrides.
   * @param {GitHubApi} [options.githubApi] - GitHub API client.
   * @param {SettingsStore|null} [options.configManager] - Configuration storage.
   * @param {(options: SessionOptions) => Promise<OneTurnSession>} [options.sessionFactory] - Configured session factory.
   * @param {string|null} [options.repo] - Explicit target repository.
   * @param {{maxRequests?: number, maxErrors?: number}} [options.limits] - When the turn of an issue stops by itself.
   */
  constructor(
    systemInstruction,
    tools,
    pureMode = false,
    {
      githubApi = new GithubTools(),
      configManager = null,
      sessionFactory = createSession,
      repo = null,
      limits = {},
    } = {},
  ) {
    this.systemInstruction = systemInstruction;
    this.tools = tools;
    this.pureMode = pureMode;
    this.githubApi = githubApi;
    this.configManager = configManager;
    this.sessionFactory = sessionFactory;
    this.repo = repo;
    this.limits = limits;
    this.processingLabel = "paser-processing";
    this.triggerHashtag = "#ai-assistance";
    /** @type {string|null} */
    this.botLogin = null;
    this.activeIssues = new Set();
    this.stopped = false;
    /** @type {OneTurnSession|null} */
    this.activeSession = null;
  }

  /** Cancels the active turn and prevents scheduling further issues. */
  close() {
    this.stopped = true;
    this.activeSession?.requestExit();
  }

  /**
   * Takes one snapshot and attempts each eligible issue once; no polling is started.
   * @returns {Promise<void>} Resolves after all issues and publications settle.
   */
  async run() {
    this.botLogin = (await this.githubApi.getAuthenticatedUser()).login;
    const issues = await this.githubApi.listIssues(this.repo);
    const failures = [];
    for (const issue of issues) {
      if (this.stopped) break;
      if (
        !issue.pull_request &&
        issue.state !== "closed" &&
        isTrusted(issue) &&
        (issue.body || "").includes(this.triggerHashtag) &&
        !(issue.labels || []).some((label) => (typeof label === "string" ? label : label.name) === this.processingLabel)
      ) {
        try {
          await this.processIssue(issue);
        } catch (error) {
          failures.push(error);
        }
      }
    }
    if (failures.length) throw new AggregateError(failures, "GitHub issue processing failed");
  }

  /**
   * @param {GitHubUI} ui - Interface that publishes in an issue.
   * @returns {Promise<OneTurnSession>} Session for that issue.
   */
  #createSession(ui) {
    return this.sessionFactory({
      ui,
      configManager: this.configManager || new ConfigManager(),
      systemInstruction: this.systemInstruction,
      tools: this.tools,
      pureMode: this.pureMode,
      instanceMode: true,
      limits: this.limits,
    });
  }

  /**
   * Runs one issue turn, publishes completion or error, and always releases its label.
   * Completion receipts prevent repeating unchanged inputs across invocations.
   * Labels are advisory and do not provide a distributed lock.
   * @param {ApiEntry} issue - The issue to process.
   * @returns {Promise<void>} Resolves after comment publication and label removal.
   */
  async processIssue(issue) {
    const number = Number(issue.number);
    if (this.activeIssues.has(number)) return;
    this.activeIssues.add(number);
    let labeled = false;
    const failures = [];
    try {
      if (!this.botLogin) this.botLogin = (await this.githubApi.getAuthenticatedUser()).login;
      const comments = await this.githubApi.getIssueComments(number, this.repo);
      const inputs = comments.filter((comment) => comment.user?.login !== this.botLogin && isTrusted(comment));
      const version = createHash("sha256")
        .update(
          JSON.stringify([
            issue.title || "",
            issue.body || "",
            inputs.map((comment) => [comment.id, comment.body || ""]),
          ]),
        )
        .digest("hex");
      const marker = `<!-- paser-mini:completed:${version} -->`;
      if (comments.some((comment) => comment.user?.login === this.botLogin && (comment.body || "").includes(marker)))
        return;
      await this.githubApi.addLabel(number, this.processingLabel, this.repo);
      labeled = true;
      const ui = new GitHubUI(number, this.repo, this.githubApi);
      const session = await this.#createSession(ui);
      this.activeSession = session;
      if (this.stopped) {
        session.requestExit();
        return;
      }
      const discussion = inputs
        .map((comment) => `${comment.user?.login || "user"}: ${comment.body || ""}`)
        .join("\n\n");
      await session.runOnce(`GitHub Issue #${number}: ${issue.title || ""}\n${issue.body || ""}\n\n${discussion}`);
      await ui.flush();
      await this.githubApi.postComment(number, `Processing completed.\n\n${marker}`, this.repo);
    } catch (error) {
      failures.push(error);
      try {
        await this.githubApi.postComment(
          number,
          `Paser Mini could not complete this issue: ${error.message}`,
          this.repo,
        );
      } catch (publicationError) {
        failures.push(publicationError);
      }
    } finally {
      if (labeled) {
        try {
          await this.githubApi.removeLabel(number, this.processingLabel, this.repo);
        } catch (labelError) {
          failures.push(labelError);
        }
      }
      this.activeSession = null;
      this.activeIssues.delete(number);
    }
    if (failures.length) throw new AggregateError(failures, `Issue #${number} failed`);
  }
}

export default GitHubModeOrchestrator;
