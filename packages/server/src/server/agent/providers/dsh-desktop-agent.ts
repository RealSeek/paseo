import { createHash } from "node:crypto";
import { mkdir, readFile, readlink, stat, symlink } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Logger } from "pino";
import { parseDocument } from "yaml";
import { z } from "zod";
import { findExecutable } from "../../../executable-resolution/executable-resolution.js";
import { execCommand } from "../../../utils/spawn.js";
import { writeJsonFileAtomic } from "../../atomic-file.js";
import type { FetchCatalogOptions } from "../agent-sdk-types.js";
import { createProviderEnv, type ProviderRuntimeSettings } from "../provider-launch-config.js";
import { ACPAgentClient } from "./acp-agent.js";

const desktopManifest = z.object({
  dsh: z.object({ profile: z.object({ bundles: z.array(z.string()) }) }),
});
const modelRoute = z.object({ provider: z.string().optional(), model: z.string().optional() });

async function statIfPresent(path: string) {
  try {
    return await stat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

async function desktopHome(env: NodeJS.ProcessEnv): Promise<string> {
  if (env.DSH_HOME) return resolve(env.DSH_HOME);
  if (process.platform === "win32" && env.APPDATA) {
    const lastHome = join(env.APPDATA, "DSH NEXT", "home", "desktop-next-last-home.json");
    if (await statIfPresent(lastHome)) {
      const saved = JSON.parse(await readFile(lastHome, "utf8"));
      return z.object({ home: z.string().min(1) }).parse(saved).home;
    }
  }
  return join(homedir(), ".dsh");
}

// DSH NEXT installs an Electron CLI alongside its GUI, even without a PATH entry.
async function windowsDesktopExecutable(): Promise<string | undefined> {
  const key =
    "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\4a513c97-f710-5eb4-97f6-b8e556e2c341";
  const result = await execCommand("reg.exe", ["query", key, "/v", "DisplayIcon"]).catch(
    () => null,
  );
  const icon = result?.stdout.match(/REG_SZ\s+(.+)/)?.[1]?.trim();
  if (!icon) return;
  const executable = join(dirname(icon), "DSH NEXT.exe");
  if (await statIfPresent(executable)) return executable;
}

async function resolveDsh(env: Record<string, string>, settings?: ProviderRuntimeSettings) {
  if (settings?.command?.mode === "replace") {
    const [command, ...args] = settings.command.argv;
    return { command, args, env };
  }
  const args = settings?.command?.mode === "append" ? (settings.command.args ?? []) : [];
  const desktop = process.platform === "win32" && (await windowsDesktopExecutable());
  if (desktop) {
    return {
      command: desktop,
      args: [
        "--expose-internals",
        join(dirname(desktop), "resources", "app.asar", "lib", "desktop-cli.js"),
        ...args,
      ],
      env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
    };
  }
  const command = await findExecutable("dsh", { env, probe: false });
  return command ? { command, args, env } : undefined;
}

// DSH reserves "desktop" for Electron and rewrites cordis.yml at each boot.
// Give ACP its own root, but resolve bundles and the user patch from Desktop.
export async function prepareDesktopProfile(home: string): Promise<string[]> {
  const desktop = join(home, "profiles", "desktop");
  const manifest = desktopManifest.parse(
    JSON.parse(await readFile(join(desktop, "package.json"), "utf8")),
  );
  const bundles = manifest.dsh.profile.bundles
    .filter((name) => name !== "dshmarket")
    .map((name) => (name === "@deepseek-ai/dsh-web-app" ? "@deepseek-ai/dsh-acp-app" : name));
  if (!bundles.includes("@deepseek-ai/dsh-acp-app")) {
    throw new Error(`Missing DSH Desktop web app bundle in ${desktop}/package.json`);
  }
  const patch = join(desktop, "cordis.patch.yml");
  const args: string[] = [];
  const route: { provider?: string; model?: string } = {};
  if (await statIfPresent(patch)) {
    args.push("--patch", patch);
    const doc = parseDocument(await readFile(patch, "utf8"), { prettyErrors: false });
    if (doc.errors.length) throw new Error(`${patch}: ${doc.errors[0].message}`);
    // The ACP bundle has its own model selector independent of agent-default-model.
    const entries = z
      .array(z.object({ id: z.string().optional(), config: z.unknown().optional() }))
      .parse(doc.toJS() ?? []);
    for (const entry of entries) {
      if (entry.id !== "agent-default-model") continue;
      if (entry.config) Object.assign(route, modelRoute.parse(entry.config));
    }
  }
  const name = "paseo-desktop-acp";
  const dir = join(home, "profiles", name);
  await mkdir(dir, { recursive: true });
  const modules = join(desktop, "node_modules");
  if (await statIfPresent(modules)) {
    const link = join(dir, "node_modules");
    await symlink(modules, link, "junction").catch(async (error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
      if (resolve(await readlink(link)) !== resolve(modules)) {
        throw new Error(`Expected ${link} to link to ${modules}`);
      }
    });
  }
  await writeJsonFileAtomic(join(dir, "package.json"), {
    name: `dsh-profile-${name}`,
    private: true,
    dsh: { profile: { bundles } },
  });
  if (route.provider || route.model) {
    const selection = join(dir, "acp-model.json");
    await writeJsonFileAtomic(selection, [{ id: "acp", config: route }]);
    args.push("--patch", selection);
  }
  return ["--profile", name, ...args];
}

export class DshDesktopAgentClient extends ACPAgentClient {
  constructor(logger: Logger, runtimeSettings?: ProviderRuntimeSettings) {
    super({
      provider: "dsh",
      defaultCommand: ["dsh"],
      logger,
      runtimeSettings,
      async prepareLaunch(env) {
        const home = await desktopHome(env);
        const launch = await resolveDsh(env, runtimeSettings);
        if (!launch) throw new Error("Could not find DSH NEXT or the dsh CLI");
        return {
          command: launch.command,
          args: [...launch.args, ...(await prepareDesktopProfile(home))],
          env: { ...launch.env, DSH_HOME: home },
        };
      },
    });
  }

  override async isAvailable(): Promise<boolean> {
    const env = createProviderEnv({ runtimeSettings: this.runtimeSettings });
    const home = await desktopHome(env);
    return (
      !!(await statIfPresent(join(home, "profiles", "desktop", "package.json"))) &&
      !!(await resolveDsh(env, this.runtimeSettings))
    );
  }

  override async getCatalogCacheKey(options: FetchCatalogOptions): Promise<string> {
    const home = await desktopHome(createProviderEnv({ runtimeSettings: this.runtimeSettings }));
    const desktop = join(home, "profiles", "desktop");
    const key = createHash("sha256")
      .update(await super.getCatalogCacheKey(options))
      .update(home);
    for (const path of [
      join(desktop, "package.json"),
      join(desktop, "cordis.patch.yml"),
      join(home, "cordis.patch.yml"),
    ]) {
      const file = await statIfPresent(path);
      if (file) key.update(JSON.stringify([path, file.mtimeMs, file.size]));
    }
    return key.digest("hex");
  }
}
