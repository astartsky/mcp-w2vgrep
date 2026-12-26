import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

it("lists tools and reports invalid arguments over stdio", () => {
  const messages = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: {
      protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1" },
    } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: {
      name: "semantic_search", arguments: { query: "fear", model_path: "model.bin", context: -1 },
    } },
  ];
  // Compile here so that a direct vitest run never checks an old build.
  execFileSync(process.execPath, ["node_modules/typescript/bin/tsc"], { stdio: "inherit" });
  const stdout = execFileSync(process.execPath, ["dist/index.js"], {
    input: messages.map(message => JSON.stringify(message)).join("\n") + "\n",
    encoding: "utf8",
  });
  const replies = stdout.trim().split("\n").map(line => JSON.parse(line));
  expect(replies.find(reply => reply.id === 2).result.tools[0].inputSchema.properties.path.default).toBe("/search");
  expect(replies.find(reply => reply.id === 3).result.isError).toBe(true);
}, 30_000);
