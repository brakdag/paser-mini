import axios from "axios";
import axiosRetry from "axios-retry";
import GitTools from "./gitTools.js";
import { currentSignal } from "../shared/cancellation.js";
import { environmentVariable } from "../shared/environment.js";

/**
 * Issue or comment, as GitHub describes it. The API gives many more fields.
 * @typedef {object} ApiEntry
 * @property {number} [id] - Identifier.
 * @property {number} [number] - Number of the issue.
 * @property {string} [title] - Title of the issue.
 * @property {string|null} [body] - Text.
 * @property {string} [state] - Whether the issue is open or closed.
 * @property {{login: string}} [user] - Author.
 * @property {string} [author_association] - Relation of the author with the repository.
 * @property {Array<string|{name: string}>} [labels] - Labels of the issue.
 * @property {Array<{login: string}>} [assignees] - Who takes care of the issue.
 * @property {number} [comments] - How many comments the issue has.
 * @property {object} [pull_request] - Present if the issue is a pull request.
 * @property {string} [created_at] - Date.
 * @property {string} [updated_at] - Date of the last change.
 */

/**
 * What these tools use from an HTTP client such as Axios.
 * @typedef {object} ApiClient
 * @property {(url: string, options?: object) => Promise<{data: unknown, headers?: {link?: unknown}}>} get - Reads.
 * @property {(url: string, data?: object, options?: object) => Promise<unknown>} post - Creates.
 * @property {(url: string, data?: object, options?: object) => Promise<unknown>} patch - Changes.
 * @property {(url: string, options?: object) => Promise<unknown>} delete - Deletes.
 */

/**
 * Retries idempotent requests and rate limits, never a write with an unknown outcome.
 * @param {{code?: string, config?: {method?: string}, response?: {status?: number}}} error - The Axios error.
 * @returns {boolean} Whether the request can be repeated safely.
 */
export function shouldRetryRequest(error) {
  return (
    axiosRetry.isIdempotentRequestError(/** @type {import("axios").AxiosError} */ (error)) ||
    error.response?.status === 429
  );
}

/**
 * Tools for interacting with the GitHub API.
 */
export default class GithubTools {
  #GITHUB_API_URL = "https://api.github.com";

  /** @type {ApiClient} */
  #client;

  #gitTools;

  /**
   * Initializes a GitHub client with finite request timeouts.
   * @param {object} [options] - Injectable transport and repository resolver.
   * @param {ApiClient} [options.client] - Offline or custom HTTP transport.
   * @param {{getCurrentRepo: () => Promise<string>}} [options.gitTools] - Repository resolver.
   */
  constructor({ client, gitTools } = {}) {
    this.#client =
      client ||
      axios.create({
        timeout: 30000,
        baseURL: this.#GITHUB_API_URL,
        headers: {
          Accept: "application/vnd.github.v3+json",
        },
      });

    if (!client)
      axiosRetry(/** @type {import("axios").AxiosInstance} */ (this.#client), {
        retries: 3,
        retryDelay: axiosRetry.exponentialDelay,
        retryCondition: shouldRetryRequest,
      });

    this.#gitTools = gitTools || new GitTools();
  }

