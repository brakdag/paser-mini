import { test } from "node:test";
import assert from "node:assert/strict";
import FavoriteCommands from "../src/core/commandHandlers/favorites.js";

test("M08 /fav <n> shows why the favorite could not be loaded", async () => {
  const errors = [];
  const manager = {
    configManager: {
      get() {
        return [{ provider: "GROQ", model: "m", temp: 0.5 }];
      },
    },
    async switchProvider() {
      throw new Error("credential is missing");
    },
  };
  await FavoriteCommands.handleFav(
    manager,
    {
      displayError(text) {
        errors.push(text);
      },
    },
    ["/fav", "0"],
  );
  assert.deepEqual(errors, ["Could not load favorite: credential is missing"]);
});
