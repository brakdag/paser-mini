import { test } from "node:test";
import assert from "node:assert/strict";
import { AxiosError } from "axios";
import ApiCommunicator from "../src/core/apiCommunicator.js";
import stub from "./stub.js";

const providers = [
  "gemini",
  "nvidia",
  "cohere",
  "zai",
  "groq",
  "cerebras",
  "cloudflare",
  "openrouter",
  "huggingface",
  "zenmux",
];
const data = {
  choices: [{ message: { content: "Answer" } }],
  candidates: [{ content: { parts: [{ text: "Answer" }] } }],
  message: { content: [{ text: "Answer" }] },
};

/**
 * Builds a provider with a fake Axios transport beneath all interceptors.
 * @param {string} provider - Module name.
 * @param {(config: object, count: number) => Promise<object>} transport - Simulated wire response.
 * @returns {Promise<object>} Adapter, communicator, clock and captured dispatches.
 */
async function fixture(provider, transport) {
  const { default: Adapter } = await import(`../src/infrastructure/${provider}/adapter.js`);
  const settings = { rpm_limit: 60000000 };
  const adapter = new Adapter({
    ui: { displayInfo() {}, displayError() {} },
    configManager: {
      get(key, fallback) {
        return settings[key] ?? fallback;
      },
    },
  });
  adapter.injectMessage("user", "Earlier context");
  adapter.injectMessage("assistant", "Earlier answer");
  const before = structuredClone(adapter.getHistory());
  const dispatches = [];
  const waits = [];
  let elapsed = 0;
  adapter.retryHandler.maxDelay = 0;
  /** @returns {number} Simulated monotonic time. */
  adapter.retryHandler.now = () => elapsed;
  /** @returns {number} Fixed time for HTTP date headers. */
  adapter.retryHandler.wallNow = () => Date.UTC(2026, 10, 9);
  /**
   * @param {number} ms - Scheduled delay.
   * @param {AbortSignal} signal - Request cancellation.
   * @returns {Promise<void>} Simulated completion.
   */
  adapter.retryHandler.sleep = async (ms, signal) => {
    signal.throwIfAborted();
    waits.push(ms);
    elapsed += ms;
  };
  const { client } = adapter;
  /**
   * @param {object} config - Wire request.
   * @returns {Promise<object>} Simulated Axios response.
   */
  client.defaults.adapter = async (config) => {
    dispatches.push(config);
    const result = await transport(config, dispatches.length);
    return { data: result, status: 200, statusText: "OK", headers: {}, config };
  };
  const api = new ApiCommunicator(adapter, stub({}));
  return { adapter, api, before, dispatches, waits, settings };
}

/**
 * Makes an HTTP or network failure with headers retained through Axios and provider wrappers.
 * @param {object} config - Axios request configuration.
 * @param {number|string} status - HTTP status or network code.
 * @param {object} [headers] - Server retry instructions.
 * @returns {AxiosError} Transport failure.
 */
function failure(config, status, headers = {}) {
  const response =
    typeof status === "number" ? { status, statusText: "Unavailable", data: {}, headers, config } : undefined;
  return new AxiosError(
    "Simulated failure",
    typeof status === "string" ? status : undefined,
    config,
    undefined,
    response,
  );
}

