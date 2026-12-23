// Looks over a run's results before they are saved: node indexer/accept.mjs FOLDER
// Copies the five data files into data/ if they parse and haven't lost an unlikely share of the packages.
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { doubts } from "./rules.mjs";

const FILES = ["checks.json", "discovered.json", "official.json", "readmes.json", "repos.json"];
const load = async (dir) => Object.fromEntries(await Promise.all(FILES.map(async (f) => [f, JSON.parse(await readFile(join(dir, f), "utf8"))])));
const from = process.argv[2];
for (const f of FILES) if ((await stat(join(from, f))).size > 50e6) throw new Error(f + " is over 50 MB");
const problems = doubts(await load("data"), await load(from));
if (problems.length) throw new Error("not saving: " + problems.join("; "));
for (const f of FILES) await writeFile(join("data", f), await readFile(join(from, f)));
console.log("results accepted");
