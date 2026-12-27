import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import WebTools from "../src/tools/webTools.js";
import ConfigManager from "../src/shared/configManager.js";

let tempDir;

before(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "paser-web-tools-test-"));
});

after(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});

/**
 * Creates a minimal ConfigManager-compatible test double.
 * @param {object} [fetchHeaders] Header maps by site.
 * @returns {object} Configuration test double.
 */
function fakeConfigManager(fetchHeaders = {}) {
  return {
    get(key, fallback) {
      return key === "fetch_headers" ? fetchHeaders : fallback;
    },
  };
}

/**
 * Starts a local server that answers with text and records the requests.
 * @param {import("node:test").TestContext} t Cleanup owner.
 * @param {string} [location] Address of another site, to redirect the path /away to it.
 * @returns {Promise<{origin: string, received: object[]}>} Its address and the headers of each request.
 */
async function startSite(t, location) {
  const received = [];
  const server = createServer((request, response) => {
    received.push(request.headers);
    if (request.url === "/away") response.writeHead(302, { location });
    else if (request.url === "/near") response.writeHead(302, { location: "/end" });
    else response.writeHead(200, { "content-type": "text/plain" });
    response.end("content");
  });
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(undefined));
  });
  t.after(() => server.close());
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  return { origin: `http://127.0.0.1:${port}`, received };
}

/**
 * Creates an Axios-compatible fake and records requests.
 * @param {object} responseOrHandler Fixed response or request handler.
 * @returns {object} HTTP fake with a call log.
 */
function fakeHttp(responseOrHandler) {
  const calls = [];
  return {
    calls,
    async get(url, options) {
      calls.push({ url, options });
      return typeof responseOrHandler === "function"
        ? responseOrHandler(url, options, calls.length)
        : responseOrHandler;
    },
  };
}

describe("configured web headers", () => {
  it("reach only their site, identified by protocol, host and port", async () => {
    const http = fakeHttp({ headers: { "content-type": "text/plain" }, data: "content" });
    const configManager = fakeConfigManager({
      "api.example.test": { "X-Token": "default protocol" },
      "https://Other.test:443/path": { "X-Token": "normalized" },
      "http://localhost:3000": { "X-Token": "port" },
    });
    const pages = {
      "https://api.example.test/a?b=c": "default protocol",
      "API.example.test/a": "default protocol",
      "https://other.test/": "normalized",
      "http://localhost:3000/a": "port",
      "http://api.example.test/": undefined,
      "https://api.example.test:8443/": undefined,
      "https://example.test/": undefined,
      "https://v2.api.example.test/": undefined,
      "https://api.example.test.evil.test/": undefined,
      "https://api.example.test@evil.test/": undefined,
      "http://localhost:3001/": undefined,
    };
    await Object.keys(pages).reduce(async (previous, page) => {
      await previous;
      await new WebTools({ httpClient: http, configManager }).fetchRaw(page);
    }, Promise.resolve());
    assert.deepEqual(
      http.calls.map(({ options }) => options.headers["X-Token"]),
      Object.values(pages),
    );
  });

  ["fetchRaw", "renderWeb"].forEach((method) => {
    it(`${method} does not forward them when a page redirects to another site`, async (t) => {
      const other = await startSite(t);
      const site = await startSite(t, other.origin);
      const tools = new WebTools({
        configManager: fakeConfigManager({
          [site.origin]: { Authorization: "secret", "X-Api-Key": "secret", "X-Common": "secret", "User-Agent": "mine" },
          "*": { "X-Common": "common", "X-All": "common" },
        }),
        async executor() {
          return { stdout: "content" };
        },
      });
      await tools[method](`${site.origin}/away`);
      assert.equal(site.received[0]["x-api-key"], "secret");
      assert.equal(site.received[0]["x-common"], "secret");
      assert.equal(other.received.length, 1);
      assert.doesNotMatch(JSON.stringify(other.received), /secret/);
      assert.equal(other.received[0]["x-all"], "common");
      assert.ok(other.received[0]["user-agent"]);

      await tools[method](`${site.origin}/near`);
      assert.equal(site.received.at(-1)["x-api-key"], "secret");
    });
  });

  it("treats the headers of a call like those of its site", async (t) => {
    const other = await startSite(t);
    const site = await startSite(t, other.origin);
    const tools = new WebTools({ configManager: fakeConfigManager() });
    await tools.fetchRaw(`${site.origin}/away`, undefined, { "X-Api-Key": "secret", Accept: "text/plain" });
    assert.equal(site.received[0]["x-api-key"], "secret");
    assert.equal(other.received[0]["x-api-key"], undefined);
    assert.equal(other.received[0].accept, "text/plain");
  });

  it("explains the format instead of sending headers without a site", async () => {
    const http = fakeHttp({ headers: { "content-type": "text/plain" }, data: "content" });
    const configManager = fakeConfigManager({ "a.test": { "X-Ok": "1" }, Authorization: "secret" });
    const tools = new WebTools({ httpClient: http, configManager });
    await assert.rejects(tools.fetchRaw("https://a.test"), (error) => {
      assert.match(
        String(error),
        /must group the headers by site: \{"https:\/\/example\.com": \{"Authorization": "\.\.\."\}\}/,
      );
      assert.doesNotMatch(String(error), /secret/);
      return true;
    });
    await assert.rejects(tools.renderWeb("https://a.test"), /must group the headers by site/);
    assert.equal(http.calls.length, 0);
  });
});

