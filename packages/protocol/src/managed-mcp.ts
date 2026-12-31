import { z } from "zod";

const name = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]{1,64}$/)
  .refine(
    (value) => !["paseo", "__proto__", "constructor", "prototype"].includes(value.toLowerCase()),
    "Reserved MCP server name",
  );
const fields = { alwaysLoad: z.boolean().optional() };
const remote = {
  ...fields,
  url: z.url({ protocol: /^https?$/ }),
  headers: z.record(z.string().min(1), z.string()).optional(),
};
export const ManagedMcpConfigSchema = z.discriminatedUnion("type", [
  z.strictObject({
    ...fields,
    type: z.literal("stdio"),
    command: z.string().trim().min(1),
    args: z.array(z.string()).optional(),
    env: z.record(z.string().min(1), z.string()).optional(),
  }),
  z.strictObject({ ...remote, type: z.literal("http") }),
  z.strictObject({ ...remote, type: z.literal("sse") }),
]);
export const ManagedMcpServiceSchema = z.object({
  name,
  enabled: z.boolean(),
  config: ManagedMcpConfigSchema,
});
export type ManagedMcpService = z.infer<typeof ManagedMcpServiceSchema>;
export const ManagedMcpSnapshotSchema = z.object({
  revision: z.string(),
  services: z.array(ManagedMcpServiceSchema),
});
export type ManagedMcpSnapshot = z.infer<typeof ManagedMcpSnapshotSchema>;

export const ManagedMcpActionSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("read") }),
  z.object({
    op: z.literal("save"),
    revision: z.string(),
    services: z.array(ManagedMcpServiceSchema).max(100),
  }),
  z.object({ op: z.literal("test"), config: ManagedMcpConfigSchema }),
]);
export type ManagedMcpAction = z.infer<typeof ManagedMcpActionSchema>;
export const ManagedMcpRequestSchema = z.object({
  type: z.literal("managed_mcp.request"),
  requestId: z.string(),
  action: ManagedMcpActionSchema,
});
export const ManagedMcpResponseSchema = z.object({
  type: z.literal("managed_mcp.response"),
  payload: z.object({
    requestId: z.string(),
    error: z.string().nullable(),
    snapshot: ManagedMcpSnapshotSchema.optional(),
    tools: z.array(z.string()).optional(),
  }),
});
