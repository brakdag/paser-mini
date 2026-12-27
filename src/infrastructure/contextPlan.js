import { contentBlocks } from "./contentBlocks.js";
import { estimateContextTokens, messageTokens, PROTOCOL_TOKENS } from "./contextBudget.js";

/** @import {Message} from "../shared/contracts.js" */

/** Characters that a shortened text keeps at least, with its mark. */
const MIN_TEXT = 128;
const MARK = "\n[Context truncated]\n";

/**
 * Part of the room for the conversation that is made free at once. Then the next requests start in the same way, and
 * the provider can read that start from its cache, which some of them do not count against the quota.
 */
const STEP = 0.25;

/** What the model reads instead of the turns that were left out. */
const OMISSION_NOTE =
  "[The oldest part of this conversation does not fit, so it is not here. Do not guess what it said: " +
  "search .paser-mini/log/session.log or ask the user.]";

/**
 * @param {Message} message - Entry of a conversation.
 * @returns {boolean} Whether it has instructions, which always stay complete.
 */
const isPinned = ({ role }) => ["system", "developer"].includes(role);

/**
 * Shortens text only, retaining both ends and leaving binary/structured fields intact.
 * @param {unknown} value - Content tree.
 * @param {number} fraction - Fraction of text to retain.
 * @returns {unknown} Copy with shortened text blocks, or the same value if nothing changes.
 */
function shortenText(value, fraction) {
  if (typeof value === "string") {
    const length = Math.max(MIN_TEXT, Math.floor(value.length * fraction));
    if (value.length <= length) return value;
    const head = Math.ceil((length - MARK.length) / 2);
    // A cut can split an emoji, and half of one is not valid text.
    return (value.slice(0, head) + MARK + value.slice(-(length - MARK.length - head))).toWellFormed();
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => shortenText(item, fraction));
    return items.some((item, index) => item !== value[index]) ? items : value;
  }
  if (!value || typeof value !== "object") return value;
  // Never slice base64, URLs, tool arguments, identifiers or provider metadata.
  const entries = Object.entries(value).map(([key, item]) => [
    key,
    ["text", "content", "parts", "resource"].includes(key) ? shortenText(item, fraction) : item,
  ]);
  return entries.some(([key, item]) => item !== Object(value)[key]) ? Object.fromEntries(entries) : value;
}

/**
 * @param {Message} message - First message that stays, in the shape of any provider.
 * @returns {Message} Copy that starts with the note.
 */
function withNote(message) {
  const { content, parts } = message;
  if (Array.isArray(parts)) return { ...message, parts: [{ text: OMISSION_NOTE }, ...parts] };
  if (typeof content === "string") return { ...message, content: `${OMISSION_NOTE}\n\n${content}` };
  return { ...message, content: [{ type: "text", text: OMISSION_NOTE }, ...contentBlocks(content)] };
}

/**
 * What a request carries.
 * @typedef {object} ContextPlan
 * @property {Message[]} messages - Conversation, maybe without a part.
 * @property {number} removed - Messages that it does not have.
 * @property {boolean} isShortened - Whether some of its texts are not complete.
 */

/** Conversation that loses texts and messages. The original does not change. */
class ShorterConversation {
  /** Estimated tokens that it has lost. */
  saved = 0;

  /** Whether some text is not complete. */
  isShortened = false;

  /** @type {Array<Message|null>} */
  #entries;

  #charsPerToken;

  /**
   * @param {Message[]} messages - Original.
   * @param {number} charsPerToken - Heuristic ratio.
   */
  constructor(messages, charsPerToken) {
    this.#entries = messages.slice();
    this.#charsPerToken = charsPerToken;
  }

  /** @returns {Message[]} What is left. */
  get messages() {
    return this.#entries.filter((entry) => entry !== null);
  }

