import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ManagedMcpConfigSchema } from "@getpaseo/protocol/managed-mcp";

// This process connects one stdio-only client to one remote service. Forward
// JSON-RPC both ways, including resources, prompts and server notifications.
const config = ManagedMcpConfigSchema.parse(JSON.parse(process.env.PASEO_MCP_REMOTE!));
delete process.env.PASEO_MCP_REMOTE;
if (config.type === "stdio") throw new Error("Expected a remote MCP service");
const { headers, url } = config;
const remote =
  config.type === "http"
    ? new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } })
    : new SSEClientTransport(new URL(url), {
        requestInit: { headers },
        eventSourceInit: {
          fetch: (target, init) =>
            fetch(target, { ...init, headers: { ...init?.headers, ...headers } }),
        },
      });
const local = new StdioServerTransport();
function stop() {
  void remote.close().finally(() => process.exit(0));
}
// The SDK transport interface exposes callback slots, not an EventTarget.
/* eslint-disable unicorn/prefer-add-event-listener */
local.onclose = stop;
process.stdin.once("end", stop);
remote.onclose = () => process.exit(0);
remote.onmessage = (message) => {
  void local.send(message);
};
local.onmessage = (message) => {
  void remote.send(message).catch(() => {
    if ("id" in message && "method" in message)
      void local.send({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32000, message: "MCP transport failed" },
      });
  });
};
/* eslint-enable unicorn/prefer-add-event-listener */
await remote.start();
await local.start();
