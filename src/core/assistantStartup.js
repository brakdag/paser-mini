import { neutralConversation } from "../infrastructure/historyNormalizer.js";

/** @import BaseAdapter from "../infrastructure/baseAdapter.js" */
/** @import ChatManager from "./chatManager.js" */
/** @import {Message, ModelIdentity} from "../shared/contracts.js" */

const STARTUP_TIMEOUT_MS = 10000;

/**
 * Replaces a live history in place, because adapters and callers share the array.
 * @param {Pick<BaseAdapter, "getHistory">} assistant - History owner.
 * @param {Message[]} entries - Replacement entries.
 */
export function replaceHistory(assistant, entries) {
  const history = assistant.getHistory();
  history.splice(0, history.length, ...entries);
}

/**
 * Starts an adapter, bounded by a timeout and by the owner's cancellation.
 * @param {(signal: AbortSignal) => unknown} start - Adapter startup.
 * @param {AbortController} controller - Cancellation shared with the session owner.
 * @returns {Promise<void>} Startup completion, or rejection on failure, cancellation or timeout.
 */
export async function startWithDeadline(start, controller) {
  const { signal } = controller;
  const timer = setTimeout(
    () => controller.abort(new Error("Session startup timed out after 10 seconds")),
    STARTUP_TIMEOUT_MS,
  );
  let onAbort = () => {};
  try {
    await Promise.race([
      Promise.resolve().then(() => start(signal)),
      new Promise((_, reject) => {
        /** @returns {void} Rejects the startup wait when its owner closes the session. */
        onAbort = () => reject(signal.reason);
        signal.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
    signal.throwIfAborted();
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}

/**
 * Prepares a replacement adapter without touching the active one, so failures leave the session usable. The
 * conversation goes on in it.
 * @param {ChatManager} session - Active chat session, only read here.
 * @param {object} change - Requested change.
 * @param {string} change.providerId - Target provider.
 * @param {Required<ModelIdentity>} change.model - Target model identity, name and temperature.
 * @param {Record<string, unknown>} change.configOverrides - Candidate configuration, not persisted.
 * @returns {Promise<BaseAdapter>} Started adapter, ready to be activated.
 */
export async function prepareAssistant(session, { providerId, model, configOverrides }) {
  const { assistant, configManager, providerManager, systemInstruction, user } = session;
  if (!providerManager) throw new Error("This session cannot change its provider.");
  /** @type {Record<string, unknown>} */
  const candidateConfig = { ...configOverrides, model_name: model.name };
  const candidate = await providerManager.createAdapter({
    providerId,
    ui: session.ui,
    userNickname: user.nickname,
    agentNickname: model.nickname,
    configManager: {
      /**
       * @param {string} key - Configuration key.
       * @param {unknown} [fallback] - Default value.
       * @returns {unknown} Candidate value or current session setting.
       */
      get: (key, fallback) =>
        Object.hasOwn(candidateConfig, key) ? candidateConfig[key] : configManager.get(key, fallback),
    },
  });
  candidate.assertCredentials?.();
  candidate.setIdentities({ ...user }, model);
  candidate.setRenderingMode(session.renderingMode);
  candidate.setImmersionMode(session.immersionMode);
  await candidate.startChat(model.name, systemInstruction, model.temperature);
  candidate.configManager = configManager;
  if (providerId === assistant.providerId) {
    replaceHistory(candidate, structuredClone(assistant.getHistory()));
    candidate.updateSystemInstruction(systemInstruction);
  } else {
    candidate.continueConversation(neutralConversation(assistant.getHistory()));
  }
  candidate.checkContextLimit?.(session.contextWindowLimit);
  return candidate;
}
