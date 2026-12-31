import { expect, test } from "vitest";
import { parseServers, replaceServices, serviceFields, serviceJson } from "./managed-model";

test("the form round trips command arguments and headers without losing existing positions", () => {
  const [service] = parseServers(
    '{"command":"node","args":["a b"],"env":{"NAME":"A B"},"alwaysLoad":true}',
    "local",
    true,
  );
  const json = serviceJson(serviceFields(service.config));
  expect(parseServers(json, "local", true)).toEqual([service]);
  const [http] = parseServers(
    '{"url":"https://example.org/mcp","headers":{"X-Key":"demo"}}',
    "remote",
    false,
  );
  expect(JSON.parse(serviceJson(serviceFields(http.config))).headers).toEqual({ "X-Key": "demo" });
  const renamed = { ...service, name: "renamed" };
  expect(replaceServices([service, http], "local", [renamed])).toEqual([renamed, http]);
});

test("imports common MCP JSON, preserves argument boundaries and protects existing server names", () => {
  const map = {
    fs: { command: "node", args: ["a b", "--verbose"], env: { X: "1" } },
    docs: { url: "https://example.org/mcp", headers: { Authorization: "Bearer test" } },
  };
  const servers = parseServers(JSON.stringify({ mcpServers: map }), "", true);
  expect(servers).toEqual([
    { name: "fs", enabled: true, config: { type: "stdio", ...map.fs } },
    { name: "docs", enabled: true, config: { type: "http", ...map.docs } },
  ]);
  expect(() => replaceServices(servers, null, servers)).toThrow(/already exists/);
  expect(() => parseServers(JSON.stringify(map.fs), "paseo", true)).toThrow(/Reserved/);
  expect(() => parseServers('{"type":"http","url":"file:///test"}', "no", true)).toThrow();
  expect(replaceServices(servers, "fs", [])).toEqual([servers[1]]);
});
