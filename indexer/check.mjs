// Proves each library's install command: adds it to a new project, then runs `blood check`.
// Every step that touches a stranger's code runs in a sandbox (sandbox.mjs). Refuses to run without one.
import { execFile } from "node:child_process";
import { access, readFile, writeFile, mkdir, rm, mkdtemp, realpath } from "node:fs/promises";
import { availableParallelism, homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { addArgs, grantLines, idOf, isDue, isHiccup, listed, mergeGrants, missingCaps, onlyBenchmarks, perLine } from "./rules.mjs";
import { sandboxed } from "./sandbox.mjs";

const retry = process.argv.includes("--failed");
const only = process.argv.slice(2).find((a) => !a.startsWith("--"));
// --minutes=N stops starting new checks after N minutes, so a run with a time limit can still save its results.
const stopAt = Date.now() + 60_000 * (Number(process.argv.find((a) => a.startsWith("--minutes="))?.slice(10)) || Infinity);
const os = process.platform;
const blood = await realpath(join(homedir(), ".blood/default/blood"));
const toolchain = dirname(blood);
const base = await realpath(await mkdtemp(join(tmpdir(), "bloodbank-")));
const officialRepo = join(base, "blood.git");

const sh = (profile, cache, work, cwd, args, timeout) => new Promise((done) => {
  const env = {
    HOME: join(work, "home"), TMPDIR: join(work, "tmp"), PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LANG: "en_US.UTF-8",
    BLOOD_TOOLCHAIN: "local", BLOOD_TOOLCHAIN_AUTO: "0", BLOOD_PKG_CACHE: cache, BLOOD_PKG_OFFICIAL_REPO: officialRepo, GIT_TERMINAL_PROMPT: "0",
    ...(profile === "check" ? { BLOOD_OFFLINE: "1" } : {}),
  };
  execFile(...sandboxed(profile, { work, cache, toolchain, cwd, read: [officialRepo] }, [blood, ...args]),
    { cwd, env, timeout, killSignal: "SIGKILL", maxBuffer: 64 << 20 },
    (err, stdout, stderr) => done({ code: err ? (err.killed ? "timeout" : err.code ?? 1) : 0, out: stdout, err: stderr }));
});
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };
const tidy = (s, work) => String(s).replaceAll(work, "").replace(/\.blood\/pkgs\/[0-9a-f]{64}\//g, "").replace(/\S*\/cache-\w+\/[0-9a-f]{64}(:\s|\/)?/g, "").replace(/ \(blake3:[0-9a-f]{64}\)/g, "").trim().slice(0, 1200);

// The sandbox must refuse a write outside the project and a network call, or nothing is checked.
async function proveSandbox() {
  const work = join(base, "proof");
  await mkdir(join(work, "tmp"), { recursive: true });
  const t = (cmd, args, profile = "check") => new Promise((done) => execFile(...sandboxed(profile, { work, cache: work, toolchain }, [cmd, ...args]),
    { timeout: 15000 }, (e) => done(!e)));
  const exists = (f) => access(f).then(() => true, () => false);
  // A file in the home folder, which nothing in the sandbox may read. Linux would show an empty home folder, not refuse.
  const secret = join(homedir(), ".bloodbank-proof-" + process.pid);
  if (!(await t("/usr/bin/touch", [join(work, "ok")]))) throw new Error("sandbox blocks writes it should allow");
  if (!(await t("/usr/bin/curl", ["-sS", "-m", "15", "-o", "/dev/null", "https://github.com"], "fetch"))) throw new Error("sandbox blocks downloads it should allow");
  await writeFile(secret, "secret");
  try {
    for (const profile of ["check", "fetch"]) {
      if (await t("/bin/cat", [secret], profile)) throw new Error("sandbox let the home folder be read while running " + profile);
      const out = join(base, "escaped-" + profile);
      await t("/usr/bin/touch", [out], profile);
      if (await exists(out)) throw new Error("sandbox let a write out while running " + profile);
      if (await t("/usr/bin/touch", [join(toolchain, "escaped")], profile)) throw new Error("sandbox let the toolchain be changed while running " + profile);
      if (await t("/usr/bin/sudo", ["-n", "true"], profile)) throw new Error("sandbox let sudo through while running " + profile);
    }
  } finally { await rm(secret, { force: true }); }
  if (await t("/usr/bin/curl", ["-sS", "-m", "5", "-o", "/dev/null", "https://github.com"])) throw new Error("sandbox let a network call out");
}

/** Writes `grants` into the throwaway project's manifest, replacing any there. */
async function putGrants(dir, grants) {
  const mf = join(dir, "package.blood");
  const text = (await readFile(mf, "utf8")).replace(/\n {4}grants: \[[\s\S]*?\n {4}\]/, "");
  await writeFile(mf, text.replace(/\}\s*$/, () => grantLines(grants, "    ") + "\n}\n"));
}

