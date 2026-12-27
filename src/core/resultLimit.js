import { describeBlock } from "../infrastructure/contentBlocks.js";
import logger from "../shared/logger.js";
import savedResults from "./savedResults.js";
import { metadataText, shorten } from "./toolResult.js";

/** @import {ContentBlock} from "../shared/contracts.js" */
/** @import {Outcome} from "./toolResult.js" */

/** Longest text of a result, about 8,000 tokens. Without a limit, a single one could exceed the context. */
export const MAX_RESULT_CHARS = 30_000;

/**
 * Tells media, whose size does not depend on their text. Each adapter decides whether to send them.
 * @param {ContentBlock} block - Content block.
 * @returns {boolean} Whether it has data that is not text.
 */
const isMedia = (block) => Boolean(block.data || block.image_url || block.resource?.blob);

/**
 * Keeps the beginning and the end of a result that is too long for the model, and saves the complete text
 * where the tools can search it. The explanation goes first, so that it survives another cut.
 * @param {Outcome} outcome - Normalized result.
 * @param {{save: (text: string) => string}} [storage] - Where to save the text.
 * @returns {Outcome} The same result, or a copy within the limit.
 */
export default function limitResult(outcome, storage = savedResults) {
  // The content of a local action is for the terminal.
  if (outcome.action) return outcome;
  const texts = outcome.content.filter((block) => !isMedia(block)).map((block) => describeBlock(block, "the model"));
  const text = [...texts, metadataText(outcome)].filter(Boolean).join("\n");
  if (text.length <= MAX_RESULT_CHARS) return outcome;
  let rest = "The rest could not be saved.";
  try {
    rest = `The complete text is in ${storage.save(text)}, for grep or tail.`;
  } catch (error) {
    logger.warn(`Long result not saved: ${error.message}`);
  }
  const notice = `[Too long: ${text.length.toLocaleString("en-US")} characters. Only the beginning and the end follow. ${rest}]`;
  return {
    ...outcome,
    content: [
      { type: "text", text: `${notice}\n${shorten(text, MAX_RESULT_CHARS)}` },
      ...outcome.content.filter(isMedia),
    ],
    metadata: {},
  };
}
