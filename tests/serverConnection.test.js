import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { startChat } from "./terminalHarness.js";

const CONFIG = ".paser-mini/config/mcp.json";
const CTRL_C = "\x03";
/** It never answers, like a server that is waiting for something. */
const SILENT = { command: "sleep", args: ["300"] };

/**
 * @param {object} mcpServers - Servers.
 * @returns {Record<string, string>} Files of a project that has them.
 */
const projectWith = (mcpServers) => ({ [CONFIG]: JSON.stringify({ mcpServers }) });

test(
  "the chat says which server fails, and Ctrl+C goes on without one that does not answer",
  { timeout: 20000 },
  async (t) => {
    const files = projectWith({
      slow: { command: "sh", args: ["-c", "sleep 1"] },
      silent: { ...SILENT, enabled: false },
    });
    const ready = /Connecting to the MCP server slow\. Ctrl\+C exits\./;
    const h = await startChat(t, [], { args: ["--trust-project"], files, ready });
    // What is typed meanwhile waits for the conversation.
    h.process.write("typed");
    await h.until(/^✖ MCP server 'slow' is not connected: [^\n]+\n(ies again\.\n)?> typed$/, () => h.screen);
    h.process.write("\x15");
    h.type("/mcp on 2");
    await h.until(/Connecting to the MCP server silent\. Ctrl\+C stops it\.$/, () => h.screen);
    h.process.write(CTRL_C);
    await h.until(/'silent' is not connected: interrupted\. \/reload tries again\.\n>$/, () => h.screen);
    h.type("/mcp");
    await h.until(
      /\[NOT CONNECTED\] slow [^\n]+\n\[2\] \[NOT CONNECTED\] silent \(sleep 300\): interrupted\n[^\n]*\n>$/,
      () => h.screen,
    );
  },
);

test("Ctrl+C while a server connects at the start exits, and leaves nothing behind", { timeout: 20000 }, async (t) => {
  const ready = /Connecting to the MCP server silent/;
  const h = await startChat(t, [], { args: ["--trust-project"], files: projectWith({ silent: SILENT }), ready });
  h.process.write("typed");
  await h.until(/Ctrl\+C exits\.\n> typed$/, () => h.screen);
  h.process.write(CTRL_C);
  assert.equal((await h.exit).exitCode, 130);
  assert.equal(h.screen.trim(), "Paser Mini interrupted");
});

test("Ctrl+C declines the question about a new server", { timeout: 20000 }, async (t) => {
  const h = await startChat(t, []);
  await fs.writeFile(path.join(h.project, CONFIG), projectWith({ silent: SILENT })[CONFIG]);
  h.type("/reload");
  await h.until(/MCP server "silent": runs sleep 300[^]*❯$/, () => h.screen);
  h.process.write(`y${CTRL_C}`);
  await h.until(/Ignored in this session: MCP server "silent"[^]*\n>$/, () => h.screen);
  h.type("/mcp");
  await h.until(/\[1\] \[NOT APPROVED\] silent \(sleep 300\)\n[^\n]*\n>$/, () => h.screen);
});
