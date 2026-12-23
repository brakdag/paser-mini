/**
 * Request differences between models served by the same NVIDIA endpoint.
 * @typedef {object} ModelProfile
 * @property {number} maxTokens - Output limit used when max_tokens is not configured.
 * @property {number} charsPerToken - Tokenizer heuristic.
 * @property {object} extras - Additional payload fields documented for the model.
 */

/** @type {ModelProfile} Base schema only: models may reject template options they do not know. */
const DEFAULT_PROFILE = { maxTokens: 4096, charsPerToken: 3.5, extras: {} };

/** @type {ModelProfile} Models documenting enable_thinking; reasoning also consumes output tokens. */
const THINKING_PROFILE = {
  maxTokens: 8192,
  charsPerToken: 3.5,
  extras: { chat_template_kwargs: { enable_thinking: true } },
};

/** @type {Array<[RegExp, ModelProfile]>} First match wins. */
const PROFILES = [
  [/^minimaxai\//i, { maxTokens: 8192, charsPerToken: 3, extras: {} }],
  [
    /^(z-ai\/glm-|poolside\/laguna-|qwen\/qwen4-|nvidia\/nemotron-3-ultra-|nvidia\/nemotron-3\.5-lightning-)/i,
    THINKING_PROFILE,
  ],
];

/**
 * @param {string} model - NVIDIA model identifier.
 * @returns {ModelProfile} Policy for the model.
 */
export default function modelProfile(model) {
  return PROFILES.find(([pattern]) => pattern.test(model || ""))?.[1] || DEFAULT_PROFILE;
}
