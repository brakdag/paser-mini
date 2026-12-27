import { describe, it, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import NotificationTools from "../src/tools/notificationTools.js";

describe("notificationTools", () => {
  it("should issue the sound command without spawning a process", async () => {
    const commands = [];
    /**
     * Records the issued command instead of spawning an audio process.
     * @param {string} file - Player that would have run.
     * @param {string[]} args - Player arguments.
     * @returns {Promise<{stdout: string, stderr: string}>} Stub result.
     */
    const executor = async (file, args) => {
      commands.push([file, ...args]);
      return { stdout: "", stderr: "" };
    };
    const notificationTools = new NotificationTools({ executor });

    await notificationTools.notifyUser("test");

    assert.strictEqual(commands.length, 1, "exactly one command is issued");
    assert.equal(commands[0][0], "aplay");
    assert.ok(existsSync(commands[0][1]), "the bundled sound exists");
  });

  it("should propagate executor failures", async () => {
    /**
     * Fails the way a missing audio device would.
     * @returns {Promise<never>} Always rejects.
     */
    const executor = async () => {
      throw new Error("no audio device");
    };
    const notificationTools = new NotificationTools({ executor });

    await assert.rejects(() => notificationTools.notifyUser("test"), /no audio device/);
  });
});

test("notify falls back to the next player and reports when all fail", async () => {
  const players = [];
  const fallback = new NotificationTools({
    async executor(file) {
      players.push(file);
      if (file === "aplay") throw new Error("aplay missing");
    },
  });
  await fallback.notifyUser("done");
  assert.deepEqual(players, ["aplay", "afplay"]);

  const unavailable = new NotificationTools({
    async executor() {
      throw new Error("no player");
    },
  });
  await assert.rejects(unavailable.notifyUser("done"), /Could not play notification sound: no player/);
});
