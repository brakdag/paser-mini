import { neutralConversation } from "../infrastructure/historyNormalizer.js";
import ConversationStore from "./conversationStore.js";

/** @import ChatManager from "./chatManager.js" */
/** @import {Message} from "../shared/contracts.js" */
/** @import {SavedConversation, ShownLine} from "./conversationStore.js" */

/**
 * Tells the model that what it knows about the files may be out of date. Otherwise it could write one again as it
 * was before.
 * @param {string[]} calls - Tools whose results it did not receive.
 * @returns {string} Note for the conversation.
 */
function resumeNote(calls) {
  const unknown = `The session ended before you received the results of ${calls.join(", ")}: they may have run or not.`;
  const text = [
    "The user closed this conversation and has opened it again.",
    "Files may have changed since then: read them again before you change them.",
    ...(calls.length ? [unknown] : []),
  ];
  return `[${text.join(" ")}]`;
}

/**
 * @param {SavedConversation} saved - Conversation.
 * @returns {string} When it was saved, such as "27 Dec, 18:05".
 */
export function conversationDate({ mtimeMs }) {
  return new Date(mtimeMs).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Keeps the conversation of a terminal while it advances, and goes on with the ones that were saved. */
export default class ConversationKeeper {
  #session;

  #store;

  #title = "";

  /** @type {ShownLine[]} */
  #ending = [];

  #hasFailed = false;

  /**
   * @param {ChatManager} session - Owner of the conversation.
   * @param {ConversationStore} [store] - Where it is saved.
   */
  constructor(session, store = new ConversationStore()) {
    this.#session = session;
    this.#store = store;
  }

  /** @returns {boolean} Whether there is something to go on with after closing. */
  get isSaved() {
    return this.#store.isSaved;
  }

  /**
   * Saves the conversation. A turn can last for hours, so this is done after each answer of the model: then little
   * is lost if the process dies.
   * @param {string} [input] - What the user wrote, if the model has worked on it.
   */
  save(input) {
    const messages = neutralConversation(this.#session.assistant.getHistory());
    if (!messages.length) {
      // After /reset, the next message starts another conversation.
      this.#title = "";
      this.#store.startAnother();
      return;
    }
    if (input) {
      this.#title ||= input;
      this.#ending = this.#endingOf(input, messages);
    }
    // Before the first question there may be a notice, such as the one of /execute, but nothing to go on with.
    if (!this.#title) return;
    try {
      this.#store.save({ title: this.#title, ending: this.#ending, messages });
    } catch (error) {
      if (!this.#hasFailed) this.#session.ui.displayError(`This conversation is not being saved: ${error.message}`);
      this.#hasFailed = true;
    }
  }

  /**
   * @param {string} input - Last thing that the user wrote.
   * @param {Message[]} messages - Conversation.
   * @returns {ShownLine[]} The same, with the answer if the conversation ends with one.
   */
  #endingOf(input, messages) {
    const last = /** @type {Message} */ (messages.at(-1));
    const first = messages.find(({ contextTurn }) => contextTurn === last.contextTurn);
    const answer = last.role === "assistant" ? this.#session.parser.cleanResponse(String(last.content)).trim() : "";
    /** @type {ShownLine[]} */
    const lines = [
      { role: "user", text: input, time: first?.timestamp },
      { role: "assistant", text: answer, time: last.timestamp },
    ];
    return lines.filter(({ text }) => text);
  }

  /** @returns {SavedConversation[]} The other conversations of the project, the most recent first. */
  list() {
    return this.#store.saved().toArray();
  }

  /**
   * Goes on with a saved conversation, which replaces the current one, and shows how it ended.
   * @param {SavedConversation} saved - Conversation.
   */
  resume(saved) {
    const { assistant, parser, ui, user, model, pureMode } = this.#session;
    const last = saved.messages.at(-1);
    const calls = last?.role === "assistant" ? parser.extractToolCalls(String(last.content)) : [];
    assistant.hardReset();
    assistant.continueConversation(saved.messages);
    // Without tools, the model knows nothing about the files.
    if (!pureMode)
      assistant.injectMessage("user", resumeNote(calls.map(({ data }) => data?.name ?? "an invalid call")));
    this.#title = saved.title;
    this.#ending = saved.ending;
    this.#store.open(saved, { ...saved, messages: neutralConversation(assistant.getHistory()) });

    const { input } = assistant.getContextUsage();
    ui.displayInfo(
      `Going on with the conversation of ${conversationDate(saved)}. ${assistant.providerId} will receive all of it, ~${input} tokens.`,
    );
    saved.ending.forEach(({ role, text, time }) =>
      ui.displayChatMessage(role === "user" ? user.nickname : model.nickname, text, time),
    );
  }
}
