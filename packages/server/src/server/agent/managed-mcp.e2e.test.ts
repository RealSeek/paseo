import { test, expect } from "vitest";
import { createTestPaseoDaemon } from "../test-utils/paseo-daemon.js";
import { DaemonClient } from "../test-utils/daemon-client.js";
import { createTestAgentClient } from "../test-utils/fake-agent-client.js";
import type { AgentLaunchContext, AgentSessionConfig } from "./agent-sdk-types.js";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const serverScript = `
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
 const msg=JSON.parse(line);
 if(msg.id===undefined)return;
 const responses={
  "initialize":{protocolVersion:msg.params?.protocolVersion,capabilities:{tools:{}},serverInfo:{name:"fixture",version:"1"}},
  "tools/list":msg.params?.cursor?{tools:[{name:"echo",inputSchema:{type:"object",properties:{value:{type:"string"}}}}]}:{tools:[{name:"hello",inputSchema:{type:"object"}}],nextCursor:"page2"},
  "tools/call":{content:[{type:"text",text:process.env.PREFIX+msg.params?.arguments?.value}]}
 };
 console.log(JSON.stringify({id:msg.id,jsonrpc:"2.0",result:responses[msg.method]}))
})`;
test("shared MCP follows launches, precedence, idle changes and Pi runtime detection without persisting agent secrets", async () => {
  const launches: { config: AgentSessionConfig; context?: AgentLaunchContext }[] = [];
  const provider = (name: string, supportsMcpServers = true) =>
    createTestAgentClient(name, {
      supportsMcpServers,
      capabilities: { supportsNativePaseoTools: name === "pi" },
      onLaunch: (entry) => {
        launches.push(entry);
      },
    });
  // Pi reports MCP support only after the first launch with servers.
  const unconfiguredPi = provider("pi", false);
  const configuredPi = provider("pi");
  unconfiguredPi.resumeSession = configuredPi.resumeSession.bind(configuredPi);
  const daemon = await createTestPaseoDaemon({
    pluginsEnabled: false,
    agentClients: {
      codex: provider("codex"),
      claude: provider("claude"),
      pi: unconfiguredPi,
      dsh: provider("dsh"),
    },
  });
  const client = new DaemonClient({
    url: `ws://127.0.0.1:${daemon.port}/ws`,
    appVersion: "0.23.2",
  });
  const manager = daemon.daemon.agentManager;
  const cwd = daemon.workDir;
  try {
    await client.connect();
    const a = await manager.createAgent({ provider: "codex", cwd }, undefined, {});
    const pi = await manager.createAgent({ provider: "pi", cwd }, undefined, {});
    const { snapshot } = await client.managedMcp({ op: "read" });
    const config = {
      type: "stdio" as const,
      command: process.execPath,
      args: ["-e", serverScript],
      env: { PREFIX: "fixture-private-" },
    };
    const service = { name: "sample", enabled: true, config };
    const { snapshot: saved } = await client.managedMcp({
      op: "save",
      revision: snapshot!.revision,
      services: [service],
    });
    expect((await client.managedMcp({ op: "test", config })).tools).toEqual(["hello", "echo"]);
    await expect(
      client.managedMcp({ op: "save", revision: snapshot!.revision, services: [] }),
    ).rejects.toThrow(/changed/);
    expect(launches[0].config.mcpServers?.sample).toBeUndefined();
    await client.sendMessage(a.id, "Hello", { activeTurnBehavior: "steer" });
    await expect
      .poll(() => launches.at(-1)?.config.mcpServers?.sample, { timeout: 10000 })
      .toEqual(config);
    expect(manager.getAgent(a.id)?.config.mcpServers?.sample).toBeUndefined();
    expect(JSON.stringify(manager.getAgent(a.id)?.persistence)).not.toContain("fixture-private");
    const b = await manager.createAgent({ provider: "claude", cwd }, undefined, {});
    expect(launches.at(-1)?.config.mcpServers?.sample).toEqual(config);
    const custom = { type: "http" as const, url: "http://127.0.0.1:1/mcp" };
    const explicit = await manager.createAgent(
      { provider: "dsh", cwd, mcpServers: { sample: custom } },
      undefined,
      {},
    );
    expect(launches.at(-1)?.config.mcpServers?.sample).toEqual(custom);
    await client.sendMessage(pi.id, "Hello", { activeTurnBehavior: "steer" });
    await expect.poll(() => launches.at(-1)?.config.provider, { timeout: 10_000 }).toBe("pi");
    expect(launches.at(-1)?.config.mcpServers?.sample).toEqual(config);
    expect(launches.at(-1)?.context?.paseoTools?.tools.has("mcp__sample__echo")).not.toBe(true);
    await manager.closeAgent(b.id);
    await client.managedMcp({
      op: "save",
      revision: saved!.revision,
      services: [{ ...service, enabled: false }],
    });
    await manager.resumeAgentFromPersistence(b.persistence!, b.config, b.id);
    expect(launches.at(-1)?.config.mcpServers?.sample).toBeUndefined();
    expect(manager.managedMcp?.stale(explicit.id)).toBe(false);
    expect(manager.managedMcp?.stale(a.id)).toBe(true);
    const file = JSON.parse(await readFile(join(daemon.paseoHome, "managed-mcp.json"), "utf8"));
    expect(file.services[0].enabled).toBe(false);
  } finally {
    await client.close();
    await daemon.close();
  }
});
