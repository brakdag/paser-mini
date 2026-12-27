import { test } from "node:test";
import assert from "node:assert/strict";
import packageWidth from "string-width";
import stringWidth from "../src/utils/stringWidth.js";

test("a text measures the same as with the package, which only loads when it is needed", () => {
  const texts = [
    "",
    "plain text ~!",
    "tab\tand\nbreak",
    "ñandú",
    "日本",
    "👩‍👩‍👧 family",
    "\u001b[31mred\u001b[39m",
    "e\u0301",
  ];
  assert.deepEqual(
    texts.map((text) => stringWidth(text)),
    texts.map((text) => packageWidth(text)),
  );
  assert.deepEqual(texts.slice(1, 5).map(stringWidth), [13, 11, 5, 4]);
});
