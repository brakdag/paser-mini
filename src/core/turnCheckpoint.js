import { replaceHistory } from "./assistantStartup.js";

/** @import BaseAdapter from "../infrastructure/baseAdapter.js" */
/** @import RepetitionDetector from "./repetitionDetector.js" */
/** @import ToolTracker from "./toolTracker.js" */

/** Snapshot of the conversation and its loop detectors, taken before rewriting a turn. */
export default class TurnCheckpoint {
  #assistant;

  #repetitionDetector;

  #toolTracker;

  #history;

  #repetition;

  #tools;

  /**
   * @param {Pick<BaseAdapter, "getHistory">} assistant - History owner.
   * @param {RepetitionDetector} repetitionDetector - Response repetition state.
   * @param {ToolTracker} toolTracker - Tool attempt state.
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
