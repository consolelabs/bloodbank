// Finds Blood packages on GitHub and writes data/discovered.json.
// Needs the GitHub CLI (`gh`), signed in. Reads public repositories only; runs no package code.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { parseManifest, skipPath, latestTag } from "./manifest.mjs";

const run = promisify(execFile);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gh = async (path, raw = false) => {
  const args = ["api", path];
  if (raw) args.push("-H", "Accept: application/vnd.github.raw");
  const { stdout } = await run("gh", args, { maxBuffer: 64 << 20 });
  return raw ? stdout : JSON.parse(stdout);
};
const pool = async (items, n, fn) => {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
};

// Code search returns a different subset each time, so repositories seen before are kept.
const repos = new Set(JSON.parse(await readFile("data/repos.json", "utf8").catch(() => "[]")));
// 1. Code search. It returns at most 1,000 hits, so it is only used to find repositories.
for (let page = 1; page <= 10; page++) {
  const q = encodeURIComponent("filename:package.blood -user:anomalyco");
  let res;
  for (let tries = 0; tries < 3 && !res; tries++) {
    try { res = await gh(`search/code?q=${q}&per_page=100&page=${page}`); }
    catch { await sleep(30_000); }
  }
  if (!res) { console.error("code search failed at page " + page + "; continuing with the repositories already known"); break; }
  for (const i of res.items) if (/(^|\/)package\.blood$/.test(i.path)) repos.add(i.repository.full_name);
  if (res.items.length < 100) break;
  await sleep(7_000);
}
// 2. Repository search. GitHub Actions' own token can't search code, so the daily run relies on this for new
//    repositories: ones with the topic or name, and READMEs that show Blood's package commands.
for (const q of ["topic:blood-lang", "blood-lang", '"package.blood" in:readme', '"blood pkg add" in:readme', '"blood check" in:readme']) {
  for (let page = 1; page <= 10; page++) {
    let res;
    for (let tries = 0; tries < 3 && !res; tries++) {
      if (tries) await sleep(30_000);
      res = await gh(`search/repositories?q=${encodeURIComponent(q)}&per_page=100&page=${page}`).catch(() => null);
    }
    if (!res) { console.error("repository search failed for " + q + "; continuing without it"); break; }
    for (const r of res.items) if (!r.fork && !r.archived) repos.add(r.full_name);
    if (res.items.length < 100) break;
    await sleep(2_500);
  }
}
// 3. The community list at neiii/awesome-blood.
try {
  const list = await gh("repos/neiii/awesome-blood/contents/projects.json", true);
  for (const m of list.matchAll(/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)/g)) {
    if (!m[1].startsWith("anomalyco/")) repos.add(m[1].replace(/\.git$/, ""));
  }
} catch { console.error("awesome-blood list unavailable; continuing without it"); }
console.error(repos.size + " candidate repositories");

const last = JSON.parse(await readFile("data/discovered.json", "utf8").catch(() => '{"packages":[]}'));
const before = last.packages;
const known = Map.groupBy(before, (p) => p.repo);
const everything = process.argv.includes("--all");

// 4. Facts about every repository, 40 to a request, so a daily run stays far below GitHub's hourly limit.
const problems = [];
const facts = new Map();
const names = [...repos].sort();
for (let at = 0; at < names.length; at += 40) {
  const group = names.slice(at, at + 40);
  const query = "{" + group.map((full, k) => {
    const [owner, name] = full.split("/").map((s) => JSON.stringify(s));
    return `r${k}: repository(owner: ${owner}, name: ${name}) { nameWithOwner isFork isArchived isPrivate stargazerCount pushedAt description licenseInfo { spdxId }
      defaultBranchRef { target { oid } } refs(refPrefix: "refs/tags/", first: 100, orderBy: { field: TAG_COMMIT_DATE, direction: DESC }) { nodes { name } } }`;
  }).join("\n") + "}";
  let res;
  for (let tries = 0; tries < 3 && !res?.data; tries++) {
    if (tries) await sleep(10_000);
    // gh exits with an error when one repository is gone, but still prints the others.
    const out = await run("gh", ["api", "graphql", "-f", "query=" + query], { maxBuffer: 64 << 20 }).then((r) => r.stdout, (e) => e.stdout);
    try { res = JSON.parse(out); } catch { /* try again */ }
  }
  group.forEach((full, k) => {
    const gone = res?.errors?.some((e) => e.type === "NOT_FOUND" && e.path?.[0] === "r" + k);
    facts.set(full, res?.data?.["r" + k] ?? (gone ? "gone" : null));
  });
}

