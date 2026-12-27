import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import PathValidator from "../utils/pathValidator.js";

/** Inside the project, because tools cannot open anything outside. */
const DIRECTORY = ".paser-mini/results";
/** Names given here. No other file may be deleted. */
const OWN_NAME = /^[0-9a-f]{8}-\d+\.txt$/;
/** Age of a file whose session ended without deleting it, for example in a power cut. */
const ABANDONED_MS = 24 * 60 * 60 * 1000;

/** Complete text of the results that were too long for the model. It lasts as long as the application. */
export class SavedResults {
  #paths;

  #session = randomUUID().slice(0, 8);

  /** @type {string[]} */
  #files = [];

  #closed = false;

  /**
   * @param {object} [options] - Storage options.
   * @param {string} [options.root] - Project root.
   */
  constructor({ root = PathValidator.getRoot() } = {}) {
    this.#paths = new PathValidator({ root });
  }

  /**
   * Saves a text that only this user can read. It is synchronous, so closing cannot leave a file half written.
   * @param {string} text - Complete text.
   * @returns {string} Path for the tools, relative to the project.
   * @throws {Error} If it cannot be written or the application is closing.
   */
  save(text) {
    if (this.#closed) throw new Error("The application is closing");
    const directory = this.#paths.getProjectPath(DIRECTORY);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (!this.#files.length) this.#deleteAbandoned(directory);
    const name = `${this.#session}-${this.#files.length + 1}.txt`;
    const file = path.join(directory, name);
    this.#files.push(file);
    fs.writeFileSync(file, text, { flag: "wx", mode: 0o600 });
    return `${DIRECTORY}/${name}`;
  }

  /**
   * Deletes what other sessions left behind. It never prevents saving.
   * @param {string} directory - Directory of the results.
   */
  #deleteAbandoned(directory) {
    const oldest = Date.now() - ABANDONED_MS;
    fs.readdirSync(directory)
      .filter((name) => OWN_NAME.test(name))
      .map((name) => path.join(directory, name))
      .forEach((file) => {
        try {
          if (fs.lstatSync(file).mtimeMs < oldest) fs.unlinkSync(file);
        } catch {
          // Another session may be deleting it too.
        }
      });
  }

  /** Deletes the files of this session. Nothing is saved from then on. */
  close() {
    this.#closed = true;
    this.#files.splice(0).forEach((file) => fs.rmSync(file, { force: true }));
  }
}

const savedResults = new SavedResults();
export default savedResults;
