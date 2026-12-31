import { fileURLToPath } from "node:url";
import type { McpServerConfig } from "./agent-sdk-types.js";

export function asManagedStdio(
  config: Exclude<McpServerConfig, { type: "stdio" }>,
): McpServerConfig {
  const dev = import.meta.url.endsWith(".ts");
  const file = fileURLToPath(
    new URL(dev ? "./managed-mcp-relay.ts" : "./managed-mcp-relay.js", import.meta.url),
  );
  return {
    type: "stdio",
    ...(config.alwaysLoad ? { alwaysLoad: true } : {}),
    command: process.execPath,
    args: dev ? ["--import", import.meta.resolve("tsx"), file] : [file],
    env: { ELECTRON_RUN_AS_NODE: "1", PASEO_MCP_REMOTE: JSON.stringify(config) },
  };
}
