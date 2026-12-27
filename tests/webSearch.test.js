import { test } from "node:test";
import assert from "node:assert/strict";
import WebTools from "../src/tools/webTools.js";

/** Page of results about captchas, as elinks writes it. */
const RESULTS = Array.from(
  { length: 6 },
  (_, index) =>
    `   ${index + 1}. What is a CAPTCHA?\n      How a robot check works.\n      www.example${index}.com/captcha\n`,
).join("");
const CHALLENGE = "Unfortunately, bots use DuckDuckGo too.\nPlease complete the captcha: https://duckduckgo.com/help\n";

/**
 * Searches with simulated pages.
 * @param {Record<string, string|Error>} pages - Answer of each search engine.
 * @returns {Promise<{result: Promise<string>, visited: string[]}>} Result and engines used.
 */
async function search(pages) {
  const visited = [];
  const tools = new WebTools({
    configManager: {
      get(_key, fallback) {
        return fallback;
      },
    },
    async executor(_command, args) {
      const engine = Object.keys(pages).find((name) => args.at(-1).includes(name));
      visited.push(engine);
      const page = pages[engine];
      if (page instanceof Error) throw page;
      return { stdout: page };
    },
  });
  const result = tools.searchWeb("what is a captcha");
  await result.catch(() => {});
  return { result, visited };
}

test("results about captchas are results", async () => {
  const { result, visited } = await search({ duckduckgo: RESULTS, brave: "" });
  assert.equal(await result, RESULTS);
  assert.deepEqual(visited, ["duckduckgo"]);
});

[CHALLENGE, "", " \n", new Error("no network")].forEach((page) => {
  test(`the other engine is used after ${JSON.stringify(String(page).slice(0, 20))}`, async () => {
    const { result, visited } = await search({ duckduckgo: page, brave: RESULTS });
    assert.equal(await result, RESULTS);
    assert.deepEqual(visited, ["duckduckgo", "brave"]);
  });
});

test("a search fails if both engines ask for a captcha", async () => {
  const { result } = await search({ duckduckgo: CHALLENGE, brave: "Robot Check" });
  await assert.rejects(result, /All search methods failed/);
});

test("a short page without a captcha is an answer", async () => {
  const { result } = await search({ duckduckgo: "No results for this search.", brave: RESULTS });
  assert.equal(await result, "No results for this search.");
});
