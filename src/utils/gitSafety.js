/**
 * Keeps a repository from choosing what Git runs.
 *
 * The `.git` folder of a project can come from anyone, for example inside a ZIP file, and its
 * configuration and hooks name commands that ordinary operations run. Git has no option to ignore
 * them as a whole, so each one is switched off here.
 */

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
  const fields = listing.split("\0");
  fields.forEach((entry, index) => {
    // Each entry follows its scope and separates the key from the value with a line break.
    if (index % 2 === 0) return;
    const [key] = entry.split("\n", 1);
    const command = NAMED_COMMAND.exec(key);
    if (!command) return;
    if (USER_SCOPES.has(fields[index - 1])) own.set(key, entry.slice(key.length + 1));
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
