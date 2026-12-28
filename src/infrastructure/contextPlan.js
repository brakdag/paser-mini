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
const TURNS_NOTE =
  "[The oldest part of this conversation does not fit, so it is not here. Do not guess what it said: " +
  "search .paser-mini/log/session.log or ask the user.]";

/** What it reads after its task if the first steps were left out, so that it does not start again. */
const STEPS_NOTE =
  "[You have already worked on this. Your first steps do not fit, so they are not here. Do not repeat them: " +
  "search .paser-mini/log/session.log if you need to know what you did.]";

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
 * @param {Message} message - Message in the shape of any provider.
 * @param {{before?: string, after?: string}} notes - Texts for the model.
 * @returns {Message} Copy that has them around its content.
 */
function withNotes(message, { before, after }) {
  const { content, parts } = message;
  if (typeof content === "string") {
    return { ...message, content: [before, content, after].filter(Boolean).join("\n\n") };
  }
  /**
   * @param {string} [text] - Note.
   * @returns {object[]} The same, as a block, if there is one.
   */
  const block = (text) => (text ? [parts ? { text } : { type: "text", text }] : []);
  const blocks = Array.isArray(parts) ? parts : contentBlocks(content);
  return { ...message, [parts ? "parts" : "content"]: [...block(before), ...blocks, ...block(after)] };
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
   * @param {number} index - Place in the original.
   * @returns {number} Tokens that the message takes now.
   */
  size(index) {
    const message = this.#entries[index];
    return message ? messageTokens(message, this.#charsPerToken) : 0;
  }

  /**
   * Adds a note to the first message that is left from a place on, unless it has instructions.
   * @param {number} index - Place in the original.
   * @param {{before?: string, after?: string}} notes - Texts for the model.
   */
  note(index, notes) {
    const place = this.#entries.findIndex((entry, position) => position >= index && entry && !isPinned(entry));
    const message = this.#entries[place];
    if (message) this.#entries[place] = withNotes(message, notes);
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
      this.saved += this.size(index);
      this.#entries[index] = null;
    });
  }
}

/**
 * Places of the messages, by how much the model needs them.
 * @typedef {object} Groups
 * @property {number[]} oldResults - Results of the tools of older turns.
 * @property {number[][]} oldTurns - Messages of each older turn.
 * @property {number[]} results - Results of the tools of the turn in progress, except the last one.
 * @property {number[][]} steps - Each answer of the turn in progress, with its results, except the last one.
 * @property {number[]} last - Last result, if the conversation ends with one.
 * @property {number[]} requests - What the user wrote in the turn in progress.
 * @property {number[]} answers - What the model answered in it.
 */

/**
 * Sorts the messages. In a turn, what follows an answer without being another one is the result of its tools: it
 * takes most of the room, and the model can ask for it again.
 * @param {Message[]} messages - Conversation, in order.
 * @returns {Groups} Places of the messages.
 */
function classify(messages) {
  const active = messages.at(-1)?.contextTurn;
  /** @type {Map<string|undefined, number[]>} */
  const oldTurns = new Map();
  /** @type {Groups} */
  const groups = { oldResults: [], oldTurns: [], results: [], steps: [], last: [], requests: [], answers: [] };
  const answered = new Set();
  messages.forEach((message, index) => {
    if (isPinned(message)) return;
    const { role, contextTurn: turn } = message;
    const isAnswer = ["assistant", "model"].includes(role);
    const isResult = !isAnswer && answered.has(turn);
    if (isAnswer) answered.add(turn);
    if (turn !== active) {
      oldTurns.set(turn, [...(oldTurns.get(turn) ?? []), index]);
      if (isResult) groups.oldResults.push(index);
    } else if (isAnswer) {
      groups.answers.push(index);
      groups.steps.push([index]);
    } else if (isResult) {
      groups[index === messages.length - 1 ? "last" : "results"].push(index);
      groups.steps.at(-1)?.push(index);
    } else groups.requests.push(index);
  });
  return { ...groups, oldTurns: [...oldTurns.values()], steps: groups.steps.slice(0, -1) };
}

/**
 * Leaves out what the model needs the least, always from the oldest one. Each group is only touched if there is not
 * enough room yet, and then it makes some more for the next requests.
 * @param {ShorterConversation} shorter - Conversation.
 * @param {Groups} groups - Places of its messages.
 * @param {{needed: number, comfortable: number, room: number}} tokens - What it has to lose, what is better that it
 *   loses, and all the room that it has.
 */
function leaveOut(shorter, groups, { needed, comfortable, room }) {
  const { oldResults, oldTurns, results, steps, last, requests, answers } = groups;
  const isEnough = () => shorter.saved >= needed;
  oldResults.forEach((index) => shorter.shorten(index, comfortable));
  if (!isEnough()) oldTurns.forEach((indexes) => shorter.remove(indexes, comfortable));
  if (!isEnough()) results.forEach((index) => shorter.shorten(index, comfortable));
  // A last result that is too long would otherwise push out the whole record of what the model has done.
  last.forEach((index) => shorter.shorten(index, Math.min(needed, shorter.saved + shorter.size(index) - room / 2)));
  if (!isEnough()) steps.forEach((indexes) => shorter.remove(indexes, comfortable));
  [...last, ...requests, ...answers].forEach((index) => shorter.shorten(index, needed));
}

/**
 * Chooses what a request carries when the conversation does not fit. It loses first the results of the tools of older
 * turns, then those turns, then the results of the turn in progress and then its first steps. Only if that is not
 * enough, it shortens the last result, what the user wrote and what the model answered.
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

  const groups = classify(messages);
  const notes = [groups.oldTurns.length && TURNS_NOTE, groups.steps.length && STEPS_NOTE].filter(Boolean).join("");
  const needed = excess + notes.length / charsPerToken;
  const room = Math.max(1, limit - cost(messages.filter(isPinned)));
  const comfortable = Math.ceil(needed / (room * STEP)) * room * STEP;
  const shorter = new ShorterConversation(messages, charsPerToken);
  leaveOut(shorter, groups, { needed, comfortable, room });

  // The task of the turn in progress never leaves, so it can carry both notes.
  if (groups.steps.some(([index]) => !shorter.size(index)))
    shorter.note(groups.requests.at(-1) ?? 0, { after: STEPS_NOTE });
  if (groups.oldTurns.some(([index]) => !shorter.size(index))) shorter.note(0, { before: TURNS_NOTE });
  const { messages: retained, isShortened } = shorter;
  return { messages: retained, removed: messages.length - retained.length, isShortened };
}
