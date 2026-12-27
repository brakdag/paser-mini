import { test } from "node:test";
import assert from "node:assert/strict";
import { inspect } from "node:util";
import { AxiosError } from "axios";
import GeminiAdapter from "../src/infrastructure/gemini/adapter.js";
import CompatibleAdapter from "../src/infrastructure/compatible/adapter.js";
import InspectTools from "../src/tools/inspectTools.js";
import { commandEnvironment } from "../src/shared/environment.js";
import describeError from "../src/utils/describeError.js";
import stub from "./stub.js";

const SECRET = "test-secret-value";

/**
 * Sends one message through a transport that rejects it with HTTP 400.
 * @param {import("node:test").TestContext} t - Test owning the environment change.
 * @returns {Promise<{error: Error, request: object}>} Public error and the dispatched request.
 */
async function rejectedRequest(t) {
  const previous = process.env.GEMINI_API_KEY;
  t.after(() => {
    if (previous === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previous;
  });
  process.env.GEMINI_API_KEY = SECRET;
  const adapter = new GeminiAdapter({
    ui: stub({}),
    configManager: {
      get(_key, fallback) {
        return fallback;
      },
    },
  });
  let request;
  /**
   * Rejects every request, keeping its configuration.
   * @param {object} config - Axios request configuration.
   */
  adapter.client.defaults.adapter = async (config) => {
    request = config;
    throw new AxiosError(
      "Rejected",
      "ERR_BAD_REQUEST",
      config,
      {},
      {
        status: 400,
        statusText: "Bad Request",
        headers: {},
        config,
        data: { error: { message: "Invalid argument" } },
      },
    );
  };
  const error = await adapter.sendMessage("Hello").then(
    () => assert.fail("Expected a rejection"),
    (reason) => reason,
  );
  return { error, request };
}

test("Gemini authenticates with a header and keeps the key out of the URL", async (t) => {
  const { request } = await rejectedRequest(t);
  assert.equal(request.headers["x-goog-api-key"], SECRET);
  assert.doesNotMatch(request.url, new RegExp(SECRET));
});

test("fatal error reports keep the diagnosis without the request credentials", async (t) => {
  const { error } = await rejectedRequest(t);
  const fatal = new AggregateError([error], "Turn failed");
  assert.match(inspect(fatal, { depth: null }), new RegExp(SECRET), "The error object itself holds the credential");
  const report = describeError(fatal);
  assert.doesNotMatch(report, new RegExp(SECRET));
  assert.match(report, /Turn failed[\s\S]*Invalid argument[\s\S]*HTTP 400/);
});

test("error reports accept cycles and values that are not errors", () => {
  const error = new Error("Loop");
  error.cause = error;
  assert.match(describeError(error), /Loop/);
  assert.equal(describeError("plain"), "plain");
  assert.equal(describeError({ code: 7 }), "{ code: 7 }");
});

test("commands do not receive a credential whose name the user chose", (t) => {
  t.after(() => delete process.env.MY_SERVER_KEY);
  process.env.MY_SERVER_KEY = SECRET;
  const settings = {
    compatible_base_url: "http://127.0.0.1:9/v1",
    model_name: "local",
    compatible_api_key_env: "MY_SERVER_KEY",
  };
  const adapter = new CompatibleAdapter({
    ui: stub({}),
    configManager: {
      get(key, fallback) {
        return settings[key] ?? fallback;
      },
    },
  });
  assert.equal(adapter.apiKey, SECRET);
  assert.equal(commandEnvironment().MY_SERVER_KEY, undefined);
  assert.equal(commandEnvironment().PATH, process.env.PATH);
});

test("the debugged program does not receive the credentials", async () => {
  const environments = [];
  const inspector = new InspectTools({
    spawnProcess(_command, _args, options) {
      environments.push(options.env);
      throw new Error("not started");
    },
  });
  await assert.rejects(inspector.inspect("src/main.js"), /not started/);
  assert.equal(environments[0].PATH, process.env.PATH);
  assert.equal(environments[0].GEMINI_API_KEY, undefined);
  assert.ok(process.env.GEMINI_API_KEY);
});