describe("webTools.fetchRaw", () => {
  it("reads legacy headers without migration and preserves global precedence", async (t) => {
    const state = await fs.mkdtemp(path.join(os.tmpdir(), "paser-web-config-"));
    t.after(() => fs.rm(state, { recursive: true, force: true }));
    const globalDir = path.join(state, "global");
    const localDir = path.join(state, "local");
    await fs.mkdir(globalDir);
    await fs.mkdir(localDir);
    const localContent = JSON.stringify({ fetch_headers: { "*": { "X-Source": "legacy" } } });
    await fs.writeFile(path.join(localDir, "config.json"), localContent);
    const legacy = new ConfigManager({ globalDir, localDir });
    const http = fakeHttp({ headers: { "content-type": "text/plain" }, data: "content" });
    await new WebTools({ httpClient: http, configManager: legacy }).fetchRaw("https://example.test/legacy");
    assert.equal(http.calls[0].options.headers["X-Source"], "legacy");
    await fs.writeFile(
      path.join(globalDir, "config.json"),
      JSON.stringify({ fetch_headers: { "*": { "X-Source": "global" } } }),
    );
    const global = new ConfigManager({ globalDir, localDir });
    await new WebTools({ httpClient: http, configManager: global }).fetchRaw("https://example.test/global");
    assert.equal(http.calls[1].options.headers["X-Source"], "global");
    assert.equal(await fs.readFile(path.join(localDir, "config.json"), "utf8"), localContent);
  });

  it("matches a literal phrase including s, spaces, and special characters", async () => {
    const phrase = "stress test + (a|b)?";
    const http = fakeHttp({
      headers: { "content-type": "text/plain; charset=utf-8" },
      data: `before stress testing. Exact: ${phrase}! after.`,
    });
    const tools = new WebTools({ httpClient: http, configManager: fakeConfigManager() });

    const result = await tools.fetchRaw("https://example.test/page", phrase);

    assert.equal(result, `before stress testing. Exact: ${phrase}! after.`);
    assert.equal(http.calls.length, 1);
    const stressMatches = await tools.fetchRaw("https://example.test/page", "stress");
    assert.equal(stressMatches.split("\n---\n").length, 2);
    assert.match(stressMatches, /stress testing/);
    assert.match(stressMatches, /stress test \+ \(a\|b\)\?/);
  });

  it("combines common, site, and per-call headers, and keys the cache by effective headers", async () => {
    const http = fakeHttp((_url, _options, callNumber) => ({
      headers: { "content-type": "text/plain" },
      data: `body-${callNumber}`,
    }));
    const tools = new WebTools({
      httpClient: http,
      configManager: fakeConfigManager({
        "https://example.test": { "X-Site": "site", "X-Common": "site", "X-Replace": "site" },
        "*": { "X-Common": "common", "X-All": "common" },
      }),
    });

    assert.equal(await tools.fetchRaw("example.test", undefined, { "X-Call": "one", "X-Replace": "call" }), "body-1");
    const sent = http.calls[0].options.headers;
    assert.equal(sent["X-All"], "common");
    assert.equal(sent["X-Common"], "site");
    assert.equal(sent["X-Site"], "site");
    assert.equal(sent["X-Replace"], "call");
    assert.equal(sent["X-Call"], "one");
    assert.equal(
      await tools.fetchRaw("https://example.test", undefined, { "X-Call": "one", "X-Replace": "call" }),
      "body-1",
    );
    assert.equal(
      await tools.fetchRaw("https://example.test", undefined, { "X-Call": "two", "X-Replace": "call" }),
      "body-2",
    );
    assert.equal(http.calls.length, 2);
  });

  it("invalidates when configured global headers change and ignores header case/order", async () => {
    const globalHeaders = { "X-Token": "first" };
    const configManager = fakeConfigManager({ "example.test": globalHeaders });
    const http = fakeHttp((_url, _options, callNumber) => ({
      headers: { "content-type": "text/plain" },
      data: `body-${callNumber}`,
    }));
    const tools = new WebTools({ httpClient: http, configManager });

    assert.equal(await tools.fetchRaw("https://example.test", undefined, { "X-A": "1", "X-B": "2" }), "body-1");
    assert.equal(await tools.fetchRaw("https://example.test", undefined, { "x-b": "2", "x-a": "1" }), "body-1");
    assert.equal(http.calls.length, 1);

    globalHeaders["X-Token"] = "second";
    assert.equal(await tools.fetchRaw("https://example.test", undefined, { "X-A": "1", "X-B": "2" }), "body-2");
    assert.equal(http.calls.length, 2);
    assert.equal(http.calls[1].options.headers["X-Token"], "second");
  });

  it("expires cached content and supports an explicit refresh", async () => {
    let now = 1000;
    const http = fakeHttp((_url, _options, callNumber) => ({
      headers: { "content-type": "text/plain" },
      data: `body-${callNumber}`,
    }));
    const tools = new WebTools({
      httpClient: http,
      configManager: fakeConfigManager(),
      cacheTtlMs: 10,
      /** @returns {number} Fixed test clock value. */
      now: () => now,
    });
    assert.equal(await tools.fetchRaw("https://example.test"), "body-1");
    now += 9;
    assert.equal(await tools.fetchRaw("https://example.test"), "body-1");
    assert.equal(await tools.fetchRaw("https://example.test", undefined, "{}", { forceRefresh: true }), "body-2");
    now += 11;
    assert.equal(await tools.fetchRaw("https://example.test"), "body-3");
    assert.equal(http.calls.length, 3);
  });

  it("accepts JSON text and rejects non-text bodies and oversized responses", async () => {
    const jsonHttp = fakeHttp({ headers: { "content-type": "application/json" }, data: { value: "ok" } });
    const jsonTools = new WebTools({ httpClient: jsonHttp, configManager: fakeConfigManager() });
    assert.equal(await jsonTools.fetchRaw("https://example.test/data"), '{"value":"ok"}');

    const binaryTools = new WebTools({
      httpClient: fakeHttp({ headers: { "content-type": "application/octet-stream" }, data: "\u0000\u0001" }),
      configManager: fakeConfigManager(),
    });
    await assert.rejects(binaryTools.fetchRaw("https://example.test/binary"), /Unsupported response content type/);

    const largeTools = new WebTools({
      httpClient: fakeHttp({ headers: { "content-type": "text/plain" }, data: "123456" }),
      configManager: fakeConfigManager(),
      maxDownloadBytes: 5,
    });
    await assert.rejects(largeTools.fetchRaw("https://example.test/large"), /exceeds 5 bytes/);
  });

  it("passes the configured timeout to HTTP and propagates timeout failures", async () => {
    const http = fakeHttp(async () => {
      throw new Error("timeout of 37ms exceeded");
    });
    const tools = new WebTools({
      httpClient: http,
      configManager: fakeConfigManager(),
      fetchTimeoutMs: 37,
    });
    await assert.rejects(tools.fetchRaw("https://example.test/slow"), /timeout of 37ms exceeded/);
    assert.equal(http.calls[0].options.timeout, 37);
  });

  it("creates exclusive PDF temporaries and removes them after conversion", async () => {
    const http = fakeHttp({
      headers: { "content-type": "application/pdf" },
      data: Buffer.from("%PDF fixture"),
    });
    /**
     * Validates the PDF command's isolated temporary file and returns fixture text.
     * @param {string} command Executable name.
     * @param {string[]} args Command arguments.
     * @param {object} options Execution limits.
     * @returns {Promise<{stdout: string}>} Simulated output.
     */
    const executor = async (command, args, options) => {
      assert.equal(command, "pdftotext");
      assert.equal(options.timeout, 123);
      assert.equal((await fs.readFile(args[2])).toString(), "%PDF fixture");
      return { stdout: "converted pdf" };
    };
    const tools = new WebTools({
      httpClient: http,
      configManager: fakeConfigManager(),
      executor,
      tempDir,
      renderTimeoutMs: 123,
    });

    assert.equal(await tools.renderWeb("https://example.test/file.pdf"), "converted pdf");
    assert.deepEqual(await fs.readdir(tempDir), []);
  });

  it("renders fetched HTML from its bounded local temporary file", async () => {
    const http = fakeHttp({
      headers: { "content-type": "text/html; charset=utf-8" },
      data: Buffer.from("<html><body>fixture</body></html>"),
    });
    /**
     * Reads the local HTML fixture passed to the renderer.
     * @param {string} command Executable name.
     * @param {string[]} args Command arguments.
     * @returns {Promise<{stdout: string}>} Simulated output.
     */
    const executor = async (command, args) => {
      assert.equal(command, "elinks");
      assert.equal(await fs.readFile(args[2], "utf8"), "<html><body>fixture</body></html>");
      return { stdout: "fixture text" };
    };
    const tools = new WebTools({ httpClient: http, configManager: fakeConfigManager(), executor, tempDir });

    assert.equal(await tools.renderWeb("https://example.test/page"), "fixture text");
    assert.equal(http.calls.length, 1);
    assert.deepEqual(await fs.readdir(tempDir), []);
  });

  describe("large pages", () => {
    const LIMIT = 1024 * 1024;

    /**
     * Renders a page with a converter that returns what it received.
     * @param {string|Buffer} page Page contents.
     * @returns {Promise<string>} Result, with one character for each byte.
     */
    const render = (page) =>
      new WebTools({
        httpClient: fakeHttp({ headers: { "content-type": "text/html" }, data: Buffer.from(page) }),
        configManager: fakeConfigManager(),
        /**
         * @param {string} _command Executable name.
         * @param {string[]} args Command arguments.
         * @returns {Promise<{stdout: string}>} Contents of the temporary file.
         */
        executor: async (_command, args) => ({ stdout: await fs.readFile(args[2], "latin1") }),
        tempDir,
      }).renderWeb("https://example.test/large");

    it("does not touch a page of up to one MB", async () => {
      const page = `<script>1</script>${"x".repeat(LIMIT - 18)}`;
      assert.equal(await render(page), page);
    });

    it("removes first what is never shown, in any encoding, and explains nothing if the rest fits", async () => {
      const filler = "y".repeat(LIMIT / 4);
      const page = [
        `<p>caf`,
        Buffer.from([0xe9]), // An accented letter in Latin-1, which is not valid UTF-8.
        `</p><SCRIPT type="x">if (a < b) "</p>"; ${filler}</Script >one`,
        `<style>${filler}</style>two<!-- ${filler} -- > still hidden -->three`,
        `<svg width="1"><title>${filler}</title></svg>four<scripted>five</scripted>`,
      ];
      const visible = "<p>caf\xe9</p>onetwothreefour<scripted>five</scripted>";
      assert.equal(await render(Buffer.concat(page.map((part) => Buffer.from(part)))), visible);
    });

    it("cuts the end of a page that is still too long, and says so first", async () => {
      const result = await render(`<script>1</script>start${"x".repeat(3 * LIMIT)}end`);
      const [notice, text] = result.split("\n");
      assert.equal(
        notice,
        "[The page has 3.0 MB and only its beginning was read. To look for something in the rest, use fetch with a searchQuery.]",
      );
      assert.equal(text.length, LIMIT);
      assert.match(text, /^startx+$/);
    });

    ["<script>", "<!--", "<svg><!-- -->", "<style></style", "<!-- --><script></script>", "<"].forEach((piece) => {
      it(`reads once a page made of ${piece}`, async () => {
        const started = performance.now();
        await render(`shown${piece.repeat(Math.ceil((8 * LIMIT) / piece.length))}`);
        assert.ok(performance.now() - started < 5000, "it must not grow with the square of the size");
      });
    });
  });

  it("removes the exclusive PDF temporary when conversion fails", async () => {
    const http = fakeHttp({ headers: { "content-type": "application/pdf" }, data: Buffer.from("%PDF fixture") });
    /**
     * Checks that a PDF temporary exists before simulating converter failure.
     * @param {string} _command Executable name.
     * @param {string[]} args Command arguments.
     * @returns {Promise<never>} Rejected conversion.
     */
    const executor = async (_command, args) => {
      await fs.access(args[2]);
      throw new Error("fixture conversion failure");
    };
    const tools = new WebTools({ httpClient: http, configManager: fakeConfigManager(), executor, tempDir });

    await assert.rejects(
      tools.renderWeb("https://example.test/file.pdf"),
      /PDF conversion failed: fixture conversion failure/,
    );
    assert.deepEqual(await fs.readdir(tempDir), []);
  });
});

