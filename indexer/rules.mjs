// Decisions shared by the checker and the index builder.
import { skipPath } from "./manifest.mjs";

/** A library has no `entry`. Blood's fetched-package names must be lower-case words, like `url.parse`. */
export const isLibrary = (p) => !p.entry && /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/.test(p.name);

/**
 * The packages worth listing, once each. A repository that also holds an app is full of packages that only
 * make sense inside that app, so those are listed only when their manifest documents them.
 * Copies of Blood's own packages are left out.
 */
export function listed(discovered, official) {
  const own = new Set(official.map((p) => p.name));
  const all = [...new Map(discovered.map((p) => [idOf(p), p])).values()].filter((p) => !skipPath(p.path + "/package.blood"));
  const apps = new Set(all.filter((p) => p.entry).map((p) => p.repo));
  const libs = all.filter((p) => isLibrary(p) && !own.has(p.name));
  const keep = libs.filter((p) => p.siblings <= 40 && (!apps.has(p.repo) || (p.doc && p.siblings <= 12)));
  return { packages: [...official, ...keep], internal: libs.length - keep.length, apps: apps.size };
}

/**
 * Whether the check showed this to be a program after all: it reaches for the whole machine in its own `main`,
 * which Blood allows only in the program being run. Some programs have no `entry`, so the manifest alone can't tell.
 */
export const isProgram = (name, check) => check?.status === "fail" && check.stage === "check"
  && (check.message ?? "").includes("only a program root grants it") && (check.message ?? "").includes("(" + name + ".main) at ");

export const idOf = (p) => (p.official ? p.name : p.repo + (p.path ? "/" + p.path : ""));

/** Arguments after `blood pkg` that add package `p` at `ref` with the access it asked for. */
export function addArgs(p, ref, need) {
  // Blood reads `@` followed by a 64-digit commit as a tag, so those go in --rev.
  const long = /^[0-9a-f]{64}$/.test(ref);
  const args = ["add", p.official ? p.name : `github:${p.repo}` + (long ? "" : "@" + ref)];
  if (long && !p.official) args.push("--rev", ref);
  if (!p.official) {
    if (p.path) args.push("--path", p.path);
    if (p.path || p.repo.split("/")[1] !== p.name) args.push("--name", p.name);
  }
  if (need?.caps?.length) args.push("--caps", need.caps.join(","));
  if (need?.ffi) args.push("--allow-ffi");
  for (const c of need?.callbacks ?? []) args.push("--allow-callback", c);
  return args;
}

