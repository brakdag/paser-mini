/**
 * Keeps a repository from choosing what Git runs, or from which other repository it reads.
 *
 * The `.git` folder of a project can come from anyone, for example inside a ZIP file, and its
 * configuration and hooks name commands that ordinary operations run. Git has no option to ignore
 * them as a whole, so each one is switched off here.
 */

import fs from "node:fs";
import path from "node:path";
import { isInside } from "./pathValidator.js";

/** Settings with a fixed name. */
const SETTINGS = [
  // Runs whenever the index is read. Empty, because Git before 2.36 takes "false" for a command.
  "core.fsmonitor=",
  "core.hooksPath=/dev/null",
  // Inside a submodule, Git would obey the configuration of that submodule.
  "submodule.recurse=false",
  // An ordinary folder can hide a repository, and `git clone` copies it.
  "safe.bareRepository=explicit",
];

/** Options for every Git call. */
export const SAFE_OPTIONS = SETTINGS.flatMap((setting) => ["-c", setting]);

/**
 * Variables for every Git call. A partial clone downloads missing objects on demand, with commands
 * that its remote defines. The tools only work with local data, so nothing is downloaded.
 */
export const SAFE_ENVIRONMENT = { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "none" };

/** Options for every `git diff`. Submodules are compared by commit, without running Git inside them. */
export const SAFE_DIFF = ["--no-ext-diff", "--no-textconv", "--submodule=short", "--ignore-submodules=dirty"];

/** Configuration scopes that belong to the user. The others come with the repository. */
const USER_SCOPES = new Set(["system", "global", "command"]);

/** Commands with a free name, such as `filter.lfs.clean` or `hook.format.command`. */
const NAMED_COMMAND = /^(filter|hook)\.(.*)\.(clean|smudge|process|command|event)$/s;

/** Parts of a repository with the names and contents of its files. */
const CONTENTS = /^(index|objects|sharedindex\..+)$/;

/**
 * Reads the configuration that applies to a repository.
 * @param {string} listing - Output of `git config --list --show-scope -z`.
 * @returns {Array<{key: string, value: string, isOwn: boolean}>} Settings, and whether they belong to the user.
 */
function readSettings(listing) {
  const fields = listing.split("\0");
  return fields.flatMap((entry, index) => {
    // Each entry follows its scope and separates the key from the value with a line break.
    if (index % 2 === 0) return [];
    const [key] = entry.split("\n", 1);
    return [{ key, value: entry.slice(key.length + 1), isOwn: USER_SCOPES.has(fields[index - 1]) }];
  });
}

/**
 * Builds the options that leave out the filters and hooks defined by the repository. A filter that
 * the user also defines in their own configuration runs with the user's commands.
 * @param {string} listing - Output of `git config --list --show-scope -z`.
 * @returns {{options: string[], filters: Set<string>}} Git options, and the filters that will not run.
 * @throws {Error} If a name cannot be switched off with an option.
 */
export function withoutRepositoryCommands(listing) {
  const own = new Map();
  const foreign = new Map();
  readSettings(listing).forEach(({ key, value, isOwn }) => {
    const command = NAMED_COMMAND.exec(key);
    if (!command) return;
    if (isOwn) own.set(key, value);
    else foreign.set(key, { type: command[1], name: command[2] });
  });

  /** @type {string[]} */
  const options = [];
  const filters = new Set();
  foreign.forEach(({ type, name }, key) => {
    // Git would split the option at the first "=" and leave the command active.
    if (name.includes("=")) throw new Error(`Security Error: unsupported Git ${type} name: ${name}`);
    if (type === "hook") {
      options.push("-c", `hook.${name}.enabled=false`);
      return;
    }
    options.push("-c", `${key}=${own.get(key) ?? ""}`);
    if (!own.has(key)) filters.add(name);
  });
  // Git stops halfway when a required filter has no command.
  filters.forEach((name) => options.push("-c", `filter.${name}.required=false`));
  return { options, filters };
}

/**
 * @param {string} file - Path that may not exist.
 * @returns {string|null} Its real path.
 */
function realPath(file) {
  try {
    return fs.realpathSync(file);
  } catch {
    return null;
  }
}

/**
 * Finds the folder whose `.git` is used for a project: the project, or one above it.
 * @param {string} project - Real path of the project.
 * @returns {string} Folder.
 */
function folderOfRepository(project) {
  const entry = path.join(project, ".git");
  const stats = fs.lstatSync(entry, { throwIfNoEntry: false });
  const parent = path.dirname(project);
  // Git goes on to the folder above if the directory is not a repository.
  const isRepository = stats && (!stats.isDirectory() || fs.existsSync(path.join(entry, "HEAD")));
  return isRepository || parent === project ? project : folderOfRepository(parent);
}

/**
 * Reports whether a repository keeps its own contents, instead of taking them from another with a link.
 * @param {string} folder - Folder that has the repository.
 * @param {string} directory - Real path of the repository.
 * @returns {boolean} Whether everything is inside the folder.
 */
function keepsItsContents(folder, directory) {
  const links = fs.readdirSync(directory).filter((name) => CONTENTS.test(name));
  return links.every((name) => {
    const target = realPath(path.join(directory, name));
    return target !== null && isInside(folder, target);
  });
}

/**
 * Reports whether a repository says that it belongs to a folder. Git writes it in linked worktrees and submodules.
 * @param {string} folder - Real path of the folder.
 * @param {string} directory - Directory of the repository.
 * @param {string} [workTree] - Its `core.worktree`.
 * @returns {boolean} Whether it names the folder.
 */
function namesFolder(folder, directory, workTree) {
  const link = path.join(directory, "gitdir");
  if (fs.existsSync(link)) {
    const named = realPath(path.resolve(directory, fs.readFileSync(link, "utf8").trim()));
    return named !== null && named === realPath(path.join(folder, ".git"));
  }
  return workTree !== undefined && realPath(path.resolve(directory, workTree)) === folder;
}

/**
 * Refuses a repository that belongs to another folder. The `.git` of a prepared project can lead to a private
 * repository of the user, and comparing or restoring would give its files to the model.
 *
 * Everything inside the folder can be prepared, so there the contents have to be inside too. A repository outside
 * cannot, so it is enough that it names the folder.
 * @param {string} project - Project root.
 * @param {string} directory - Output of `git rev-parse --absolute-git-dir`.
 * @param {string} listing - Output of `git config --list --show-scope -z`.
 * @throws {Error} If the repository is of another folder.
 */
export function requireOwnRepository(project, directory, listing) {
  const folder = folderOfRepository(fs.realpathSync(project));
  const real = fs.realpathSync(directory);
  const workTree = readSettings(listing).findLast(({ key }) => key === "core.worktree")?.value;
  if (isInside(folder, real) ? keepsItsContents(folder, real) : namesFolder(folder, real, workTree)) return;
  throw new Error(
    "Security Error: the .git of this project leads to a repository that does not belong to it. " +
      "Ask the user to check it from a terminal.",
  );
}

/**
 * Splits the file names that Git prints with `-z`. An index edited by hand can name files outside the
 * project, and Git would read or write them.
 * @param {string} output - Names separated by null characters.
 * @returns {string[]} The names, relative to the project.
 * @throws {Error} If a name leaves the project.
 */
export function projectFiles(output) {
  const names = output.split("\0").filter(Boolean);
  if (names.some((name) => name.startsWith("/") || name.split("/").includes(".."))) {
    throw new Error("Security Error: the Git index names files outside of project root");
  }
  return names;
}
