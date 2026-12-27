import axios from "axios";
import fs from "fs/promises";
import path from "path";
import os from "os";
import { randomUUID } from "crypto";
import { currentSignal } from "../shared/cancellation.js";
import ConfigManager from "../shared/configManager.js";
import runCommand from "../utils/runCommand.js";

/** @import {Settings} from "../shared/contracts.js" */

const CHUNK_SIZE = 10000;
const SEARCH_TIMEOUT_MS = 20000;
const FETCH_TIMEOUT_MS = 15000;
const RENDER_TIMEOUT_MS = 30000;
const MAX_PDF_BUFFER = 10 * 1024 * 1024;
/** Longest page for elinks, which uses up to 250 times its size in memory. */
const MAX_PAGE_BYTES = 1024 * 1024;
const DEFAULT_CACHE_TTL_MS = 60 * 1000;
/** Addresses in a page with results. The one that asks for a captcha has two or three. */
const MIN_RESULTS = 5;
const MAX_FETCH_BUFFER = 10 * 1024 * 1024;
const SEARCH_WINDOW_CHARS = 500;
const MAX_MATCHES_PER_QUERY = 3;
const MAX_TOTAL_SEARCH_LENGTH = 10000;

const LF = String.fromCharCode(10);

/**
 * Parses caller supplied headers.
 * @param {string | object} headers - JSON text or header map.
 * @returns {object} Parsed header map.
 */
function parseHeaders(headers) {
  const parsed = typeof headers === "string" ? JSON.parse(headers || "{}") : headers;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Headers must be a JSON object.");
  }
  return parsed;
}

/**
 * Merges header sets case-insensitively, with later sets taking precedence.
 * @param {...object} headerSets - Header maps in precedence order.
 * @returns {object} Merged header map.
 */
function mergeHeaders(...headerSets) {
  const normalized = new Map();
  headerSets.forEach((headers) => {
    Object.entries(headers || {}).forEach(([name, value]) => {
      const key = name.toLowerCase();
      const previous = normalized.get(key);
      normalized.set(key, { name: previous?.name || name, value: String(value) });
    });
  });
  return Object.fromEntries([...normalized.values()].map(({ name, value }) => [name, value]));
}

/**
 * Adds the default protocol to an address that has none.
 * @param {string} url - Address as written by the user or the model.
 * @returns {string} Address with a protocol.
 */
function withProtocol(url) {
  return !url || /^https?:\/\//.test(url) ? url : `https://${url}`;
}

/**
 * Selects the headers that the user configured for a page. Each site, identified by its protocol, host
 * and port, only receives its own, because they may include a token and the agent can open any address.
 * @param {Record<string, object>} settings - Headers by site, in `fetch_headers`. The site `*` means all of them.
 * @param {string} url - Address of the page.
 * @returns {{common: object, own: object}} Headers for every site and for this one.
 * @throws {Error} If some headers have no site.
 */
function configuredHeaders(settings, url) {
  const loose = Object.entries(settings).find(([, headers]) => typeof headers !== "object");
  if (loose) {
    throw new Error(
      `fetch_headers must group the headers by site: {"https://example.com": {"${loose[0]}": "..."}}. Use "*" for every site. Ask the user to correct the configuration.`,
    );
  }
  const { "*": common = {}, ...sites } = settings;
  const origin = URL.parse(url)?.origin;
  const own = Object.entries(sites).filter(([site]) => URL.parse(withProtocol(site))?.origin === origin);
  return { common, own: mergeHeaders(...own.map(([, headers]) => headers)) };
}

/**
 * Creates a stable, case-insensitive cache identity for request headers.
 * @param {object} headers - Effective request headers.
 * @returns {Array<Array<string>>} Sorted normalized header pairs.
 */
function cacheHeaderIdentity(headers) {
  return Object.entries(headers)
    .map(([name, value]) => [name.toLowerCase(), String(value)])
    .sort(([left], [right]) => left.localeCompare(right));
}

/**
 * Returns the byte size of a supported response body.
 * @param {unknown} data - Response body.
 * @returns {number} Size in bytes.
 */
