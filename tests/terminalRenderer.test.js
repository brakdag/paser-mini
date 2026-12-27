import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { stripVTControlCharacters as withoutStyles } from "node:util";
import chalk from "chalk";
import stringWidth from "string-width";
import { COMMANDS } from "../src/core/commandRegistry.js";
import renderer from "../src/core/terminalRenderer.js";
import TerminalUI from "../src/core/terminalUI.js";

const FENCE = "```";

/**
 * Sets the colour support of the terminal for one test.
 * @param {import("node:test").TestContext} t - Test that restores it.
 * @param {0|1} level - No colours, or the basic ones.
 */
function useColours(t, level) {
  const previous = chalk.level;
  t.after(() => {
    chalk.level = previous;
  });
  chalk.level = level;
}

/**
 * Captures what a terminal interface writes.
 * @param {import("node:test").TestContext} t - Test that restores the output.
 * @param {(ui: TerminalUI) => void} display - Calls to capture.
 * @returns {string} Text written.
 */
function capture(t, display) {
  const ui = new TerminalUI();
  t.after(() => ui.close());
  ui.setIdentities({ nickname: "user" }, { nickname: "model" });
  t.mock.method(ui, "writeToLog", () => {});
  const write = t.mock.method(process.stdout, "write", () => true);
  display(ui);
  const output = write.mock.calls.map(({ arguments: [text] }) => text).join("");
  write.mock.restore();
  return output;
}

describe("code is shown as it was written", () => {
  /** Code that the format used to change: marks, tokens, symbols and tables. */
  const samples = [
    "rm *.log *.tmp",
    "const area = a * b * c;",
    "def f(*args, **kwargs):\n    return a ** b ** c",
    "cache[file] = list[code]; echo $\\alpha$",
    `const text = \`hello \${name}\`;`,
    "cat a.txt \\\n  | grep x \\\n  | wc -l",
    "| a | b |\n|---|---|\n| 1 | 2 |",
    "    return 1\n  end\n\n\tlast",
    "**bold** and *italics*",
  ];

  samples.forEach((code) => {
    it(`in a block: ${JSON.stringify(code)}`, (t) => {
      [0, 1].forEach((level) => {
        useColours(t, /** @type {0|1} */ (level));
        const fence = "`".repeat(4);
        const output = withoutStyles(renderer.formatMarkdown(`Run:\n${fence}bash\n${code}\n${fence}\nDone`));
        // Neither the marks nor the name of the language are part of what the user copies.
        assert.equal(output, `Run:\n\n${code}\n\nDone`);
      });
    });
  });

  samples
    .filter((code) => !code.includes("\n") && !code.includes("`"))
    .forEach((code) => {
      it(`inside a line: ${code}`, (t) => {
        useColours(t, 1);
        assert.equal(renderer.formatMarkdown(`* Run \`${code}\` now`), `* Run ${chalk.cyan(code)} now`);
        assert.equal(renderer.formatMarkdown(`**Run \`${code}\`**`), chalk.bold(`Run ${chalk.cyan(code)}`));
        // Without colours, the backticks are the only sign of where the code starts and ends.
        useColours(t, 0);
        assert.equal(renderer.formatMarkdown(`* Run \`${code}\` now`), `* Run \`${code}\` now`);
      });
    });

  it("in every source file of the project", (t) => {
    useColours(t, 1);
    const files = fs.readdirSync("src", { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".js"));
    assert.ok(files.length > 50);
    const changed = files.filter((name) => {
      const code = withoutStyles(fs.readFileSync(path.join("src", name), "utf8"));
      const output = renderer.formatMarkdown(`~~~~js\n${code}\n~~~~`);
      return withoutStyles(output) !== `\n${code}\n`;
    });
    assert.deepEqual(changed, []);
  });

  it("follows the rules of Markdown for the marks", (t) => {
    useColours(t, 0);
    // A reply that was cut has no closing mark.
    assert.equal(renderer.formatMarkdown(`So:\n${FENCE}sh\nrm *.log *.tmp`), "So:\n\nrm *.log *.tmp");
    assert.equal(renderer.formatMarkdown("~~~\na * b * c\n~~~"), "\na * b * c\n");
    // Only as many marks, or more, close a block.
    assert.equal(
      renderer.formatMarkdown(`${FENCE}\`md\n${FENCE}\nx\n${FENCE}\n${FENCE}\``),
      `\n${FENCE}\nx\n${FENCE}\n`,
    );
    // The margin of a list item is not part of its code.
    assert.equal(
      renderer.formatMarkdown(`1. Run:\n   ${FENCE}py\n   if a:\n       b()\n   ${FENCE}`),
      "1. Run:\n\nif a:\n    b()\n",
    );
    useColours(t, 1);
    assert.equal(
      renderer.formatMarkdown("``a `b` c`` and `` `x` ``"),
      `${chalk.cyan("a `b` c")} and ${chalk.cyan("`x`")}`,
    );
    assert.equal(renderer.formatMarkdown(`${FENCE}npm i${FENCE}`), chalk.cyan("npm i"));
    assert.equal(renderer.formatMarkdown("one ` alone"), "one ` alone");
  });
});

