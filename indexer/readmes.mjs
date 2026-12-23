// Downloads READMEs for listed community packages into data/readmes.json.
import { readFile, writeFile } from "node:fs/promises";
import { listed, idOf, perLine } from "./rules.mjs";
const read = async (f) => JSON.parse(await readFile(f, "utf8"));
const { packages } = listed((await read("data/discovered.json")).packages, await read("data/official.json"));
const before = JSON.parse(await readFile("data/readmes.json", "utf8").catch(() => "{}"));
const out = {};
let i = 0;
await Promise.all(Array.from({ length: 8 }, async () => {
  while (i < packages.length) {
    const p = packages[i++];
    const path = p.official ? p.path + "/README.md" : p.readmePath;
    if (!path) continue;
    const url = "https://raw.githubusercontent.com/" + [p.repo, p.sha, path].join("/").split("/").map(encodeURIComponent).join("/");
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (r.ok) out[idOf(p)] = { path, text: (await r.text()).slice(0, 60_000) };
      else if (r.status !== 404 && before[idOf(p)]) out[idOf(p)] = before[idOf(p)];
    } catch { if (before[idOf(p)]) out[idOf(p)] = before[idOf(p)]; }
  }
}));
await writeFile("data/readmes.json", perLine(out));
console.error(Object.keys(out).length + " of " + packages.length + " packages have a README");
