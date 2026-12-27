import { runCancellable } from "../shared/cancellation.js";
import logger from "../shared/logger.js";
import failureAdvice from "./failureAdvice.js";

/** Interactive terminal loop: reads input, dispatches commands and reports failed turns. */
export default class ChatLoop {
  #session;

  #logOpened = false;

  /**
   * @param {import("./chatManager.js").default} session - Session driven by this loop.
   */
  constructor(session) {
    this.#session = session;
  }

  /**
   * Runs until the user exits or the input closes. Exiting also stops the command in progress.
   * @param {string|null} [initialInput] - Optional initial message to process.
   * @returns {Promise<void>} Loop completion.
   */
  async run(initialInput = null) {
    try {
      await runCancellable(() => this.#loop(initialInput), this.#session.exitSignal);
    } catch (error) {
      // Whatever did not stop in time ends with the application.
      if (!this.#session.stopRequested) throw error;
    }
  }

  /**
   * Handles the initial message and every line of input.
   * @param {string|null} initialInput - Optional initial message to process.
   * @returns {Promise<void>} Loop completion.
   */
  async #loop(initialInput) {
    const session = this.#session;
    logger.info("Starting the interactive chat loop");
    session.ui.initInput?.();
    try {
      await session.initializeSession();
    } catch (error) {
      if (session.stopRequested) return;
      throw error;
    }

    if (initialInput) {
      this.#announceLog("System initialized. Ready for input.");
      await this.#reportFailure(() => session.processTurn(initialInput));
    }
    while (!session.stopRequested) await this.#reportFailure(() => this.#step());
  }

  /**
   * Handles one line of user input.
   * @returns {Promise<void>} Command or turn completion.
   */
  async #step() {
    const session = this.#session;
    const input = await session.ui.requestInput();
    if (input === null || session.stopRequested) {
      session.requestExit();
      return;
    }
    if (!input) return;
    if (!this.#logOpened && session.systemInstruction) this.#announceLog();
    if (await session.commandHandler.handle(input)) return;
    const message = session.ui.expandPastes?.(input) ?? input;
    session.ui.displayChatMessage(session.user.nickname, message);
    await session.processTurn(message);
  }

  /**
   * Shows the log header once. It never enters the model history, to keep the context clean.
   * @param {string} [welcome] - Additional welcome line.
   */
  #announceLog(welcome = "") {
    const { ui } = this.#session;
    ui.displayChatMessage("system", [ui.getLogOpenedString(), welcome].filter(Boolean).join("\n"));
    this.#logOpened = true;
  }

  /**
   * Keeps the session available after a failed operation.
   * @param {() => Promise<unknown>} operation - Turn or command.
   * @returns {Promise<void>} Completion after reporting any failure.
   */
  async #reportFailure(operation) {
    try {
      await operation();
    } catch (error) {
      this.#report(error);
    }
  }

  /**
   * @param {Error & {response?: {status?: number}, code?: string, canRetry?: boolean}} error - Turn failure.
   */
  #report(error) {
    const { ui } = this.#session;
    if (error.name === "MissingCredentialError") {
      ui.displayError(error.message);
    } else if (error.name === "UserInterruptException") {
      logger.info("Turn interrupted by user input");
      if (!this.#session.stopRequested) ui.displayInfo("Agent interrupted. Processing new request...");
    } else if (error.name === "APIError") {
      const status = error.response?.status || error.code || error.name;
      const advice = failureAdvice(error);
      const next = `The session remains active${advice && `; ${advice}`}.`;
      ui.displayError(`AI connection error (${status}): ${error.message}. ${next}`);
    } else if (error.name !== "TurnLimitError") {
      // TurnProcessor already displayed turn limits.
      ui.displayError(`Critical error in processTurn: ${error.message}`);
      logger.error(`Critical error: ${error.message}`, { stack: error.stack });
    }
  }
}
