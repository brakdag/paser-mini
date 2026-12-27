/**
 * Models that are named in the code. The first one of each provider is its default, and the others complete
 * the list that is offered when its catalog is unavailable. Providers retire models often, so
 * `npm run check:models` compares these names with public catalogs. CI does it every week.
 * @type {Readonly<Record<string, string[]>>}
 */
export const BUNDLED_MODELS = Object.freeze({
  GEMINI: ["gemini-flash-lite-latest", "gemini-flash-latest"],
  NVIDIA: ["z-ai/glm-5.3-flash"],
  HUGGINGFACE: ["google/gemma-4-31B-it", "openai/gpt-oss-120b"],
  OPENROUTER: ["google/gemma-4-31b-it:free", "nvidia/nemotron-3.5-lightning:free"],
  ZENMUX: ["google/gemini-3.1-pro-preview"],
  GROQ: ["openai/gpt-oss-20b", "openai/gpt-oss-120b"],
  CEREBRAS: ["gpt-oss-120b", "qwen-3.8-27b"],
  COHERE: ["command-a-03-2025", "command-r-plus-08-2024"],
  CLOUDFLARE: [
    "@cf/google/gemma-4-26b-a4b-it",
    "@cf/openai/gpt-oss-120b",
    "@cf/openai/gpt-oss-20b",
    "@cf/zai-org/glm-4.7-flash",
    "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  ],
  // Free, but only in the general endpoint: the coding plan does not include it.
  ZAI: ["glm-4.7-flash", "glm-5.3-flash", "glm-5.3", "glm-5.2"],
});

/**
 * Model of each provider until the user selects another.
 * @type {Readonly<Record<string, string>>}
 */
const DEFAULT_MODELS = Object.freeze(
  Object.fromEntries(Object.entries(BUNDLED_MODELS).map(([provider, [model]]) => [provider, model])),
);

export default DEFAULT_MODELS;
