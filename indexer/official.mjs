// Lists Blood's own packages from pkg/README.md in the Blood repository into data/official.json.
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
const gh = (path, raw) => execFileSync("gh", ["api", path, ...(raw ? ["-H", "Accept: application/vnd.github.raw"] : [])], { encoding: "utf8", maxBuffer: 64 << 20 });
const repo = JSON.parse(gh("repos/anomalyco/blood"));
const tag = JSON.parse(gh("repos/anomalyco/blood/releases/latest")).tag_name;
const text = gh("repos/anomalyco/blood/contents/pkg/README.md?ref=" + tag, true);
const out = [];
let section = "";
for (const line of text.split("\n")) {
  const h = line.match(/^## (.+)/);
  if (h) section = h[1];
  const m = line.match(/^- ((?:`[a-z0-9_.]+`(?:, )?)+)(?: \(early\))?: (.+)/);
  if (!m) continue;
  for (const [, name] of m[1].matchAll(/`([a-z0-9_.]+)`/g)) {
    out.push({ official: true, name, version: tag.slice(1), entry: null, doc: m[2].replace(/`/g, ""), section, early: / \(early\):/.test(line),
      repo: "anomalyco/blood", path: "pkg/" + name.replace(/\./g, "/"), sha: tag, tag, readmePath: null, deps: [],
      stars: repo.stargazers_count, license: "MIT", pushed: repo.pushed_at, repoDescription: "", siblings: 0 });
  }
}
if (out.length < 50) throw new Error("only " + out.length + " official packages found; has pkg/README.md changed shape?");
await writeFile("data/official.json", JSON.stringify(out, null, 1));
console.error(out.length + " official packages at " + tag);
