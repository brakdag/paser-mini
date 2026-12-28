/**
 * Detail that Google adds to an error. It comes from outside, so any field can be missing.
 * @typedef {object} Detail
 * @property {string} [retryDelay] - Seconds, such as "41.2s", in RetryInfo.
 * @property {Array<{quotaId?: string, quotaValue?: string, quotaDimensions?: {model?: string}}>} [violations] - Quotas used up, in QuotaFailure.
 */

/**
 * Finds one of the details of an error.
 * @param {unknown} details - Details of the error.
 * @param {string} name - Kind of detail.
 * @returns {Detail} Detail, empty if there is none.
 */
function findDetail(details, name) {
  const list = Array.isArray(details) ? details : [];
  return list.find((entry) => String(entry?.["@type"]).endsWith(`google.rpc.${name}`)) ?? {};
}

/**
 * Finds a quota that is used up.
 * @param {unknown} details - Details of the error.
 * @param {RegExp} name - Kind of quota.
 * @returns {{quotaValue?: string, quotaDimensions?: {model?: string}}|undefined} Quota, if it is one of them.
 */
function findQuota(details, name) {
  const { violations } = findDetail(details, "QuotaFailure");
  return [violations].flat().find((violation) => name.test(String(violation?.quotaId)));
}

/**
 * Explains that a request has more tokens than the free plan gives in a minute, so waiting is of no use. The adapter
 * reads the limit and sends a shorter one.
 * @param {unknown} details - Details of the error.
 * @param {number} sent - Estimated tokens of the request.
 * @returns {string|null} Explanation, or null if it may work later.
 */
function smallQuota(details, sent) {
  const quota = findQuota(details, /InputTokens.*PerMinute/);
  // The estimate can be lower than the real number, and such a request would take the whole minute anyway.
  if (!quota || sent < Number(quota.quotaValue) * 0.8) return null;
  const model = quota.quotaDimensions?.model ?? "this model";
  return `Request too large for the tokens per minute of ${model}: Limit ${quota.quotaValue}`;
}

/**
 * Explains that the quota of the day is over.
 * @param {unknown} details - Details of the error.
 * @returns {string|null} Explanation, or null if the limit is another one.
 */
function dailyQuota(details) {
  const daily = findQuota(details, /PerDay/);
  if (!daily) return null;
  const model = daily.quotaDimensions?.model ?? "this model";
  const amount = daily.quotaValue ? ` (${daily.quotaValue})` : "";
  return `The daily quota of ${model} is used up${amount}. It resets at midnight Pacific time. Go on with another model with /models, or with another provider with /connect`;
}

/**
 * Reads what Gemini adds to a 429: which quota is used up, and how long to wait. It asks for a wait of a few
 * seconds even if the quota of the whole day is over, when no wait is of any use.
 * @param {import("../../shared/exceptions/apiError.js").TransportError} error - Failure of the request.
 * @param {number} sent - Estimated tokens of the request.
 * @returns {{message?: string, canRetry?: boolean, retryDelayMs?: number}} Better explanation, if there is one, and what
 *   to do with the request.
 */
export default function quotaDetails(error, sent) {
  const details = error.response?.data?.error?.details;
  const message = dailyQuota(details) ?? smallQuota(details, sent);
  if (message) return { message, canRetry: false };
  const seconds = Number.parseFloat(String(findDetail(details, "RetryInfo").retryDelay));
  return Number.isFinite(seconds) ? { retryDelayMs: Math.ceil(seconds * 1000) } : {};
}
