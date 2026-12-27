import { isTooLong } from "../infrastructure/contextOverflow.js";

/** What to do about each status. */
const ADVICE = new Map([
  [401, "check the key of the provider"],
  [403, "check the key of the provider, or choose another model with /models"],
  [404, "choose another model with /models"],
  [429, "wait a moment, or choose another model with /models or another provider with /connect"],
]);

/**
 * Suggests what to do after a failed request. The same message only works later if the failure was temporary.
 * @param {Error & {response?: {status?: number}, canRetry?: boolean}} error - Failure of the provider.
 * @returns {string} Suggestion, or an empty text if the error already has one.
 */
export default function failureAdvice(error) {
  // Shorter versions of the conversation have already been sent.
  if (isTooLong(error))
    return "start another conversation with /reset, or choose a model with more context with /models";
  if (error.canRetry === false) return "";
  const status = error.response?.status ?? 0;
  const rejected = status >= 400 && status < 500 && status !== 408;
  return (
    ADVICE.get(status) ??
    (rejected ? "change the message, or choose another model with /models" : "please try again in a moment")
  );
}
