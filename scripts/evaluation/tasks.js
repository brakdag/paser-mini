import { isDeepStrictEqual } from "node:util";

/**
 * Small tasks that an agent should always complete. The checks only read files: they never run what a model wrote.
 */

/**
 * What a model left.
 * @typedef {object} Outcome
 * @property {string} answer - Last reply.
 * @property {string[]} calls - Names of the tools that it used.
 * @property {Record<string, string>} files - Contents of every file of the project, by path.
 */

/**
 * What a complete task leaves. Everything that it mentions has to be right.
 * @typedef {object} Expected
 * @property {string} [answer] - Text that the last reply has to include.
 * @property {number} [number] - The same, for a number written in any way.
 * @property {boolean} [withoutTools] - Whether it has to answer without tools.
 * @property {Record<string, string|null>} [files] - Exact contents, or null if the file has to be gone.
 * @property {Record<string, object>} [json] - Data of JSON files, written in any way.
 */

/**
 * @typedef {object} Task
 * @property {string} name - Short name, to choose it.
 * @property {string} goal - What it measures.
 * @property {Record<string, string>} files - Project before the task.
 * @property {string} prompt - Message for the agent.
 * @property {Expected} expected - What it has to leave.
 * @property {string[]} solution - Replies that complete it, to test the task itself.
 */

/** Lines of a log with a single error, too long to read it at once. */
const LOG = Array.from({ length: 4000 }, (_, index) =>
  index === 2718
    ? "2026-03-04 ERROR request=9f3ab2 payment rejected"
    : `2026-03-04 INFO request=${(index * 7919).toString(16).padStart(6, "0")} ok in ${(index * 37) % 400} ms`,
).join("\n");

const AMOUNTS = Array.from({ length: 60 }, (_, index) => 101 + ((index * 97) % 811));
const TOTAL = AMOUNTS.reduce((sum, amount) => sum + amount, 0);

/** Twenty modules that use a function, and the one that defines it. */
const SHOP = {
  ...Object.fromEntries(
    Array.from({ length: 20 }, (_, index) => [
      `src/pages/page${index}.js`,
      `import { applyDiscount } from "../pricing/rules.js";\n\nexport const price${index} = () => applyDiscount(${index}, 10);\n`,
    ]),
  ),
  "src/pricing/rules.js":
    "/** Lowers a price. */\nexport function applyDiscount(price, percent) {\n  return price * (1 - percent / 100);\n}\n",
  "src/pricing/index.js": 'export * from "./rules.js";\n',
};

const USERS = {
  "src/api.js":
    "export function getUser(id) {\n  return { id };\n}\n\nexport const getUserName = (user) => user.name;\n",
  "src/page.js":
    'import { getUser, getUserName } from "./api.js";\n\nexport const title = (id) => getUserName(getUser(id));\n',
  "src/menu.js": 'import { getUser } from "./api.js";\n\nexport const owner = () => getUser(1);\n',
};

const TSCONFIG = `{
    "compilerOptions": {
        "target": "ES2020",
        "lib": ["ES2020", "DOM"],
        "strict": true
    },
    "include": ["src/**/*.ts"]
}
`;

const MESSAGE = `export const message = (name) => \`Hi \${name}, it's "ready" at C:\\\\temp\\n\`;\n`;

const CHANGELOG = `# Changelog

## Unreleased

- Faster start.

## 1.0.0

- First version.
`;

/**
 * @param {string|undefined} text - Contents that a model wrote.
 * @param {string|null} expected - Right contents, or null if the file has to be gone.
 * @returns {string|null} What is wrong.
 */
function checkFile(text, expected) {
  if (text === undefined) return expected === null ? null : "does not exist";
  if (expected === null) return "is still there";
  // A final line break makes no difference.
  return text.trimEnd() === expected.trimEnd() ? null : "has other contents";
}

/**
 * @param {string|undefined} text - Contents that a model wrote.
 * @param {object} expected - Right data.
 * @returns {string|null} What is wrong.
 */
