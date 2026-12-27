import { test } from "node:test";
import assert from "node:assert/strict";
import FavoriteCommands from "../src/core/commandHandlers/favorites.js";
import stub from "./stub.js";

const FIRST = { provider: "GROQ", model: "m", temp: 0.5 };
const SECOND = { provider: "GEMINI", model: "n", temp: 1 };

/**
 * Runs /fav in a session that uses the model "current" of GROQ.
 * @param {unknown} favorites - Saved setting.
 * @param {string} [action] - Argument of the command.
 * @param {() => Promise<void>} [switchProvider] - What happens when the model changes.
 * @returns {Promise<{shown: string[], saved: Array}>} What the user sees, and the settings that were saved.
 */
async function runFav(favorites, action, switchProvider = async () => {}) {
  const shown = [];
  const saved = [];
  const settings = { favorites, provider: "GROQ" };
  /**
   * @param {string} key - Setting.
   * @param {unknown} value - New value.
   */
  const save = (key, value) => {
    saved.push([key, value]);
  };
  const manager = {
    assistant: { currentModel: "current" },
    model: { temperature: 0.7 },
    configManager: {
      get(key, fallback) {
        return settings[key] ?? fallback;
      },
      save,
    },
    saveConfig: save,
    switchProvider,
  };
  const ui = {
    displayInfo(text) {
      shown.push(text);
    },
    displayError(text) {
      shown.push(`Error: ${text}`);
    },
    displayMenu(title, items) {
      shown.push(title, ...items);
    },
  };
  await FavoriteCommands.handleFav(stub(manager), stub(ui), action ? ["/fav", action] : ["/fav"]);
  return { shown, saved };
}

test("/fav lists the saved models", async () => {
  const { shown, saved } = await runFav([FIRST, SECOND]);
  assert.deepEqual(shown, ["Favorite Models", "m (GROQ) [Temp: 0.5]", "n (GEMINI) [Temp: 1]"]);
  assert.deepEqual(saved, []);
});

[undefined, [], "GROQ", { provider: "GROQ" }, null].forEach((favorites) => {
  test(`/fav works without a list of favorites: ${JSON.stringify(favorites)}`, async () => {
    assert.match((await runFav(favorites)).shown[0], /No favorite models saved/);
    const { saved } = await runFav(favorites, "+");
    assert.deepEqual(saved, [["favorites", [{ provider: "GROQ", model: "current", temp: 0.7 }]]]);
  });
});

test("/fav + adds the model in use only once, and leaves the others", async () => {
  const favorites = [FIRST];
  const { shown, saved } = await runFav(favorites, "+");
  assert.deepEqual(saved, [["favorites", [FIRST, { provider: "GROQ", model: "current", temp: 0.7 }]]]);
  assert.deepEqual(shown, ["Added to favorites: GROQ | current"]);
  assert.deepEqual(favorites, [FIRST], "nothing changes until it is saved");
  assert.deepEqual(await runFav(saved[0][1], "+"), { shown: ["Model already in favorites."], saved: [] });
});

test("/fav -<n> removes that model", async () => {
  const { shown, saved } = await runFav([FIRST, SECOND], "-0");
  assert.deepEqual(saved, [["favorites", [SECOND]]]);
  assert.deepEqual(shown, ["Removed from favorites: m"]);
});

test("/fav <n> starts using that model, also in the next sessions", async () => {
  const requested = [];
  const { shown, saved } = await runFav([FIRST, SECOND], "1", async (...args) => {
    requested.push(...args);
  });
  assert.deepEqual(requested, [{ providerId: "GEMINI", modelName: "n", temp: 1 }]);
  assert.deepEqual(Object.fromEntries(saved), { provider: "GEMINI", model_name: "n", default_temperature: 1 });
  assert.deepEqual(shown, ["Loaded favorite 1: GEMINI | n | Temp: 1"]);
});

test("/fav <n> shows why the favorite could not be loaded, and saves nothing", async () => {
  const { shown, saved } = await runFav([FIRST], "0", async () => {
    throw new Error("credential is missing");
  });
  assert.deepEqual({ shown, saved }, { shown: ["Error: Could not load favorite: credential is missing"], saved: [] });
});

["2", "-2", "x", "-x", "--1"].forEach((action) => {
  test(`/fav ${action} does not exist, so nothing changes`, async () => {
    const { shown, saved } = await runFav([FIRST, SECOND], action);
    assert.match(shown.join(), /^Error: Favorite index not found/);
    assert.deepEqual(saved, []);
  });
});
