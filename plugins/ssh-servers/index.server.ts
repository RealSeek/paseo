import { randomUUID } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import {
  answer,
  commandInput,
  connect,
  destination,
  manage,
  profile,
  watch,
  type Approval,
  type Snapshot,
} from "./shared/contracts.js";
import { execute, Login } from "./server/transport.js";

const savedProfile = profile.extend({ onDemand: z.literal(true).optional() });
type SavedProfile = z.infer<typeof savedProfile>;

export default async function contribute(server: PluginServerContext) {
  const file = join(server.dataDir, "servers.json");
  const raw = await readFile(file, "utf8").catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return "[]";
    throw err;
  });
  const profiles = new Map(
    z
      .array(savedProfile)
      .parse(JSON.parse(raw))
      .map((p) => [p.name, p]),
  );
  const logins = new Map<string, Login>();
  const sessions = new Map<string, Login>();
  const hidden = new Map<string, Set<string>>();
  const pending = new Map<string, { request: Approval; decide(allow: boolean): void }>();
  const running = new Map<string, { request: Approval; stop: AbortController }>();
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const send of listeners) send();
  };
  const disconnected = new Set<string>();
  const unlocked = (p: SavedProfile) =>
    p.auth === "openssh" || sessions.has(p.name) || (!!p.onDemand && !disconnected.has(p.name));
  let writing = false;

  function settle(id: string, allow: boolean) {
    const item = pending.get(id);
    if (!item) return false;
    pending.delete(id);
    item.decide(allow);
    notify();
    return true;
  }

  function requestApproval(request: Approval, signal: AbortSignal) {
    signal.throwIfAborted();
    const cancel = () => settle(request.id, false);
    const timer = setTimeout(cancel, 120_000);
    return new Promise<boolean>((decide) => {
      pending.set(request.id, { request, decide });
      signal.addEventListener("abort", cancel, { once: true });
      notify();
    }).finally(() => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
    });
  }

  function cancelCalls(name?: string, agentId?: string) {
    for (const { request } of pending.values()) {
      if ((!name || request.server === name) && (!agentId || request.agentId === agentId))
        settle(request.id, false);
    }
    for (const { request, stop } of running.values()) {
      if ((!name || request.server === name) && (!agentId || request.agentId === agentId))
        stop.abort();
    }
  }

  function disconnect(name: string) {
    cancelCalls(name);
    const previous = sessions.get(name);
    sessions.delete(name);
    previous?.cancel();
  }

  async function replace(previous: SavedProfile | undefined, next?: SavedProfile) {
    if (writing) throw new Error("Another SSH connection is being saved. Try again.");
    if (previous && profiles.get(previous.name) !== previous)
      throw new Error("SSH connection changed. Reopen it.");
    if (next && next.name !== previous?.name && profiles.has(next.name))
      throw new Error("SSH server name already exists.");
    writing = true;
    try {
      const rows = [...profiles.values()].filter((p) => p !== previous);
      if (next) rows.push(next);
      await writeFile(file + ".tmp", JSON.stringify(rows, null, 2), { mode: 0o600 });
      await rename(file + ".tmp", file);
      if (previous) {
        disconnect(previous.name);
        disconnected.delete(previous.name);
        profiles.delete(previous.name);
        for (const names of hidden.values()) {
          if (names.delete(previous.name) && next) names.add(next.name);
        }
      }
      if (next) profiles.set(next.name, next);
      notify();
    } finally {
      writing = false;
    }
  }

  server.handle(watch, ({ agentId, approvalsOnly }, { push }) => {
    const send = () => {
      const snapshot: Snapshot = {
        profiles: approvalsOnly
          ? []
          : [...profiles.values()].map((p) =>
              Object.assign({}, p, {
                onDemand: !!p.onDemand && !sessions.has(p.name) && unlocked(p),
                unlocked: unlocked(p),
                enabled: !!agentId && !hidden.get(agentId)?.has(p.name),
              }),
            ),
        pending: [...pending.values()]
          .map((item) => item.request)
          .filter((item) => item.agentId === agentId),
      };
      void push(snapshot).catch(() => listeners.delete(send));
    };
    listeners.add(send);
    send();
    return () => {
      listeners.delete(send);
    };
  });

  server.handle(connect, async ({ profile: p, original, secret, save }, { account }) => {
    const previous = original ? profiles.get(original) : undefined;
    if (original && !previous) throw new Error("Unknown SSH connection");
    if (
      previous &&
      previous.host === p.host &&
      (previous.port ?? 22) === (p.port ?? 22) &&
      previous.fingerprint &&
      p.auth !== "openssh"
    ) {
      p.fingerprint = previous.fingerprint;
    }
    if (p.auth === "openssh") {
      delete p.fingerprint;
      const test = await execute(p, undefined, "echo paseo-ssh-ok", AbortSignal.timeout(18_000));
      if (test.exitCode !== 0 || !test.output.includes("paseo-ssh-ok"))
        throw new Error(test.output.slice(0, 500) || "OpenSSH connection failed");
      if (save) await replace(previous, p);
      return { status: "connected" as const };
    }
    const login = new Login(
      account.id,
      async (client) => {
        if (!save) {
          client.end();
          return;
        }
        const onDemand = p.auth === "agent" || (p.auth === "key" && !secret);
        await replace(previous, onDemand ? { ...p, onDemand: true } : p);
        if (logins.has(login.id)) sessions.set(p.name, login);
        notify();
      },
      () => {
        logins.delete(login.id);
        if (sessions.get(p.name) === login) {
          sessions.delete(p.name);
          cancelCalls(p.name);
          notify();
        }
      },
    );
    logins.set(login.id, login);
    try {
      return await login.start(p, secret);
    } catch (error) {
      login.cancel();
      throw error;
    }
  });

  server.handle(answer, async ({ id, answers }, { account }) => {
    const login = logins.get(id);
    if (!login || login.owner !== account.id) throw new Error("SSH challenge expired");
    if (answers) return login.answer(answers);
    login.cancel();
    return null;
  });

  server.handle(manage, async (input) => {
    if (input.action === "decide") {
      if (!settle(input.id, input.allow)) throw new Error("SSH request already settled");
    } else {
      const p = profiles.get(input.name);
      if (!p) throw new Error("Unknown SSH connection");
      switch (input.action) {
        case "remove":
          await replace(p);
          break;
        case "lock":
          disconnected.add(p.name);
          disconnect(p.name);
          break;
        case "visibility":
          if (input.enabled) hidden.get(input.agentId)?.delete(p.name);
          else {
            const names = hidden.get(input.agentId) ?? new Set<string>();
            hidden.set(input.agentId, names.add(p.name));
            cancelCalls(p.name, input.agentId);
          }
          break;
      }
    }
    notify();
    return { ok: true as const };
  });

  async function runApproved(request: Approval, p: SavedProfile, signal: AbortSignal) {
    const { server: name, command, timeoutSeconds } = request;
    const stop = new AbortController();
    running.set(request.id, { request, stop });
    const execution = AbortSignal.any([
      signal,
      stop.signal,
      AbortSignal.timeout(timeoutSeconds * 1000),
    ]);
    const session = sessions.get(name);
    // Only reconnect after this command was approved. A temporary connection
    // belongs to this call, so cancellation cannot close another call's channel.
    const temporary = !session && p.onDemand ? new Login(request.agentId) : undefined;
    const abortLogin = () => temporary?.cancel();
    try {
      if (temporary) {
        execution.throwIfAborted();
        execution.addEventListener("abort", abortLogin, { once: true });
        const login = await temporary.start(p, undefined, execution);
        if (login.status !== "connected")
          throw new Error("Reconnect and verify the host in SSH server settings.");
      }
      const result = await execute(p, session?.client ?? temporary?.client, command, execution);
      return {
        isError: result.exitCode !== 0,
        text: JSON.stringify(result),
        structuredContent: result,
      };
    } finally {
      execution.removeEventListener("abort", abortLogin);
      temporary?.cancel();
      running.delete(request.id);
    }
  }

  const list = defineAgentTool({
    name: "ssh_list_servers",
    description:
      "For remote server tasks, discover configured Paseo SSH targets and readiness before using ssh_execute. Ask which server if ambiguous. Never ask for credentials in chat.",
    input: z.object({}),
    execute(_input, { agent }) {
      const servers = [...profiles.values()]
        .filter((p) => !hidden.get(agent.id)?.has(p.name))
        .map((p) => ({ name: p.name, ready: unlocked(p) }));
      return {
        text: servers.length
          ? JSON.stringify({ servers })
          : "No saved SSH servers visible. Ask the user to add or show a server in SSH server settings.",
        structuredContent: { servers },
      };
    },
  });
  const run = defineAgentTool({
    name: "ssh_execute",
    description:
      "Run one approved command on a saved Paseo server from ssh_list_servers. Use successive calls for multi-step tasks. Each call starts a fresh remote shell. Check exitCode, output and truncated. Never include credentials.",
    input: commandInput,
    async execute({ server: name, command, timeoutSeconds = 60 }, { agent, signal }) {
      if (!command.trim() || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(command))
        throw new Error("Use a single line without control characters.");
      const p = profiles.get(name);
      if (!p || hidden.get(agent.id)?.has(name))
        throw new Error("Unknown server. Check ssh_list_servers.");
      if (!unlocked(p))
        throw new Error(
          "Ask the user to reconnect this server in SSH server settings. Do not ask for credentials.",
        );
      const request = {
        id: randomUUID(),
        agentId: agent.id,
        server: name,
        destination: destination(p),
        command,
        timeoutSeconds,
      };
      const allowed = await requestApproval(request, signal);
      if (!allowed || profiles.get(name) !== p || hidden.get(agent.id)?.has(name) || !unlocked(p))
        throw new Error("SSH command declined or expired. Do not retry automatically.");
      return runApproved(request, p, signal);
    },
  });
  server.addHook("agent.open.before", async ({ request }) => {
    if (request.background || request.purpose !== "interactive" || !request.capabilities.tools)
      return;
    const tools = [list, run].filter(
      (tool) => !request.capabilities.disabledTools.includes(tool.name),
    );
    if (!tools.length) return;
    return {
      ...request,
      tools: [...request.tools, ...tools],
    };
  });
  server.addHook("agent.close.after", async ({ agent }) => {
    hidden.delete(agent.id);
    cancelCalls(undefined, agent.id);
  });
  return () => {
    for (const name of profiles.keys()) disconnect(name);
    for (const login of logins.values()) login.cancel();
    listeners.clear();
  };
}
