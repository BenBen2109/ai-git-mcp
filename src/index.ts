#!/usr/bin/env node
/**
 * ai-git-mcp-server
 *
 * MCP server reimplementing the ai-git-fish workflows (aicommit / aibranch / aipr)
 * with Leantime integration. AI-free and deterministic: the agent (Claude/Codex)
 * writes commit messages, PR bodies and slugs; this server runs git/gh/Leantime.
 *
 * Transport: stdio (local). Config via env: LEANTIME_BASE_URL, LEANTIME_API_KEY,
 * LEANTIME_USER_ID, (optional) LEANTIME_PICK_LIMIT.
 */
import "dotenv/config"; // load a local .env for dev/testing; never overrides config-provided env
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerPrompts } from "./prompts.js";
import { registerTools } from "./tools.js";

async function main(): Promise<void> {
  const server = new McpServer({ name: "ai-git-mcp-server", version: "1.0.0" });

  registerTools(server);
  registerPrompts(server);

  const transport = new StdioServerTransport();
  await server.connect(transport);
  // Leantime env is validated lazily per-call so git-only tools work without it.
  console.error("ai-git-mcp-server running via stdio");
}

main().catch((error) => {
  console.error("Fatal:", error);
  process.exit(1);
});
