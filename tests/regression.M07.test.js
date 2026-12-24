import { test } from "node:test";
import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import McpCommands from "../src/core/commandHandlers/mcp.js";
import mcpManager from "../src/infrastructure/mcpManager.js";
import promptManager from "../src/core/systemPromptManager.js";

[true, false].forEach((connected) => {
  test(`M07 /mcp on reports the real connection state: ${connected}`, async (t) => {
    t.mock.method(fsp, "readFile", async () =>
      JSON.stringify({ mcpServers: { demo: { command: "fake", enabled: false } } }),
    );
    t.mock.method(fsp, "writeFile", async () => {});
    t.mock.method(mcpManager, "connectServer", async () => {
      if (connected) mcpManager.clients.set("demo", {});
      else mcpManager.errors.set("demo", "spawn fake ENOENT");
    });
    t.mock.method(promptManager, "rebuildCache", async () => ({
      systemInstruction: "",
      filteredTools: {},
      pureMode: false,
    }));
    t.mock.method(promptManager, "saveCache", () => {});
    t.after(() => {
      mcpManager.clients.delete("demo");
      mcpManager.errors.delete("demo");
    });
    const infos = [];
    const errors = [];
    const ui = {
      displayInfo(text) {
        infos.push(text);
      },
      displayError(text) {
        errors.push(text);
      },
    };
    await McpCommands.handleMcp(
      {
        async updateSystemContext() {
          return undefined;
        },
      },
      ui,
      "on 1",
    );
    if (connected) {
      assert.deepEqual(errors, []);
      assert.match(infos.at(-1), /now ENABLED/);
    } else {
      assert.match(errors[0], /enabled but not connected: spawn fake ENOENT/);
      assert.ok(!infos.some((text) => text.includes("now ENABLED")));
    }
  });
});