function getDataSize(data) {
  if (Buffer.isBuffer(data)) return data.byteLength;
  if (typeof data === "string") return Buffer.byteLength(data);
  if (data instanceof ArrayBuffer) return data.byteLength;
  if (ArrayBuffer.isView(data)) return data.byteLength;
  return Buffer.byteLength(JSON.stringify(data));
}

/**
 * Checks whether a response content type represents text or structured text.
 * @param {string} contentType - Response content type.
 * @returns {boolean} Whether the body can be consumed as text.
 */
function isTextContentType(contentType) {
  const type = contentType.split(";")[0].trim().toLowerCase();
  return (
    type.startsWith("text/") ||
    type === "application/json" ||
    type.endsWith("+json") ||
    type === "application/xml" ||
    type.endsWith("+xml")
  );
}

/**
 * Builds the error for a response body above the configured download limit.
 * @param {number} maxBytes - Configured limit in bytes.
 * @returns {Error} Fetch size error.
 */
function sizeLimitError(maxBytes) {
  return new Error(`Fetch failed: response exceeds ${maxBytes} bytes.`);
}

/**
 * Detects PDF responses by content type or by the %PDF file signature.
 * @param {string} contentType - Response content type.
 * @param {Buffer} bufferData - Response body bytes.
 * @returns {boolean} Whether the body is a PDF.
 */
function isPdfResponse(contentType, bufferData) {
  return contentType.includes("application/pdf") || bufferData.slice(0, 4).toString("latin1") === "%PDF";
}

/**
 * Removes the scripts, styles, drawings and comments of a page. Like a browser, it takes one that is not
 * closed as the rest of the page. It reads the page once, whatever it contains.
 * @param {string} html - Page.
 * @returns {string} What the page can show.
 */
function withoutHiddenParts(html) {
  const lower = html.toLowerCase();
  const opening = /<(?:!--|(script|style|svg)\b)/g;
  const visible = [];
  let start = 0;
  for (let match = opening.exec(lower); match; match = opening.exec(lower)) {
    visible.push(html.slice(start, match.index));
    const closing = lower.indexOf(match[1] ? `</${match[1]}` : "-->", opening.lastIndex);
    const end = closing < 0 ? -1 : lower.indexOf(">", closing);
    if (end < 0) return visible.join("");
    start = end + 1;
    opening.lastIndex = start;
  }
  return visible.join("") + html.slice(start);
}

/**
 * Shortens a page that would take too much memory: first what it does not show, and then its end.
 * @param {Buffer} page - Page in any encoding.
 * @returns {{bytes: Buffer, notice: string}} Page to convert, and an explanation if something is missing.
 */
function shortenPage(page) {
  if (page.byteLength <= MAX_PAGE_BYTES) return { bytes: page, notice: "" };
  // Latin-1 has one character for each byte, so every encoding stays as it was.
  const visible = Buffer.from(withoutHiddenParts(page.toString("latin1")), "latin1");
  if (visible.byteLength <= MAX_PAGE_BYTES) return { bytes: visible, notice: "" };
  const size = (page.byteLength / 1024 / 1024).toFixed(1);
  const notice = `[The page has ${size} MB and only its beginning was read. To look for something in the rest, use fetch with a searchQuery.]\n`;
  return { bytes: visible.subarray(0, MAX_PAGE_BYTES), notice };
}

/**
 * Returns the text of a fetched body, serializing JSON payloads and rejecting other non-string bodies.
 * @param {unknown} data - Response body.
 * @param {string} contentType - Response content type.
 * @returns {string} Body text.
 * @throws {Error} If the body is not text and is not JSON.
 */
function textBodyOf(data, contentType) {
  if (typeof data === "string") return data;
  if (!contentType.toLowerCase().includes("json")) {
    throw new Error("Unsupported non-text response body.");
  }
  return JSON.stringify(data);
}

/**
 * Collects literal-phrase windows of fixed context around the first matches.
 * @param {string} data - Full fetched text.
 * @param {string} searchQuery - Literal phrase.
 * @returns {string[]} Match windows in document order.
 */
