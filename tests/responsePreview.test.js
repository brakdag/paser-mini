import { test } from "node:test";
import assert from "node:assert/strict";
import ResponsePreview from "../src/core/responsePreview.js";

/**
 * Minimal terminal emulator for the sequences used by the preview.
 * @param {number} columns - Screen width.
 * @param {number} rows - Screen height.
 * @returns {object} Fake TTY with its visible lines.
 */
function terminal(columns, rows) {
  const lines = ["previous", ""];
  let y = 1;
  let x = 0;
  return {
    isTTY: true,
    columns,
    rows,
    writes: 0,
    /** @returns {string[]} Rows below the previous output. */
    screen: () => lines.slice(1).map((line) => line.trimEnd()),
    /** @returns {string} Row printed before the preview. */
    history: () => lines[0],
    /** @param {string} data - Terminal output. */
    write(data) {
      this.writes += 1;
      // eslint-disable-next-line no-control-regex -- Terminal escape sequences are the subject under test.
      Array.from(data.matchAll(/\x1b\[\d*[A-Z]|[\s\S]/gu)).forEach(([token]) => {
        if (token === "\r") x = 0;
        else if (token === "\n") {
          y += 1;
          lines[y] ??= "";
        } else if (token === "\x1b[2K") lines[y] = "";
        else if (token === "\x1b[J") {
          lines[y] = lines[y].slice(0, x);
          lines.length = y + 1;
        } else if (token.startsWith("\x1b")) {
          assert.match(token, /A$/);
          y -= Number(token.slice(2, -1));
        } else {
          lines[y] = lines[y].slice(0, x).padEnd(x) + token + lines[y].slice(x + 1);
          x += 1;
        }
      });
      assert.ok(y >= 1, "must not touch previous output");
    },
  };
}

test("preview only appends: visible text never moves while tokens arrive", () => {
  const tty = terminal(20, 24);
  const preview = new ResponsePreview(tty);
  const text = "El texto permanece quieto mientras crece.\n\nOtra línea más larga que el ancho. ";
  let before = "";
  Array.from(text).forEach((_char, index) => {
    preview.update(text.slice(0, index + 1));
    const now = tty.screen().join("\n");
    assert.ok(now.startsWith(before), `${JSON.stringify(before)} -> ${JSON.stringify(now)}`);
    before = now.trimEnd();
  });
  assert.deepEqual(
    tty.screen(),
    ["El texto permanece", "quieto mientras", "crece.", "", "Otra línea más", "larga que el ancho.", ""].slice(
      0,
      tty.screen().length,
    ),
  );
  assert.match(before, /ancho\.$/);
  preview.update("");
  assert.deepEqual(tty.screen(), [""]);
  assert.equal(tty.history(), "previous");
});

test("preview holds short unfinished words but shows long ones", () => {
  const tty = terminal(80, 24);
  const preview = new ResponsePreview(tty);
  preview.update("Hola mun");
  assert.deepEqual(tty.screen(), ["Hola"]);
  preview.update(`Hola mundo ${"x".repeat(30)}`);
  assert.deepEqual(tty.screen(), [`Hola mundo ${"x".repeat(29)}`]);
});

test("preview starts a new page instead of scrolling out of reach", () => {
  const tty = terminal(20, 4);
  const preview = new ResponsePreview(tty);
  preview.update("uno\ndos\ntres\n");
  assert.deepEqual(tty.screen(), [""]);
  preview.update("uno\ndos\ntres\ncuatro ");
  assert.deepEqual(tty.screen(), ["cuatro"]);
  preview.clear();
  assert.equal(tty.history(), "previous");
});

test("preview is redrawn after permanent output or a resize", () => {
  const tty = terminal(40, 24);
  const preview = new ResponsePreview(tty);
  preview.update("uno dos ");
  preview.clear();
  assert.deepEqual(tty.screen(), [""]);
  preview.update("uno dos tres ");
  assert.deepEqual(tty.screen(), ["uno dos tres"]);
  tty.columns = 13;
  preview.update("uno dos tres cuatro ");
  assert.deepEqual(tty.screen(), ["uno dos tres", "cuatro"]);
});

test("preview measures wide characters and neutralizes control characters", () => {
  const tty = terminal(11, 24);
  const preview = new ResponsePreview(tty);
  preview.update("漢字漢字漢字漢字漢字漢字\n");
  assert.deepEqual(tty.screen(), ["漢字漢字漢", "字漢字漢字", "漢字", ""]);
  preview.update("");
  preview.update("a\x1b[2Jb\x07 ");
  assert.deepEqual(tty.screen(), ["a [2Jb"]);
});

test("preview writes nothing without a TTY or when there is nothing to erase", () => {
  const tty = terminal(20, 24);
  const preview = new ResponsePreview(tty);
  preview.update("");
  preview.clear();
  tty.isTTY = false;
  preview.update("texto ");
  assert.equal(tty.writes, 0);
});
