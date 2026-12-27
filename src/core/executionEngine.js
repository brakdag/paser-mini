import limitResult from "./resultLimit.js";
import { normalizeToolResult, toolResultText } from "./toolResult.js";
import ToolAttemptTracker from "./toolTracker.js";
import getToolDetail from "./toolDetailExtractor.js";
import TOOL_DEFINITIONS from "../infrastructure/toolDefinitions.js";
import { runCancellable } from "../shared/cancellation.js";

/** @import {Ui} from "../shared/contracts.js" */
/** @import SmartToolParser from "./smartParser.js" */
/** @import {Outcome} from "./toolResult.js" */

/**
 * What happened with a call: the text for the model, what the tool returned and whether the turn has to stop.
 * @typedef {{response: string, result: unknown, outcome: Outcome, success: boolean, terminate: boolean}} Execution
 */

/** What the model receives when the user refuses a call without a reason. */
const REFUSED = "The user did not allow it. Do not look for another way to do the same: ask what they prefer.";

/**
 * Writes what the user has to decide about. It is the complete command, because any part of it could matter.
 * @param {string} name - Tool that runs code.
 * @param {object} args - Its arguments.
 * @returns {string} Command, or call of the tool.
 */
function actionOf(name, args) {
  const values = Object.values(args).filter((value) => value !== undefined);
  return name === "execute" ? values.join(" ") : `${name}(${values.map((value) => JSON.stringify(value)).join(", ")})`;
}

/**
 * Explains to the model why a tool gave no result.
 * @param {Error & {code?: string}} error - Error thrown by the tool.
 * @param {AbortSignal} [signal] - Cancellation of the turn.
 * @returns {string} Reason.
 * @throws {Error} The same error if it is a cancellation that did not come from the turn.
 */
function failureReason(error, signal) {
  if (signal?.aborted) {
    const late = error.name === "TimeoutError";
    return `Interrupted by the user.${late ? " It did not stop in time, so it may still finish." : ""}`;
  }
  if (["UserInterruptException", "AbortError"].includes(error.name) || error.code === "ERR_CANCELED") throw error;
  return error.message;
}

/**
 * ExecutionEngine is responsible for the orchestration of tool calls.
 * It manages tool validation, loop detection, security constraints,
 * and the actual invocation of tool functions, ensuring that results
 * are formatted and tracked correctly.
 */
class ExecutionEngine {
  /**
   * Initializes a new instance of the ExecutionEngine.
   * @param {{[key: string]: (...args: unknown[]) => unknown}} tools - A map of available tool functions.
   * @param {Pick<SmartToolParser, "isPositional"|"buildPositionalArgs"|"formatToolResponse">} toolParser - The parser used to handle tool arguments and format responses.
   * @param {Pick<Ui, "bashEnabled"|"askPermission"|"startToolMonitoring"|"endToolMonitoring">} ui - The UI interface for tool monitoring and user interaction.
   * @param {object} [options] - Execution policy.
   * @param {ToolAttemptTracker|null} [options.tracker] - Tool attempt tracker.
   * @param {boolean} [options.pureMode] - If true, tool execution is disabled.
   */
  constructor(tools, toolParser, ui, { tracker = null, pureMode = false } = {}) {
    this.tools = tools;
    this.toolParser = toolParser;
    this.ui = ui;
    this.toolTracker = tracker || new ToolAttemptTracker();
    this.strictPureMode = pureMode;
  }

  /**
   * Validates if a tool call can proceed based on security and configuration.
   * @param {string} name - The name of the tool.
   * @returns {string|null} An error message if invalid, otherwise null.
   */
  _validateToolExecution(name) {
    if (this.strictPureMode) {
      return "Pure Mode active. Tool execution is strictly disabled.";
    }
    if (Object.hasOwn(TOOL_DEFINITIONS, name) && TOOL_DEFINITIONS[name].requiresBash && !this.ui.bashEnabled) {
      return `${name} can run code with user permissions and is disabled. Please ask the user to run /execute to activate it.`;
    }
    if (!Object.hasOwn(this.tools, name) || typeof this.tools[name] !== "function") {
      return `Unknown tool: ${name}`;
    }
    return null;
  }

  /**
   * @param {string} name - The name of the tool.
   * @param {{isOwn?: boolean}} [origin] - Whether the user has written the call, so it is decided.
   * @returns {boolean} Whether the user wants to decide about it.
   */
  #mustAsk(name, { isOwn = false } = {}) {
    return this.ui.bashEnabled === "ask" && !isOwn && TOOL_DEFINITIONS[name]?.requiresBash === true;
  }

  /**
   * Asks the user whether a tool can run code.
   * @param {string} name - The name of the tool.
   * @param {object} args - The arguments passed to the tool.
   * @param {AbortSignal} [signal] - Cancellation of the turn.
   * @returns {Promise<string|null>} Why it does not run, or null.
   */
  async #askUser(name, args, signal) {
    const { isAllowed, reason } = (await this.ui.askPermission?.(actionOf(name, args))) ?? { isAllowed: false };
    signal?.throwIfAborted();
    if (isAllowed) return null;
    return reason ? `The user did not allow it, and said: ${reason}` : REFUSED;
  }

  /**
   * Executes a specific tool call after performing security and validity checks.
   * @param {string} name - The name of the tool to be executed.
   * @param {object} args - The arguments passed to the tool.
   * @param {AbortSignal} [signal] - Cancellation of the turn.
   * @param {{isOwn?: boolean}} [origin] - Whether the user has written the call, so there is nothing to ask.
   * @returns {Promise<Execution>} An object containing the formatted response, the raw result, and the success status.
   */
  async executeToolCall(name, args, signal, origin) {
    let result;
    let success = false;
    let outcome;
    let detail = "no details";
    let monitoringStarted = false;
    let terminate = false;

    try {
      const invalid = this._validateToolExecution(name);
      // Without a question there is no wait, so an interruption always finds the tool running.
      const refusal = invalid ?? (this.#mustAsk(name, origin) ? await this.#askUser(name, args, signal) : null);
      if (refusal) {
        result = refusal;
      } else if (!this.toolTracker.recordAttempt(name, args)) {
        result = `Tool loop detected: ${name} repetition limit reached (unchanged results or total attempts).`;
        terminate = true;
      } else {
        detail = getToolDetail(name, args);

        monitoringStarted = true;
        this.ui.startToolMonitoring(name, detail);

        const toolFunc = this.tools[name];
        const toolArgs = this.toolParser.isPositional(name)
          ? this.toolParser.buildPositionalArgs(name, Object(args))
          : [args];
        result = await runCancellable(() => toolFunc(...toolArgs), signal);
        outcome = normalizeToolResult(result);
        success = !outcome.isError;
      }
    } catch (e) {
      result = failureReason(e, signal);
      success = false;
    } finally {
      if (monitoringStarted) {
        this.ui.endToolMonitoring(name, success, detail);
      }
    }

    outcome ||= normalizeToolResult(result, success);
    if (!TOOL_DEFINITIONS[name]?.ownLimit) outcome = limitResult(outcome);

    if (success) {
      this.toolTracker.recordSuccess(name, args, result);
    } else {
      this.toolTracker.recordFailure(name, args);
    }

    return {
      response: this.toolParser.formatToolResponse(detail, toolResultText(outcome), success),
      result,
      outcome,
      success,
      terminate,
    };
  }
}

export default ExecutionEngine;
