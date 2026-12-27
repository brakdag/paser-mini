import { UserInterruptException } from "../shared/exceptions.js";

/** @import BaseAdapter from "../infrastructure/baseAdapter.js" */
/** @import {Ui} from "../shared/contracts.js" */

/**
 * Handles communication with the API, including cancellation.
 */
class ApiCommunicator {
  /**
   * Initializes the ApiCommunicator.
   * @param {BaseAdapter} assistant - The assistant instance for sending messages.
   * @param {Pick<Ui, "showActivity">} ui - Where it says that it is waiting.
   */
  constructor(assistant, ui) {
    this.assistant = assistant;
    this.ui = ui;
    this.pendingRequest = null;
  }

  /**
   * Cancels the active request, so that what the user submitted does not wait for its response.
   * @returns {void}
   */
  cancelPendingRequest() {
    this.pendingRequest?.abort(new UserInterruptException());
  }

  /**
   * Sends a message to the assistant with cancellation; the adapter owns transport retries.
   * @param {string|object} message - The message to send.
   * @param {object} [options] - The options for the send operation.
   * @param {string} [options.role] - The role of the sender.
   * @returns {Promise<string>} The response from the assistant.
   * @throws {Error} If the maximum number of retries is reached or a non-retryable error occurs.
   */
  async send(message, { role = "user" } = {}) {
    if (this.pendingRequest) throw new Error("An API request is already active");
    const controller = new AbortController();
    this.pendingRequest = controller;
    this.ui.showActivity?.("Waiting for the model");
    try {
      const response = await this.assistant.sendMessage(message, role, { signal: controller.signal });
      controller.signal.throwIfAborted();
      return response;
    } catch (error) {
      controller.signal.throwIfAborted();
      throw error;
    } finally {
      this.ui.showActivity?.("");
      this.pendingRequest = null;
    }
  }
}

export default ApiCommunicator;
