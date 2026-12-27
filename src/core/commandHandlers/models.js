import { currentSignal } from "../../shared/cancellation.js";
import parseCommandArguments from "../../utils/commandArguments.js";

/** @import ChatManager from "../chatManager.js" */
/** @import TerminalUI from "../terminalUI.js" */
/** @import {Settings} from "../../shared/contracts.js" */

/**
 * Reads the models rejected by each provider. The former single list did not record
 * which provider each model belonged to, so it is ignored until the next scan.
 * @param {Settings} configManager - Configuration storage.
 * @returns {Record<string, string[]>} Unavailable models by provider ID.
 */
function unavailableByProvider(configManager) {
  const saved = configManager.get("unavailable_models", {});
  return saved && typeof saved === "object" && !Array.isArray(saved) ? Object(saved) : {};
}

/**
 * Asks the provider for its models, and says so because it can take several seconds.
 * @param {ChatManager} chatManager - Session manager.
 * @param {TerminalUI} ui - Terminal UI.
 * @returns {Promise<string[]>} Model identifiers.
 */
async function availableModels(chatManager, ui) {
  ui.showActivity("Asking for the list of models");
  const models = await chatManager.assistant.getAvailableModels();
  ui.showActivity("");
  return models;
}

/**
 * Explains why the model did not change, unless the user stopped the command.
 * @param {TerminalUI} ui - Terminal UI.
 * @param {Error} error - Failure.
 * @throws {unknown} The interruption of the user.
 */
function explainFailure(ui, error) {
  currentSignal()?.throwIfAborted();
  ui.displayError(error.message || "Invalid model index or temperature.");
}

/**
 * Handles commands for managing AI models, including selection, availability checks, and variant switching.
 */
class ModelCommands {
  /**
   * Selects an exact model identifier without consulting provider model lists.
   * @param {ChatManager} chatManager - Session manager.
   * @param {TerminalUI} ui - Terminal UI.
   * @param {string} payload - Model identifier, optionally quoted.
   */
  static async handleModel(chatManager, ui, payload) {
    try {
      const args = parseCommandArguments(payload);
      if (args.length !== 1 || !args[0].trim()) throw new Error('Usage: /model "model-id"');
      const [modelName] = args;
      await chatManager.switchProvider({
        providerId: chatManager.assistant.providerId,
        modelName,
        temp: chatManager.model.temperature,
      });
      chatManager.saveConfig("model_name", modelName);
      ui.displayInfo(`Model changed to ${modelName}`);
    } catch (error) {
      ui.displayError(error.message);
    }
  }

  /**
   * Lists available models or changes the current model and temperature.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   * @param {string[]} parts The command arguments split into an array.
   */
  static async handleModels(chatManager, ui, parts) {
    try {
      const arg = parts[1]?.replace(/^["']|["']$/g, "");
      const isIndex = arg !== undefined && /^\d+$/.test(arg);
      /** @type {string|undefined} */
      let modelName = arg;

      if (arg === undefined || isIndex || chatManager.assistant.providerId !== "GEMINI") {
        const allModels = await availableModels(chatManager, ui);
        const unavailable = unavailableByProvider(chatManager.configManager)[chatManager.assistant.providerId] || [];
        const models = allModels.filter((m) => !unavailable.includes(m));

        if (arg === undefined) {
          ui.displayMenu("Available Models", models);
          return;
        }

        modelName = isIndex ? models[Number(arg)] : models.find((m) => m.toLowerCase() === arg.toLowerCase());
      }

      if (!modelName) {
        throw new Error("Invalid model identifier.");
      }

      const newTemp = parts[2] ? parseFloat(parts[2]) : chatManager.model.temperature;

      await chatManager.switchProvider({
        providerId: chatManager.assistant.providerId,
        modelName,
        temp: newTemp,
      });
      chatManager.saveConfig("model_name", modelName);
      chatManager.saveConfig("default_temperature", newTemp);

      ui.displayInfo(`Model changed to ${modelName} | Temperature: ${newTemp}`);
    } catch (error) {
      explainFailure(ui, error);
    }
  }

  /**
   * Scans all available models to check their current availability and updates the current provider's unavailable list.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   */
  static async handleModelsCheck(chatManager, ui) {
    const { providerId } = chatManager.assistant;
    const models = await availableModels(chatManager, ui);
    if (models.length === 0) {
      ui.displayError("No models found to check.");
      return;
    }

    const unavailable = [];
    ui.displayInfo("Model Scan: Initializing...");

    for (const [i, model] of models.entries()) {
      ui.displayInfo(`Model Scan: Checking ${i + 1}/${models.length} -> ${model}`);
      const isAvailable = await chatManager.assistant.checkAvailability(model);
      if (!isAvailable) {
        unavailable.push(model);
      }
    }

    if (unavailable.length === models.length) {
      ui.displayError("Every model was rejected; check the provider credentials. The saved list was not changed.");
      return;
    }
    chatManager.configManager.save("unavailable_models", {
      ...unavailableByProvider(chatManager.configManager),
      [providerId]: unavailable,
    });
    ui.displayInfo(`Model Scan complete. ${unavailable.length} models unavailable.`);
    ui.displayInfo(
      `Diagnostic finished. Updated unavailable_models list for ${providerId} (${unavailable.length} entries).`,
    );
  }
}

export default ModelCommands;