function collectMatchWindows(data, searchQuery) {
  const windows = [];
  let idx = data.indexOf(searchQuery);
  while (idx !== -1 && windows.length < MAX_MATCHES_PER_QUERY) {
    const start = Math.max(0, idx - SEARCH_WINDOW_CHARS);
    const end = Math.min(data.length, idx + searchQuery.length + SEARCH_WINDOW_CHARS);
    windows.push(data.substring(start, end));
    idx = data.indexOf(searchQuery, idx + Math.max(1, searchQuery.length));
  }
  return windows;
}

/**
 * Formats literal-phrase search results, truncating them when they are too long.
 * @param {string} data - Full fetched text.
 * @param {string} searchQuery - Literal phrase.
 * @returns {string} Match windows or a no-match message.
 */
function searchFetchedText(data, searchQuery) {
  const windows = collectMatchWindows(data, searchQuery);
  if (windows.length === 0) {
    return "No matches found.";
  }
  const result = windows.join(`${LF}---${LF}`);
  if (result.length <= MAX_TOTAL_SEARCH_LENGTH) {
    return result;
  }
  return `${result.substring(0, MAX_TOTAL_SEARCH_LENGTH)}${LF}${LF}[TRUNCATED: Too many matches. Refine your search query.]`;
}

/**
 * Produces the caller-facing text for a cached body: search windows, or the first chunk.
 * @param {string} data - Full fetched text.
 * @param {string} [searchQuery] - Optional literal phrase.
 * @returns {string} Result text.
 */
function extractFetchedText(data, searchQuery) {
  if (searchQuery) {
    return searchFetchedText(data, searchQuery);
  }
  if (data.length > CHUNK_SIZE) {
    return `${data.substring(0, CHUNK_SIZE)}${LF}${LF}[TRUNCATED: Content exceeds context limit. Use 'searchQuery' to access the remaining content.]`;
  }
  return data;
}

/**
 * Decides whether a search engine answered, or asks to prove that a person is searching. The words of that page can
 * also be in the results, but then there are many addresses too.
 * @param {string} page - Page as text.
 * @returns {boolean} Whether it has results.
 */
function hasResults(page) {
  if (!page.trim()) return false;
  const addresses = page.match(/(?:https?:\/\/|(?:[\w-]+\.)+[a-z]{2,}\/)\S+/gi) ?? [];
  return !/captcha|anomaly-modal|robot check/i.test(page) || addresses.length >= MIN_RESULTS;
}

/**
 * Tools for web interaction, searching, and rendering pages to text.
 */