providers.forEach((provider) => {
  [429, 503, "ECONNRESET", 401].forEach((status) => {
    test(`${provider}: ${status} has one bounded set of wire attempts`, { timeout: 1500 }, async () => {
      const h = await fixture(provider, async (config) => {
        throw failure(config, status);
      });
      h.adapter.retryHandler.maxRetries = 3;
      await assert.rejects(h.api.send("Current question"));
      assert.equal(h.dispatches.length, status === 401 ? 1 : 3);
      assert.equal(h.waits.length, status === 401 ? 0 : 2);
      assert.deepEqual(h.adapter.getHistory(), h.before);
      assert.equal(h.api.pendingRequest, null);
    });
  });

  test(`${provider}: honors server delay and records one successful exchange`, { timeout: 1500 }, async () => {
    const h = await fixture(provider, async (config, count) => {
      if (count === 1) throw failure(config, 429, { "Retry-After": "7" });
      return data;
    });
    assert.equal(await h.api.send("Current question"), "Answer");
    assert.deepEqual(h.waits, [7000]);
    assert.equal(h.dispatches.length, 2);
    assert.equal(h.adapter.getHistory().length, h.before.length + 2);
    assert.ok(h.dispatches.every((config) => config.signal instanceof AbortSignal));
  });

  test(`${provider}: cancellation reaches an active transport and preserves context`, { timeout: 1500 }, async () => {
    let started;
    const ready = new Promise((resolve) => {
      started = resolve;
    });
    const h = await fixture(
      provider,
      (config) =>
        new Promise((resolve, reject) => {
          config.signal.addEventListener("abort", () => reject(config.signal.reason), { once: true });
          started();
        }),
    );
    const rejected = assert.rejects(h.api.send("Cancel me"), { name: "UserInterruptException" });
    await ready;
    h.api.cancelPendingRequest();
    await rejected;
    assert.equal(h.dispatches.length, 1);
    assert.deepEqual(h.waits, []);
    assert.deepEqual(h.adapter.getHistory(), h.before);
  });

  test(`${provider}: cancellation discards even a transport that responds late`, { timeout: 1500 }, async () => {
    let started;
    const ready = new Promise((resolve) => {
      started = resolve;
    });
    const deferred = Promise.withResolvers();
    const response = deferred.promise;
    const h = await fixture(provider, async () => data);
    const { client } = h.adapter;
    /**
     * Bypasses Axios cancellation to verify the adapter's own late-result guard.
     * @param {string} _url - Endpoint.
     * @param {object} _payload - Request payload.
     * @param {object} config - Transport options.
     * @returns {Promise<object>} Response even after abort.
     */
    client.post = async (_url, _payload, config) => {
      h.dispatches.push(config);
      started();
      return { data: await response };
    };
    const rejected = assert.rejects(h.api.send("Cancel me"), { name: "UserInterruptException" });
    await ready;
    h.api.cancelPendingRequest();
    await assert.rejects(h.api.send("Overlapping request"), /already active/u);
    deferred.resolve(data);
    await rejected;
    assert.equal(h.dispatches.length, 1);
    assert.deepEqual(h.adapter.getHistory(), h.before);
    assert.equal(await h.api.send("Next request"), "Answer");
  });

  test(`${provider}: cancellation stops backoff and rate-limit waits`, { timeout: 1500 }, async () => {
    const h = await fixture(provider, async (config) => {
      throw failure(config, 503);
    });
    /**
     * @param {number} _ms - Scheduled delay.
     * @param {AbortSignal} signal - Request cancellation.
     * @returns {Promise<void>} Cancellation of the wait.
     */
    h.adapter.retryHandler.sleep = async (_ms, signal) => {
      h.api.cancelPendingRequest();
      signal.throwIfAborted();
    };
    await assert.rejects(h.api.send("Cancel backoff"), { name: "UserInterruptException" });
    assert.equal(h.dispatches.length, 1);
    assert.deepEqual(h.adapter.getHistory(), h.before);
    h.settings.rpm_limit = 1;
    h.adapter.lastRequestTime = Date.now();
    const rejected = assert.rejects(h.api.send("Cancel rate wait"), { name: "UserInterruptException" });
    h.api.cancelPendingRequest();
    await rejected;
    assert.equal(h.dispatches.length, 1);
    assert.deepEqual(h.adapter.getHistory(), h.before);
  });

  test(`${provider}: deadline includes rate waits and aborts the active wire request`, { timeout: 1500 }, async (t) => {
    const ready = Promise.withResolvers();
    const h = await fixture(
      provider,
      (config) =>
        new Promise((resolve, reject) => {
          config.signal.addEventListener("abort", () => reject(config.signal.reason), { once: true });
          ready.resolve(undefined);
        }),
    );
    t.mock.timers.enable({ apis: ["setTimeout"] });
    h.adapter.retryHandler.maxElapsedMs = 100;
    const expiredTransport = assert.rejects(h.api.send("Timeout transport"), { name: "TimeoutError" });
    await ready.promise;
    t.mock.timers.tick(100);
    await expiredTransport;
    assert.equal(h.dispatches.length, 1);
    assert.deepEqual(h.adapter.getHistory(), h.before);
    h.settings.rpm_limit = 1;
    h.adapter.lastRequestTime = Date.now();
    const expiredWait = assert.rejects(h.api.send("Timeout rate wait"), { name: "TimeoutError" });
    t.mock.timers.tick(100);
    await expiredWait;
    assert.equal(h.dispatches.length, 1);
    assert.deepEqual(h.adapter.getHistory(), h.before);
  });
});

