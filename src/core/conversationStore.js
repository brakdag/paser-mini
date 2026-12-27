import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** @import {Message} from "../shared/contracts.js" */

/** Format of the files: a header, and then one line for each message. */
const VERSION = 1;
/** Conversations that are kept for each project. */
const MAX_SAVED = 10;
/** Names given here. No other file is read or deleted. The last part is of a file whose writing did not end. */
const OWN_NAME = /^\d{8}T\d{6}-[0-9a-f]{8}\.jsonl(\.tmp)?$/;

/**
 * Something that the terminal showed.
 * @typedef {object} ShownLine
 * @property {"user"|"assistant"} role - Who wrote it.
 * @property {string} text - What it says.
 * @property {string|null} [time] - When, such as 18:05.
 */

/**
 * @typedef {object} Conversation
 * @property {string} title - First thing that the user wrote.
 * @property {ShownLine[]} ending - Last thing that the user wrote, and its answer if there was one.
 * @property {Message[]} messages - What the model receives, without the system prompt.
 */

/** @typedef {Conversation & {file: string, mtimeMs: number}} SavedConversation */

/**
 * @param {string} text - Content.
 * @returns {string} Hash that identifies it.
 */
const digest = (text) => createHash("sha256").update(text).digest("hex");

/**
 * @param {string} file - Path of a file.
 * @returns {number} When it was written, or 0 if it does not exist.
 */
const writtenAt = (file) => fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;

/**
 * @param {string[]} lines - Values in JSON.
 * @returns {string} Text of a file.
 */
const textOf = (lines) => lines.map((line) => `${line}\n`).join("");

/**
 * @param {string} file - Path of a conversation.
 * @returns {SavedConversation[]} The conversation, or nothing if this version cannot read it.
 */
function read(file) {
  try {
    const mtimeMs = writtenAt(file);
    // What follows the last line break is a line whose writing did not end.
    const lines = fs.readFileSync(file, "utf8").split("\n").slice(0, -1);
    const [{ version, title }, ...entries] = lines.map((line) => JSON.parse(line));
    const messages = entries.filter((entry) => !entry.ending);
    const { ending } = entries.findLast((entry) => entry.ending);
    const isKnown = messages.every(({ role }) => ["user", "assistant"].includes(role));
    return version === VERSION && isKnown ? [{ title, ending, messages, file, mtimeMs }] : [];
  } catch {
    return [];
  }
}

/** Conversations of a project. They are in the folder of the user, because a project could bring one of its own. */
export default class ConversationStore {
  #directory;

  #project;

  /** File of the conversation in progress, once it has something. */
  #file = "";

  /**
   * What this session knows about that file: when it was written, its messages, how it ends, and whether other ones
   * can be added at the end.
   * @type {{mtimeMs: number, hashes: string[], ending: string, canAppend: boolean}}
   */
  #known = { mtimeMs: 0, hashes: [], ending: "", canAppend: false };

  /**
   * @param {object} [options] - Locations.
   * @param {string} [options.home] - Folder of the user.
   * @param {string} [options.project] - Folder of the project.
   */
  constructor({ home = os.homedir(), project = process.cwd() } = {}) {
    this.#project = project;
    // The name is for people, and the hash distinguishes the projects that have the same one.
    const name = path.basename(project).replace(/[^\p{L}\p{N}._-]+/gu, "_");
    const id = `${name.slice(0, 40)}-${digest(project).slice(0, 12)}`;
    this.#directory = path.join(home, ".paser-mini", "conversations", id);
  }

  /** @returns {boolean} Whether the conversation in progress is saved. */
  get isSaved() {
    return this.#known.mtimeMs > 0;
  }

  /** @returns {string[]} Files of the project, the most recent first. */
  #files() {
    if (!fs.existsSync(this.#directory)) return [];
    return fs
      .readdirSync(this.#directory)
      .filter((name) => OWN_NAME.test(name))
      .map((name) => path.join(this.#directory, name))
      .map((file) => ({ file, date: writtenAt(file) }))
      .sort((one, other) => other.date - one.date)
      .map(({ file }) => file);
  }

  /**
   * Reads the conversations of the project one by one, the most recent first. It leaves out the one in progress and
   * the ones that cannot be read.
   * @returns {IteratorObject<SavedConversation>} Conversations.
   */
  saved() {
    return this.#files()
      .filter((file) => file !== this.#file && file.endsWith(".jsonl"))
      .values()
      .flatMap(read);
  }

  /**
   * Saves what is new in the conversation in progress. This is done often, so it only writes the whole file if
   * something changed before the end. When another session goes on with the same one, each keeps its own file.
   * @param {Conversation} conversation - Conversation in progress.
   * @throws {Error} If it cannot be written. The previous version is still there.
   */
  save({ title, ending, messages }) {
    const lines = messages.map((message) => JSON.stringify(message));
    const hashes = lines.map(digest);
    const end = JSON.stringify({ ending });
    const { hashes: before } = this.#known;
    const continues = before.every((hash, index) => hash === hashes[index]);
    if (this.isSaved && continues && before.length === hashes.length && end === this.#known.ending) return;
    if (!this.#file || writtenAt(this.#file) !== this.#known.mtimeMs) this.#startFile();
    if (continues && this.#known.canAppend) {
      fs.appendFileSync(this.#file, textOf([...lines.slice(before.length), end]));
    } else {
      this.#replaceFile(textOf([JSON.stringify({ version: VERSION, project: this.#project, title }), ...lines, end]));
    }
    this.#known = { mtimeMs: writtenAt(this.#file), hashes, ending: end, canAppend: true };
  }

  /**
   * Writes the whole file, without leaving it half written at any time.
   * @param {string} text - Contents.
   */
  #replaceFile(text) {
    const temporary = `${this.#file}.tmp`;
    try {
      fs.writeFileSync(temporary, text, { mode: 0o600 });
      fs.renameSync(temporary, this.#file);
    } catch (error) {
      fs.rmSync(temporary, { force: true });
      throw error;
    }
  }

  /** Chooses the file of a new conversation, and makes room for it. */
  #startFile() {
    fs.mkdirSync(this.#directory, { recursive: true, mode: 0o700 });
    this.#files()
      .slice(MAX_SAVED - 1)
      .forEach((file) => fs.rmSync(file, { force: true }));
    this.startAnother();
    const date = new Date().toISOString().replace(/[-:]|\..*/g, "");
    this.#file = path.join(this.#directory, `${date}-${randomUUID().slice(0, 8)}.jsonl`);
  }

  /** Leaves the conversation in progress as it is saved. The next one has its own file. */
  startAnother() {
    this.#file = "";
    this.#known = { mtimeMs: 0, hashes: [], ending: "", canAppend: false };
  }

  /**
   * Goes on with a saved conversation, in its file.
   * @param {SavedConversation} saved - Conversation that was read.
   * @param {Conversation} current - The same one as the session has it now, which is not worth saving until it changes.
   */
  open({ file, mtimeMs }, { ending, messages }) {
    this.#file = file;
    const hashes = messages.map((message) => digest(JSON.stringify(message)));
    // The end of the file may not be complete, so the first time it is written again.
    this.#known = { mtimeMs, hashes, ending: JSON.stringify({ ending }), canAppend: false };
  }
}
