/**
 * Runs one task in the current directory, as `paser-mini --pipeline` does, and writes the result as JSON. It is a
 * process of its own because the tools belong to the directory where they start.
 */
import { PassThrough } from "node:stream";
import PipelineUI from "../../src/core/pipelineUI.js";
import createSession from "../../src/core/sessionFactory.js";
import promptManager from "../../src/core/systemPromptManager.js";
import { shutdownTools } from "../../src/infrastructure/registry.js";
import { hideCredentials } from "../../src/shared/environment.js";

/** Terminal that counts the calls instead of showing them. */
class SilentUI extends PipelineUI {
  /** @type {Array<{name: string, success: boolean}>} */
  calls = [];

  /** Discards the diagnostics. */
  constructor() {
    super({ output: new PassThrough(), diagnostic: new PassThrough().resume() });
  }

  /**
   * @param {string} [name] - Tool.
   * @param {boolean} [success] - Whether it worked.
   */
  endToolMonitoring(name, success) {
    this.calls.push({ name, success });
  }
}

/**
 * Finds every text of the history, whose format depends on the provider.
 * @param {unknown} value - History, or a part of it.
 * @returns {string[]} Texts.
 */
function textsOf(value) {
  if (typeof value === "string") return [value];
  return value !== null && typeof value === "object" ? Object.values(value).flatMap(textsOf) : [];
}

/**
 * @param {{prompt: string, settings: Record<string, unknown>, limits: object, instruction?: string}} task - Message, configuration, limits and system prompt.
 * @returns {Promise<object>} Answer, calls, tokens and problem.
 */
async function run({ prompt, settings, limits, instruction }) {
  const ui = new SilentUI();
  const configManager = {
    /**
     * @param {string} key - Setting.
     * @param {unknown} [fallback] - Default value.
     * @returns {unknown} Value.
     */
    get: (key, fallback = null) => settings[key] ?? fallback,
    save() {},
    setTemporary() {},
  };
  const { systemInstruction, filteredTools } = await promptManager.buildPrompt({
    pipeline: true,
    systemInstruction: instruction,
  });
  const options = { ui, configManager, systemInstruction, tools: filteredTools, limits };
  const session = await createSession(options);
  let problem = null;
  try {
    await session.runOnce(prompt);
  } catch (error) {
    problem = hideCredentials(error.message);
  }
  // The parser rejects a call that is written wrong, and only the model finds out.
  const lines = textsOf(session.assistant.getHistory()).flatMap((text) => text.split("\n"));
  const rejected = lines.filter((line) => line.startsWith("ERR: ")).map((line) => line.slice(5));
  return { answer: ui.response, calls: ui.calls, rejected, usage: session.usage.session, problem };
}

const result = await run(JSON.parse(process.argv[2]));
await shutdownTools();
process.stdout.write(JSON.stringify(result), () => process.exit(0));
