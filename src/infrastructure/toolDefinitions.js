import SCHEMAS, { BINARY_FIELDS } from "../shared/schemas.js";

/**
 * Tool as the model sees it, and what runs when it calls it.
 * @typedef {object} ToolDefinition
 * @property {string} description - What the signature does not say.
 * @property {string} moduleKey - Module with the implementation.
 * @property {string} method - Method that runs.
 * @property {import("zod").ZodType} schema - Arguments.
 * @property {Record<string, object>} fields - Schema of each argument, in the order of the call.
 * @property {readonly string[]} parameters - Names of the arguments, in the order of the call.
 * @property {((args: unknown[]) => unknown[])|null} adaptArguments - Changes the arguments for the method.
 * @property {Record<string, string>} aliases - Old names of the arguments.
 * @property {boolean} requiresBash - Whether it can run code, so it needs /execute.
 * @property {boolean} ownLimit - Whether it limits its own results.
 */

/**
 * Adapts the public flat binary signature to the implementation options object.
 * @param {unknown[]} args - Public positional arguments.
 * @returns {unknown[]} Implementation arguments.
 */
function binaryArguments(args) {
  const [action, filePath, offset, length, end, endianness, outputFile, pattern, hexString, type] = args;
  return [action, filePath, offset, length, end, endianness, { outputFile, pattern, hexString, type }];
}

/**
 * Binds the public contract to the implementation without loading tool modules.
 * Parameter order comes from the same shape used for argument validation.
 * @param {string} description - What the signature does not tell the model. Every request includes it.
 * @param {string} moduleKey - Tool implementation module.
 * @param {string} method - Implementation method.
 * @param {import("zod").ZodType} schema - Zod argument schema.
 * @param {object} [options] - Ordering, signature adaptation and compatibility.
 * @param {Record<string, object>} [options.fields] - Schema of each argument in the order of the call, for a union.
 * @param {((args: unknown[]) => unknown[])|null} [options.adaptArguments] - Implementation signature adapter.
 * @param {Record<string, string>} [options.aliases] - Legacy argument names.
 * @param {boolean} [options.requiresBash] - Whether the tool can run code with user permissions and needs /execute.
 * @param {boolean} [options.ownLimit] - Whether it returns files chosen on purpose, up to a size of its own, so the common limit does not cut them.
 * @returns {ToolDefinition} Shared tool contract.
 */
function define(
  description,
  moduleKey,
  method,
  schema,
  { fields = Object(schema).shape, adaptArguments = null, aliases = {}, requiresBash = false, ownLimit = false } = {},
) {
  return Object.freeze({
    description,
    moduleKey,
    method,
    schema,
    fields,
    parameters: Object.freeze(Object.keys(fields)),
    adaptArguments,
    aliases: Object.freeze(aliases),
    requiresBash,
    ownLimit,
  });
}

