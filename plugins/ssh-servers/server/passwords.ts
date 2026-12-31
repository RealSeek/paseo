import { createHash } from "node:crypto";
import { join } from "node:path";
import { spawnProcess } from "@getpaseo/plugin/server";
import type { Profile } from "../shared/contracts.js";

// Scope credentials to one daemon, login and trusted host key. Never accept a vault target from RPC.
export function passwordTarget(directory: string, p: Profile): string {
  const identity = [directory.toLowerCase(), p.name, p.host, p.port ?? 22, p.user, p.fingerprint];
  return "Paseo/SSH/" + createHash("sha256").update(JSON.stringify(identity)).digest("hex");
}

// Windows PowerShell ships with the OS. Only the fixed program goes on the command line.
// CredRead returns a native buffer. A presence check never copies the password out of it.
const program = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class PaseoCredential {
  const int Generic = 1, LocalMachine = 2, NotFound = 1168;
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Credential {
    public int Flags, Type;
    public string TargetName;
    public IntPtr Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public int BlobSize;
    public IntPtr Blob;
    public int Persist, AttributeCount;
    public IntPtr Attributes, TargetAlias;
    public string UserName;
  }
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool CredWrite(ref Credential value, int flags);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool CredRead(string target, int type, int flags, out IntPtr value);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool CredDelete(string target, int type, int flags);
  [DllImport("advapi32.dll")]
  static extern void CredFree(IntPtr value);

  public static int Run() {
    string action = Console.ReadLine();
    string target;
    while ((target = Console.ReadLine()) != null) {
      if (action == "save") {
        byte[] bytes = Convert.FromBase64String(Console.ReadLine());
        var pin = GCHandle.Alloc(bytes, GCHandleType.Pinned);
        try {
          var item = new Credential { Type=Generic, TargetName=target, UserName="Paseo SSH",
            BlobSize=bytes.Length, Blob=pin.AddrOfPinnedObject(), Persist=LocalMachine };
          if (!CredWrite(ref item, 0)) return Marshal.GetLastWin32Error();
        } finally {
          Array.Clear(bytes, 0, bytes.Length);
          pin.Free();
        }
      } else if (action == "delete") {
        if (!CredDelete(target, Generic, 0) && Marshal.GetLastWin32Error() != NotFound)
          return Marshal.GetLastWin32Error();
      } else {
        IntPtr value;
        if (!CredRead(target, Generic, 0, out value)) {
          int error = Marshal.GetLastWin32Error();
          if (error != NotFound) return error;
          continue;
        }
        try {
          if (action == "has") Console.WriteLine(target);
          if (action == "read") {
            var item = (Credential)Marshal.PtrToStructure(value, typeof(Credential));
            byte[] bytes = new byte[item.BlobSize];
            Marshal.Copy(item.Blob, bytes, 0, bytes.Length);
            Console.Write(Convert.ToBase64String(bytes));
            Array.Clear(bytes, 0, bytes.Length);
          }
        } finally { CredFree(value); }
      }
    }
    return 0;
  }
}
'@
exit [PaseoCredential]::Run()
`;

type Operation =
  | { action: "has"; targets: string[] }
  | { action: "read" | "delete"; target: string }
  | { action: "save"; target: string; password: string };

export async function windowsCredentials(op: Operation) {
  if (process.platform !== "win32") throw new Error("Windows Credential Manager is unavailable.");
  const input = op.action === "has" ? [...op.targets] : [op.target];
  if (op.action === "save") {
    const bytes = Buffer.from(op.password, "utf16le");
    if (bytes.length > 2560) throw new Error("Password exceeds Windows Credential Manager limit.");
    input.push(bytes.toString("base64"));
    bytes.fill(0);
  }
  const exe = join(
    process.env.SystemRoot ?? "C:\\Windows",
    "System32/WindowsPowerShell/v1.0/powershell.exe",
  );
  const child = spawnProcess(exe, ["-NoProfile", "-NonInteractive", "-Command", program], {
    stdio: "pipe",
    shell: false,
    timeout: 15_000,
  });
  const result = await new Promise<string>((resolve, reject) => {
    let data = "";
    child.stdout.setEncoding("ascii").on("data", (chunk) => (data += chunk));
    child.stderr.resume();
    child.on("error", reject);
    child.stdin.on("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve(data.trim());
      else reject(new Error(`Windows Credential Manager ${op.action} failed (code ${code}).`));
    });
    child.stdin.end([op.action, ...input].join("\n") + "\n");
  });
  if (op.action !== "read") return result;
  if (!result) throw new Error("SSH password missing. Reconnect in SSH server settings.");
  return Buffer.from(result, "base64").toString("utf16le");
}