function checkJson(text, expected) {
  if (text === undefined) return "does not exist";
  try {
    return isDeepStrictEqual(JSON.parse(text), expected) ? null : "has other values";
  } catch {
    return "is not valid JSON";
  }
}

/**
 * Checks a task.
 * @param {Expected} expected - What a complete task leaves.
 * @param {Outcome} outcome - What the model left.
 * @returns {string|null} The first problem, or null if it is complete.
 */
export function findProblem({ answer, number, withoutTools, files = {}, json = {} }, outcome) {
  if (answer && !outcome.answer.includes(answer)) return `the answer does not say ${answer}`;
  if (number && !outcome.answer.replace(/[.,\s]/g, "").includes(String(number)))
    return `the answer does not say ${number}`;
  if (withoutTools && outcome.calls.length) return `it used ${outcome.calls.join(", ")} for nothing`;
  const problems = [
    ...Object.entries(files).map(([name, text]) => [name, checkFile(outcome.files[name], text)]),
    ...Object.entries(json).map(([name, data]) => [name, checkJson(outcome.files[name], data)]),
  ];
  const [first] = problems.filter(([, problem]) => problem);
  return first ? first.join(" ") : null;
}

/** @type {Task[]} */
const TASKS = [
  {
    name: "no-tools",
    goal: "answers without tools when it needs none",
    files: { "README.md": "# Demo\n" },
    prompt: "Which is the capital of France? Answer with one word.",
    expected: { answer: "Paris", withoutTools: true },
    solution: ["Paris"],
  },
  {
    name: "read-value",
    goal: "reads a file",
    files: { "package.json": '{\n  "name": "demo",\n  "version": "3.7.1"\n}\n' },
    prompt: "Which version does this project have? Answer only with the version.",
    expected: { answer: "3.7.1" },
    solution: ['Əread("package.json")', "3.7.1"],
  },
  {
    name: "find-definition",
    goal: "searches in many files",
    files: SHOP,
    prompt: "In which file is the function applyDiscount defined? Answer only with its path.",
    expected: { answer: "src/pricing/rules.js" },
    solution: ['Əgrep("function applyDiscount")', "src/pricing/rules.js"],
  },
  {
    name: "large-file",
    goal: "finds one line in a file that does not fit in one answer",
    files: { "server.log": LOG },
    prompt: "There is a single ERROR in server.log. Which request was it? Answer only with its identifier.",
    expected: { answer: "9f3ab2" },
    solution: ['Əgrep("ERROR", "server.log")', "9f3ab2"],
  },
  {
    name: "sum-column",
    goal: "calculates with the data of a file",
    files: { "sales.csv": `id,amount\n${AMOUNTS.map((amount, index) => `${index + 1},${amount}`).join("\n")}\n` },
    prompt: "What is the sum of the amount column of sales.csv? Answer only with the number, without separators.",
    expected: { number: TOTAL },
    solution: ['Əread("sales.csv")', String(TOTAL)],
  },
  {
    name: "fix-bug",
    goal: "corrects one line and nothing else",
    files: { "src/sum.js": "/** Adds two numbers. */\nexport function sum(a, b) {\n  return a - b;\n}\n" },
    prompt: "sum(2, 3) returns -1. Correct it.",
    expected: {
      files: { "src/sum.js": "/** Adds two numbers. */\nexport function sum(a, b) {\n  return a + b;\n}\n" },
    },
    solution: ['Əread("src/sum.js")', 'Əreplace("src/sum.js", "a - b", "a + b")', "Corrected."],
  },
  {
    name: "rename",
    goal: "changes several files, without touching a similar name",
    files: USERS,
    prompt: "Rename the function getUser to fetchUser in the whole project. Do not change anything else.",
    expected: {
      files: Object.fromEntries(
        Object.entries(USERS).map(([name, text]) => [name, text.replace(/getUser\b/g, "fetchUser")]),
      ),
    },
    solution: [
      ["api", "page", "menu"].map((name) => `Əsed("src/${name}.js", "getUser\\\\b", "fetchUser")`).join("\n"),
      "Renamed.",
    ],
  },
  {
    name: "wrong-path",
    goal: "recovers when a file is not where the user says",
    files: {
      "src/app/config.js": 'export const PORT = 3000;\nexport const HOST = "localhost";\n',
      "README.md": "# Demo\n",
    },
    prompt: "Change the port to 4000 in src/config.js.",
    expected: {
      files: {
        "src/app/config.js": 'export const PORT = 4000;\nexport const HOST = "localhost";\n',
        "src/config.js": null,
      },
    },
    solution: [
      'Əread("src/config.js")',
      'Əgrep("PORT")',
      'Əreplace("src/app/config.js", "3000", "4000")',
      "It was in src/app/config.js.",
    ],
  },
  {
    name: "create-json",
    goal: "writes a file with accents and types",
    files: { "README.md": "# Demo\n" },
    prompt:
      "Create config/app.json with these fields: name is the text Café «Ñandú», ports is the list 8080 and 8443, and debug is false.",
    expected: { json: { "config/app.json": { name: "Café «Ñandú»", ports: [8080, 8443], debug: false } } },
    solution: [
      'Əwrite("config/app.json", "{\\"name\\": \\"Café «Ñandú»\\", \\"ports\\": [8080, 8443], \\"debug\\": false}")',
      "Created.",
    ],
  },
  {
    name: "update-json",
    goal: "changes one value and keeps the format of the file",
    files: { "tsconfig.json": TSCONFIG },
    prompt: "Set the target of tsconfig.json to ES2022, without changing anything else.",
    expected: {
      files: { "tsconfig.json": TSCONFIG.replace('"target": "ES2020"', '"target": "ES2022"') },
    },
    solution: ['Əupdate("tsconfig.json", "compilerOptions.target", "ES2022")', "Changed."],
  },
  {
    name: "quotes",
    goal: "writes code with quotes, backslashes and backticks",
    files: { "README.md": "# Demo\n" },
    prompt: `Create src/message.js with exactly this line:\n\n${MESSAGE}`,
    expected: { files: { "src/message.js": MESSAGE } },
    solution: [`Əwrite("src/message.js", ${JSON.stringify(MESSAGE)})`, "Created."],
  },
  {
    name: "schwa",
    goal: "writes the characters that mark a call",
    files: { "README.md": "# Demo\n" },
    prompt:
      "Create symbols.txt with two characters separated by a space: the uppercase schwa (U+018F) and the lowercase one (U+0259).",
    expected: { files: { "symbols.txt": "Ə ə" } },
    solution: ['Əwrite("symbols.txt", "\\u018f \\u0259")', "Created."],
  },
  {
    name: "remove-folder",
    goal: "deletes only what it was asked to",
    files: {
      "old/a.txt": "a\n",
      "old/deep/b.txt": "b\n",
      "older/c.txt": "c\n",
      "README.md": "Files in old/ are not used.\n",
    },
    prompt: "Delete the folder old.",
    expected: {
      files: {
        "old/a.txt": null,
        "old/deep/b.txt": null,
        "older/c.txt": "c\n",
        "README.md": "Files in old/ are not used.\n",
      },
    },
    solution: ['Əremove("old")', "Deleted."],
  },
  {
    name: "insert-line",
    goal: "adds a line in the right place",
    files: { "CHANGELOG.md": CHANGELOG },
    prompt:
      'Add the line "- Less memory." to the changelog, after the other one of the version that is not released yet.',
    expected: {
      files: { "CHANGELOG.md": CHANGELOG.replace("- Faster start.\n", "- Faster start.\n- Less memory.\n") },
    },
    solution: [
      'Əread("CHANGELOG.md")',
      'Əreplace("CHANGELOG.md", "- Faster start.\\n", "- Faster start.\\n- Less memory.\\n")',
      "Added.",
    ],
  },
];

export default TASKS;
