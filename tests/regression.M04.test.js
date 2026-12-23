import { test } from "node:test";
import assert from "node:assert/strict";
import NotificationTools from "../src/tools/notificationTools.js";

test("M04 notify falls back to the next player and reports when all fail", async () => {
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
