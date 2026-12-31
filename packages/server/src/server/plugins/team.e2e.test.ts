import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { settingsRpc } from "@getpaseo/plugin";
import { expect, test } from "vitest";
import type { AgentLaunchContext, AgentSessionConfig } from "../agent/agent-sdk-types.js";
import { DaemonClient } from "../test-utils/daemon-client.js";
import { createTestAgentClient } from "../test-utils/fake-agent-client.js";
import { createTestPaseoDaemon } from "../test-utils/paseo-daemon.js";
import { BuiltinPluginLoader } from "./builtin/index.js";

const root = fileURLToPath(new URL("../../../../../plugins/", import.meta.url));
const version = "0.23.2";

test("team hook coordinates distinct providers, reuses members and limits delegation", async () => {
  const launches = new Map<string, { config: AgentSessionConfig; context: AgentLaunchContext }>();
  const prompts: unknown[] = [];
  let finish!: () => void;
  const blocked = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const provider = (id: string) =>
    createTestAgentClient(id, {
      capabilities: { supportsNativePaseoTools: true },
      onLaunch({ config, context }) {
        launches.set(context!.agentId!, { config, context: context! });
      },
      onStartTurn(input) {
        prompts.push(input);
      },
      beforeTurnComplete: async () => blocked,
    });
  const daemon = await createTestPaseoDaemon({
    daemonVersion: version,
    builtinPlugins: new BuiltinPluginLoader(root, ["paseo-team"]),
    agentClients: { codex: provider("codex"), claude: provider("claude") },
    agentProfiles: [
      {
        id: "design",
        name: "Designer",
        provider: "claude",
        model: "sonnet",
        notes: "UI",
        modeId: "default",
      },
    ],
  });
  const client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws`, appVersion: version });
  const manager = daemon.daemon.agentManager;
  try {
    await client.connect();
    const { workspace } = await client.createWorkspace({
      source: { kind: "directory", path: daemon.workDir },
    });
    const start = (background = false) =>
      manager.createAgent({ provider: "codex", cwd: daemon.workDir }, undefined, {
        workspaceId: workspace!.id,
        background,
      });
    const agent = await start();
    const launch = launches.get(agent.id)!;
    expect(launch.config.daemonAppendSystemPrompt).toContain("team_brief");
    const tools = launch.context.paseoTools!;
    const brief = async () => (await tools.executeTool("team_brief", {})).structuredContent;
    expect(await brief()).toMatchObject({
      context: { mode: "auto", role: "coordinator", agentId: agent.id },
      selection: { profiles: [{ provider: "claude", model: "sonnet", notes: "UI" }] },
      members: { totalCount: 0 },
    });
    const assign = (title: string) =>
      tools.executeTool("create_agent", {
        title,
        provider: "claude/sonnet",
        settings: { modeId: "default" },
        initialPrompt: title,
      });
    const [first, second, overflow] = await Promise.all([
      assign("UI"),
      assign("Tests"),
      assign("Extra"),
    ]);
    expect(first.structuredContent).toMatchObject({
      type: "claude",
      detached: false,
      subscribed: true,
    });
    expect(second.structuredContent).toMatchObject({ type: "claude", subscribed: true });
    expect(overflow.isError).toBe(true);
    const id = (first.structuredContent as { agentId: string }).agentId;
    const member = launches.get(id)!;
    expect(member.config.daemonAppendSystemPrompt).toContain("attached Paseo teammate");
    const memberTools = member.context.paseoTools!;
    expect((await memberTools.executeTool("team_brief", {})).structuredContent).toMatchObject({
      role: "member",
      parentAgentId: agent.id,
    });
    expect(
      (
        await memberTools.executeTool("create_agent", {
          provider: "codex/gpt-5.4",
          title: "Nested",
          initialPrompt: "Nested",
        })
      ).isError,
    ).toBe(true);
    await expect.poll(() => prompts.length, { timeout: 10_000 }).toBe(2);
    expect((await assign("Busy")).isError).toBe(true);
    expect(await brief()).toMatchObject({ members: { totalCount: 2 } });
    const followUp = await tools.executeTool("send_agent_prompt", {
      agentId: id,
      prompt: "Also check mobile",
      activeTurnBehavior: "queue",
    });
    expect(followUp.structuredContent).toMatchObject({ subscribed: true });
    const helper = await start(true);
    expect(launches.get(helper.id)!.context.paseoTools!.getTool("team_brief")).toBeUndefined();
    const rpc = settingsRpc("collaboration");
    let revision = "missing";
    for (const mode of ["team", "review", "manual"]) {
      const result = rpc.write.output.parse(
        await client.invokePluginRpc("paseo-team", rpc.write.name, { revision, values: { mode } }),
      );
      if (result.status !== "saved") throw new Error("Team settings update failed");
      revision = result.revision;
      const next = await start();
      const catalog = launches.get(next.id)!.context.paseoTools!;
      if (mode === "manual") {
        expect(catalog.getTool("team_brief")).toBeUndefined();
        expect(catalog.getTool("create_agent")?.name).toBe("create_agent");
        await manager.reloadAgentSession(agent.id);
        expect(launches.get(agent.id)!.config.daemonAppendSystemPrompt).toBeUndefined();
      } else {
        expect((await catalog.executeTool("team_brief", {})).structuredContent).toMatchObject({
          context: { mode },
        });
      }
    }
    await manager.setMetadata(agent.id, { "paseo-team.mode": "review" });
    await manager.reloadAgentSession(agent.id);
    expect(launches.get(agent.id)!.config.daemonAppendSystemPrompt).toContain("read-only");
    await manager.setMetadata(agent.id, { "paseo-team.mode": null });
    await manager.reloadAgentSession(agent.id);
    expect(launches.get(agent.id)!.context.paseoTools!.getTool("team_brief")).toBeUndefined();
  } finally {
    finish();
    await client.close();
    await daemon.close();
  }
});

test("MCP-only clients receive team instructions when orchestration is available", async () => {
  let config: AgentSessionConfig | undefined;
  const provider = createTestAgentClient("codex", {
    supportsMcpServers: true,
    capabilities: { supportsAppendSystemPrompt: false },
    onLaunch(launch) {
      config = launch.config;
    },
  });
  const daemon = await createTestPaseoDaemon({
    daemonVersion: version,
    mcpEnabled: true,
    agentClients: { codex: provider },
    builtinPlugins: new BuiltinPluginLoader(root, ["paseo-team"]),
  });
  const client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws`, appVersion: version });
  try {
    await client.connect();
    for (const enabled of [true, false]) {
      if (!enabled) await client.patchDaemonConfig({ tools: { groups: { orchestration: false } } });
      await daemon.daemon.agentManager.createAgent(
        { provider: "codex", cwd: daemon.workDir },
        undefined,
        {},
      );
      expect(config?.daemonAppendSystemPrompt).toBeUndefined();
      const server = config?.mcpServers?.paseo;
      if (server?.type !== "http") throw new Error("Missing agent MCP");
      const mcp = new Client({ name: "team-test", version: "1" });
      try {
        await mcp.connect(
          new StreamableHTTPClientTransport(new URL(server.url), {
            requestInit: { headers: server.headers },
          }),
        );
        expect(mcp.getInstructions()?.includes("team_brief") ?? false).toBe(enabled);
        expect((await mcp.listTools()).tools.some((tool) => tool.name === "team_brief")).toBe(
          enabled,
        );
        if (enabled)
          expect(
            (await mcp.callTool({ name: "team_brief", arguments: {} })).structuredContent,
          ).toMatchObject({ selection: { profiles: [] } });
      } finally {
        await mcp.close();
      }
    }
  } finally {
    await client.close();
    await daemon.close();
  }
});
