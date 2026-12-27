import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { COMMANDS } from "../src/core/commandRegistry.js";
import ProviderManager from "../src/infrastructure/providerManager.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
/** What was true when it was written. Its links can lead to files that no longer exist. */
const HISTORY = /work-history-|audits\/|Diagnóstico/;

/**
 * @param {string} name - Path relative to the repository.
 * @returns {string} Text of a document, without the blocks of code.
 */
const read = (name) => fs.readFileSync(path.join(ROOT, name), "utf8").replace(/^```[^]*?^```/gm, "");

/**
 * @param {string} name - Markdown file.
 * @returns {Set<string>} Names of its sections, as GitHub links them.
 */
function sections(name) {
  const titles = Array.from(read(name).matchAll(/^#+ (.+)$/gm), ([, title]) => title);
  return new Set(
    titles.map((title) =>
      title
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, "")
        .trim()
        .replace(/\s/g, "-"),
    ),
  );
}

const documents = [
  ...fs.readdirSync(ROOT).filter((name) => name.endsWith(".md")),
  ...fs.readdirSync(path.join(ROOT, "docs")).map((name) => `docs/${name}`),
].filter((name) => name.endsWith(".md") && !HISTORY.test(name));

documents.forEach((name) => {
  test(`the links of ${name} lead somewhere`, () => {
    Array.from(read(name).matchAll(/\]\(([^)\s]+)\)/g), ([, link]) => link)
      .filter((link) => !/^[a-z]+:/.test(link))
      .forEach((link) => {
        const [file, section] = link.split("#");
        const target = file ? path.join(path.dirname(name), file) : name;
        assert.ok(fs.existsSync(path.join(ROOT, target)), `${link} does not exist`);
        if (section) assert.ok(sections(target).has(section), `${link} is not a section`);
      });
  });
});

test("the instructions for agents name files and commands that exist", () => {
  const text = read("AGENTS.md");
  const { scripts } = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const commands = Array.from(text.matchAll(/`npm run ([\w:]+)/g), ([, command]) => command);
  assert.ok(commands.length > 2);
  commands.forEach((command) => assert.ok(command in scripts, command));
  const paths = Array.from(text.matchAll(/`((?:src|docs|tests)\/[\w./]*|[\w.]+\.(?:md|js))`/g), ([, name]) => name);
  assert.ok(paths.length > 10);
  const inside = { "toolDefinitions.js": "src/infrastructure/toolDefinitions.js" };
  paths.forEach((name) => assert.ok(fs.existsSync(path.join(ROOT, inside[name] ?? name)), name));
});

test("the documents name every provider and every slash command of the README exists", () => {
  const operations = read("docs/operations.md");
  new ProviderManager().getProviders().forEach(({ id }) => assert.ok(operations.includes(`\`${id}\``), id));
  const names = new Set(COMMANDS.flatMap((entry) => entry.names));
  const mentioned = Array.from(read("README.md").matchAll(/^\| `(\/[a-z]+)/gm), ([, command]) => command);
  assert.ok(mentioned.length > 5);
  mentioned.forEach((command) => assert.ok(names.has(command), command));
});
