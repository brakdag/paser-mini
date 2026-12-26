import { Command } from "commander";

/** Short names of several letters, which commander does not accept as option flags. */
const ALIASES = new Map([
  ["-si", "--system-instruction"],
  ["-isi", "--inject-system-instruction"],
  ["-fsi", "--file-system-instruction"],
  ["-nsi", "--no-system-instruction"],
]);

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
 * Parses CLI arguments without starting a session.
 * @param {string[]} [argv] - Arguments including the Node executable and script.
 * @returns {object} The CLI options with an explicit pure-mode flag.
 */
export default function parseCliOptions(argv = process.argv) {
  const program = new Command();

  program
    .name("paser-mini")
    .description("Minimalist Autonomous Agent (JS Port)")
    .option("--pipeline", "Read stdin as one document, write the reply and exit")
    .option("-m, --message <message>", "Initial message to send")
    .option("--system-instruction <instruction>", "Custom system instructions (alias: -si)")
    .option(
      "--inject-system-instruction <instruction>",
      "Inject instruction at the start of system prompt (alias: -isi)",
    )
    .option("--file-system-instruction <path>", "Path to file for system instruction injection (alias: -fsi)")
    .option("--no-system-instruction", "Pure chat without system instructions, tools or MCP startup (alias: -nsi)")
    .option("--github-mode", "Run in GitHub mode: process issues with #ai-assistance")
    .option("--trust-project", "Use the project's MCP servers, endpoints, shell access, role and .env in this run")
    .allowExcessArguments();
  program.parse(expandAliases(argv, program));

  const options = program.opts();
  if (options.pipeline && options.githubMode) throw new Error("--pipeline cannot be combined with --github-mode");
  return {
    ...options,
    pureMode: options.systemInstruction === false,
    systemInstruction: typeof options.systemInstruction === "string" ? options.systemInstruction : undefined,
  };
}
