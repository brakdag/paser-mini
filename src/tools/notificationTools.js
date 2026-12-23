import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import logger from "../shared/logger.js";

const SOUND_PATH = fileURLToPath(new URL("../assets/type.wav", import.meta.url));
const PLAYERS = ["aplay", "afplay", "play"];
const PLAY_TIMEOUT_MS = 10000;

/**
 * Notification utility tools for providing auditory and visual feedback.
 */
export default class NotificationTools {
  #execute;

  /**
   * Creates a notification tool.
   * @param {object} [options] - Construction options.
   * @param {(file: string, args: string[], options: object) => Promise<unknown>} [options.executor] - Player runner.
   *   Tests inject a stub so the suite never spawns audio processes.
   */
  constructor({ executor } = {}) {
    this.#execute = executor || promisify(execFile);
  }

  /**
   * Plays the bundled sound with the first working player.
   * @param {string} message - The notification message to log.
   * @returns {Promise<void>} Success is implicit.
   * @throws {Error} If no player can play the sound.
   */
  async notifyUser(message) {
    let lastError;
    for (let i = 0; i < PLAYERS.length; i += 1) {
      try {
        await this.#execute(PLAYERS[i], [SOUND_PATH], { timeout: PLAY_TIMEOUT_MS });
        logger.info(`[NOTIFICATION]: ${message}`);
        return;
      } catch (error) {
        lastError = error;
      }
    }
    throw new Error(`Could not play notification sound: ${lastError.message}`);
  }
}