  /**
   * Shortens the texts of a message, but not more than necessary.
   * @param {number} index - Its place in the original.
   * @param {number} goal - Tokens that the conversation has to lose in total.
   */
  shorten(index, goal) {
    const message = this.#entries[index];
    if (!message || this.saved >= goal) return;
    const size = messageTokens(message, this.#charsPerToken);
    /**
     * @param {number} fraction - Fraction of each text to retain.
     * @returns {{version: Message, saved: number}} Shorter message, and what the conversation would have lost with it.
     */
    const attempt = (fraction) => {
      const version = /** @type {Message} */ (shortenText(message, fraction));
      return { version, saved: this.saved + size - messageTokens(version, this.#charsPerToken) };
    };
    let best = attempt(0);
    let [low, high] = [0, 1];
    // The size of a text in JSON depends on its characters, so the fraction cannot be calculated.
    for (let step = 0; step < 20 && best.saved >= goal; step += 1) {
      const middle = (low + high) / 2;
      const candidate = attempt(middle);
      if (candidate.saved >= goal) [best, low] = [candidate, middle];
      else high = middle;
    }
    this.#entries[index] = best.version;
    this.saved = best.saved;
    this.isShortened ||= best.version !== message;
  }

  /**
   * Removes the messages of a turn, all or none.
   * @param {number[]} indexes - Their places in the original.
   * @param {number} goal - Tokens to lose in total. If they are already lost, the turn stays.
   */
  remove(indexes, goal) {
    if (this.saved >= goal) return;
    indexes.forEach((index) => {
      const message = this.#entries[index];
      if (message) this.saved += messageTokens(message, this.#charsPerToken);
      this.#entries[index] = null;
    });
  }
}

/**
 * Sorts the messages by how much the model needs them. In a turn, what follows an answer without being another one is
 * the result of its tools: it takes most of the room, and the model can ask for it again.
 * @param {Message[]} messages - Conversation, in order.
 * @returns {{oldTurns: number[][], oldResults: number[], results: number[], requests: number[], answers: number[]}}
 *   Places of the messages. The last three are of the turn in progress.
 */
function classify(messages) {
  const active = messages.at(-1)?.contextTurn;
  /** @type {Map<string|undefined, number[]>} */
  const oldTurns = new Map();
  /** @type {{oldResults: number[], results: number[], requests: number[], answers: number[]}} */
  const kinds = { oldResults: [], results: [], requests: [], answers: [] };
  const answered = new Set();
  messages.forEach((message, index) => {
    if (isPinned(message)) return;
    const { role, contextTurn: turn } = message;
    const isAnswer = ["assistant", "model"].includes(role);
    const isResult = !isAnswer && answered.has(turn);
    if (isAnswer) answered.add(turn);
    if (turn !== active) {
      oldTurns.set(turn, [...(oldTurns.get(turn) ?? []), index]);
      if (isResult) kinds.oldResults.push(index);
    } else if (isAnswer) kinds.answers.push(index);
    else kinds[isResult ? "results" : "requests"].push(index);
  });
  return { oldTurns: [...oldTurns.values()], ...kinds };
}

/**
 * Chooses what a request carries when the conversation does not fit. It loses first the results of the tools of older
 * turns, then those turns, and then the results of the turn in progress, always from the oldest one. Only if that is
 * not enough, it shortens the last result, what the user wrote and what the model answered.
 * Instructions, media and protocol structure impose a soft minimum: an impossible limit must never stop the agent.
 * @param {Message[]} messages - History with optional contextTurn identifiers.
 * @param {object} settings - Validated settings.
 * @param {number} settings.limit - Requested total local budget, or 0 without one.
 * @param {number} settings.output - Output reserve.
 * @param {number} settings.charsPerToken - Heuristic ratio.
 * @param {string|null|undefined} systemInstruction - Separate prompt.
 * @param {object} [extra] - Final payload fields, including tool schemas.
 * @returns {ContextPlan} What to send. The conversation does not change.
 */
export default function planContext(messages, settings, systemInstruction, extra = {}) {
  const { limit, output, charsPerToken } = settings;
  const everything = { messages: messages.slice(), removed: 0, isShortened: false };
  if (!limit) return everything;
  /**
   * @param {Message[]} entries - Some of the messages.
   * @returns {number} Tokens of a request with them.
   */
  const cost = (entries) =>
    estimateContextTokens(entries, systemInstruction, charsPerToken, extra) + output + PROTOCOL_TOKENS;
  const excess = cost(messages) - limit;
  if (excess <= 0) return everything;

  const { oldTurns, oldResults, results, requests, answers } = classify(messages);
  const needed = excess + (oldTurns.length && OMISSION_NOTE.length / charsPerToken);
  const step = Math.max(1, (limit - cost(messages.filter(isPinned))) * STEP);
  const comfortable = Math.ceil(needed / step) * step;
  const shorter = new ShorterConversation(messages, charsPerToken);
  oldResults.forEach((index) => shorter.shorten(index, comfortable));
  // Each group is only touched if there is not enough room yet.
  if (shorter.saved < needed) oldTurns.forEach((indexes) => shorter.remove(indexes, comfortable));
  const isLast = (/** @type {number} */ index) => index === messages.length - 1;
  if (shorter.saved < needed)
    results.filter((index) => !isLast(index)).forEach((index) => shorter.shorten(index, comfortable));
  [...results.filter(isLast), ...requests, ...answers].forEach((index) => shorter.shorten(index, needed));

  const { messages: retained, isShortened } = shorter;
  const removed = messages.length - retained.length;
  if (!removed) return { messages: retained, removed, isShortened };
  const first = retained.findIndex((message) => !isPinned(message));
  return { messages: retained.with(first, withNote(retained[first])), removed, isShortened };
}
