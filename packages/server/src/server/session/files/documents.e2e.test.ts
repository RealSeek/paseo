import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { DaemonClient } from "../../test-utils/daemon-client.js";
import { createTestPaseoDaemon } from "../../test-utils/paseo-daemon.js";

test("native document library lists and reads a workspace without plugins", async () => {
  const daemon = await createTestPaseoDaemon({ pluginsEnabled: false });
  const client = new DaemonClient({
    url: `ws://127.0.0.1:${daemon.port}/ws`,
    appVersion: "0.23.2",
  });
  try {
    await mkdir(join(daemon.workDir, "build"));
    await writeFile(join(daemon.workDir, "build", "skip.pdf"), "");
    await writeFile(join(daemon.workDir, "results.csv"), 'id,description\n1,"a,b"\n2,中文');
    await client.connect();
    const { workspace } = await client.createWorkspace({
      source: { kind: "directory", path: daemon.workDir },
    });
    const id = workspace!.id;
    expect(client.getLastServerInfoMessage()?.features?.workspaceLibrary).toBe(true);
    expect(await client.previewDocument(id, { op: "list" })).toMatchObject({
      kind: "list",
      files: [{ path: "results.csv" }],
    });
    const read = { op: "read", path: "results.csv", page: 0 } as const;
    expect(await client.previewDocument(id, read)).toMatchObject({
      kind: "table",
      rows: [
        ["id", "description"],
        ["1", "a,b"],
        ["2", "中文"],
      ],
    });
    expect(await client.previewDocument(id, { ...read, find: "中文" })).toMatchObject({
      total: 1,
      rows: [["2", "中文"]],
    });
    await expect(client.previewDocument(id, { ...read, path: "../outside.csv" })).rejects.toThrow(
      /outside/i,
    );
  } finally {
    await client.close();
    await daemon.close();
  }
});
