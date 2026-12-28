import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ConversationStore from "../src/core/conversationStore.js";

/**
 * Prepares a folder of the user and a project.
 * @param {import("node:test").TestContext} t - Test context.
 * @returns {{home: string, project: string, open: (project?: string) => ConversationStore, files: () => string[]}} Paths, a session of a project and every saved file.
 */
function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "paser-conversations-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const project = path.join(home, "Mi proyecto ñ");
  fs.mkdirSync(project);
  const root = path.join(home, ".paser-mini", "conversations");
  return {
    home,
    project,
    open: (folder = project) => new ConversationStore({ home, project: folder }),
    files: () =>
      fs
        .readdirSync(root, { recursive: true, encoding: "utf8" })
        .map((name) => path.join(root, name))
        .filter((file) => fs.statSync(file).isFile()),
  };
}

/**
 * @param {string} title - What the user wrote.
 * @returns {import("../src/core/conversationStore.js").Conversation} Conversation of one turn.
 */
const talk = (title) => ({
  title,
  ending: [
    { role: "user", text: title, time: "10:01" },
    { role: "assistant", text: "Listo 🦊", time: "10:02" },
  ],
  messages: [
    { role: "user", content: title, timestamp: "10:01", contextTurn: "first" },
    { role: "assistant", content: "Listo 🦊", timestamp: "10:02", contextTurn: "first" },
  ],
});

/**
 * Changes the date of a file, because the ones of a test are written at once.
 * @param {string} file - Path.
 * @param {number} minutes - Minutes that have passed.
 */
function age(file, minutes) {
  const date = new Date(Date.now() - minutes * 60000);
  fs.utimesSync(file, date, date);
}

test("a conversation is read as it was saved, and only this user can open it", (t) => {
  const h = fixture(t);
  const session = h.open();
  assert.equal(session.isSaved, false);
  session.save(talk("¿Qué hay acá?"));
  assert.equal(session.isSaved, true);
  const [file, ...others] = h.files();
  assert.deepEqual(others, []);
  assert.equal(fs.statSync(file).mode % 0o1000, 0o600);
  assert.equal(fs.statSync(path.dirname(file)).mode % 0o1000, 0o700);
  assert.match(path.basename(path.dirname(file)), /^Mi_proyecto_ñ-[0-9a-f]{12}$/);

  const [saved] = h.open().saved();
  const { mtimeMs } = fs.statSync(file);
  assert.deepEqual(saved, { ...talk("¿Qué hay acá?"), file, mtimeMs });
});

test("each project has its own conversations, also if the folders have the same name", (t) => {
  const h = fixture(t);
  const other = path.join(h.home, "other", path.basename(h.project));
  fs.mkdirSync(other, { recursive: true });
  h.open().save(talk("This project"));
  assert.deepEqual(h.open(other).saved().toArray(), []);
  assert.equal(h.open().saved().toArray().length, 1);
});

/**
 * @param {string} title - First question.
 * @param {string[]} questions - The ones that follow, each with its answer.
 * @returns {import("../src/core/conversationStore.js").Conversation} Conversation of several turns.
 */
function longer(title, ...questions) {
  const start = talk(title);
  const rest = questions.flatMap((question) => talk(question).messages);
  return { ...talk(questions.at(-1)), title, messages: [...start.messages, ...rest] };
}

test("a session only adds what is new to its file, until it starts another conversation", (t) => {
  const h = fixture(t);
  const session = h.open();
  session.save(talk("First"));
  const [file] = h.files();
  const start = fs.readFileSync(file, "utf8");
  const { ino, mtimeMs } = fs.statSync(file);
  session.save(talk("First"));
  assert.equal(fs.statSync(file).mtimeMs, mtimeMs);

  session.save(longer("First", "Second"));
  const added = fs.readFileSync(file, "utf8");
  assert.ok(added.startsWith(start));
  assert.equal(fs.statSync(file).ino, ino);
  assert.equal(added.slice(start.length).split("\n").length, 4);
  assert.deepEqual(h.open().saved().next().value.messages, longer("First", "Second").messages);
  assert.equal(h.open().saved().next().value.ending[0].text, "Second");

  session.startAnother();
  assert.equal(session.isSaved, false);
  session.save(talk("Another"));
  assert.equal(h.files().length, 2);
});