describe("webTools branch coverage before refactor", () => {
  it("rejects malformed header input with the stable message", async () => {
    const tools = new WebTools({ httpClient: fakeHttp({}), configManager: fakeConfigManager() });
    await assert.rejects(
      tools.fetchRaw("https://example.test", undefined, "not json"),
      /Invalid JSON format for headers/,
    );
    await assert.rejects(tools.fetchRaw("https://example.test", undefined, "[1]"), /Invalid JSON format for headers/);
  });

  it("rejects non-string bodies that are not JSON and oversized content-length headers", async () => {
    const objectTools = new WebTools({
      httpClient: fakeHttp({ headers: { "content-type": "text/plain" }, data: { value: 1 } }),
      configManager: fakeConfigManager(),
    });
    await assert.rejects(objectTools.fetchRaw("https://example.test/obj"), /Unsupported non-text response body\./);

    const lengthTools = new WebTools({
      httpClient: fakeHttp({ headers: { "content-type": "text/plain", "content-length": "999" }, data: "x" }),
      configManager: fakeConfigManager(),
      maxDownloadBytes: 5,
    });
    await assert.rejects(lengthTools.fetchRaw("https://example.test/len"), /Fetch failed: response exceeds 5 bytes\./);
  });

  it("reports no matches and truncates oversized search results", async () => {
    const tools = new WebTools({
      httpClient: fakeHttp({ headers: { "content-type": "text/plain" }, data: "plain text" }),
      configManager: fakeConfigManager(),
    });
    assert.equal(await tools.fetchRaw("https://example.test/none", "absent"), "No matches found.");

    const query = "q".repeat(3000);
    const manyTools = new WebTools({
      httpClient: fakeHttp({ headers: { "content-type": "text/plain" }, data: query.repeat(3) }),
      configManager: fakeConfigManager(),
    });
    const result = await manyTools.fetchRaw("https://example.test/many", query);
    assert.equal(result.length, 10000 + "\n\n[TRUNCATED: Too many matches. Refine your search query.]".length);
    assert.ok(result.endsWith("\n\n[TRUNCATED: Too many matches. Refine your search query.]"));
  });

  it("truncates first-chunk output above the context limit", async () => {
    const tools = new WebTools({
      httpClient: fakeHttp({ headers: { "content-type": "text/plain" }, data: "a".repeat(10001) }),
      configManager: fakeConfigManager(),
    });
    assert.equal(
      await tools.fetchRaw("https://example.test/long"),
      `${"a".repeat(10000)}\n\n[TRUNCATED: Content exceeds context limit. Use 'searchQuery' to access the remaining content.]`,
    );
  });

  it("refetches when the cached URL differs", async () => {
    const http = fakeHttp((url) => ({ headers: { "content-type": "text/plain" }, data: url }));
    const tools = new WebTools({ httpClient: http, configManager: fakeConfigManager() });
    assert.equal(await tools.fetchRaw("https://example.test/a"), "https://example.test/a");
    assert.equal(await tools.fetchRaw("https://example.test/b"), "https://example.test/b");
    assert.equal(http.calls.length, 2);
  });
});

