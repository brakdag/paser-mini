import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiError } from "../src/shared/exceptions.js";

test("ApiError keeps the APIError name and only defines the optional fields it was given", () => {
  const response = { status: 429, data: { message: "slow down" } };
  const cause = new Error("transport");
  const full = new ApiError("quota", { response, code: "ERR_BAD", cause });
  assert.ok(full instanceof Error);
  assert.equal(full.name, "APIError");
  assert.equal(full.message, "quota");
  assert.equal(full.response, response);
  assert.equal(full.code, "ERR_BAD");
  assert.equal(full.cause, cause);

  const bare = new ApiError("plain");
  assert.equal(bare.name, "APIError");
  assert.equal(bare.response, undefined);
  assert.equal(bare.code, undefined);
  assert.equal(Object.hasOwn(bare, "cause"), false);
});
