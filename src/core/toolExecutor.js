import { toolResultsContent } from "./toolResult.js";
import TurnLimitError from "../shared/exceptions/turnLimitError.js";
import { UserInterruptException } from "../shared/exceptions.js";

/** @import BaseAdapter from "../infrastructure/baseAdapter.js" */
/** @import SmartToolParser from "./smartParser.js" */
/** @import {Ui} from "../shared/contracts.js" */
/** @import ExecutionEngine, {Execution} from "./executionEngine.js" */
/** @import {ToolCall} from "./smartParser.js" */
/** @import {CollectedResult} from "./toolResult.js" */

/**
 * Results of the calls of one reply, and how many could not be read or failed.
 * @typedef {{results: Array<CollectedResult|string>, errorCount: number, executionErrorCount: number, terminate: boolean, interruption?: Error}} Batch
 */

/**
 * Constant for the special Fountain injection result type.
 * Used by the scene tool to interrupt normal execution flow and inject content directly.
 */
const FOUNTAIN_INJECTION_TYPE = "FOUNTAIN_INJECTION";

/**
 * Constant for the special QR display result type.
 * Used by the qr tool to bypass AI context and draw directly to the user's terminal.
 */
const QR_DISPLAY_TYPE = "QR_DISPLAY";

/** What stops a turn on purpose. Anything else is a defect. */
const STOPS = [UserInterruptException, TurnLimitError];

/**
 * Reads the local action requested by a successful tool.
 * @param {Execution} execution The engine result.
 * @returns {{type?: string, content: string}} The action, or an empty one.
 */
function localAction(execution) {
  if (execution.success === false) return { content: "" };
  const action = execution.outcome ? execution.outcome.action : execution.result;
  return { content: "", ...Object(action) };
}

/**
 * Handles the execution of tool calls and manages their interaction with the system.
 */
class ToolExecutor {
  /**
   * Executes a set of tool calls and handles their results.
   * What stops the turn, such as an interruption by the user, is returned with the results obtained so far, so
   * that they are not lost.
   * @param {ToolCall[]} toolCalls The list of tool calls to execute.
   * @param {Pick<ExecutionEngine, "executeToolCall">} engine The execution engine.
   * @param {Ui} ui The UI instance.
   * @param {BaseAdapter} assistant The assistant instance.
   * @param {Pick<SmartToolParser, "formatToolResponse">} parser The parser instance.
   * @param {import("./turnControl.js").default|null} [control] The active turn budget.
   * @returns {Promise<Batch>} The execution results.
   */
  static async execute(toolCalls, engine, ui, assistant, parser, control) {
    /** @type {Batch} */
    const batch = { results: [], errorCount: 0, executionErrorCount: 0, terminate: false };
    try {
      for (const call of toolCalls) {
        control?.beforeAction();
        if (call.data) {
          const execution = await engine.executeToolCall(call.data.name, call.data.args, control?.signal);
          const action = localAction(execution);
          const isScene = action.type === FOUNTAIN_INJECTION_TYPE;
          if (!isScene) batch.results.push(ToolExecutor.#collect(call.data.name, execution, action, { ui, parser }));
          control?.check();
          if (execution.terminate) throw new TurnLimitError(String(execution.result));
          if (execution.success === false) batch.executionErrorCount += 1;
          control?.recordResult(execution.success !== false);
          if (isScene) {
            ToolExecutor.#injectScene(action.content, batch.results, { ui, assistant, parser });
            return { results: [], errorCount: 0, executionErrorCount: 0, terminate: true };
          }
        } else if (call.error) {
          batch.errorCount += 1;
          batch.results.push(`ERR: ${call.error}`);
          control?.recordResult(false);
        }
      }
    } catch (error) {
      if (!STOPS.some((Stop) => error instanceof Stop)) throw error;
      return { ...batch, interruption: error };
    }
    return batch;
  }

  /**
   * Builds the result that the model receives, drawing QR codes only in the user's terminal.
   * @param {string} name The tool name.
   * @param {Execution} execution The engine result.
   * @param {{type?: string, content: string}} action The local action, if any.
   * @param {object} session The terminal interface and the parser.
   * @param {Ui} session.ui The UI instance.
   * @param {Pick<SmartToolParser, "formatToolResponse">} session.parser The parser instance.
   * @returns {CollectedResult} The collected result.
   */
  static #collect(name, execution, action, { ui, parser }) {
    const { response, result, outcome, success } = execution;
    if (action.type !== QR_DISPLAY_TYPE) return { name, response, result, outcome, success };
    ui.displayRawMessage(action.content);
    return {
      response: parser.formatToolResponse("qr", "QR code displayed successfully on user terminal.", true),
      result: null,
      success,
    };
  }

  /**
   * Adds a Fountain scene to the conversation, after the results of the tools that preceded it.
   * @param {string} content The scene.
   * @param {Batch["results"]} results The previous results.
   * @param {object} session The session that receives the scene.
   * @param {Ui} session.ui The UI instance.
   * @param {BaseAdapter} session.assistant The assistant instance.
   * @param {Pick<SmartToolParser, "formatToolResponse">} session.parser The parser instance.
   */
  static #injectScene(content, results, { ui, assistant, parser }) {
    if (results.length) assistant.injectMessage("user", toolResultsContent(results));
    ui.displayChatMessage("system", content);
    assistant.injectMessage("user", content);
    assistant.injectMessage("user", parser.formatToolResponse("OK", "OK", true));
  }
}

export default ToolExecutor;