describe("text outside the code", () => {
  it("keeps the asterisks and brackets that are not Markdown", (t) => {
    useColours(t, 1);
    const literal = [
      "The area is a * b * c, or 2 ** 3 ** 4, or 5*3*2, or x**2 + y**2",
      "Delete *.log and *.tmp, *.js,*.ts and src/**/*.js,**/*.ts",
      "Delete tmp*old* and log**old** too",
      "char *a, *b; f(*args, **kwargs) y g(**opts) and (a)*(b)*(c)",
      "Usage: gcc [file] [code], see [info](https://a.test/x)",
      "SELECT * FROM t; SELECT COUNT(*) FROM u;",
      "*/5 * * * *",
      "* one\n* two * three",
      "snake_case_name and __init__",
      "$\\unknown$ $\\constructor$ $5 and $10",
      "a | b\nc | d",
      "| a | b |\n|---|\n| 1 | 2 |",
      "* 1a2b one\n|\\\n| * 3c4d two\n|/\n* 5e6f three",
    ];
    literal.forEach((text) => assert.equal(renderer.formatMarkdown(text), text));
    assert.equal(renderer.formatMarkdown(""), "");
  });

  it("formats bold, italics and LaTeX symbols", (t) => {
    useColours(t, 1);
    const { bold, italic } = chalk;
    const formatted = {
      "**Note:** text": `${bold("Note:")} text`,
      "¡*Ojo*! (**sí**), **`x`**.": `¡${italic("Ojo")}! (${bold("sí")}), ${bold(chalk.cyan("x"))}.`,
      "**a *b* c** and ***d***": `${bold(`a ${italic("b")} c`)} and ${bold.italic("d")}`,
      "* **Title**: *a* * b": `* ${bold("Title")}: ${italic("a")} * b`,
      "a $\\rightarrow$ b, $\\sqrt{2}$, $\\sqrt{x+1}$": "a → b, √2, √(x+1)",
      // Icons of Nerd Fonts are ordinary characters.
      "\u{f0001} `a` \u{f0000} `b`": `\u{f0001} ${chalk.cyan("a")} \u{f0000} ${chalk.cyan("b")}`,
    };
    Object.entries(formatted).forEach(([text, expected]) => assert.equal(renderer.formatMarkdown(text), expected));
  });
});

/**
 * Changes the width of the terminal during a test.
 * @param {object} t - Test context.
 * @param {number|undefined} columns - Width, or undefined if the output is not a terminal.
 */
function useColumns(t, columns) {
  const previous = Object.getOwnPropertyDescriptor(process.stdout, "columns");
  t.after(() => {
    if (previous) Object.defineProperty(process.stdout, "columns", previous);
    else Reflect.deleteProperty(process.stdout, "columns");
  });
  Object.defineProperty(process.stdout, "columns", { value: columns, configurable: true });
}

