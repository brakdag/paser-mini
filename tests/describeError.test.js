import { test } from "node:test";
import assert from "node:assert/strict";
import { MissingCredentialError } from "../src/shared/exceptions.js";
import describeError from "../src/utils/describeError.js";

test("an expected error only shows its explanation, and a defect also where it is", (t) => {
  const { PASER_MINI_LOG_LEVEL } = process.env;
  t.after(() => {
    process.env.PASER_MINI_LOG_LEVEL = PASER_MINI_LOG_LEVEL;
  });
  process.env.PASER_MINI_LOG_LEVEL = "off";
  const expected = new MissingCredentialError(["GROQ_API_KEY"]);
  assert.equal(
    describeError(expected),
    "Missing credentials: GROQ_API_KEY. Set it in the environment or in .env and restart.",
  );
  const cause = Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
  assert.equal(
    describeError(new Error("Cannot read configuration: a.json", { cause })),
    "Cannot read configuration: a.json\nCaused by: EACCES: permission denied",
  );
  assert.match(describeError(new TypeError("x is not a function")), /^TypeError: x is not a function\n\s+at /);
  assert.match(describeError(new Error("")), /^Error\n?\s+at /);
  process.env.PASER_MINI_LOG_LEVEL = "debug";
  assert.match(describeError(expected), /^MissingCredentialError: .*\n\s+at /);
});
