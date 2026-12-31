import { PARENT_AGENT_ID_LABEL } from "@getpaseo/protocol/agent-labels";
import type { AgentManager } from "../agent-manager.js";
import { addModelVisibleStructuredContent } from "./paseo-tool-serialization.js";
import type { PaseoToolDefinition, PaseoToolResult } from "./types.js";

// A coordinator may have several simultaneous MCP connections. Reserve the
// slot before the asynchronous launch, until the child appears in the manager.
const starting = new Map<string, number>();
const declined = (text: string): PaseoToolResult => ({
  isError: true,
  content: [{ type: "text", text }],
});

/** Bind the built-in team's launch hook to the caller's own filtered tools. */
export function attachTeamTools(
  manager: AgentManager,
  agentId: string,
  tools: Map<string, PaseoToolDefinition>,
): string | undefined {
  const brief = tools.get("team_brief")!;
  const create = tools.get("create_agent");
  const list = tools.get("list_agents");
  const profiles = tools.get("list_profiles");
  if (!create || !list || !profiles || !tools.has("send_agent_prompt")) {
    tools.delete("team_brief");
    return;
  }
  const isMember = () => !!manager.getAgent(agentId)?.labels?.[PARENT_AGENT_ID_LABEL];
  tools.set(brief.name, {
    ...brief,
    async handler(input, context) {
      const result = await brief.handler(input, context);
      if (result.isError || isMember()) return result;
      const [members, selection] = await Promise.all([
        list.handler({ labels: { [PARENT_AGENT_ID_LABEL]: agentId } }, context),
        profiles.handler({}, context),
      ]);
      if (members.isError) return members;
      if (selection.isError) return selection;
      return addModelVisibleStructuredContent({
        content: [],
        structuredContent: {
          context: result.structuredContent,
          members: members.structuredContent,
          selection: selection.structuredContent,
        },
      });
    },
  });
  tools.set(create.name, {
    ...create,
    async handler(input, context) {
      if (isMember()) return declined("Ask the coordinator to assign any additional work.");
      const busy = manager
        .listAgents()
        .filter(
          (agent) =>
            agent.labels?.[PARENT_AGENT_ID_LABEL] === agentId &&
            (agent.lifecycle === "running" || agent.lifecycle === "initializing"),
        ).length;
      const pending = starting.get(agentId) ?? 0;
      if (busy + pending >= 2)
        return declined("Two teammates are active. Wait for a result before starting more work.");
      starting.set(agentId, pending + 1);
      try {
        return await create.handler(input, context);
      } finally {
        const remaining = starting.get(agentId)! - 1;
        if (remaining) starting.set(agentId, remaining);
        else starting.delete(agentId);
      }
    },
  });
  return brief.description;
}