/** The text of files in one repository at one commit, 50 to a request. */
const texts = async (full, sha, paths) => {
  const [owner, name] = full.split("/").map((s) => JSON.stringify(s));
  const out = [];
  for (let at = 0; at < paths.length; at += 50) {
    const group = paths.slice(at, at + 50);
    const query = `{ repository(owner: ${owner}, name: ${name}) { ${group.map((p, k) => `f${k}: object(expression: ${JSON.stringify(sha + ":" + p)}) { ... on Blob { text } }`).join("\n")} } }`;
    const { stdout } = await run("gh", ["api", "graphql", "-f", "query=" + query], { maxBuffer: 64 << 20, timeout: 60_000 });
    const files = JSON.parse(stdout).data.repository;
    group.forEach((_, k) => out.push(files["f" + k]?.text ?? ""));
  }
  return out;
};

// Repositories that turned out to hold no packages, by the commit we looked at, so they aren't read again until they change.
const without = {};
// GitHub allows Actions 1,000 requests an hour. Repositories past this limit wait for the next run.
const MAX_READS = 600;
let read = 0, waiting = 0;
const found = (await pool([...names].sort((a, b) => known.has(b) - known.has(a)), 8, async (full) => {
  const repo = facts.get(full);
  if (repo === "gone") return [];
  try {
    if (!repo) throw new Error("no answer from GitHub");
    if (repo.isFork || repo.isArchived || repo.isPrivate || !repo.defaultBranchRef) return [];
    const name = repo.nameWithOwner, sha = repo.defaultBranchRef.target.oid;
    const about = { repo: name, sha, tag: latestTag(repo.refs.nodes.map((t) => t.name)), stars: repo.stargazerCount,
      license: repo.licenseInfo?.spdxId ?? null, pushed: repo.pushedAt, repoDescription: repo.description ?? "" };
    const old = known.get(name);
    if (old && old[0].sha === sha && !everything) return old.map((p) => ({ ...p, ...about }));
    if (!old && last.without?.[name] === sha && !everything) { without[name] = sha; return []; }
    if (!old && read >= MAX_READS) { waiting++; return []; }
    read++;
    const tree = await gh(`repos/${name}/git/trees/${sha}?recursive=1`);
    const files = tree.tree.filter((t) => t.type === "blob").map((t) => t.path);
    const paths = files.filter((p) => /(^|\/)package\.blood$/.test(p) && !skipPath(p));
    // Nothing is listed from a repository with this many packages, and some hold thousands of generated ones.
    if (paths.length > 200) { console.error("skipping " + name + ": " + paths.length + " packages"); without[name] = sha; return []; }
    const out = [];
    const manifests = await texts(name, sha, paths);
    for (const [k, p] of paths.entries()) {
      const m = parseManifest(manifests[k]);
      if (!m) continue;
      const dir = p === "package.blood" ? "" : p.slice(0, -"/package.blood".length);
      const readme = files.find((f) => f.toLowerCase() === (dir ? dir + "/" : "").toLowerCase() + "readme.md");
      out.push({ ...m, ...about, path: dir, readmePath: readme ?? null, siblings: paths.length });
    }
    if (!out.length) without[name] = sha;
    return out;
  } catch (e) {
    problems.push(full + ": " + String(e.stderr || e.message).split("\n")[0]);
    // A hiccup must not drop a package, so keep what we knew.
    return known.get(full) ?? [];
  }
})).flat();
// A renamed repository can be found under both names.
const once = [...new Map(found.map((p) => [p.repo + "/" + p.path, p])).values()].sort((a, b) => (a.repo + "/" + a.path < b.repo + "/" + b.path ? -1 : 1));

await mkdir("data", { recursive: true });
await writeFile("data/repos.json", JSON.stringify([...new Set(once.map((p) => p.repo))].sort(), null, 1) + "\n");
await writeFile("data/discovered.json", JSON.stringify({ repos: repos.size, problems, without: Object.fromEntries(Object.entries(without).sort()), packages: once }, null, 1));
console.error(once.length + " packages; read " + read + " new or changed repositories" + (waiting ? ", " + waiting + " left for the next run" : "") + "; " + problems.length + " could not be read");