  /**
   * Retrieves the authentication headers using the GITHUB_TOKEN environment variable.
   * @returns {Promise<{Authorization: string}>} The headers object.
   * @throws {Error} If GITHUB_TOKEN is not configured.
   */
  async #getHeaders() {
    const token = environmentVariable("GITHUB_TOKEN");
    if (!token) {
      throw new Error("GITHUB_TOKEN is not configured.");
    }
    return { Authorization: `token ${token}` };
  }

  /**
   * Resolves a repository identifier to a standard "owner/repo" format.
   * @param {string} repo The repository URL or identifier.
   * @returns {string} The resolved repository name.
   */
  #resolveRepo(repo) {
    const raw = repo || "";
    return raw
      .replace("git@github.com:", "")
      .replace("https://github.com/", "")
      .replace(/\.git$/, "");
  }

  /**
   * Prepares the repository identifier and authentication headers for a request.
   * @param {string|null} [repo] The repository identifier.
   * @returns {Promise<{targetRepo: string, headers: object}>} The prepared request data.
   */
  async #prepareRequest(repo) {
    const targetRepo = repo ? this.#resolveRepo(repo) : await this.#gitTools.getCurrentRepo();

    if (!targetRepo) {
      throw new Error("Could not resolve target repository.");
    }

    const headers = await this.#getHeaders();
    return { targetRepo, headers };
  }

  /**
   * Gets the details of the currently authenticated user.
   * @returns {Promise<{login: string}>} The user data.
   */
  async getAuthenticatedUser() {
    const headers = await this.#getHeaders();
    const { data } = await this.#client.get("/user", { headers });
    return /** @type {{login: string}} */ (data);
  }

  /**
   * Lists issues for a given repository.
   * @param {string|null} [repo] The repository identifier.
   * @returns {Promise<ApiEntry[]>} A list of issues.
   */
  async listIssues(repo) {
    const { targetRepo, headers } = await this.#prepareRequest(repo);
    return this.#getPages(`/repos/${targetRepo}/issues`, headers, { state: "open", sort: "created", direction: "asc" });
  }

  /**
   * Lists the open issues with what the model needs to understand them. The API adds about 4 KB of addresses
   * and identifiers to each one.
   * @param {string|null} [repo] The repository identifier.
   * @returns {Promise<Array<object>>} A summary of each issue, with its complete text.
   */
  async summarizeIssues(repo) {
    const issues = await this.listIssues(repo);
    return issues.map((issue) => ({
      number: issue.number,
      title: issue.title,
      // GitHub lists pull requests as issues.
      pull_request: issue.pull_request ? true : undefined,
      author: issue.user?.login,
      labels: issue.labels?.map((label) => (typeof label === "string" ? label : label.name)),
      assignees: issue.assignees?.map(({ login }) => login),
      comments: issue.comments,
      created: issue.created_at,
      updated: issue.updated_at,
      body: issue.body ?? undefined,
    }));
  }

  /**
   * Collects paginated list results, refusing unbounded or malformed responses.
   * @param {string} url - The fixed API resource path.
   * @param {object} headers - Authentication headers.
   * @param {object} [params] - Additional list parameters.
   * @returns {Promise<ApiEntry[]>} All entries from the finite traversal.
   */
  async #getPages(url, headers, params = {}) {
    const entries = [];
    for (let page = 1; page <= 1000; page += 1) {
      // Only reads can be cancelled: nobody would know whether a cancelled write was published.
      const options = { headers, params: { ...params, per_page: 100, page }, signal: currentSignal() };
      const response = await this.#client.get(url, options);
      if (!Array.isArray(response.data)) throw new Error("Invalid GitHub list response");
      entries.push(...response.data);
      const link = response.headers?.link;
      if (link ? !/rel="next"/.test(String(link)) : response.data.length < 100) return entries;
    }
    throw new Error("GitHub pagination exceeded 1000 pages");
  }

  /**
   * Creates a new issue in a repository.
   * @param {string} title The title of the issue.
   * @param {string} body The body text of the issue.
   * @param {string|null} [repo] The repository identifier.
   * @returns {Promise<string>} A success message.
   */
  async createIssue(title, body, repo) {
    const { targetRepo, headers } = await this.#prepareRequest(repo);
    const { data } = Object(await this.#client.post(`/repos/${targetRepo}/issues`, { title, body }, { headers }));
    return `Issue #${data.number} created successfully.`;
  }

  /**
   * Edits an existing issue.
   * @param {number|string} issueNumber The issue number to edit.
   * @param {string|null} [repo] The repository identifier.
   * @param {string} [title] The new title for the issue.
   * @param {string} [body] The new body for the issue.
   * @returns {Promise<string>} A success message.
   */
  async editIssue(issueNumber, repo, title, body) {
    const { targetRepo, headers } = await this.#prepareRequest(repo);
    const data = {};
    if (title) {
      data.title = title;
    }
    if (body) {
      data.body = body;
    }

    await this.#client.patch(`/repos/${targetRepo}/issues/${issueNumber}`, data, { headers });
    return `Issue #${issueNumber} edited successfully.`;
  }

  /**
   * Closes an existing issue.
   * @param {number|string} issueNumber The issue number to close.
   * @param {string|null} [repo] The repository identifier.
   * @returns {Promise<string>} A success message.
   */
  async closeIssue(issueNumber, repo) {
    const { targetRepo, headers } = await this.#prepareRequest(repo);
    await this.#client.patch(`/repos/${targetRepo}/issues/${issueNumber}`, { state: "closed" }, { headers });
    return `Issue #${issueNumber} closed successfully.`;
  }

  /**
   * Posts a comment to an issue.
   * @param {number|string} issueNumber The issue number to comment on.
   * @param {string} body The content of the comment.
   * @param {string|null} [repo] The repository identifier.
   * @returns {Promise<string>} A success message.
   */
  async postComment(issueNumber, body, repo) {
    const { targetRepo, headers } = await this.#prepareRequest(repo);

    const cleanIssueNumber = String(issueNumber).replace(/\D/g, "");
    if (!cleanIssueNumber) {
      throw new Error("Invalid issue number provided.");
    }

    if (!body || typeof body !== "string" || body.trim() === "") {
      throw new Error("Comment body must be a non-empty string.");
    }

    await this.#client.post(
      `/repos/${targetRepo}/issues/${cleanIssueNumber}/comments`,
      { body: body.trim() },
      { headers },
    );
    return `Comment posted to issue #${cleanIssueNumber}.`;
  }

  /**
   * Adds a label to an issue.
   * @param {number|string} issueNumber The issue number to label.
   * @param {string} label The label to add.
   * @param {string|null} [repo] The repository identifier.
   * @returns {Promise<string>} A success message.
   */
  async addLabel(issueNumber, label, repo) {
    const { targetRepo, headers } = await this.#prepareRequest(repo);
    await this.#client.post(`/repos/${targetRepo}/issues/${issueNumber}/labels`, { labels: [label] }, { headers });
    return `Label '${label}' added to issue #${issueNumber}.`;
  }

  /**
   * Removes a label from an issue.
   * @param {number|string} issueNumber The issue number to modify.
   * @param {string} label The label to remove.
   * @param {string|null} [repo] The repository identifier.
   * @returns {Promise<string>} A success message.
   */
  async removeLabel(issueNumber, label, repo) {
    const { targetRepo, headers } = await this.#prepareRequest(repo);
    await this.#client.delete(`/repos/${targetRepo}/issues/${issueNumber}/labels/${encodeURIComponent(label)}`, {
      headers,
    });
    return `Label '${label}' removed from issue #${issueNumber}.`;
  }

  /**
   * Retrieves comments for a specific issue.
   * @param {number|string} issueNumber The issue number.
   * @param {string|null} [repo] The repository identifier.
   * @returns {Promise<ApiEntry[]>} A list of comments.
   */
  async getIssueComments(issueNumber, repo) {
    const { targetRepo, headers } = await this.#prepareRequest(repo);
    return this.#getPages(`/repos/${targetRepo}/issues/${issueNumber}/comments`, headers);
  }
}
