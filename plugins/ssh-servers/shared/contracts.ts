import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

const name = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[\p{L}\p{N}_.-]+$/u);
const hostname = z
  .string()
  .trim()
  .max(253)
  .regex(/^[a-zA-Z0-9_:][a-zA-Z0-9_.:%-]*$/);
const username = z
  .string()
  .trim()
  .max(128)
  .regex(/^[\p{L}\p{N}_.@\\-]*$/u);
const fingerprint = z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/);
export const profile = z.strictObject({
  name,
  host: hostname,
  user: username,
  port: z.number().int().min(1).max(65535).optional(),
  auth: z.enum(["openssh", "agent", "key", "password", "interactive"]),
  keyPath: z.string().trim().max(1024).optional(),
  fingerprint: fingerprint.optional(),
});
export type Profile = z.infer<typeof profile>;
export const commandInput = z.strictObject({
  server: z.string().min(1).max(64).describe("Exact name from ssh_list_servers"),
  command: z
    .string()
    .min(1)
    .max(8192)
    .describe("One remote shell command. Paseo applies the current agent's approval policy."),
  timeoutSeconds: z.number().int().min(1).max(300).optional(),
});
const approval = z.object({
  id: z.string(),
  agentId: z.string(),
  server: name,
  command: z.string(),
  destination: z.string(),
  timeoutSeconds: z.number(),
});
export type Approval = z.infer<typeof approval>;
export const watch = defineSubscription({
  name: "ssh.watch",
  permissions: ["daemon.manage"],
  input: z.object({ agentId: z.string().optional(), approvalsOnly: z.boolean().optional() }),
  event: z.object({
    canSavePasswords: z.boolean(),
    profiles: z.array(
      profile.extend({
        enabled: z.boolean(),
        unlocked: z.boolean(),
        onDemand: z.boolean(),
        passwordSaved: z.boolean(),
      }),
    ),
    pending: z.array(approval),
  }),
});
export type Snapshot = z.infer<typeof watch.event>;
export const connectionResult = z.discriminatedUnion("status", [
  z.object({ status: z.literal("verify"), fingerprint }),
  z.object({ status: z.literal("connected") }),
  z.object({ status: z.literal("challenge"), id: z.string(), prompts: z.array(z.string()) }),
]);
export type ConnectionResult = z.infer<typeof connectionResult>;
export const connect = defineRpc({
  name: "ssh.connect",
  permissions: ["daemon.manage"],
  input: z.strictObject({
    profile,
    original: name.optional(),
    secret: z.string().max(4096).optional(),
    rememberPassword: z.boolean().optional(),
    save: z.boolean(),
  }),
  output: connectionResult,
});
export const answer = defineRpc({
  name: "ssh.answer",
  permissions: ["daemon.manage"],
  input: z.object({ id: z.string(), answers: z.array(z.string().max(4096)).nullable() }),
  output: connectionResult.nullable(),
});
export const manage = defineRpc({
  name: "ssh.manage",
  permissions: ["daemon.manage"],
  input: z.discriminatedUnion("action", [
    z.object({ action: z.literal("remove"), name }),
    z.object({ action: z.literal("lock"), name }),
    z.object({ action: z.literal("forget"), name }),
    z.object({
      action: z.literal("visibility"),
      name,
      agentId: z.string().min(1),
      enabled: z.boolean(),
    }),
    z.object({ action: z.literal("decide"), id: z.string(), allow: z.boolean() }),
  ]),
  output: z.object({ ok: z.literal(true) }),
});

export function destination(p: Profile) {
  const host = p.host.includes(":") ? `[${p.host}]` : p.host;
  return `${p.user ? p.user + "@" : ""}${host}${p.port ? ":" + p.port : ""}`;
}
