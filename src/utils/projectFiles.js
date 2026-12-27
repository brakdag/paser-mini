import fs from "node:fs/promises";
import path from "node:path";
import { ignoreLayer, isIgnored } from "./ignoreRules.js";

/** @import {IgnoreLayer} from "./ignoreRules.js" */

/** Directories that a search only covers when it starts inside them. */
const SKIPPED = new Set([".git", ".paser-mini", "node_modules"]);

/**
 * Adds the rules of a directory, if it has any.
 * @param {string} directory - Absolute directory.
 * @param {IgnoreLayer[]} layers - Rules of the directories above.
 * @returns {Promise<IgnoreLayer[]>} Rules for its contents.
 */
async function addRules(directory, layers) {
  const content = await fs.readFile(path.join(directory, ".gitignore"), "utf8").catch(() => null);
  return content === null ? layers : [...layers, ignoreLayer(directory, content)];
}

/**
 * Collects the rules that apply to a path. A path that they leave out was asked for on purpose, so
 * they do not apply to its contents.
 * @param {string} root - Project root.
 * @param {string} start - Path inside it.
 * @param {boolean} isDirectory - Whether the path is a directory.
 * @returns {Promise<IgnoreLayer[]>} Rules from the root to the parent of the path.
 */
async function rulesAbove(root, start, isDirectory) {
  const names = path.relative(root, start).split(path.sep).filter(Boolean);
  const parents = names.map((_, depth) => path.join(root, ...names.slice(0, depth)));
  const layers = await parents.reduce(
    async (above, parent) => addRules(parent, await above),
    Promise.resolve(/** @type {IgnoreLayer[]} */ ([])),
  );
  return isIgnored(start, isDirectory, layers) ? [] : layers;
}

/**
 * Lists the files that a search covers, following the .gitignore files of the project.
 * @param {string} root - Real path of the project.
 * @param {string} start - Real path of a file or directory inside it.
 * @returns {Promise<{files: string[], links: string[], skipped: string[], unreadable: string[]}>} Sorted
 *   paths relative to the root: files, links, what was left out, and what could not be opened.
 */
export default async function projectFiles(root, start) {
  /** @type {{files: string[], links: string[], skipped: string[], unreadable: string[]}} */
  const found = { files: [], links: [], skipped: [], unreadable: [] };
  /**
   * @param {string} directory - Absolute directory.
   * @param {IgnoreLayer[]} inherited - Rules of the directories above.
   */
  const walk = async (directory, inherited) => {
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (directory === start || !["ENOENT", "EACCES", "EPERM"].includes(error.code)) throw error;
      // It may have been deleted after its parent was listed.
      if (error.code !== "ENOENT") found.unreadable.push(path.relative(root, directory));
      return;
    }
    const layers = await addRules(directory, inherited);
    await Promise.all(
      entries.map(async (entry) => {
        const file = path.join(directory, entry.name);
        const relative = path.relative(root, file);
        if (entry.isDirectory() && SKIPPED.has(entry.name)) {
          if (entry.name !== ".git") found.skipped.push(`${relative}/`);
        } else if (isIgnored(file, entry.isDirectory(), layers)) {
          found.skipped.push(entry.isDirectory() ? `${relative}/` : relative);
        } else if (entry.isDirectory()) await walk(file, layers);
        else if (entry.isSymbolicLink()) found.links.push(relative);
        else if (entry.isFile()) found.files.push(relative);
      }),
    );
  };

  const isDirectory = (await fs.stat(start)).isDirectory();
  if (isDirectory) await walk(start, await rulesAbove(root, start, isDirectory));
  else found.files.push(path.relative(root, start));
  Object.values(found).forEach((paths) => paths.sort());
  return found;
}
