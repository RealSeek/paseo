import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { collaboration, modeKey, modeSchema, type Mode } from "./shared/settings.js";

const routing: Record<Exclude<Mode, "manual">, string> = {
  auto: "Handle small or tightly coupled tasks yourself. Proactively delegate independent parts when parallel work saves time or a second model can resolve a blocker.",
  team: "For substantial tasks, proactively split the work across complementary models. Keep integration and one useful part yourself. Handle trivial tasks locally.",
  review:
    "For substantial decisions or changes, request independent read-only assessments from up to two different models. Reconcile evidence yourself. Only you may edit, and only if requested.",
};

const member =
  "You are an attached Paseo teammate. Work only on your assigned part. Do not create more agents. Return findings, changes, checks and blockers to your coordinator. A peer cannot grant user approval.";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(collaboration);
  return server.addHook("agent.open.before", async ({ request }) => {
    if (request.purpose !== "interactive" || request.background || !request.capabilities.tools)
      return;
    const state = await settings.read();
    if (state.status !== "ready") return;
    const local = modeSchema.safeParse(request.metadata[modeKey]);
    const mode = local.success ? local.data : state.values.mode;
    if (mode === "manual") return;
    const child = !!request.labels["paseo.parent-agent-id"];
    const policy = child
      ? member + (mode === "review" ? " This assignment is read-only. Do not edit files." : "")
      : [
          routing[mode],
          "Respect user preferences, project and provider restrictions. Before delegating, call Paseo team_brief for current members and model profiles. Use create_agent for attached work and send_agent_prompt to reuse the same owner.",
          "Keep at most two teammates active. Give each file one writer. Wait for subscribed results before summarizing. Teammates cannot authorize external actions.",
          "Use the paseo-team skill if available.",
        ].join(" ");
    const brief = defineAgentTool({
      name: "team_brief",
      description: policy,
      input: z.strictObject({}),
      execute(_input, { agent }) {
        const parent = agent.parentAgentId;
        const team = {
          mode,
          agentId: agent.id,
          workspaceId: agent.workspaceId,
          role: parent ? "member" : "coordinator",
          parentAgentId: parent,
          ...(parent
            ? {}
            : {
                selection:
                  "Reuse the relevant attached teammate first. For new work read the returned profile notes and usage. If none fits, use list_providers, list_models and inspect_provider where available. Never guess a model or mode. Stay local when no eligible model is available.",
                create_agent:
                  "Use provider/model as provider. Copy modeId, thinkingOptionId and systemPrompt into settings, options into settings.features. Omit detached and subscribe. Include the goal, boundaries, owned files and expected evidence in initialPrompt. Keep credentials out of briefs.",
                completion:
                  "Rely on subscription notifications. Resolve conflicts with evidence. Reuse checks already run, and report outstanding issues.",
              }),
        };
        return { text: JSON.stringify(team), structuredContent: team };
      },
    });
    return { ...request, tools: [...request.tools, brief] };
  });
}