describe("panels and menus", () => {
  const help = COMMANDS.flatMap((entry) => entry.help ?? []);
  /**
   * @param {string} panel - Drawn panel.
   * @returns {string[]} Its lines without styles, which have the same width.
   */
  const linesOf = (panel) => {
    const lines = withoutStyles(panel).split("\n").filter(Boolean);
    assert.equal(new Set(lines.map((line) => stringWidth(line))).size, 1, "the borders must line up");
    return lines;
  };
  /**
   * @param {string} text - Text, maybe with borders.
   * @returns {string} Its characters in order, because the ones of two columns are mixed when they are broken.
   */
  const letters = (text) =>
    Array.from(text.replace(/[\s\u2500-\u257f]/g, ""))
      .sort()
      .join("");

  [80, 40].forEach((columns) => {
    it(`fit in a terminal of ${columns} columns without losing any text`, (t) => {
      useColours(t, 1);
      useColumns(t, columns);
      const lines = linesOf(renderer.renderInfoPanel("Available Commands", help));
      assert.equal(stringWidth(lines[0]), columns);
      assert.equal(letters(lines.join("")), letters(["Available Commands", ...help.flat()].join("")));
    });
  });

  it("keep each command in one row in a terminal of 80 columns", (t) => {
    useColours(t, 0);
    useColumns(t, 80);
    const lines = linesOf(renderer.renderInfoPanel("Available Commands", help));
    help.forEach(([command]) => assert.ok(lines.some((line) => line.startsWith(`│ ${command} `))));
    const row = lines.findIndex((line) => line.includes("/ssh connect"));
    assert.deepEqual(lines.slice(row, row + 2), [
      "│ /ssh connect [user@]host       Open a persistent remote shell (SSH config    │",
      "│                                aliases supported)                            │",
    ]);
  });

  it("break a long option below its text, and not below its number", (t) => {
    useColours(t, 0);
    useColumns(t, 30);
    const options = ["short", "a long name that does not fit here", ...Array(9).fill("x")];
    assert.deepEqual(linesOf(renderer.renderMenu("Select one of these options, please", options)).slice(0, 8), [
      "┌────────────────────────────┐",
      "│ Select one of these        │",
      "│ options, please            │",
      "├────────────────────────────┤",
      "│ 0.  short                  │",
      "│ 1.  a long name that does  │",
      "│     not fit here           │",
      "│ 2.  x                      │",
    ]);
  });

  it("take only what they need when there is room, or nobody knows how much", (t) => {
    useColours(t, 0);
    const box = "\n┌──────────┐\n│ Menu     │\n├──────────┤\n│ 0. one   │\n│ 1. three │\n└──────────┘\n";
    [200, undefined].forEach((columns) => {
      useColumns(t, columns);
      assert.equal(renderer.renderMenu("Menu", ["one", "three"]), box);
    });
    const long = "word ".repeat(60).trim();
    assert.ok(renderer.renderMenu("Menu", [long]).includes(long));
    assert.equal(renderer.renderMenu("Empty", []), "\n┌───────┐\n│ Empty │\n├───────┤\n└───────┘\n");
  });
});

