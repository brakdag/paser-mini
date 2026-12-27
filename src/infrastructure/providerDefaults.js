/**
 * Model of each provider until the user selects another. Providers retire models often, so these
 * names do not assert that a model is available. Last compared with every catalog on 2026-12-26.
 * @type {Readonly<Record<string, string>>}
 */
const DEFAULT_MODELS = Object.freeze({
  GEMINI: "gemini-flash-lite-latest",
  NVIDIA: "z-ai/glm-5.3-flash",
  HUGGINGFACE: "google/gemma-4-31B-it",
  OPENROUTER: "google/gemma-4-31b-it:free",
  ZENMUX: "google/gemini-3.1-pro-preview",
  GROQ: "openai/gpt-oss-20b",
  CEREBRAS: "gpt-oss-120b",
  COHERE: "command-a-03-2025",
  CLOUDFLARE: "@cf/google/gemma-4-26b-a4b-it",
  ZAI: "glm-4.7-flash",
});

export default DEFAULT_MODELS;