export default class WebTools {
  #BROWSER_HEADERS = {
    "User-Agent":
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
    Accept:
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3",
    "Accept-Language": "en-US,en;q=0.9",
    "Accept-Encoding": "gzip, deflate, br",
    Connection: "keep-alive",
    "Upgrade-Insecure-Requests": "1",
    Referer: "https://duckduckgo.com/",
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "same-origin",
    "Sec-Fetch-User": "?1",
  };

  #execFilePromise;

  /** @type {Pick<import("axios").AxiosStatic, "get">} */
  #httpClient;

  /** @type {Settings|null|undefined} */
  #configManager;

  #tempDir;

  #fetchTimeoutMs;

  #renderTimeoutMs;

  #maxDownloadBytes;

  #cacheTtlMs;

  #now;

  /** @type {{url: string, headers: string[][], data: string, expiresAt: number}|null} */
  #fetchBuffer = null;

  /**
   * @param {object} [options] Optional dependencies and resource limits.
   * @param {Settings|null} [options.configManager] ConfigManager-compatible instance; created lazily by default.
   * @param {Pick<import("axios").AxiosStatic, "get">} [options.httpClient] Axios-compatible client.
   * @param {(command: string, args: string[], options: object) => Promise<{stdout: string}>} [options.executor] Promise-returning execFile-compatible function.
   * @param {string} [options.tempDir] Directory for exclusive PDF temporary files.
   * @param {number} [options.fetchTimeoutMs] HTTP request timeout in milliseconds.
   * @param {number} [options.renderTimeoutMs] Renderer subprocess timeout in milliseconds.
   * @param {number} [options.maxDownloadBytes] Maximum HTTP response size in bytes.
   * @param {number} [options.cacheTtlMs] Raw fetch cache lifetime in milliseconds.
   * @param {() => number} [options.now] Clock source for cache expiration.
   */
  constructor(options = {}) {
    this.#httpClient = options.httpClient || axios;
    this.#execFilePromise = options.executor || runCommand;
    this.#configManager = options.configManager;
    this.#tempDir = options.tempDir || os.tmpdir();
    this.#fetchTimeoutMs = options.fetchTimeoutMs ?? FETCH_TIMEOUT_MS;
    this.#renderTimeoutMs = options.renderTimeoutMs ?? RENDER_TIMEOUT_MS;
    this.#maxDownloadBytes = options.maxDownloadBytes ?? MAX_FETCH_BUFFER;
    this.#cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.#now = options.now || Date.now;
  }

  /**
   * Filters out boilerplate text from DuckDuckGo search results.
   * Extracts only the meaningful content between the pagination links.
   * @param {string} stdout - The raw output from elinks.
   * @param {string} url - The URL that was searched.
   * @returns {string} The filtered text, or the original text if the pattern is not found.
   */
  #filterDuckDuckGoResults(stdout, url) {
    if (!url.includes("duckduckgo.com")) {
      return stdout;
    }

    const keyword = "Next Page >";
    const firstIndex = stdout.indexOf(keyword);
    const lastIndex = stdout.lastIndexOf(keyword);

    if (firstIndex !== -1 && lastIndex !== -1 && firstIndex !== lastIndex) {
      const closingBracketFirst = stdout.indexOf("]", firstIndex);
      const openingBracketLast = stdout.lastIndexOf("[", lastIndex);

      if (closingBracketFirst !== -1 && openingBracketLast !== -1 && closingBracketFirst < openingBracketLast) {
        return stdout.substring(closingBracketFirst + 1, openingBracketLast).trim();
      }
    }

    return stdout;
  }

  /**
   * Builds the headers of a request. The ones that a browser does not send are meant for this site only,
   * so Axios removes them if the page redirects to another.
   * @param {string} url - URL with a protocol.
   * @param {object} [callHeaders] - Headers of this call, which take precedence.
   * @returns {{headers: object, sensitiveHeaders: string[]}} Axios options.
   */
  #headerOptions(url, callHeaders = {}) {
    this.#configManager ??= new ConfigManager();
    const { common, own } = configuredHeaders(Object(this.#configManager.get("fetch_headers", {})), url);
    const browserNames = new Set(Object.keys(this.#BROWSER_HEADERS).map((name) => name.toLowerCase()));
    return {
      headers: mergeHeaders(this.#BROWSER_HEADERS, common, own, callHeaders),
      sensitiveHeaders: Object.keys({ ...own, ...callHeaders }).filter((name) => !browserNames.has(name.toLowerCase())),
    };
  }

  /**
   * Fetches the first page of DuckDuckGo search results.
   * @param {string} encodedQuery - The URL-encoded search query.
   * @returns {Promise<string>} The filtered text of the first page.
   * @throws {Error} If the fetch fails or is blocked.
   */
  async #fetchDuckDuckGoPage(encodedQuery) {
    const url = `https://lite.duckduckgo.com/lite/?q=${encodedQuery}`;
    const { stdout } = await this.#execFilePromise(
      "elinks",
      ["-dump", "-no-numbering", "-no-references", "-force-html", url],
      { timeout: SEARCH_TIMEOUT_MS },
    );

    if (!hasResults(stdout)) throw new Error("DuckDuckGo page fetch failed or blocked.");

    return this.#filterDuckDuckGoResults(stdout, url);
  }

  /**
   * Searches the web using multiple providers.
   * @param {string} query - The search query.
   * @returns {Promise<string>} The search results as text.
   * @throws {Error} If all search methods fail.
   */
  async searchWeb(query) {
    const encodedQuery = encodeURIComponent(query);

    try {
      const raw = await this.#fetchDuckDuckGoPage(encodedQuery);
      if (raw && raw.trim() !== "") {
        return raw;
      }
    } catch {
      // Silently fail and try next provider
    }

    const braveUrl = `https://search.brave.com/search?q=${encodedQuery}`;
    try {
      const { stdout } = await this.#execFilePromise(
        "elinks",
        ["-dump", "-no-numbering", "-no-references", "-force-html", braveUrl],
        { timeout: SEARCH_TIMEOUT_MS },
      );

      if (hasResults(stdout)) return stdout;
    } catch {
      // Silently fail
    }

    throw new Error("All search methods failed or returned empty results.");
  }

  /**
   * Renders a web page or document to text.
   * Detects if the content is a PDF and uses pdftotext, otherwise uses elinks for HTML.
   * @param {string} url - The URL to render.
   * @returns {Promise<string>} The rendered content.
   * @throws {Error} If the rendering process fails.
   */
  async renderWeb(url) {
    const { contentType, bufferData } = await this.#downloadBinary(withProtocol(url));
    if (isPdfResponse(contentType, bufferData)) {
      return this.#renderPdf(bufferData);
    }
    if (!isTextContentType(contentType)) {
      throw new Error(`Unsupported response content type: ${contentType || "unknown"}.`);
    }
    return this.#renderHtml(bufferData);
  }

  /**
   * Downloads a response body as bytes and enforces the download size limit.
   * @param {string} normalizedUrl - URL with a protocol.
   * @returns {Promise<{contentType: string, bufferData: Buffer}>} Content type and body bytes.
   * @throws {Error} If the request fails or the body is too large.
   */
  async #downloadBinary(normalizedUrl) {
    const headerOptions = this.#headerOptions(normalizedUrl);
    let response;
    try {
      response = await this.#httpClient.get(normalizedUrl, {
        ...headerOptions,
        signal: currentSignal(),
        timeout: this.#fetchTimeoutMs,
        responseType: "arraybuffer",
        maxContentLength: this.#maxDownloadBytes,
        maxBodyLength: this.#maxDownloadBytes,
      });
    } catch (e) {
      throw new Error(`Fetch failed: ${e.message}`);
    }

    const contentType = String(response.headers["content-type"] || "");
    const bufferData = Buffer.from(response.data);
    if (bufferData.byteLength > this.#maxDownloadBytes) {
      throw sizeLimitError(this.#maxDownloadBytes);
    }
    return { contentType, bufferData };
  }

  /**
   * Converts PDF bytes to text with pdftotext.
   * @param {Buffer} bufferData - PDF bytes.
   * @returns {Promise<string>} Extracted text.
   */
  #renderPdf(bufferData) {
    return this.#convertTempFile(bufferData, "pdf", "PDF conversion failed: ", (tempPath) =>
      this.#execFilePromise("pdftotext", ["-layout", "-htmlmeta", tempPath, "-"], {
        timeout: this.#renderTimeoutMs,
        maxBuffer: MAX_PDF_BUFFER,
      }),
    );
  }

  /**
   * Converts HTML or text bytes to text with elinks.
   * @param {Buffer} bufferData - Response bytes.
   * @returns {Promise<string>} Rendered text.
   */
  async #renderHtml(bufferData) {
    const { bytes, notice } = shortenPage(bufferData);
    const text = await this.#convertTempFile(bytes, "html", "Rendering failed: ", (tempPath) =>
      this.#execFilePromise("elinks", ["-dump", "-force-html", tempPath], {
        timeout: this.#renderTimeoutMs,
        maxBuffer: MAX_PDF_BUFFER,
      }),
    );
    return notice + text;
  }

  /**
   * Writes bytes to an exclusive 0600 temporary file, runs a converter on it, and deletes the file if it was created.
   * @param {Buffer} bufferData - Bytes to write.
   * @param {string} extension - Temporary file extension.
   * @param {string} errorPrefix - Message prefix for conversion failures.
   * @param {(tempPath: string) => Promise<{stdout: string}>} convert - Converter run on the temporary file.
   * @returns {Promise<string>} Converter standard output.
   */
  async #convertTempFile(bufferData, extension, errorPrefix, convert) {
    const tempPath = path.join(this.#tempDir, `paser-web-${randomUUID()}.${extension}`);
    let fileCreated = false;
    try {
      const file = await fs.open(tempPath, "wx", 0o600);
      fileCreated = true;
      try {
        await file.writeFile(bufferData);
      } finally {
        await file.close();
      }
      const { stdout } = await convert(tempPath);
      return stdout;
    } catch (e) {
      throw new Error(`${errorPrefix}${e.message}`);
    } finally {
      if (fileCreated) await fs.unlink(tempPath).catch(() => {});
    }
  }

  /**
   * Fetches text or JSON content, using a bounded cache keyed by URL and effective headers.
   * @param {string} url - The URL to fetch.
   * @param {string} [searchQuery] - Optional literal phrase to search in the full content.
   * @param {string | object} [customHeaders] - Custom HTTP headers.
   * @param {{forceRefresh?: boolean, cacheTtlMs?: number}} [options] Cache controls.
   * @returns {Promise<string>} The first chunk, or matching windows around literal phrase occurrences.
   */
  async fetchRaw(url, searchQuery, customHeaders = "{}", options = {}) {
    const normalizedUrl = withProtocol(url);
    const headerOptions = this.#resolveFetchHeaders(normalizedUrl, customHeaders);
    const headerIdentity = cacheHeaderIdentity(headerOptions.headers);
    const ttl = options.cacheTtlMs ?? this.#cacheTtlMs;
    const now = this.#now();
    if (options.forceRefresh || !this.#isFetchCacheValid(normalizedUrl, headerIdentity, now)) {
      const data = await this.#downloadText(normalizedUrl, headerOptions);
      this.#fetchBuffer = {
        url: normalizedUrl,
        headers: headerIdentity,
        data,
        expiresAt: now + Math.max(0, ttl),
      };
    }
    return extractFetchedText(this.#fetchBuffer?.data ?? "", searchQuery);
  }

  /**
   * Merges the configured and per-call headers, rejecting malformed per-call input.
   * @param {string} url - URL with a protocol.
   * @param {string | object} customHeaders - Per-call headers as JSON text or a map.
   * @returns {{headers: object, sensitiveHeaders: string[]}} Axios options.
   * @throws {Error} If the per-call headers are not a JSON object.
   */
  #resolveFetchHeaders(url, customHeaders) {
    let parsedHeaders;
    try {
      parsedHeaders = parseHeaders(customHeaders);
    } catch {
      throw new Error("Invalid JSON format for headers.");
    }
    return this.#headerOptions(url, parsedHeaders);
  }

  /**
   * Checks whether the cached body is unexpired and was fetched for the same URL and headers.
   * @param {string} normalizedUrl - URL with a protocol.
   * @param {Array<Array<string>>} headerIdentity - Normalized header pairs.
   * @param {number} now - Current clock value.
   * @returns {boolean} Whether the cache can answer this request.
   */
  #isFetchCacheValid(normalizedUrl, headerIdentity, now) {
    return Boolean(
      this.#fetchBuffer &&
      this.#fetchBuffer.expiresAt > now &&
      this.#fetchBuffer.url === normalizedUrl &&
      JSON.stringify(this.#fetchBuffer.headers) === JSON.stringify(headerIdentity),
    );
  }

  /**
   * Downloads a text or JSON body and validates its type and size.
   * @param {string} normalizedUrl - URL with a protocol.
   * @param {{headers: object, sensitiveHeaders: string[]}} headerOptions - Effective request headers.
   * @returns {Promise<string>} Body text.
   * @throws {Error} If the response is too large, not text, or not JSON when non-string.
   */
  async #downloadText(normalizedUrl, headerOptions) {
    const response = await this.#httpClient.get(normalizedUrl, {
      ...headerOptions,
      signal: currentSignal(),
      timeout: this.#fetchTimeoutMs,
      responseType: "text",
      maxContentLength: this.#maxDownloadBytes,
      maxBodyLength: this.#maxDownloadBytes,
    });

    const contentType = String(response.headers?.["content-type"] || "");
    const contentLength = Number(response.headers?.["content-length"]);
    if (Number.isFinite(contentLength) && contentLength > this.#maxDownloadBytes) {
      throw sizeLimitError(this.#maxDownloadBytes);
    }
    if (!isTextContentType(contentType)) {
      throw new Error(`Unsupported response content type: ${contentType || "unknown"}.`);
    }
    const data = textBodyOf(response.data, contentType);
    if (getDataSize(data) > this.#maxDownloadBytes) {
      throw sizeLimitError(this.#maxDownloadBytes);
    }
    return data;
  }
}
