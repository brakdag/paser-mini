import { createRequire } from "node:module";
import { Command } from "commander";

/**
 * Options of the command line.
 * @typedef {object} CliOptions
 * @property {boolean} [pipeline] - Reads one document and writes one reply.
 * @property {boolean} [githubMode] - Works on the issues of a repository.
 * @property {string} [message] - First message.
 * @property {boolean} [continue] - Goes on with the last conversation of the project.
 * @property {string} [systemInstruction] - Replaces the system prompt.
 * @property {string} [injectSystemInstruction] - Goes before the system prompt.
 * @property {string} [fileSystemInstruction] - File with a text that goes before the system prompt.
 * @property {boolean} pureMode - Without system prompt or tools.
 * @property {boolean} [trustProject] - Accepts what the project asks for in this run.
 * @property {{maxRequests?: number, maxErrors?: number}} limits - When a turn stops by itself.
 */

const { version } = createRequire(import.meta.url)("../../package.json");

/** Short names of several letters, which commander does not accept as option flags. */
const ALIASES = new Map([
  ["-si", "--system-instruction"],
  ["-isi", "--inject-system-instruction"],
  ["-fsi", "--file-system-instruction"],
  ["-nsi", "--no-system-instruction"],
]);

/** Limits of a turn that nobody can interrupt, because a model that repeats itself would go on forever. */
const UNATTENDED_LIMITS = Object.freeze({ maxRequests: 100, maxErrors: 10 });

/**
 * Decides when a turn has to stop by itself.
 * @param {{pipeline?: boolean, githubMode?: boolean, maxRequests?: string}} options - Parsed options.
 * @returns {{maxRequests?: number, maxErrors?: number}} Limits, empty in an interactive session.
 * @throws {Error} If the limit is not a positive integer.
 */
function turnLimits({ pipeline, githubMode, maxRequests }) {
  const limits = pipeline || githubMode ? UNATTENDED_LIMITS : {};
  if (maxRequests === undefined) return limits;
  if (!/^[1-9]\d{0,8}$/.test(maxRequests)) throw new Error("--max-requests must be a positive integer");
  return { ...limits, maxRequests: Number(maxRequests) };
}

/**
 * Replaces the aliases with their long options, leaving option values and text after `--` untouched.
 * @param {string[]} args - Command-line arguments.
 * @param {Command} program - Program that declares the options.
 * @returns {string[]} Arguments that commander understands.
 */
function expandAliases(args, program) {
  let isValue = false;
  let ended = false;
  return args.map((arg) => {
    if (ended || isValue) {
      isValue = false;
      return arg;
    }
    ended = arg === "--";
    const flag = ALIASES.get(arg) ?? arg;
    isValue = program.options.some((option) => option.required && [option.short, option.long].includes(flag));
    return flag;
  });
}

/**
 * Joins the words that go after the options, so that `paser-mini Explain this project` works without quotes.
 * @param {string[]} words - Arguments that are not options.
 * @param {string} [message] - Value of --message.
 * @returns {string|undefined} Initial message.
 * @throws {Error} If there are two messages.
 */
function initialMessage(words, message) {
  if (!words.length) return message;
  if (message !== undefined) throw new Error("Give the initial message once: with --message or after the options");
  return words.join(" ");
}

/**
 * Parses CLI arguments without starting a session.
 * @param {string[]} [argv] - Arguments including the Node executable and script.
 * @returns {CliOptions} The CLI options, with an explicit pure-mode flag and the limits of a turn.
 */
export default function parseCliOptions(argv = process.argv) {
  const program = new Command();

  program
    .name("paser-mini")
    .description("Minimalist Autonomous Agent (JS Port)")
    .version(version, "-v, --version", "Show the version")
    .argument("[message...]", "Initial message, the same as --message")
    .option("--pipeline", "Read stdin as one document, write the reply and exit")
    .option("-m, --message <message>", "Initial message to send")
    .option("-c, --continue", "Go on with the last conversation of this project")
    .option("--system-instruction <instruction>", "Custom system instructions (alias: -si)")
    .option(
      "--inject-system-instruction <instruction>",
      "Inject instruction at the start of system prompt (alias: -isi)",
    )
    .option("--file-system-instruction <path>", "Path to file for system instruction injection (alias: -fsi)")
    .option("--no-system-instruction", "Pure chat without system instructions, tools or MCP startup (alias: -nsi)")
    .option("--github-mode", "Run in GitHub mode: process issues with #ai-assistance")
    .option(
      "--max-requests <number>",
      `Stop a turn after this many requests to the model (default: ${UNATTENDED_LIMITS.maxRequests} with --pipeline and --github-mode, none otherwise)`,
    )
    .option(
      "--trust-project",
      "Use the project's instructions, MCP servers, endpoints, shell access, role and .env in this run",
    );
  program.parse(expandAliases(argv, program));

  const options = program.opts();
  if (options.pipeline && options.githubMode) throw new Error("--pipeline cannot be combined with --github-mode");
  if (options.continue && (options.pipeline || options.githubMode))
    throw new Error("--continue cannot be combined with --pipeline or --github-mode");
  return {
    ...options,
    message: initialMessage(program.args, options.message),
    limits: turnLimits(options),
    pureMode: options.systemInstruction === false,
    systemInstruction: typeof options.systemInstruction === "string" ? options.systemInstruction : undefined,
  };
}