describe("webTools.renderWeb branch coverage before refactor", () => {
  it("wraps transport failures and rejects oversized bodies", async () => {
    const failing = new WebTools({
      httpClient: fakeHttp(async () => {
        throw new Error("boom");
      }),
      configManager: fakeConfigManager(),
    });
    await assert.rejects(failing.renderWeb("https://example.test"), /^Error: Fetch failed: boom$/);

    const large = new WebTools({
      httpClient: fakeHttp({ headers: { "content-type": "text/html" }, data: Buffer.from("123456") }),
      configManager: fakeConfigManager(),
      maxDownloadBytes: 5,
    });
    await assert.rejects(large.renderWeb("https://example.test"), /Fetch failed: response exceeds 5 bytes\./);
  });

  it("rejects unsupported content types, including a missing one", async () => {
    const binary = new WebTools({
      httpClient: fakeHttp({ headers: { "content-type": "image/png" }, data: Buffer.from("png") }),
      configManager: fakeConfigManager(),
    });
    await assert.rejects(binary.renderWeb("https://example.test/i"), /Unsupported response content type: image\/png\./);

    const missing = new WebTools({
      httpClient: fakeHttp({ headers: {}, data: Buffer.from("raw") }),
      configManager: fakeConfigManager(),
    });
    await assert.rejects(missing.renderWeb("https://example.test/m"), /Unsupported response content type: unknown\./);
  });

  it("detects PDFs by magic bytes and reports HTML conversion failures", async () => {
    const seen = [];
    /**
     * Records converter invocations and fails the HTML converter.
     * @param {string} command Executable name.
     * @param {string[]} args Command arguments.
     * @returns {Promise<{stdout: string}>} Simulated output or rejected conversion.
     */
    const executor = async (command, args) => {
      seen.push(command);
      await fs.access(args.at(-1));
      if (command === "elinks") throw new Error("fixture html failure");
      return { stdout: "unused" };
    };
    const pdf = new WebTools({
      httpClient: fakeHttp({ headers: { "content-type": "application/octet-stream" }, data: Buffer.from("%PDF-1.4") }),
      configManager: fakeConfigManager(),
      /**
       * Records the PDF converter call and returns its limits as text.
       * @param {string} command Executable name.
       * @param {string[]} args Command arguments.
       * @param {object} options Execution limits.
       * @returns {Promise<{stdout: string}>} Simulated output.
       */
      executor: async (command, args, options) => {
        seen.push(command);
        return { stdout: `pdf:${options.maxBuffer}:${args.length}` };
      },
      tempDir,
    });
    assert.equal(await pdf.renderWeb("https://example.test/magic"), `pdf:${10 * 1024 * 1024}:4`);

    const html = new WebTools({
      httpClient: fakeHttp({ headers: { "content-type": "text/html" }, data: Buffer.from("<p>x</p>") }),
      configManager: fakeConfigManager(),
      executor,
      tempDir,
    });
    await assert.rejects(html.renderWeb("https://example.test/h"), /^Error: Rendering failed: fixture html failure$/);
    assert.deepEqual(seen, ["pdftotext", "elinks"]);
    assert.deepEqual(await fs.readdir(tempDir), []);
  });
});
