import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Logger } from "pino";
import {
  ManagedMcpActionSchema,
  ManagedMcpSnapshotSchema,
  type ManagedMcpAction,
  type ManagedMcpSnapshot,
} from "@getpaseo/protocol/managed-mcp";
import type {
  AgentCapabilityFlags,
  AgentLaunchContext,
  AgentSessionConfig,
} from "./agent-sdk-types.js";
import { writePrivateFileAtomic } from "../private-files.js";
import { connectMcpServer } from "./mcp-client-connection.js";
import { asManagedStdio } from "./managed-mcp-transport.js";

interface Attachment {
  revision: string;
  claimed: Set<string>;
  services: ManagedMcpSnapshot["services"];
}

/** Host configuration is separate from the public daemon config and saved agent records. */
export class ManagedMcp {
  private snapshot: ManagedMcpSnapshot = { revision: "empty", services: [] };
  private readonly active = new Map<string, Attachment>();
  private readonly pending = new Map<string, Attachment>();
  private writing = false;
  private readError?: Error;
  private constructor(private readonly file: string) {}

  static async open(home: string, logger: Logger) {
    const store = new ManagedMcp(join(home, "managed-mcp.json"));
    try {
      store.snapshot = ManagedMcpSnapshotSchema.parse(
        JSON.parse(await readFile(store.file, "utf8")),
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        store.readError = new Error("Cannot load managed-mcp.json. Check the file on the host.");
        logger.error({ file: store.file }, store.readError.message);
      }
    }
    return store;
  }

  async request(
    input: ManagedMcpAction,
  ): Promise<{ snapshot?: ManagedMcpSnapshot; tools?: string[] }> {
    const action = ManagedMcpActionSchema.parse(input);
    if (action.op === "test") {
      const connection = await connectMcpServer({
        config: action.config,
        cwd: homedir(),
        env: process.env,
        clientName: "paseo-connection-test",
      });
      try {
        return { tools: connection.tools.map((t) => t.name) };
      } finally {
        await connection.close();
      }
    }
    if (this.readError) throw this.readError;
    if (action.op === "read") return { snapshot: this.snapshot };
    if (this.writing || action.revision !== this.snapshot.revision)
      throw new Error("MCP settings changed. Refresh and try again.");
    if (new Set(action.services.map((s) => s.name)).size !== action.services.length)
      throw new Error("Duplicate MCP server name");
    const next = { revision: randomUUID(), services: action.services };
    this.writing = true;
    try {
      await writePrivateFileAtomic(this.file, JSON.stringify(next, null, 2) + "\n");
      this.snapshot = next;
      return { snapshot: next };
    } finally {
      this.writing = false;
    }
  }

  stale(id: string) {
    const running = this.active.get(id);
    if (!running || running.revision === this.snapshot.revision) return false;
    if (!isDeepStrictEqual(running.services, this.effectiveServices(running.claimed))) return true;
    running.revision = this.snapshot.revision;
    return false;
  }

  private effectiveServices(claimed: Set<string>) {
    return this.snapshot.services
      .filter((s) => s.enabled && !claimed.has(s.name))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  attach(
    id: string,
    session: AgentSessionConfig,
    context: AgentLaunchContext,
    capabilities: AgentCapabilityFlags,
    adapter: string,
  ) {
    // Pi probes MCP support only when launched with a server configuration.
    if (!capabilities.supportsMcpServers && adapter !== "pi") return;
    const claimed = new Set([
      ...Object.keys(session.mcpServers ?? {}),
      ...Object.keys(context.mcpServers ?? {}),
    ]);
    const services = this.effectiveServices(claimed);
    const attachment: Attachment = {
      revision: this.snapshot.revision,
      claimed,
      services,
    };
    this.pending.set(id, attachment);
    if (!services.length) return;
    context.managedMcpNames = services.map((s) => s.name);
    const servers = Object.fromEntries(
      services.map(({ name, config }) => {
        if (
          (config.type === "sse" && (adapter === "codex" || adapter === "pi")) ||
          (config.type === "http" && capabilities.supportsHttpMcpServers === false)
        ) {
          return [name, asManagedStdio(config)];
        }
        return [name, config];
      }),
    );
    context.mcpServers = { ...servers, ...context.mcpServers };
  }

  launched(id: string) {
    const next = this.pending.get(id);
    this.pending.delete(id);
    if (next) this.active.set(id, next);
    else this.active.delete(id);
  }
  failed(id: string) {
    this.pending.delete(id);
  }
  close(id: string) {
    this.active.delete(id);
  }
}