async function attempt(p, ref, cache, extra = { caps: [], grants: {} }, round = 0) {
  const work = await mkdtemp(join(base, "w-"));
  try {
    await mkdir(join(work, "home")); await mkdir(join(work, "tmp"));
    const made = await sh("fetch", cache, work, work, ["new", "probe"], 60_000);
    if (made.code !== 0) return { status: "error", stage: "setup", message: tidy(made.err || made.out, work) };
    const dir = join(work, "probe");
    let need = { caps: extra.caps, ffi: false, callbacks: [], grants: [] };
    need.grants = mergeGrants([], extra.grants);
    if (need.grants.length) await putGrants(dir, need.grants);
    let add = await sh("fetch", cache, work, dir, ["--json", "pkg", ...addArgs(p, ref, need)], 300_000);
    let res = json(add.out);
    if (res?.code === "authority_required") {
      const direct = res.required.find((r) => r.direct);
      need = { caps: [...new Set([...(direct?.caps ?? []), ...extra.caps])], ffi: !!direct?.allow_ffi, callbacks: direct?.allow_callbacks ?? [],
        grants: mergeGrants(res.required.filter((r) => !r.direct).map((r) => r.snippet), extra.grants) };
      if (need.grants.length) await putGrants(dir, need.grants);
      add = await sh("fetch", cache, work, dir, ["--json", "pkg", ...addArgs(p, ref, need)], 300_000);
      res = json(add.out);
    }
    if (add.code !== 0) {
      const message = tidy(res?.error || add.err || add.out, work);
      return { status: add.code === "timeout" ? "timeout" : isHiccup(message + add.err) ? "error" : "fail", stage: "add", ref, need, message };
    }
    const chk = await sh("check", cache, work, dir, ["--json", "check"], 240_000);
    const cj = json(chk.out);
    let benchmarks = 0;
    if (chk.code !== 0) {
      const d = cj?.diagnostics ?? [];
      // Some packages don't declare the access they use, so `pkg add` can't ask for it and only the check does.
      const missing = missingCaps(d);
      if (missing.length && round < 4) {
        const next = structuredClone(extra);
        const names = [...(await readFile(join(dir, "package.lock"), "utf8")).matchAll(/^\s*name: "([^"]+)"/gm)].map((m) => m[1]);
        for (const { symbol, cap } of missing) {
          next.caps = [...new Set([...next.caps, cap])];
          const owner = names.filter((n) => symbol.startsWith(n + ".")).sort((a, b) => b.length - a.length)[0];
          if (!owner || owner === p.name) continue;
          const why = json((await sh("check", cache, work, dir, ["--json", "pkg", "why", owner], 60_000)).out);
          for (const chain of why?.chains ?? []) {
            // Every package on the way down has to be allowed to pass the access on.
            for (let k = 3; k <= chain.nodes.length; k++) {
              const via = JSON.stringify(chain.nodes.slice(1, k));
              next.grants[via] = [...new Set([...(next.grants[via] ?? []), cap])].sort();
            }
          }
        }
        if (JSON.stringify(next) !== JSON.stringify(extra)) return await attempt(p, ref, cache, next, round + 1);
      }
      if (chk.code !== "timeout" && onlyBenchmarks(d)) benchmarks = d.length;
      else return { status: chk.code === "timeout" ? "timeout" : "fail", stage: "check", ref, need, errors: d.length,
        message: tidy(typeof d[0] === "string" ? d[0] : d[0] ? JSON.stringify(d[0]) : cj?.error || chk.err || chk.out, work) };
    }
    const map = await sh("check", cache, work, dir, ["--json", "map", p.name + ".*", "--docs"], 120_000);
    const api = (json(map.out)?.sigs ?? []).filter((s) => s.visibility === "pub" && s.kind !== "test")
      .map((s) => ({ name: s.name, kind: s.kind, sig: s.sig, doc: s.doc ?? "" }));
    return { status: "pass", ref, need, api, benchmarks };
  } finally { await rm(work, { recursive: true, force: true }); }
}

