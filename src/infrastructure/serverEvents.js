import { addAbortSignal } from "node:stream";

const MAX_EVENT_BYTES = 1024 * 1024;

/**
 * Reads the events that a server sends while it works (SSE), whatever the pieces in which they arrive.
 * @param {import("node:stream").Readable} stream - Response body. It is closed if the reader stops before its end.
 * @param {AbortSignal} [signal] - Cancels the response.
 * @yields {string} Data of each complete event, with its lines joined.
 */
export default async function* serverEvents(stream, signal) {
  if (signal) addAbortSignal(signal, stream);
  const decoder = new TextDecoder();
  let pending = "";
  /** @type {string[]} */
  let data = [];
  for await (const chunk of stream) {
    signal?.throwIfAborted();
    pending += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines.map((text) => text.replace(/\r$/, ""))) {
      if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      else if (!line && data.length) {
        const event = data.join("\n");
        data = [];
        if (Buffer.byteLength(event, "utf8") > MAX_EVENT_BYTES) throw new Error("Chat stream event too large");
        yield event;
      }
    }
    if (pending.length + data.join("").length > MAX_EVENT_BYTES) throw new Error("Chat stream event too large");
  }
}
