/** @import ChatManager from "../chatManager.js" */
/** @import TerminalUI from "../terminalUI.js" */

/**
 * @typedef {object} Favorite
 * @property {string} provider Identifier of the provider.
 * @property {string} model Name of the model.
 * @property {number} temp Temperature.
 */

/**
 * @param {ChatManager} chatManager The chat manager instance.
 * @returns {Favorite[]} Saved models. A person can edit the file, so it may have something else.
 */
function savedFavorites(chatManager) {
  const saved = chatManager.configManager.get("favorites", []);
  return Array.isArray(saved) ? saved : [];
}

/**
 * @param {TerminalUI} ui The terminal UI instance.
 * @param {Favorite[]} favorites Saved models.
 */
function listFavorites(ui, favorites) {
  if (!favorites.length) {
    ui.displayInfo("No favorite models saved. Use /fav + to add the current one.");
    return;
  }
  ui.displayMenu(
    "Favorite Models",
    favorites.map(({ provider, model, temp }) => `${model} (${provider}) [Temp: ${temp}]`),
  );
}

/**
 * Saves the model in use.
 * @param {ChatManager} chatManager The chat manager instance.
 * @param {TerminalUI} ui The terminal UI instance.
 * @param {Favorite[]} favorites Saved models.
 */
function addFavorite(chatManager, ui, favorites) {
  const provider = String(chatManager.configManager.get("provider", "GEMINI"));
  const { currentModel: model } = chatManager.assistant;
  if (favorites.some((favorite) => favorite.model === model && favorite.provider === provider)) {
    ui.displayInfo("Model already in favorites.");
    return;
  }
  chatManager.configManager.save("favorites", [...favorites, { provider, model, temp: chatManager.model.temperature }]);
  ui.displayInfo(`Added to favorites: ${provider} | ${model}`);
}

/**
 * @param {ChatManager} chatManager The chat manager instance.
 * @param {TerminalUI} ui The terminal UI instance.
 * @param {Favorite[]} favorites Saved models.
 * @param {number} index Position in the list.
 */
function removeFavorite(chatManager, ui, favorites, index) {
  const removed = favorites[index];
  if (!removed) {
    ui.displayError("Favorite index not found. Usage: /fav -<index>");
    return;
  }
  const others = favorites.filter((favorite) => favorite !== removed);
  chatManager.configManager.save("favorites", others);
  ui.displayInfo(`Removed from favorites: ${removed.model}`);
}

/**
 * Starts using a saved model, also in the next sessions.
 * @param {ChatManager} chatManager The chat manager instance.
 * @param {TerminalUI} ui The terminal UI instance.
 * @param {Favorite[]} favorites Saved models.
 * @param {number} index Position in the list.
 */
async function loadFavorite(chatManager, ui, favorites, index) {
  if (!favorites[index]) {
    ui.displayError("Favorite index not found.");
    return;
  }
  const { provider, model, temp } = favorites[index];
  try {
    await chatManager.switchProvider({ providerId: provider, modelName: model, temp });
    chatManager.saveConfig("provider", provider);
    chatManager.saveConfig("model_name", model);
    chatManager.saveConfig("default_temperature", temp);
    ui.displayInfo(`Loaded favorite ${index}: ${provider} | ${model} | Temp: ${temp}`);
  } catch (error) {
    ui.displayError(`Could not load favorite: ${error.message}`);
  }
}

/** Handles commands for managing and loading favorite AI models. */
class FavoriteCommands {
  /**
   * Handles the /fav command, allowing users to list, add, remove, or load favorite models.
   * @param {ChatManager} chatManager The chat manager instance.
   * @param {TerminalUI} ui The terminal UI instance.
   * @param {string[]} parts The command and its argument, if there is one.
   * @returns {Promise<boolean>} Always true, because the command was handled.
   */
  static async handleFav(chatManager, ui, [, action = ""]) {
    const favorites = savedFavorites(chatManager);
    if (!action) listFavorites(ui, favorites);
    else if (action === "+") addFavorite(chatManager, ui, favorites);
    else if (action.startsWith("-")) removeFavorite(chatManager, ui, favorites, parseInt(action.slice(1), 10));
    else await loadFavorite(chatManager, ui, favorites, parseInt(action, 10));
    return true;
  }
}

export default FavoriteCommands;
