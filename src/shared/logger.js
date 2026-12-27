import fs from "fs";
import path from "path";
import terminalText from "../utils/terminalText.js";

/**
 * Replacer function for JSON.stringify that detects and replaces circular references.
 * Prevents TypeError: Converting circular structure to JSON.
 * @returns {(key: string, value: unknown) => unknown} A replacer function to be used with JSON.stringify.
 */
const circularReplacer = () => {
  const seen = new WeakSet();
  return (_key, value) => {
    if (typeof value === "object" && value !== null) {
      if (seen.has(value)) return "[Circular]";
      seen.add(value);
    }
    return value;
  };
};

/** @type {Record<string, number>} */
const LEVELS = { off: 0, error: 1, warn: 2, info: 3, debug: 4 };
const MAX_LOG_BYTES = 1024 * 1024;
const MAX_ENTRY_BYTES = 16 * 1024;
/** Size of the session log that starts another one. It holds months of work, and /c only reads its end. */
const MAX_SESSION_BYTES = 5 * 1024 * 1024;

/** Manages optional bounded diagnostics and the unchanged session stream. */
class Logger {
  /**
   * Initializes inert logger settings; start or the first accepted write opens files.
   */
  constructor() {
    const logDir = path.join(process.cwd(), ".paser-mini", "log");
    this.logFile = path.join(logDir, "paser_mini.log");
    this.sessionFile = path.join(logDir, "session.log");
    this.agentNickname = null;
    const level = (process.env.PASER_MINI_LOG_LEVEL || "off").toLowerCase();
    this.logLevel = Object.hasOwn(LEVELS, level) ? LEVELS[level] : LEVELS.off;
    this.technicalFailed = false;
    /** Whether the session goes on without its log. */
    this.sessionFailed = false;
    this.closed = false;

    /** @type {fs.WriteStream|null} */
    this.sessionStream = null;
    /** @type {Promise<void>|null} */
    this.shutdownPromise = null;
  }

  /**
   * Opens the session stream only when the application starts or a write is requested. The session goes on without
   * a log that cannot be opened, for example in a folder of the system.
   */
  start() {
    if (this.closed || this.sessionStream || this.sessionFailed) return;
    /**
     * @param {Error} error - Reason.
     * @returns {void}
     */
    const explain = (error) => console.error(`This conversation is not being saved in the log: ${error.message}`);
    try {
      fs.mkdirSync(path.dirname(this.sessionFile), { recursive: true });
      this.#prepareSessionFile();
      // A stream only says later that it cannot open a file.
      const fd = fs.openSync(this.sessionFile, "a", 0o600);
      this.sessionStream = fs.createWriteStream(this.sessionFile, { fd, encoding: "utf8" });
    } catch (error) {
      this.sessionFailed = true;
      explain(error);
      return;
    }
    this.sessionStream.on("error", explain);
    const startMessage = `\n--- Session Started: ${new Date().toISOString()} ---\n`;
    if (this.logLevel) this.writeTechnical(startMessage);
    this.sessionStream.write(startMessage);
  }

