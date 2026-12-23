import { test } from "node:test";
import assert from "node:assert/strict";
import SmartToolParser from "../src/core/smartParser.js";

const parser = new SmartToolParser();

[".", ".\n\nThen I continue", "\n- list item", "\n`note`", "\n(note)"].forEach((suffix) => {
  test(`M06 prose after a call is not code: ${JSON.stringify(suffix)}`, () => {
    const source = `Əread("a.txt")${suffix}`;
    const [call] = parser.extractToolCalls(source);
    assert.equal(call.error, null);
    assert.deepEqual(call.data, { name: "read", args: { path: "a.txt" } });
    assert.equal(parser.cleanResponse(source), suffix);
  });
});

['read("a")?.x', 'read("a").x', 'read("a")\nread("b")', 'read("a")\n)', 'read("a"; read("b")'].forEach((source) => {
  test(`M06 code continuations are still rejected: ${JSON.stringify(source)}`, () => {
    assert.equal(parser.extractToolCalls(`Ə${source}`)[0].data, null);
  });
});
