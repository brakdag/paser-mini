/**
 * Transport failure as seen from an HTTP client, carrying optional response metadata.
 * @typedef {Error & {
 *   code?: string,
 *   response?: {
 *     status?: number,
 *     headers?: object,
 *     data?: {
 *       message?: string,
 *       detail?: string,
 *       error?: {
 *         message?: string,
 *         code?: number|string,
 *         metadata?: {provider_name?: string, raw?: string}
 *       }
 *     }
 *   }
 * }} TransportError
 */

/**
 * Provider API failure normalized for the chat loop and the retry policy.
 */
export default class ApiError extends Error {
  /**
   * Creates an instance of ApiError.
   * @param {string} message - The error message shown to the user.
   * @param {object} [options] - Optional provider metadata.
   * @param {TransportError["response"]} [options.response] - The HTTP response that failed, if any.
   * @param {string} [options.code] - The transport error code, if any.
   * @param {unknown} [options.cause] - The original error; defined on the instance only when given.
   */
  constructor(message, { response, code, cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "APIError";
    this.response = response;
    this.code = code;
  }
}
