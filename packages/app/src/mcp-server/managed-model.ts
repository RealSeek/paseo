import { ManagedMcpServiceSchema, type ManagedMcpService } from "@getpaseo/protocol/managed-mcp";
import { z } from "zod";

const object = z.record(z.string(), z.unknown());
export function parseServers(text: string, name: string, enabled: boolean): ManagedMcpService[] {
  const input = object.parse(JSON.parse(text));
  const entries = Object.hasOwn(input, "mcpServers")
    ? Object.entries(object.parse(input.mcpServers))
    : [[name, input] as const];
  if (!entries.length) throw new Error("mcpServers is empty");
  return entries.map(([key, raw]) => {
    const config = object.parse(raw);
    const type = config.type ?? (config.command ? "stdio" : "http");
    const entry = ManagedMcpServiceSchema.safeParse({
      name: key,
      enabled,
      config: { ...config, type },
    });
    if (!entry.success)
      throw new Error(
        entry.error.issues.map((issue) => issue.path.join(".") + " · " + issue.message).join("\n"),
      );
    return entry.data;
  });
}
export function replaceServices(
  current: ManagedMcpService[],
  original: string | null,
  entries: ManagedMcpService[],
) {
  const kept = current.filter((s) => s.name !== original);
  if (entries.some((service) => kept.some((s) => s.name === service.name)))
    throw new Error("MCP server name already exists");
  if (original && entries.length === 1)
    return current.map((service) => (service.name === original ? entries[0] : service));
  return [...kept, ...entries];
}

export function serviceFields(config: ManagedMcpService["config"]) {
  return {
    type: config.type,
    endpoint: config.type === "stdio" ? config.command : config.url,
    args: config.type === "stdio" ? JSON.stringify(config.args ?? []) : "[]",
    variables: JSON.stringify((config.type === "stdio" ? config.env : config.headers) ?? {}),
    alwaysLoad: config.alwaysLoad ?? false,
  };
}
export type ServiceFields = ReturnType<typeof serviceFields>;

export function serviceJson(fields: ServiceFields) {
  const { type, endpoint, alwaysLoad } = fields;
  const variables = JSON.parse(fields.variables.trim() || "{}");
  const value =
    type === "stdio"
      ? { command: endpoint, args: JSON.parse(fields.args.trim() || "[]"), env: variables }
      : { url: endpoint, headers: variables };
  return JSON.stringify({ type, ...value, alwaysLoad }, null, 2);
}
