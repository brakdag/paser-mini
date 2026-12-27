import { existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import parseCliOptions from "./core/cliOptions.js";
import PipelineUI from "./core/pipelineUI.js";
import readPipelineInput from "./core/pipeline.js";
import ProjectTrust from "./core/projectTrust.js";
import savedResults from "./core/savedResults.js";
import TerminalUI from "./core/terminalUI.js";
import createSession from "./core/sessionFactory.js";
import ConfigManager from "./shared/configManager.js";
import promptManager from "./core/systemPromptManager.js";
import mcpManager from "./infrastructure/mcpManager.js";
import { shutdownTools } from "./infrastructure/registry.js";
import logger from "./shared/logger.js";
import ApplicationLifecycle, { runProcess } from "./core/applicationLifecycle.js";

/**
 * Lets the user decide what the files of the project may activate, before using any of them.
 * @param {object} options - Command-line options.
 * @param {ConfigManager} configManager - Configuration.
 * @param {TerminalUI} ui - Interface of the session.
 * @returns {Promise<ProjectTrust>} The decision, already applied.
 */
async function reviewProject(options, configManager, ui) {
  const interactive =
    !options.pipeline && !options.githubMode && Boolean(process.stdin.isTTY) && Boolean(process.stdout.isTTY);
  /**
   * @param {string} message - Question for the user.
   * @returns {Promise<boolean>} Whether the user accepted.
   */
  const confirm = async (message) => {
    ui.initInput();
    return ui.getConfirmation(message);
  };
  /**
   * @param {string} message - Notice about ignored files.
   * @returns {void}
   */
  const notify = (message) => (options.githubMode ? console.error(message) : ui.displayInfo(message));
  const trust = new ProjectTrust({ configManager, options, confirm: interactive ? confirm : null, notify });
  await trust.review();
  return trust;
}

/**
 * Processes the issues of the repository and exits.
 * @param {ApplicationLifecycle} lifecycle - Application resource owner.
 * @param {object} session - Data to create the sessions.
 * @param {object} session.options - Parsed command-line options.
 * @param {ConfigManager} session.configManager - Configuration.
 * @param {object} session.prompt - System prompt, tools and execution mode.
 * @returns {Promise<void>} Every issue has been processed.
 */
async function runGitHubMode(lifecycle, { options, configManager, prompt }) {
  const { systemInstruction, filteredTools, pureMode } = prompt;
  const { limits } = options;
  const { default: GitHubModeOrchestrator } = await import("./core/githubModeOrchestrator.js");
  if (lifecycle.closing) return;
  const orchestrator = new GitHubModeOrchestrator(systemInstruction, filteredTools, pureMode, {
    configManager,
    limits,
  });
  let githubRun;
  /**
   * Cancels the active issue and waits for final GitHub publications.
   * @returns {Promise<void>} The runner has stopped.
   */
  const closeGitHub = async () => {
    orchestrator.close();
    await githubRun;
  };
  lifecycle.own(closeGitHub);
  githubRun = orchestrator.run();
  await githubRun;
}

/**
 * Runs an interactive or pipeline session.
 * @param {ApplicationLifecycle} lifecycle - Application resource owner.
 * @param {object} session - Session dependencies.
 * @param {object} session.options - Command-line options.
 * @param {ConfigManager} session.configManager - Configuration.
 * @param {TerminalUI} session.ui - Interface of the session.
 * @param {object} session.prompt - System prompt, tools and execution mode.
 * @returns {Promise<void>} Session completion.
 */
async function runSession(lifecycle, { options, configManager, ui, prompt }) {
  const { systemInstruction, filteredTools: tools, pureMode } = prompt;
  const { limits } = options;
  const chatManager = await createSession({ ui, configManager, systemInstruction, tools, pureMode, limits });
  if (lifecycle.closing) {
    chatManager.requestExit();
    return;
  }
  let running;
  /**
   * Cancels the turn before waiting for its final publications.
   * @returns {Promise<void>} Final publications are settled.
   */
  const closeSession = async () => {
    chatManager.requestExit();
    try {
      await running;
    } catch (error) {
      if (error.name !== "UserInterruptException" && error.message !== "Session startup cancelled") throw error;
    }
  };
  lifecycle.own(closeSession);
  logger.info("Startup: Initialization complete. Handing off to ChatManager.\n");
  if (options.pipeline) {
    lifecycle.own(() => process.stdin.destroy());
    const input = await readPipelineInput(process.stdin, options.message);
    if (lifecycle.closing) return;
    running = chatManager.runOnce(input);
    await running;
    if (ui instanceof PipelineUI) await ui.publish();
    return;
  }
  running = chatManager.run(options.message);
  await running;
}

/**
 * Starts one CLI session. The owner also covers failures during startup.
 * @param {ApplicationLifecycle} lifecycle - Application resource owner.
 * @returns {Promise<void>} Session completion.
 */
export default async function main(lifecycle) {
  const options = parseCliOptions();
  lifecycle.own(() => promptManager.saveCache());
  lifecycle.own(() => mcpManager.shutdown());
  lifecycle.own(() => shutdownTools(true));
  lifecycle.own(() => savedResults.close());
  const configManager = new ConfigManager();
  const ui = options.pipeline ? new PipelineUI() : new TerminalUI();
  lifecycle.own(() => ui.close());
  const trust = await reviewProject(options, configManager, ui);
  if (lifecycle.closing) return;
  mcpManager.trust = trust;
  promptManager.trust = trust;
  // The log is inside the project, so it is not opened before the decision.
  logger.start();
  if (!trust.restricted) configManager.migrateGlobalKeys();
  const prompt = await promptManager.buildPrompt(options);
  if (lifecycle.closing) return;
  if (options.githubMode) await runGitHubMode(lifecycle, { options, configManager, prompt });
  else await runSession(lifecycle, { options, configManager, ui, prompt });
}

// Importing the entry point is inert; process termination belongs to the executable.
if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  /** @returns {Promise<void>} Buffered session events have been written. */
  const flush = () => logger.shutdownStreams();
  const lifecycle = new ApplicationLifecycle({ flush });
  /** @returns {Promise<void>} CLI session completion. */
  const start = () => main(lifecycle);
  const code = await runProcess(start, lifecycle);
  process.exit(code);
}
