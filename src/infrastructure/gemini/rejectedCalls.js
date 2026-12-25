const PREFIX = "Malformed function call:";

/**
 * Recovers schwa tool calls that Gemini rejected as malformed native calls.
 * The model wrote a valid call, but Gemini returns it only in finishMessage, for example
 * `Malformed function call: call:Əlist(".")ə`, with empty text.
 * The result is ordinary response text: the tool parser still validates every call.
 * @param {{finishReason?: string, finishMessage?: string}} candidate - The response candidate.
 * @returns {string} One schwa call per line, or an empty string if there is nothing to recover.
 */
export default function recoverRejectedCalls({ finishReason, finishMessage }) {
  if (finishReason !== "MALFORMED_FUNCTION_CALL" || !finishMessage?.startsWith(PREFIX)) return "";
  const source = finishMessage.slice(PREFIX.length).trim();
  // Other syntaxes, such as call:default_api:list{path:"."}, are not schwa calls.
  if (!/^call:Ə?[\p{ID_Start}$_][\p{ID_Continue}$]*\s*\(/u.test(source)) return "";
  // A closing schwa is the only safe boundary: "call:" may also appear inside an argument.
  return source.replace(/^call:Ə?/, "Ə").replace(/ə\s*call:Ə?/g, "ə\nƏ");
}
