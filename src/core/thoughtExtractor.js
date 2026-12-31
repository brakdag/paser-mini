import logger from "../shared/logger.js";

/** @import {Ui} from "../shared/contracts.js" */

/**
 * Utility class for extracting thought blocks from AI responses.
 */
class ThoughtExtractor {
  /**
   * Takes the thoughts out of the AI response, for the session log and for the interfaces that report them.
   * @param {string} response The AI response text.
   * @param {Pick<Ui, "displayThought">} ui Interface of the session.
   * @returns {string} The response text with thoughts removed.
   */
  static extract(response, ui) {
    const thoughtRegex = /<thought>([\s\S]*?)<\/thought>/i;
    const match = response.match(thoughtRegex);
    if (match && match[1]) {
      const thought = match[1].trim();
      ui.displayThought?.(thought);
      logger.sessionLog(thought);
      return response.replace(match[0], "").trim();
    }
    const OPEN = "\u018f"; // Latin Capital Schwa
    const firstCallIndex = response.indexOf(OPEN);
    if (firstCallIndex > 0) {
      const thought = response.substring(0, firstCallIndex).trim();
      if (thought) {
        ui.displayThought?.(thought);
        logger.sessionLog(thought);
        return response.substring(firstCallIndex).trim();
      }
    }
    return response;
  }
}

export default ThoughtExtractor;