/**
 * Answers a request to Gemini with a 429, as in its documentation and forum.
 * @param {object} config - Request.
 * @param {unknown} details - Additional information of the error.
 * @returns {AxiosError} Transport failure.
 */
function quotaFailure(config, details) {
  const error = failure(config, 429);
  error.response.data = { error: { code: 429, message: "You exceeded your current quota", details } };
  return error;
}

const RETRY_INFO = { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "41.2s" };

test("Gemini waits what it asks for in the body when the limit is per minute", async () => {
  const violations = [{ quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier", quotaValue: "10" }];
  const details = [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations }, RETRY_INFO];
  const h = await fixture("gemini", async (config, count) => {
    if (count === 1) throw quotaFailure(config, details);
    return data;
  });
  assert.equal(await h.api.send("Question"), "Answer");
  assert.deepEqual(h.waits, [41200]);
});

test("Gemini does not wait when the quota of the day is over, even if it asks to", async () => {
  const quotaDimensions = { model: "gemini-2.5-flash", location: "global" };
  const violations = [
    { quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier", quotaDimensions, quotaValue: "250" },
  ];
  const details = [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations }, RETRY_INFO];
  const h = await fixture("gemini", async (config) => {
    throw quotaFailure(config, details);
  });
  await assert.rejects(h.api.send("Question"), {
    name: "APIError",
    message:
      "The daily quota of gemini-2.5-flash is used up (250). It resets at midnight Pacific time. Go on with another model with /models, or with another provider with /connect",
    canRetry: false,
  });
  assert.equal(h.dispatches.length, 1);
  assert.deepEqual(h.waits, []);
});

/** Quota of a real error of the free plan, which is the same for any request. */
const TOKENS_PER_MINUTE = {
  quotaId: "GenerateContentInputTokensPerModelPerMinute-FreeTier",
  quotaDimensions: { location: "global", model: "gemini-flash-lite" },
  quotaValue: "250000",
};

/** @type {Array<[string, number, number[]]>} */
const requestSizes = [
  ["with less tokens than a minute gives waits for the next one", 100_000, [41200]],
  ["with more tokens than a minute gives is sent shorter, without waiting", 1_200_000, []],
];
requestSizes.forEach(([name, length, waits]) => {
  test(`Gemini: a request ${name}`, async () => {
    const violations = [TOKENS_PER_MINUTE];
    const details = [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations }, RETRY_INFO];
    const sizes = [];
    const h = await fixture("gemini", async (config, count) => {
      sizes.push(config.data.length);
      if (count === 1) throw quotaFailure(config, details);
      return data;
    });
    h.adapter.injectMessage("user", `Read this: ${"word ".repeat(length / 5)}`);
    h.adapter.injectMessage("model", "Done");
    assert.equal(await h.api.send("Question"), "Answer");
    assert.deepEqual(h.waits, waits);
    assert.equal(sizes.length, 2);
    // About 3.5 characters for each token.
    assert.ok(waits.length ? sizes[1] === sizes[0] : sizes[1] < 250_000 * 3.5, sizes.join());
    assert.ok(JSON.stringify(h.adapter.getHistory()).length > length);
  });
});

[
  null,
  "text",
  [null, "text", {}],
  [{ "@type": "x/google.rpc.QuotaFailure" }, { "@type": "x/google.rpc.RetryInfo" }],
].forEach((details) => {
  test(`Gemini retries as usual with unexpected details: ${JSON.stringify(details)}`, async () => {
    const h = await fixture("gemini", async (config, count) => {
      if (count === 1) throw quotaFailure(config, details);
      return data;
    });
    assert.equal(await h.api.send("Question"), "Answer");
    assert.equal(h.waits.length, 1);
  });
});