test("a conversation that changed before its end is written again", (t) => {
  const h = fixture(t);
  const session = h.open();
  const changes = [
    longer("First", "Second"),
    // `/rewrite` replaces the last turn, and `/trunc` removes the first one.
    longer("First", "Second, rewritten"),
    { ...longer("First", "Second, rewritten"), messages: talk("Second, rewritten").messages },
    { ...talk("Second, rewritten"), messages: talk("Second, rewritten").messages.slice(0, 1) },
  ];
  changes.forEach((conversation) => {
    session.save(conversation);
    const { messages, ending } = h.open().saved().next().value;
    assert.deepEqual({ messages, ending }, { messages: conversation.messages, ending: conversation.ending });
    assert.equal(h.files().length, 1);
  });
});

test("a session that dies while it writes only loses that line, also after going on with it", (t) => {
  const h = fixture(t);
  h.open().save(talk("First"));
  const [file] = h.files();
  fs.appendFileSync(file, '{"role":"user","content":"Half a mess');
  const session = h.open();
  const saved = session.saved().next().value;
  assert.deepEqual(saved.messages, talk("First").messages);
  session.open(saved, talk("First"));
  const { mtimeMs } = fs.statSync(file);
  session.save(talk("First"));
  assert.equal(fs.statSync(file).mtimeMs, mtimeMs);
  session.save(longer("First", "Second"));
  assert.deepEqual(h.open().saved().next().value.messages, longer("First", "Second").messages);
  assert.deepEqual(h.files(), [file]);
});

test("the conversation in progress is not offered, and the others start with the most recent", (t) => {
  const h = fixture(t);
  ["Oldest", "Middle", "Newest"].forEach((title, index) => {
    h.open().save(talk(title));
    age(
      h.files().find((file) => fs.readFileSync(file, "utf8").includes(title)),
      30 - index * 10,
    );
  });
  const session = h.open();
  const titles = () => session.saved().map(({ title }) => title);
  assert.deepEqual(titles().toArray(), ["Newest", "Middle", "Oldest"]);
  session.save(talk("In progress"));
  assert.deepEqual(titles().toArray(), ["Newest", "Middle", "Oldest"]);

  // The clock of the files gives the same date to two of them written in a row.
  age(
    h.files().find((file) => fs.readFileSync(file, "utf8").includes("In progress")),
    5,
  );
  // Going on with an old one makes it the most recent.
  const oldest = session.saved().toArray().at(-1);
  session.open(oldest, talk("Oldest"));
  session.save(talk("Oldest, longer"));
  assert.deepEqual(titles().toArray(), ["In progress", "Newest", "Middle"]);
  assert.equal(h.open().saved().next().value.title, "Oldest, longer");
});

test("two sessions with the same conversation do not overwrite each other", (t) => {
  const h = fixture(t);
  h.open().save(talk("Shared"));
  age(h.files()[0], 5);
  const [one, other] = [h.open(), h.open()];
  [one, other].forEach((session) => session.open(session.saved().next().value, talk("Shared")));
  one.save(talk("Shared, by one"));
  other.save(talk("Shared, by the other"));
  one.save(talk("Shared, by one again"));
  const titles = h
    .open()
    .saved()
    .map(({ title }) => title);
  assert.deepEqual(titles.toArray().sort(), ["Shared, by one again", "Shared, by the other"]);
});

test("a session does not add its messages to what another one wrote in its file", (t) => {
  const h = fixture(t);
  const [one, other] = [h.open(), h.open()];
  one.save(talk("Shared"));
  other.open(other.saved().next().value, talk("Shared"));
  other.save(longer("Shared", "By the other"));
  // The clock of the files is not exact enough for two writings in a row.
  age(h.files()[0], -5);
  one.save(longer("Shared", "By this one"));
  const questions = h
    .open()
    .saved()
    .map(({ messages }) => messages.map(({ content }) => content));
  assert.deepEqual(questions.toArray().sort(), [
    ["Shared", "Listo 🦊", "By the other", "Listo 🦊"],
    ["Shared", "Listo 🦊", "By this one", "Listo 🦊"],
  ]);
});

