import "server-only";
import { spawn } from "node:child_process";
import path from "node:path";
import { ApiHttpError } from "./api-security";

export async function protectWorkCredential(secret: string): Promise<string> {
  if (process.platform !== "win32" || process.env.VERCEL === "1") throw new ApiHttpError(503, "WINDOWS_VAULT_REQUIRED", "安全凭据保管需要本机 Windows 环境。");
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(process.cwd(), "scripts", "protect-work-credential.ps1"), "-Mode", "protect"], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    const fail = () => reject(new ApiHttpError(503, "CREDENTIAL_PROTECTION_FAILED", "Windows 未能加密这份凭据，请稍后再试。"));
    const timer = setTimeout(() => { child.kill(); fail(); }, 20000);
    child.stdout.setEncoding("utf8"); child.stdout.on("data", (value: string) => { output += value; if (output.length > 20000) { child.kill(); fail(); } });
    child.stderr.resume();
    child.on("error", () => { clearTimeout(timer); fail(); });
    child.on("close", (code) => { clearTimeout(timer); if (code === 0 && /^[A-Za-z0-9+/=]+$/.test(output.trim())) resolve(output.trim()); else fail(); });
    child.stdin.on("error", () => undefined);
    // The secret is sent over stdin; command arguments, environment and logs contain none.
    child.stdin.end(secret, "utf8");
  });
}