await proveSandbox();
// Every official package lives in one large repository. Clone it once instead of once per package.
await new Promise((ok, no) => execFile("/usr/bin/git", ["clone", "--quiet", "--bare", "https://github.com/anomalyco/blood", officialRepo],
  { timeout: 900_000 }, (e) => (e ? no(e) : ok())));
const ver = (await new Promise((r) => execFile(blood, ["--version"], (e, o) => r(o)))).match(/blood (\S+)/)[1];
const { packages } = listed(
  JSON.parse(await readFile("data/discovered.json", "utf8")).packages,
  JSON.parse(await readFile("data/official.json", "utf8")),
);
const results = JSON.parse(await readFile("data/checks.json", "utf8").catch(() => "{}"));
// Only the newest Blood version needs details. Older ones keep their outcome, or this file would grow by megabytes a release.
for (const versions of Object.values(results)) {
  for (const v of Object.keys(versions)) if (v !== ver) versions[v] = { status: versions[v].status, stage: versions[v].stage, at: versions[v].at };
}
const todo = packages.filter((p) => !only || (p.repo + "/" + p.path).includes(only));
const checked = {};
let n = 0, i = 0;
await Promise.all(Array.from({ length: Math.min(5, availableParallelism()) }, async () => {
  // Blood locks its package cache while it downloads, so workers sharing one would wait for each other.
  const cache = await mkdtemp(join(base, "cache-"));
  while (i < todo.length && Date.now() < stopAt) {
    const p = todo[i++];
    const id = idOf(p);
    const old = results[id]?.[ver];
    if (!only && !isDue(old, p, os) && !(retry && old.status === "fail")) { n++; continue; }
    // Prefer the newest release tag. If that doesn't work, see whether the latest commit does.
    let r = p.tag ? await attempt(p, p.tag, cache) : null;
    if (r?.status !== "pass" && r?.status !== "error") {
      const latest = await attempt(p, p.sha, cache);
      r = { ...latest, tagFailed: r?.message };
    }
    // A timeout or network problem never replaces a real result.
    if (["error", "timeout"].includes(r.status) && ["pass", "fail"].includes(old?.status) && (old.os ?? "darwin") === os) { console.error(`[${++n}/${todo.length}] kept the last result for ${id}: ${r.status}`); continue; }
    (results[id] ??= {})[ver] = { ...r, os, sha: p.sha, tag: p.tag, at: new Date().toISOString() };
    checked[r.status] = (checked[r.status] ?? 0) + 1;
    console.error(`[${++n}/${todo.length}] ${r.status} ${id}${r.status === "pass" ? "" : ": " + String(r.message).split("\n")[0].slice(0, 140)}`);
    if (n % 5 === 0) await writeFile("data/checks.json", perLine(results));
  }
}));
await writeFile("data/checks.json", perLine(results));
await rm(base, { recursive: true, force: true });
console.error("Blood " + ver + ". Checked now: " + (Object.entries(checked).map(([k, v]) => v + " " + k).join(", ") || "nothing new"));
if (i < todo.length) console.error((todo.length - i) + " left for the next run");
