import { replaceHistory } from "./assistantStartup.js";

/** Snapshot of the conversation and its loop detectors, taken before rewriting a turn. */
export default class TurnCheckpoint {
  #assistant;

  #repetitionDetector;

  #toolTracker;

  #history;

  #repetition;

  #tools;

  /**
   * @param {object} assistant - History owner.
   * @param {import("./repetitionDetector.js").default} repetitionDetector - Response repetition state.
   * @param {import("./toolTracker.js").default} toolTracker - Tool attempt state.
   */
  constructor(assistant, repetitionDetector, toolTracker) {
    this.#assistant = assistant;
    this.#repetitionDetector = repetitionDetector;
    this.#toolTracker = toolTracker;
    this.#history = structuredClone(assistant.getHistory());
    this.#repetition = structuredClone(repetitionDetector.buffer);
    this.#tools = toolTracker.snapshot();
  }

  /** Restores every captured state. */
  restore() {
    replaceHistory(this.#assistant, this.#history);
    this.#repetitionDetector.buffer = this.#repetition;
    this.#toolTracker.restore(this.#tools);
  }
}
