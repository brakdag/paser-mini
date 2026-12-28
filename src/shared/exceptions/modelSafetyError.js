/**
 * Exception thrown when the Gemini API blocks a response due to safety filters.
 */
export default class ModelSafetyError extends Error {
  /**
   * Creates an instance of ModelSafetyError.
   * @param {string} [message]
   */
  constructor(message = "Response blocked by safety filters") {
    super(message);
    this.name = "ModelSafetyError";
  }
}