  /**
   * Keeps the conversations away from other users of the computer, and starts another file when this one is large.
   * The previous one is kept as `session.log.1`.
   */
  #prepareSessionFile() {
    const stats = fs.lstatSync(this.sessionFile, { throwIfNoEntry: false });
    // A link leads to another file, whose permissions are not ours.
    if (!stats?.isFile()) return;
    try {
      fs.chmodSync(this.sessionFile, 0o600);
      if (stats.size > MAX_SESSION_BYTES) fs.renameSync(this.sessionFile, `${this.sessionFile}.1`);
    } catch {
      // It may belong to another user. Writing says whether it can be used.
    }
  }

  /**
   * Filters diagnostic messages before formatting and writing them.
   * @param {string} level - The log level (e.g., 'INFO', 'WARN', 'ERROR', 'DEBUG').
   * @param {string|(() => string)} message - The message to be logged.
   * @param {unknown} [data] - Optional additional data to be logged as JSON.
   * @returns {void}
   */
  log(level, message, data = null) {
    if (
      this.closed ||
      this.technicalFailed ||
      !this.logLevel ||
      !LEVELS[level.toLowerCase()] ||
      LEVELS[level.toLowerCase()] > this.logLevel
    )
      return;
    this.start();
    const timestamp = new Date().toISOString();
    try {
      const resolvedMessage = typeof message === "function" ? message() : message;
      const safeData = data ? JSON.stringify(data, circularReplacer()) : "";
      this.writeTechnical(`[${timestamp}] [${level}] ${resolvedMessage} ${safeData}\n`);
    } catch (err) {
      this.failTechnical(err);
    }
  }

  /**
   * Disables diagnostics after an I/O failure, without affecting session logging.
   * @param {Error} err - The diagnostic failure.
   * @returns {void}
   */
  failTechnical(err) {
    if (!this.technicalFailed) console.error("Technical logging disabled:", err.message);
    this.technicalFailed = true;
  }

  /**
   * Writes bounded diagnostics synchronously, with an exclusive rotation lock.
   * No technical write queue is retained when storage is slow.
   * @param {string} entry - The diagnostic entry.
   * @returns {void}
   */
  writeTechnical(entry) {
    const lockFile = `${this.logFile}.lock`;
    let lock;
    try {
      try {
        lock = fs.openSync(lockFile, "wx");
      } catch (err) {
        if (err.code === "EEXIST") return; // Another instance owns rotation; drop this diagnostic.
        throw err;
      }
      const marker = "… [truncated]\n";
      const buffer = Buffer.from(entry);
      const bounded =
        buffer.length > MAX_ENTRY_BYTES
          ? Buffer.from(
              new TextDecoder().decode(buffer.subarray(0, MAX_ENTRY_BYTES - Buffer.byteLength(marker)), {
                stream: true,
              }) + marker,
            )
          : buffer;
      // Discard oversized legacy archives before rotating the active file.
      [2, 1].forEach((index) => {
        const archive = `${this.logFile}.${index}`;
        if (fs.existsSync(archive) && fs.statSync(archive).size > MAX_LOG_BYTES) fs.unlinkSync(archive);
      });
      const size = fs.existsSync(this.logFile) ? fs.statSync(this.logFile).size : 0;
      if (size > MAX_LOG_BYTES) fs.truncateSync(this.logFile, 0);
      else if (size + bounded.length > MAX_LOG_BYTES) {
        if (fs.existsSync(`${this.logFile}.2`)) fs.unlinkSync(`${this.logFile}.2`);
        if (fs.existsSync(`${this.logFile}.1`)) fs.renameSync(`${this.logFile}.1`, `${this.logFile}.2`);
        fs.renameSync(this.logFile, `${this.logFile}.1`);
      }
      fs.appendFileSync(this.logFile, bounded);
    } catch (err) {
      this.failTechnical(err);
    } finally {
      if (lock !== undefined) {
        try {
          fs.closeSync(lock);
          fs.unlinkSync(lockFile);
        } catch (err) {
          this.failTechnical(err);
        }
      }
    }
  }

  /**
   * Sets the nickname of the agent used in session logs.
   * @param {string} nick - The nickname to set.
   * @returns {void}
   */
  setAgentNickname(nick) {
    this.agentNickname = nick;
  }

  /**
   * Logs an informational message.
   * @param {string} msg - The message to log.
   * @param {unknown} [data] - Optional additional data.
   * @returns {void}
   */
  info(msg, data) {
    this.log("INFO", msg, data);
  }

  /**
   * Logs a warning message.
   * @param {string} msg - The message to log.
   * @param {unknown} [data] - Optional additional data.
   * @returns {void}
   */
  warn(msg, data) {
    this.log("WARN", msg, data);
  }

  /**
   * Logs an error message.
   * @param {string} msg - The message to log.
   * @param {unknown} [data] - Optional additional data.
   * @returns {void}
   */
  error(msg, data) {
    this.log("ERROR", msg, data);
  }

  /**
   * Logs a debug message.
   * @param {string} msg - The message to log.
   * @param {unknown} [data] - Optional additional data.
   * @returns {void}
   */
  debug(msg, data) {
    this.log("DEBUG", msg, data);
  }

  /**
   * Writes a formatted message to the session log as a thought.
   * @param {string} msg - The message to log.
   * @returns {void}
   */
  sessionLog(msg) {
    if (this.closed) return;
    this.start();
    const time = new Date().toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    const nick = this.agentNickname || "agent";
    // The log is read in a terminal, where control sequences would act.
    const logEntry = `[${time}] <${terminalText(nick)}> * thought: ${terminalText(msg)}\n`;
    this.sessionStream?.write(logEntry);
  }

  /**
   * Writes raw text directly to the session log stream.
   * Used by external loggers like SessionLogger to maintain a single I/O point.
   * @param {string} text - The raw text to write.
   * @returns {void}
   */
  writeRawToSession(text) {
    if (this.closed) return;
    this.start();
    this.sessionStream?.write(`${text}\n`);
  }

  /**
   * Gracefully terminates the write streams, ensuring all buffered data is flushed to disk.
   * Must be called during application shutdown to prevent data loss.
   * @returns {Promise<void>} Buffered writes have finished, or failed.
   */
  shutdownStreams() {
    if (this.shutdownPromise) return this.shutdownPromise;
    this.closed = true;
    this.shutdownPromise = new Promise((resolve, reject) => {
      const stream = this.sessionStream;
      if (!stream) {
        resolve();
        return;
      }
      if (stream.destroyed) {
        if (stream.errored) reject(stream.errored);
        else resolve();
        return;
      }
      const callbacks = {};
      /** @param {Error} error - Write failure. */
      const failed = (error) => {
        stream.off("finish", callbacks.finished);
        reject(error);
      };
      /** Resolves after the final buffered write. */
      const finished = () => {
        stream.off("error", failed);
        resolve();
      };
      callbacks.finished = finished;
      stream.once("error", failed);
      stream.once("finish", finished);
      stream.end();
    });
    return this.shutdownPromise;
  }
}

const logger = new Logger();

export default logger;