// Parser, validator, prompt and executable registry all consume these contracts. The prompt lists the tools in
// this order.
/** @type {Record<string, ToolDefinition>} */
const TOOL_DEFINITIONS = {
  // Files
  read: define("Read a file, or only those lines. Long files come in parts", "fileTools", "read", SCHEMAS.read, {
    ownLimit: true,
  }),
  tail: define("Read the last lines", "fileTools", "tail", SCHEMAS.tail, {
    aliases: { tail: "lines" },
    ownLimit: true,
  }),
  write: define("Create or overwrite a file", "fileTools", "write", SCHEMAS.write),
  replace: define("The text must appear only once in the file", "fileTools", "replace", SCHEMAS.replace),
  sed: define("Replace with a regular expression", "fileTools", "sed", SCHEMAS.sed),
  concat: define("Append the contents of source", "fileTools", "concat", SCHEMAS.concat),
  list: define("List a folder", "fileTools", "list", SCHEMAS.list),
  glob: define(
    "Find up to 10 files, such as *.md in any folder or src/**/*.{js,ts}",
    "searchTools",
    "searchFilesPatternFixed",
    SCHEMAS.glob,
  ),
  grep: define(
    "Find up to 10 lines with a text, one|two alternatives or a regular expression. Ignores case, and skips what .gitignore excludes",
    "searchTools",
    "searchText",
    SCHEMAS.grep,
  ),
  index: define(
    'List files with the IDs for load. filter: extensions, such as "js,ts"',
    "loadTools",
    "index",
    SCHEMAS.index,
    { ownLimit: true },
  ),
  load: define('Read several of those files at once, such as "0,1,2"', "loadTools", "load", SCHEMAS.load, {
    ownLimit: true,
  }),
  copy: define("", "fileTools", "copy", SCHEMAS.copy),
  rename: define("Rename or move", "fileTools", "rename", SCHEMAS.rename),
  mkdir: define("", "fileTools", "mkdir", SCHEMAS.mkdir),
  remove: define("Delete a file or folder", "fileTools", "remove", SCHEMAS.remove),

  // Git
  tree: define("List the files in Git", "gitTools", "getTrackedFiles", SCHEMAS.tree),
  diff: define("Show the unstaged changes", "gitTools", "gitDiffAll", SCHEMAS.diff),
  restore: define("Discard the unstaged changes", "gitTools", "restoreFile", SCHEMAS.restore, {
    aliases: { filepath: "path" },
  }),
  patch: define("Apply a git diff", "gitTools", "applyPatch", SCHEMAS.patch),

  // Code
  execute: define("Run a shell command, up to 60 s", "systemTools", "execute", SCHEMAS.execute, {
    requiresBash: true,
  }),
  run: define(
    "Run JavaScript in a sandbox with the project files: no network, 5 s. With several statements and await, use return",
    "evalTools",
    "executeJS",
    SCHEMAS.run,
  ),
  eslint: define("", "systemTools", "lintCode", SCHEMAS.eslint, { requiresBash: true }),
  analysis: define(
    "Check the types of a JS/TS file, or a folder with tsconfig.json or jsconfig.json",
    "systemTools",
    "analyzeCode",
    SCHEMAS.analysis,
  ),
  ast: define("Find JavaScript nodes of one type, such as CallExpression", "astTools", "analyze", SCHEMAS.ast),
  inspect: define(
    'Debug with node inspect: first the path, then commands, as in inspect(undefined, "cont")',
    "inspectTools",
    "inspect",
    SCHEMAS.inspect,
    { requiresBash: true },
  ),
  doc: define("Write HTML documentation with JSDoc", "systemTools", "generateDocs", SCHEMAS.doc),

  // JSON
  structure: define(
    "List the keys of a JSON file or of a node, such as users.0.address",
    "jsonTools",
    "getJsonStructure",
    SCHEMAS.structure,
    { aliases: { file_path: "filePath", path: "nodePath" } },
  ),
  node: define("Read a JSON node", "jsonTools", "getJsonNode", SCHEMAS.node, {
    aliases: { file_path: "filePath", path: "nodePath" },
  }),
  update: define("Change a JSON node", "jsonTools", "updateJsonNode", SCHEMAS.update, {
    aliases: { file_path: "filePath", path: "nodePath" },
  }),

  // Web
  search: define("Search the web", "webTools", "searchWeb", SCHEMAS.search),
  url: define("Read a web page or PDF as text", "webTools", "renderWeb", SCHEMAS.url),
  fetch: define(
    "Download text or JSON. searchQuery: only what surrounds this phrase. headers: JSON text",
    "webTools",
    "fetchRaw",
    SCHEMAS.fetch,
  ),
  sleep: define("Wait 1000 to 60000, such as for a video to load", "utilTools", "sleep", SCHEMAS.sleep),

  // GitHub
  issues: define(
    "List the open GitHub issues. repo: owner/name, by default this project",
    "githubTools",
    "summarizeIssues",
    SCHEMAS.issues,
  ),
  create: define("Create an issue", "githubTools", "createIssue", SCHEMAS.create),
  edit: define("Change an issue", "githubTools", "editIssue", SCHEMAS.edit),
  close: define("Close an issue", "githubTools", "closeIssue", SCHEMAS.close),
  post: define("Comment on an issue", "githubTools", "postComment", SCHEMAS.post),
  remote: define("Get owner/name of this project", "gitTools", "getCurrentRepo", SCHEMAS.remote),

  // Other formats
  img: define("See an image. crop: [left, top, right, bottom]", "utilTools", "seeImage", SCHEMAS.img),
  zip: define("List the files of a ZIP", "zipTools", "listContents", SCHEMAS.zip, {
    aliases: { filePath: "path" },
  }),
  bin: define(
    "Binary files. action: inspect, extract (to outputFile), search (pattern), detect or convert (hexString to type, such as UInt16). Bytes are hexadecimal text",
    "binaryTools",
    "handleHexCommand",
    SCHEMAS.bin,
    { fields: BINARY_FIELDS, adaptArguments: binaryArguments, aliases: { filePath: "path" } },
  ),

  // Conversation
  push: define(
    "Save a note in memento.log. Citing #ID raises the rank of another",
    "memoryTools",
    "pushMemory",
    SCHEMAS.push,
  ),
  token: define("Estimate the tokens of the conversation", "memoryTools", "getTokenCount", SCHEMAS.token),
  reset: define("Clear the conversation and start with this message", "systemTools", "reset", SCHEMAS.reset),
  nickname: define("Change your nickname", "utilTools", "setNickname", SCHEMAS.nickname),
  notify: define("Play a sound", "notificationTools", "notifyUser", SCHEMAS.notify),
  qr: define("Show a QR code", "qrTools", "generateQr", SCHEMAS.qr),
  scene: define("Add a Fountain scene", "fountainTools", "insertSceneFountain", SCHEMAS.scene),
};

export default Object.freeze(TOOL_DEFINITIONS);
