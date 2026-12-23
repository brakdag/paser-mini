import promptManager from "../systemPromptManager.js";

/**
 * Rebuilds the system prompt cache, pushes it into the live chat and persists the cache.
 * @param {object} chatManager The chat manager instance.
 * @returns {Promise<void>} Resolves once the new prompt is active and saved.
 */
export default async function reloadPrompt(chatManager) {
  const { systemInstruction, filteredTools, pureMode } = await promptManager.rebuildCache();
  await chatManager.updateSystemContext(systemInstruction, filteredTools, pureMode);
  promptManager.saveCache();
}