/** Access the type-checker says was not granted: which definition needs it, and what it needs. */
export const missingCaps = (diagnostics) => {
  const seen = new Map();
  for (const d of diagnostics) {
    const m = String(typeof d === "string" ? d : JSON.stringify(d)).match(/`([\w.]+)` needs `[^`]+` \(`\.\w+`\), which its external package was not granted: add `\.(\w+)`/);
    if (m) seen.set(m[1] + m[2], { symbol: m[1], cap: m[2] });
  }
  return [...seen.values()];
};

/** Adds `extra` (caps by JSON-encoded `via` path) to the Grant lines Blood suggested. */
export function mergeGrants(snippets, extra) {
  const left = { ...extra };
  const out = snippets.map((s) => {
    const via = s.match(/via:\s*(\[[^\]]*\])/)?.[1];
    const key = via && JSON.stringify(JSON.parse(via));
    if (!key || !left[key]) return s;
    const caps = [...new Set([...(s.match(/caps:\s*\[([^\]]*)\]/)?.[1] ?? "").matchAll(/\.(\w+)/g)].map((m) => m[1]).concat(left[key]))].sort();
    delete left[key];
    const field = "caps: [" + caps.map((c) => "." + c).join(", ") + "]";
    return /caps:/.test(s) ? s.replace(/caps:\s*\[[^\]]*\]/, field) : s.replace(via, () => via + ", " + field);
  });
  return out.concat(Object.entries(left).map(([via, caps]) => `Grant { via: [${JSON.parse(via).map((v) => `"${v}"`).join(", ")}], caps: [${caps.map((c) => "." + c).join(", ")}] }`));
}

/**
 * Whether every error is a benchmark the package ships. Blood never lets a dependency use the benchmark timer, so
 * `blood check` reports these, but programs that use the package still build and run.
 */
export const onlyBenchmarks = (diagnostics) => diagnostics.length > 0 && diagnostics.every((d) =>
  typeof d === "string" && /^\[access\] rejected service_wiring: `std\.perf\.Bencher\.\w+` uses the machine itself/.test(d));

/** The `grants` field to paste into package.blood when a package's own dependencies need access. */
export const grantLines = (grants, pad = "") =>
  [`${pad}grants: [`, ...grants.map((g) => `${pad}    ${g}`), `${pad}]`].join("\n");

/**
 * How many other repositories depend on each listed package, by id. `all` is every package found, apps included.
 * A repository counts once, and never for its own packages.
 */
export function usedBy(all, packages) {
  const key = (repo, path) => (repo + "/" + (path ?? "")).toLowerCase().replace(/\/$/, "");
  const own = new Map(packages.filter((p) => p.official).map((p) => [p.name, idOf(p)]));
  const theirs = new Map(packages.filter((p) => !p.official).map((p) => [key(p.repo, p.path), idOf(p)]));
  const users = new Map();
  for (const p of all) {
    for (const d of p.deps) {
      const id = d.source === "Blood" || d.repo?.toLowerCase() === "anomalyco/blood" ? own.get(d.name) : d.repo && d.repo.toLowerCase() !== p.repo.toLowerCase() ? theirs.get(key(d.repo, d.path)) : null;
      if (id) users.set(id, (users.get(id) ?? new Set()).add(p.repo));
    }
  }
  return new Map([...users].map(([id, s]) => [id, s.size]));
}

/** Whether an install failed because of the network or GitHub, which says nothing about the package. */
export const isHiccup = (message) => /could not resolve host|couldn't resolve|connection (reset|refused|timed out|closed)|operation timed out|network is (down|unreachable)|failed to connect|early eof|remote end hung up|unexpected disconnect|RPC failed|SSL_|TLS (connect|handshake)|returned error: (429|5\d\d)|HTTP (429|5\d\d)|rate limit/i.test(message ?? "");

/** Whether to check a package now. Failures get another look each week, in case the cause was outside the package.
 * Results from another operating system are replaced, so the site never mixes them. */
export function isDue(old, p, os, now = Date.now()) {
  // The first results have no `os`; they came from a Mac.
  if (!old || (old.os ?? "darwin") !== os || old.sha !== p.sha || old.tag !== p.tag || old.status === "timeout" || old.status === "error") return true;
  return old.status === "fail" && now - Date.parse(old.at) > 7 * 86_400_000;
}

/** JSON with one key to a line, in order, so a day's changes stay small in git. */
export const perLine = (o) => "{\n" + Object.keys(o).sort().map((k) => JSON.stringify(k) + ":" + JSON.stringify(o[k])).join(",\n") + "\n}\n";

/** Reasons to distrust new data, given what is published now. Both are { "checks.json": …, "discovered.json": …, … }. */
export function doubts(now, next) {
  const out = [];
  const count = (d) => d["discovered.json"].packages.length;
  if (!(count(next) >= count(now) * 0.8)) out.push(`packages fell from ${count(now)} to ${count(next)}`);
  if (!(next["official.json"].length >= now["official.json"].length * 0.8)) out.push("many of Blood's own packages are missing");
  // A new Blood version can break many packages for real, so results are compared one version at a time.
  const works = (d) => {
    const by = {};
    for (const versions of Object.values(d["checks.json"])) for (const [v, c] of Object.entries(versions)) if (c.status === "pass") by[v] = (by[v] ?? 0) + 1;
    return by;
  };
  const a = works(now), b = works(next);
  for (const v of Object.keys(a)) if (!((b[v] ?? 0) >= a[v] * 0.8)) out.push(`working packages on Blood ${v} fell from ${a[v]} to ${b[v] ?? 0}`);
  for (const v of new Set(Object.values(next["checks.json"]).flatMap((x) => Object.keys(x)))) if (!b[v]) out.push("nothing works on Blood " + v);
  return out;
}
