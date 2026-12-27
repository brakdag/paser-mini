import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import mcpManager, { McpManager } from "../src/infrastructure/mcpManager.js";
import { generateSystemInstruction } from "../src/infrastructure/registry.js";
import SmartToolParser from "../src/core/smartParser.js";

test("B01 MCP tool descriptions reach the prompt and do not become arguments", async (t) => {
  t.mock.method(Client.prototype, "connect", async () => {});
  t.mock.method(Client.prototype, "close", async () => {});
  t.mock.method(Client.prototype, "listTools", async () => ({
    tools: [
      {
        name: "price",
        description: "Costs $& in\nUSD. More detail",
        inputSchema: { type: "object", properties: { item: {}, amount: { type: "integer" } }, required: ["item"] },
      },
      { name: "ping", description: "Checks the server", inputSchema: { type: "object" } },
    ],
  }));
  const manager = new McpManager({
    createStdioTransport() {
      return { stderr: new PassThrough() };
    },
  });
  await manager.connectServer("shop", { command: "fake" });
  const prompt = generateSystemInstruction(["mcp_shop_price", "mcp_shop_ping"], manager.getSchemas());
  assert.match(prompt, /mcp_shop_price\(item, amount\?: number\) Costs \$& in USD\n/);
  assert.match(prompt, /mcp_shop_ping\(\) Checks the server/);

  t.mock.method(mcpManager, "getSchemas", () => manager.getSchemas());
  const parser = new SmartToolParser();
  assert.deepEqual(parser.parseCall('mcp_shop_price("tea")').data.args, { item: "tea" });
  assert.match(parser.parseCall('mcp_shop_ping("extra")').error, /at most 0 arguments, got 1\. Use mcp_shop_ping\(\)$/);
  assert.match(parser.parseCall("mcp_shop_price(1 + 1)").error, /\. Use mcp_shop_price\(item, amount\?: number\)$/);
  await manager.shutdown();
});
