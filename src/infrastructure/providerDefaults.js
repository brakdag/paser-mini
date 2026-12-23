/**
 * Local fallback choices; these do not assert remote model availability.
 * @type {Readonly<Record<string, string>>}
 */
const DEFAULT_MODELS = Object.freeze({
  GEMINI: "gemini-flash-lite-latest",
  NVIDIA: "z-ai/glm-5.3-flash",
  HUGGINGFACE: "meta-llama/Meta-Llama-3-8B-Instruct",
  OPENROUTER: "stealth/crouton-alpha",
  ZENMUX: "google/gemini-3.1-pro-preview",
  GROQ: "openai/gpt-oss-20b",
  CEREBRAS: "llama3.1-8b",
  COHERE: "command-a-03-2025",
  CLOUDFLARE: "@cf/meta/llama-3.1-8b-instruct",
  ZAI: "glm-4.7-flash",
});

export default DEFAULT_MODELS;
