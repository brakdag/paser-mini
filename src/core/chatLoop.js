import { runCancellable } from "../shared/cancellation.js";
import { UserInterruptException } from "../shared/exceptions.js";
import logger from "../shared/logger.js";
import ConversationKeeper from "./conversationKeeper.js";
import failureAdvice from "./failureAdvice.js";

/** @import {SavedConversation} from "./conversationStore.js" */

/** Interactive terminal loop: reads input, dispatches commands and reports failed turns. */
export default class ChatLoop {
  #session;

  #logOpened = false;

  /** @type {AbortController|null} Cancellation of the message or command in progress. */
  #request = null;

  /**
   * @param {import("./chatManager.js").default} session - Session driven by this loop.
   */
  constructor(session) {
    this.#session = session;
    /** What the session keeps of its conversation, to go on with it after closing. */
    this.conversation = new ConversationKeeper(session);
  }

  /**
   * Runs until the user exits or the input closes. Exiting also stops the command in progress.
   * @param {string|null} [initialInput] - Optional initial message to process.
   * @param {SavedConversation} [saved] - Conversation to go on with.
   * @returns {Promise<void>} Loop completion.
   */
  async run(initialInput = null, saved = undefined) {
    try {
      await runCancellable(() => this.#loop(initialInput, saved), this.#session.exitSignal);
    } catch (error) {
      // Whatever did not stop in time ends with the application.
      if (!this.#session.stopRequested) throw error;
    }
  }

  /**
   * Stops the message or command in progress, and the conversation goes on.
   * @returns {boolean} Whether something was running that nobody had stopped yet.
   */
  interrupt() {
    if (!this.#request || this.#request.signal.aborted) return false;
    const { ui, turnProcessor } = this.#session;
    // Some commands take seconds to stop.
    ui.showActivity?.("Stopping", "Press Ctrl+C again to exit.");
    this.#request.abort(new UserInterruptException());
    turnProcessor.cancelPendingTurn();
    return true;
  }

  /**
   * Handles the initial message and every line of input.
   * @param {string|null} initialInput - Optional initial message to process.
   * @param {SavedConversation} [saved] - Conversation to go on with.
   * @returns {Promise<void>} Loop completion.
   */
  async #loop(initialInput, saved) {
    const session = this.#session;
    logger.info("Starting the interactive chat loop");
    session.ui.initInput?.();
    try {
      await session.initializeSession();
    } catch (error) {
      if (session.stopRequested) return;
      throw error;
    }

    if (saved) this.conversation.resume(saved);
    if (initialInput) {
      this.#announceLog("System initialized. Ready for input.");
      await this.#attend(initialInput, () => session.processTurn(initialInput));
    }
    while (!session.stopRequested) await this.#step();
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
    await this.#attend(input, async () => {
      if (await session.commandHandler.handle(input)) return;
      const message = session.ui.expandPastes?.(input) ?? input;
      session.ui.displayChatMessage(session.user.nickname, message);
      await session.processTurn(message);
    });
  }

  /**
   * Shows the log header once. It never enters the model history, to keep the context clean.
   * @param {string} [welcome] - Additional welcome line.
   */
  #announceLog(welcome = "") {
    const { ui } = this.#session;
    const text = [ui.getLogOpenedString(), welcome].filter(Boolean).join("\n");
    if (text) ui.displayChatMessage("system", text);
    this.#logOpened = true;
  }

  /**
   * Runs what the user asked for, which Ctrl+C can stop, and keeps the session available if it fails.
   * @param {string} input - What the user wrote.
   * @param {() => Promise<unknown>} operation - Turn or command.
   * @returns {Promise<void>} Completion after reporting any failure.
   */
  async #attend(input, operation) {
    const { exitSignal, ui, turnProcessor, _lastTurn: previous } = this.#session;
    this.#request = new AbortController();
    turnProcessor.onAnswer = () => this.conversation.save(input);
    try {
      // Nobody goes on without it: what it did later would get into the next turn.
      await runCancellable(operation, AbortSignal.any([exitSignal, this.#request.signal]), Infinity);
    } catch (error) {
      this.#report(error);
    } finally {
      this.#request = null;
      const { _lastTurn: last } = this.#session;
      this.conversation.save(last && last !== previous ? input : undefined);
      ui.showActivity?.("");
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
      logger.info("Interrupted by the user");
      if (this.#session.stopRequested) return;
      ui.displayInfo(ui.inputQueue?.length ? "Agent interrupted. Processing new request..." : "Interrupted.");
    } else if (error.name === "APIError") {
      const status = error.response?.status || error.code || error.name;
      const advice = failureAdvice(error);
      const next = `The session remains active${advice && `; ${advice}`}.`;
      ui.displayError(`AI connection error (${status}): ${error.message.replace(/\.$/, "")}. ${next}`);
    } else if (error.name !== "TurnLimitError") {
      // TurnProcessor already displayed turn limits.
      ui.displayError(`Unexpected error: ${error.message}`);
      logger.error(`Critical error: ${error.message}`, { stack: error.stack });
    }
  }
}
