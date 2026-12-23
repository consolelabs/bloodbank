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
  if (!res) { console.error("code search page " + page + " failed; continuing without it"); continue; }
  for (const i of res.items) if (/(^|\/)package\.blood$/.test(i.path)) repos.add(i.repository.full_name);
  if (res.items.length < 100) break;
  await sleep(7_000);
}
// 2. The blood-lang topic.
for (let page = 1; page <= 10; page++) {
  const res = await gh(`search/repositories?q=topic:blood-lang&per_page=100&page=${page}`);
  for (const r of res.items) repos.add(r.full_name);
  if (res.items.length < 100) break;
}
// 3. The community list at neiii/awesome-blood.
try {
  const list = await gh("repos/neiii/awesome-blood/contents/projects.json", true);
  for (const m of list.matchAll(/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)/g)) {
    if (!m[1].startsWith("anomalyco/")) repos.add(m[1].replace(/\.git$/, ""));
  }
} catch { console.error("awesome-blood list unavailable; continuing without it"); }
console.error(repos.size + " candidate repositories");

const problems = [];
const found = (await pool([...repos].sort(), 8, async (full) => {
  try {
    const repo = await gh("repos/" + full);
    if (repo.fork || repo.archived || repo.private) return [];
    const head = await gh(`repos/${full}/commits/${encodeURIComponent(repo.default_branch)}`);
    const tree = await gh(`repos/${full}/git/trees/${head.sha}?recursive=1`);
    const files = tree.tree.filter((t) => t.type === "blob").map((t) => t.path);
    const paths = files.filter((p) => /(^|\/)package\.blood$/.test(p) && !skipPath(p));
    if (!paths.length) return [];
    const tag = latestTag((await gh(`repos/${full}/tags?per_page=100`)).map((t) => t.name));
    const out = [];
    for (const p of paths) {
      const text = await gh(`repos/${full}/contents/${p.split("/").map(encodeURIComponent).join("/")}?ref=${head.sha}`, true);
      const m = parseManifest(text);
      if (!m) continue;
      const dir = p === "package.blood" ? "" : p.slice(0, -"/package.blood".length);
      const readme = files.find((f) => f.toLowerCase() === (dir ? dir + "/" : "").toLowerCase() + "readme.md");
      out.push({ ...m, repo: repo.full_name, path: dir, sha: head.sha, tag, readmePath: readme ?? null,
        stars: repo.stargazers_count, license: repo.license?.spdx_id ?? null, pushed: repo.pushed_at,
        repoDescription: repo.description ?? "", siblings: paths.length });
    }
    return out;
  } catch (e) {
    problems.push(full + ": " + String(e.stderr || e.message).split("\n")[0]);
    return [];
  }
})).flat();

await mkdir("data", { recursive: true });
await writeFile("data/repos.json", JSON.stringify([...new Set(found.map((p) => p.repo))].sort(), null, 1) + "\n");
await writeFile("data/discovered.json", JSON.stringify({ at: new Date().toISOString(), repos: repos.size, problems, packages: found }, null, 1));
console.error(found.length + " packages; " + problems.length + " repositories could not be read");
