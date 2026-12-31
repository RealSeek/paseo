import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute } from "node:path";
import { spawnProcess, terminateProcess } from "@getpaseo/plugin/server";
import { Client, type ConnectConfig } from "ssh2";
import type { ConnectionResult, Profile } from "../shared/contracts.js";

const OUTPUT_LIMIT = 64 * 1024;
const outputCollector = () => {
  const buffers: Buffer[] = [];
  let remaining = OUTPUT_LIMIT;
  return {
    append(data: Buffer) {
      if (remaining > 0) buffers.push(data.subarray(0, remaining));
      remaining -= data.length;
    },
    result(code: number | null, signal?: string) {
      return {
        exitCode: code,
        signal: signal ?? null,
        output: Buffer.concat(buffers).toString("utf8"),
        truncated: remaining < 0,
      };
    },
  };
};

export function opensshArgs(p: Profile, command: string) {
  const args = [
    "-T",
    "-o",
    "BatchMode=yes",
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    "ConnectTimeout=12",
    "-o",
    "ForwardAgent=no",
    "-o",
    "ForwardX11=no",
    "-o",
    "ClearAllForwardings=yes",
    "-o",
    "PermitLocalCommand=no",
    "-o",
    "ControlPath=none",
    "-o",
    "RemoteCommand=none",
  ];
  if (p.port) args.push("-p", String(p.port));
  if (p.user) args.push("-l", p.user);
  return [...args, "--", p.host, command];
}

export async function execute(
  p: Profile,
  client: Client | undefined,
  command: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const output = outputCollector();
  return new Promise<ReturnType<typeof output.result>>((resolve, reject) => {
    if (p.auth === "openssh") {
      const child = spawnProcess("ssh", opensshArgs(p, command), { stdio: "pipe", shell: false });
      const stop = () => {
        void terminateProcess(child).catch(reject);
        reject(signal.reason);
      };
      signal.addEventListener("abort", stop, { once: true });
      child.stdin.end();
      child.stdout.on("data", output.append);
      child.stderr.on("data", output.append);
      child.on("error", reject);
      child.once("close", (code, reason) => {
        signal.removeEventListener("abort", stop);
        resolve(output.result(code, reason ?? undefined));
      });
      return;
    }
    if (!client) throw new Error("Reconnect in SSH server settings before running a command.");
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    client.exec(command, (error, stream) => {
      signal.removeEventListener("abort", onAbort);
      if (error) return reject(error);
      const stop = () => {
        stream.close();
        reject(signal.reason);
      };
      stream.on("error", reject);
      stream.once("close", (code: number | undefined, reason?: string) => {
        signal.removeEventListener("abort", stop);
        resolve(output.result(code ?? null, reason));
      });
      if (signal.aborted) return stop();
      signal.addEventListener("abort", stop, { once: true });
      stream.on("data", output.append);
      stream.stderr.on("data", output.append);
      stream.end();
    });
  });
}

async function authOptions(p: Profile, secret?: string): Promise<ConnectConfig> {
  if (!p.user) throw new Error("SSH username required");
  switch (p.auth) {
    case "key": {
      const file = p.keyPath?.replace(/^~[\\/]/, homedir() + "/");
      if (!file || !isAbsolute(file))
        throw new Error("Use an absolute private key path on the daemon host or ~/.ssh/…");
      return { privateKey: await readFile(file), passphrase: secret || undefined };
    }
    case "password":
      if (!secret) throw new Error("SSH password required");
      return { password: secret };
    case "interactive":
      return { tryKeyboard: true };
    case "agent": {
      const agent =
        process.env.SSH_AUTH_SOCK ??
        (process.platform === "win32" ? "\\\\.\\pipe\\openssh-ssh-agent" : undefined);
      if (!agent) throw new Error("SSH_AUTH_SOCK is unavailable on the daemon host");
      return { agent };
    }
    default:
      throw new Error("Use system SSH for this connection");
  }
}

export class Login {
  readonly client = new Client();
  readonly id = randomUUID();
  private finish?: (result: ConnectionResult) => void;
  private fail?: (err: Error) => void;
  private respond?: (answers: string[]) => void;
  private timeout?: ReturnType<typeof setTimeout>;
  private count = 0;

  constructor(
    readonly owner: string,
    private readonly onReady?: (client: Client) => Promise<void>,
    private readonly onClose?: () => void,
  ) {}

  private wait(start: () => void) {
    return new Promise<ConnectionResult>((resolve, reject) => {
      this.finish = resolve;
      this.fail = reject;
      clearTimeout(this.timeout);
      this.timeout = setTimeout(() => this.cancel(new Error("SSH login timed out")), 18_000);
      try {
        start();
      } catch (error) {
        this.cancel(error as Error);
      }
    });
  }

  cancel(error = new Error("SSH login canceled")) {
    clearTimeout(this.timeout);
    this.fail?.(error);
    this.client.destroy();
    this.onClose?.();
  }

  answer(answers: string[]) {
    const respond = this.respond;
    if (!respond || answers.length !== this.count) throw new Error("SSH challenge expired");
    this.respond = undefined;
    return this.wait(() => respond(answers));
  }

  async start(p: Profile, secret?: string, signal?: AbortSignal) {
    const auth = await authOptions(p, secret);
    signal?.throwIfAborted();
    const client = this.client;
    client.on("keyboard-interactive", (_name, _instructions, _lang, prompts, finish) => {
      clearTimeout(this.timeout);
      this.timeout = setTimeout(() => this.cancel(), 120_000);
      this.respond = finish;
      this.count = prompts.length;
      this.finish?.({
        status: "challenge",
        id: this.id,
        prompts: prompts.map((q) => q.prompt.slice(0, 256)),
      });
    });
    client.once("ready", () => {
      clearTimeout(this.timeout);
      void Promise.resolve(this.onReady?.(client)).then(
        () => this.finish?.({ status: "connected" }),
        (err) => this.cancel(err),
      );
    });
    client.on("error", (error) => this.cancel(error));
    client.once("close", () => {
      clearTimeout(this.timeout);
      this.fail?.(new Error("SSH connection closed"));
      this.onClose?.();
    });
    return this.wait(() =>
      client.connect({
        ...auth,
        host: p.host,
        port: p.port ?? 22,
        username: p.user,
        readyTimeout: p.auth === "interactive" ? 180_000 : 15_000,
        keepaliveInterval: 30_000,
        hostVerifier: (key: Buffer) => {
          const fingerprint =
            "SHA256:" + createHash("sha256").update(key).digest("base64").replace(/=+$/, "");
          if (!p.fingerprint) this.finish?.({ status: "verify", fingerprint });
          else if (p.fingerprint !== fingerprint)
            this.fail?.(
              new Error("SSH host key changed. Verify the server identity before reconnecting."),
            );
          return fingerprint === p.fingerprint;
        },
      }),
    );
  }
}
