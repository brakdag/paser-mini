import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ConfigManager from "../src/shared/configManager.js";
import UtilTools from "../src/tools/utilTools.js";

test("B05 the agent nickname survives later saves by the same session", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "paser-nickname-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const options = { globalDir: path.join(dir, "home"), localDir: path.join(dir, "project") };
  const config = new ConfigManager(options);
  const model = { nickname: "old" };
  const tools = new UtilTools();
  tools.setIdentityContext(model, (key, value) => config.save(key, value));
  await tools.setNickname("new");
  config.save("favorites", []);
  assert.equal(model.nickname, "new");
  assert.equal(new ConfigManager(options).get("agent_nickname"), "new");
});