test("only the last ten conversations of a project are kept, and nothing else is deleted", (t) => {
  const h = fixture(t);
  h.open().save(talk("Conversation 0"));
  const directory = path.dirname(h.files()[0]);
  const foreign = path.join(directory, "notes.json");
  fs.writeFileSync(foreign, "mine");
  age(foreign, 1000);
  // What a power cut in the middle of a writing leaves.
  const half = path.join(directory, "20260101T000000-0123abcd.jsonl.tmp");
  fs.writeFileSync(half, '{"version":1,');
  age(half, 900);
  for (let index = 1; index <= 11; index += 1) {
    h.files()
      .filter((file) => ![foreign, half].includes(file))
      .forEach((file) => age(file, (Date.now() - fs.statSync(file).mtimeMs) / 60000 + 1));
    h.open().save(talk(`Conversation ${index}`));
  }
  const titles = h
    .open()
    .saved()
    .map(({ title }) => title);
  assert.deepEqual(
    titles.toArray(),
    Array.from({ length: 10 }, (_, index) => `Conversation ${11 - index}`),
  );
  assert.equal(fs.readFileSync(foreign, "utf8"), "mine");
  assert.equal(fs.existsSync(half), false);
});

test("a conversation that this version cannot read is left out", (t) => {
  const h = fixture(t);
  h.open().save(talk("Readable"));
  const [file] = h.files();
  age(file, 5);
  const contents = fs.readFileSync(file, "utf8");
  [
    "",
    "not JSON\n",
    "null\n",
    contents.replace('"version":1', '"version":2'),
    contents.replace('"role":"assistant","content"', '"role":"system","content"'),
    contents.replace('{"ending"', '{"finale"'),
    contents.replace("\n", "\nnot JSON\n"),
  ].forEach((text, index) => {
    assert.notEqual(text, contents);
    fs.writeFileSync(path.join(path.dirname(file), `20260101T00000${index}-0123abcd.jsonl`), text);
  });
  // The previous version of this one is still there.
  fs.writeFileSync(`${file}.tmp`, contents.replaceAll("Readable", "Not in its place"));
  assert.deepEqual(
    h
      .open()
      .saved()
      .map(({ title }) => title)
      .toArray(),
    ["Readable"],
  );
});

test(
  "a failure to write keeps what was saved, and the next change is saved",
  { skip: process.getuid?.() === 0 },
  (t) => {
    const h = fixture(t);
    const session = h.open();
    session.save(talk("Before"));
    const [file] = h.files();
    const directory = path.dirname(file);
    const last = () => h.open().saved().next().value.ending[0].text;
    // The first change goes at the end of the file, and the second one replaces it.
    [longer("Before", "During"), talk("After")].forEach((conversation) => {
      const previous = last();
      fs.chmodSync(file, 0o400);
      fs.chmodSync(directory, 0o500);
      try {
        assert.throws(() => session.save(conversation), { code: "EACCES" });
        assert.equal(last(), previous);
      } finally {
        fs.chmodSync(directory, 0o700);
        fs.chmodSync(file, 0o600);
      }
      session.save(conversation);
      assert.equal(last(), conversation.ending[0].text);
      assert.deepEqual(h.files(), [file]);
    });
  },
);

test("a file that cannot take its place is not left behind", (t) => {
  const h = fixture(t);
  const session = h.open();
  t.mock.method(
    fs,
    "renameSync",
    () => {
      throw new Error("no space left on device");
    },
    { times: 1 },
  );
  assert.throws(() => session.save(talk("First")), /no space left/);
  assert.deepEqual(h.files(), []);
  assert.equal(session.isSaved, false);
  session.save(talk("First"));
  assert.equal(h.files().length, 1);
  assert.equal(session.isSaved, true);
});
