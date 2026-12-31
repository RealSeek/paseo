import { opendir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { Worker } from "node:worker_threads";
import pLimit from "p-limit";
import {
  libraryExtensions,
  documentExtensions,
  type DocumentQuery,
  type DocumentResult,
} from "@getpaseo/protocol/workspace-library";
import { resolveExplorerFilePath } from "../../file-explorer/service.js";

type ReadQuery = Extract<DocumentQuery, { op: "read" }>;
type Listing = Extract<DocumentResult, { kind: "list" }>;
const skip = new Set([
  "node_modules",
  "build",
  "dist",
  "out",
  "target",
  "coverage",
  "__pycache__",
  "vendor",
]);
const extension = (name: string) => path.extname(name).slice(1).toLowerCase();

async function scan(root: string, allowed: (file: string) => boolean): Promise<Listing> {
  const files: Listing["files"] = [];
  const pending = ["."];
  let remaining = 60000;
  while (pending.length && remaining > 0) {
    const dir = pending.pop()!;
    const folder = await opendir(path.join(root, dir)).catch((error: NodeJS.ErrnoException) => {
      if (dir === "." || !["ENOENT", "EPERM", "EACCES"].includes(error.code ?? "")) throw error;
      return null;
    });
    if (!folder) continue;
    for await (const entry of folder) {
      if (--remaining <= 0) break;
      if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
      const file = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skip.has(entry.name) && allowed(file)) pending.push(file);
      } else if (entry.isFile() && libraryExtensions.includes(extension(file)) && allowed(file)) {
        const info = await stat(path.join(root, file)).catch(() => null);
        if (info) files.push({ path: file, modified: info.mtimeMs, size: info.size });
      }
    }
  }
  files.sort((a, b) => b.modified - a.modified);
  return {
    kind: "list",
    files: files.slice(0, 5000),
    truncated: remaining <= 0 || files.length > 5000,
  };
}

// Decode away from the daemon event loop. Each job owns its renderer and the
// buffers are released even when a malformed file times out.
const limit = pLimit(2);
function decode(buffer: Buffer, ext: string, query: ReadQuery): Promise<DocumentResult> {
  const source = import.meta.url.endsWith(".ts");
  const entry = new URL(source ? "./document-worker.ts" : "./document-worker.js", import.meta.url);
  const options = {
    workerData: { buffer, ext, query },
    resourceLimits: { maxOldGenerationSizeMb: 384 },
    execArgv: [],
  };
  const worker = source
    ? new Worker(
        'import("tsx/esm/api").then(({tsImport})=>tsImport(' +
          JSON.stringify(entry.href) +
          "," +
          JSON.stringify(import.meta.url) +
          "))",
        { ...options, eval: true },
      )
    : new Worker(entry, options);
  return new Promise<DocumentResult>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Document rendering timed out")), 30000);
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", (code) => {
      clearTimeout(timeout);
      reject(new Error("Document renderer exited (" + code + ")"));
    });
  }).finally(() => {
    void worker.terminate();
  });
}

export async function previewDocument(
  root: string,
  query: DocumentQuery,
  allowed: (file: string) => boolean,
): Promise<DocumentResult> {
  if (query.op === "list") return scan(root, allowed);
  const file = await resolveExplorerFilePath({ root, relativePath: query.path });
  if (!allowed(query.path) || !allowed(file)) throw new Error("Access denied");
  const ext = extension(file);
  if (!documentExtensions.includes(ext)) throw new Error("Unsupported document format");
  const info = await stat(file);
  if (!info.isFile() || info.size > 64 * 1024 * 1024)
    throw new Error("Preview requires a regular file up to 64 MiB");
  return limit(async () => decode(await readFile(file), ext, query));
}
