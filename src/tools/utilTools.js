import fs from "fs/promises";
import path from "path";
import os from "os";
import timers from "node:timers/promises";
import { currentSignal } from "../shared/cancellation.js";
import ConfigManager from "../shared/configManager.js";
import PathValidator from "../utils/pathValidator.js";
import runCommand from "../utils/runCommand.js";

/** @import {ModelIdentity} from "../shared/contracts.js" */

const AGENT_NICKNAME_CONFIG_KEY = "agent_nickname";
const IMAGE_RESIZE_DIMENSION = "512x512";
const IMAGE_QUALITY = "75";

/**
 * Tools for the identity of the agent, for images and for waiting.
 */
export default class UtilTools {
  /** @type {ModelIdentity|null} */
  #model = null;

  #executor;

  /** @type {((key: string, value: unknown) => void)|null} */
  #saveConfig = null;

  /**
   * Creates utilities with an injectable image command executor.
   * @param {object} [options] - Command dependencies.
   * @param {(file: string, args: string[]) => Promise<{stdout: string}>} [options.executor] - Command runner.
   */
  constructor({ executor = runCommand } = {}) {
    this.#executor = executor;
  }

  /**
   * Injects the shared model identity object.
   * @param {ModelIdentity} model The shared model identity.
   * @param {((key: string, value: unknown) => void)|null} [saveConfig] Session configuration writer.
   */
  setIdentityContext(model, saveConfig = null) {
    this.#model = model;
    this.#saveConfig = saveConfig;
  }

  /**
   * Updates the agent nickname globally by mutating the shared identity object.
   * @param {string} newNickname - The new nickname to be set.
   * @returns {Promise<string>} Confirmation message.
   * @throws {Error} If the identity context is not set or update fails.
   */
  async setNickname(newNickname) {
    if (!this.#model) {
      throw new Error("Identity context not initialized in UtilTools.");
    }
    try {
      const oldNickname = this.#model.nickname;
      this.#model.nickname = newNickname; // Instant mutation by reference

      if (this.#saveConfig) this.#saveConfig(AGENT_NICKNAME_CONFIG_KEY, newNickname);
      else new ConfigManager().save(AGENT_NICKNAME_CONFIG_KEY, newNickname);

      return `*** ${oldNickname} is now known as ${newNickname}`;
    } catch (e) {
      throw new Error(`Failed to update nickname: ${e.message}`);
    }
  }

  /**
   * Waits without using the processor. An interruption of the turn ends it at once.
   * @param {number} ms - Milliseconds.
   * @returns {Promise<string>} How long it waited.
   */
  async sleep(ms) {
    await timers.setTimeout(ms, undefined, { signal: currentSignal() });
    return `Waited ${ms / 1000} s`;
  }

  /**
   * Processes an image, optionally crops it, and returns it as base64.
   * @param {string} imagePath - The path to the image file.
   * @param {number[]} [crop] - Optional crop coordinates as [left, top, right, bottom].
   * @returns {Promise<{mime_type: string, data: string, resolution: string}>} Image metadata and base64 data.
   * @throws {Error} If the image processing fails.
   */
  async seeImage(imagePath, crop) {
    if (!imagePath) throw new Error("The 'path' parameter is required.");

    const safePath = PathValidator.getSafePath(imagePath);
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "paser-image-"));
    const tempFile = path.join(tempDir, "image.jpg");

    try {
      await this.#processImage(safePath, tempFile, crop);
      const base64Data = (await fs.readFile(tempFile)).toString("base64");
      const resolution = await this.#getImageResolution(safePath);

      return {
        mime_type: "image/jpeg",
        data: base64Data,
        resolution,
      };
    } catch (error) {
      throw new Error(`Vision Tool Error: ${error.message}`);
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  }

  /**
   * Internal method to process image using ImageMagick.
   * @param {string} imagePath - Path to source image.
   * @param {string} tempFile - Path to temporary output file.
   * @param {number[]} [crop] - Optional crop coordinates.
   * @returns {Promise<void>}
   */
  async #processImage(imagePath, tempFile, crop) {
    const args = ["-background", "white", "-alpha", "remove"];

    if (crop) {
      if (!Array.isArray(crop) || crop.length !== 4) {
        throw new Error("The 'crop' parameter must be an array of 4 integers: [left, top, right, bottom].");
      }
      const [left, top, right, bottom] = crop;
      const width = right - left;
      const height = bottom - top;
      if (width <= 0 || height <= 0) {
        throw new Error("Invalid crop dimensions: right must be > left and bottom must be > top.");
      }
      args.push("-crop", `${width}x${height}+${left}+${top}`, "+repage");
    }

    args.push("-resize", IMAGE_RESIZE_DIMENSION, "-colorspace", "sRGB", "-quality", IMAGE_QUALITY, imagePath, tempFile);
    await this.#executor("convert", args);
  }

  /**
   * Internal method to get image resolution using ImageMagick.
   * @param {string} imagePath - Path to image.
   * @returns {Promise<string>} Resolution string (WxH).
   */
  async #getImageResolution(imagePath) {
    const { stdout } = await this.#executor("identify", ["-format", "%wx%h", imagePath]);
    return stdout.trim();
  }
}
