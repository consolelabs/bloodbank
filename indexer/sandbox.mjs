// Runs one command where a stranger's code can do little harm: sandbox-exec on macOS, bubblewrap on Linux.
//   "fetch" has network access. "check" has none.
// Both can read the system and the Blood toolchain, but not the home folder, and write only to throwaway folders.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** The program and arguments that run `command` sandboxed. `read` lists extra folders it may read. */
export function sandboxed(profile, { work, cache, toolchain, cwd, read = [] }, command, platform = process.platform) {
  if (!["fetch", "check"].includes(profile)) throw new Error("no sandbox called " + profile);
  if (platform === "darwin") {
    return ["/usr/bin/sandbox-exec", ["-D", "WORK=" + work, "-D", "CACHE=" + cache, "-D", "TOOLCHAIN=" + toolchain,
      "-f", join(here, "sandbox", profile + ".sb"), ...command]];
  }
  if (platform !== "linux") throw new Error("checking packages needs macOS or Linux");
  // Nothing is visible unless it is listed here. No sudo either: bubblewrap switches off gaining privileges.
  const etc = ["/etc/ssl", "/etc/ca-certificates", "/etc/alternatives", "/etc/ld.so.cache", "/etc/passwd", "/etc/nsswitch.conf",
    ...(profile === "fetch" ? ["/etc/resolv.conf", "/etc/hosts", "/etc/gai.conf"] : [])];
  return ["/usr/bin/bwrap", ["--unshare-all", ...(profile === "fetch" ? ["--share-net"] : []), "--die-with-parent", "--new-session",
    "--ro-bind", "/usr", "/usr",
    ...["bin", "sbin", "lib", "lib64"].flatMap((d) => ["--symlink", "usr/" + d, "/" + d]),
    ...etc.filter((f) => existsSync(f)).flatMap((f) => ["--ro-bind", f, f]),
    "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp",
    ...[toolchain, ...read].flatMap((d) => ["--ro-bind", d, d]),
    // Checking may read the package cache but not change it, as on macOS.
    ...(cache === work ? [] : [profile === "fetch" ? "--bind" : "--ro-bind", cache, cache]),
    "--bind", work, work, "--chdir", cwd ?? work, "--", ...command]];
}
