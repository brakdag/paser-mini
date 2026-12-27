import promptManager from "../systemPromptManager.js";

/** @import ChatManager from "../chatManager.js" */

/**
 * Builds the system prompt again and uses it in the live chat.
 * @param {ChatManager} chatManager The chat manager instance.
 * @returns {Promise<void>} Resolves once the new prompt is active.
 */
export default async function reloadPrompt(chatManager) {
  const { systemInstruction, filteredTools, pureMode } = await promptManager.rebuildPrompt();
  await chatManager.updateSystemContext(systemInstruction, filteredTools, pureMode);
}
