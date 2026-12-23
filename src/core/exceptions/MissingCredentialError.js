/**
 * Exception thrown locally when a provider lacks the credentials it needs, before any request.
 */
export default class MissingCredentialError extends Error {
  /**
   * Creates an instance of MissingCredentialError.
   * @param {string[]} missing - Descriptions of the missing variables, such as "GROQ_API_KEY".
   */
  constructor(missing) {
    super(`Missing credentials: ${missing.join(", ")}. Set it in the environment or in .env and restart.`);
    this.name = "MissingCredentialError";
  }
}