describe("tables", () => {
  /**
   * Lists the style codes of a text.
   * @param {string} text - Text for the terminal.
   * @returns {number[]} Codes in order.
   */
  const styleCodes = (text) =>
    text
      .split("\u{1b}[")
      .slice(1)
      .map((part) => parseInt(part, 10));

  /**
   * Draws a table, checking that its lines have the same width and that each cell closes its styles.
   * @param {string} text - Markdown table.
   * @returns {string[]} Lines without styles.
   */
  function drawTable(text) {
    const lines = renderer.formatMarkdown(text).split("\n").filter(Boolean);
    assert.equal(new Set(lines.map((line) => stringWidth(line))).size, 1, "the borders must line up");
    lines
      .flatMap((line) => line.split("│"))
      .forEach((cell) => {
        const codes = styleCodes(cell);
        const closed = codes.filter((code) => [22, 23, 39].includes(code));
        assert.equal(codes.length, closed.length * 2, `open style in ${JSON.stringify(cell)}`);
      });
    return lines.map((line) => withoutStyles(line));
  }

  it("line up with emojis, wide characters, code, escaped bars and uneven rows", (t) => {
    useColours(t, 1);
    const lines = drawTable(
      "| State | Note |\n|:---|---:|\n| ✅ | **ok** |\n| 🚀 日本 | `a \\| b` |\n| 1 | 2 | x \\| y |\n| 3 |\n| | |",
    );
    assert.deepEqual(lines, [
      "┌─────────┬───────────┐",
      "│ State   │ Note      │",
      "├─────────┼───────────┤",
      "│ ✅      │ ok        │",
      "│ 🚀 日本 │ a | b     │",
      "│ 1       │ 2 | x | y │",
      "│ 3       │           │",
      "│         │           │",
      "└─────────┴───────────┘",
    ]);
  });

  it("keep the colours of a long cell inside its column", (t) => {
    useColours(t, 1);
    const name = "src/a/very/long/path/that/does/not/fit/in/its/column/because/it/keeps/going.js";
    const text = `| File | Note |\n|---|---|\n| \`${name}\` | ${"plain **two words** ".repeat(12)} |`;
    const lines = drawTable(text);
    assert.equal(stringWidth(lines[0]), 115);
    const cells = lines.slice(3, -1).map((line) => line.split("│")[1].trim());
    assert.equal(cells.join(""), name);
    const [, first, second] = renderer.formatMarkdown(text).split("\n")[5].split("│");
    assert.deepEqual(styleCodes(first), [36, 39]);
    assert.ok(styleCodes(second).length > 0);
  });

  it("never break a style sequence, even if a word ends exactly at the border", (t) => {
    useColours(t, 1);
    // A single column leaves 111 characters for the text.
    const lines = drawTable(`| a |\n|---|\n| \`${"x".repeat(222)}\` |`);
    assert.deepEqual(lines.slice(3, -1), Array(2).fill(`│ ${"x".repeat(111)} │`));
  });

  it("keep the spaces of the code", (t) => {
    useColours(t, 1);
    const long = `| a |\n|---|\n| \`x  =  1\` ${"word ".repeat(30)}\`y  =  2\` |`;
    const output = drawTable(long).join("\n");
    assert.ok(output.includes("x  =  1") && output.includes("y  =  2"));
  });

  it("fit in a narrow terminal, and short columns keep their width", (t) => {
    useColumns(t, 40);
    const lines = drawTable(`| Name | Text |\n|---|---|\n| short name | ${"word ".repeat(20)} |`);
    assert.equal(stringWidth(lines[0]), 40);
    assert.ok(lines.some((line) => line.includes("│ short name │")));
  });

  it("start on their own line and leave the text around them", (t) => {
    useColours(t, 0);
    const box = "┌───────┐\n│ a     │\n├───────┤\n│ 1     │\n└───────┘";
    const table = "| a |\n|---|\n| 1 |";
    // The sender goes before the first line of the message.
    assert.equal(renderer.formatMarkdown(`${table}\nAfter`), `\n${box}\nAfter`);
    assert.equal(renderer.formatMarkdown(`Before\n${table}\n\nAfter`), `Before\n${box}\n\nAfter`);
  });
});

describe("messages in the terminal", () => {
  const command = "! rm *.log *.tmp && git log --graph [file] **x**";

  it("shows the output of commands and tools untouched, with its colours", (t) => {
    const log =
      "\n[Shell Output]\n* 1a2b (\x1b[33mHEAD\x1b[0m) one\n|\\\n| * 3c4d *two* [code]\n|/\n| a | b |\n|---|---|\n| 1 | 2 |";
    assert.equal(
      capture(t, (ui) => ui.displayMessage(log)),
      `${log}\x1b[0m\n`,
    );
  });

  it("formats what the model writes, and nobody else", (t) => {
    useColours(t, 1);
    /**
     * @param {string} nickname - Sender.
     * @param {string} text - Message.
     * @returns {string} What the terminal shows.
     */
    const show = (nickname, text) => capture(t, (ui) => ui.displayChatMessage(nickname, text, "10:00"));
    assert.equal(show("user", command), `[10:00] <user> ${command}\n`);
    assert.equal(show("system", command), `[10:00] <system> ${command}\n`);
    assert.equal(
      show("model", "**Run** `rm *.log`"),
      `[10:00] <model> ${chalk.bold("Run")} ${chalk.cyan("rm *.log")}\n`,
    );
    assert.equal(
      show("model", `${FENCE}sh\nrm *.log\n${FENCE}`),
      `[10:00] <model> \n${chalk.blueBright("rm *.log")}\n\n`,
    );
  });

  it("lines up panels and menus with wide characters", (t) => {
    useColours(t, 0);
    const output = capture(t, (ui) => {
      ui.displayInfoPanel("Título 🚀", [
        ["日本", "a"],
        ["name", "✅ ok"],
      ]);
      ui.displayMenu("Menu", ["漢字", "plain"]);
    });
    const panels = output.trim().split("\n\n");
    assert.equal(panels.length, 2);
    panels.forEach((panel) => assert.equal(new Set(panel.split("\n").map((line) => stringWidth(line))).size, 1));
  });
});
