// Turns data/*.json into the static site in dist/ and the index the CLI reads.
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { esc, render, summary } from "./markdown.mjs";
import { addArgs, grantLines, idOf, isProgram, listed, usedBy } from "./rules.mjs";

const NAME = "Blood Bank";
const REPO = "https://github.com/consolelabs/bloodbank";
const SITE = "https://bloodbank.console.so/";
// Cloudflare Web Analytics. The token is public: it only says which site a visit belongs to.
// "spa": false matters: site.js changes the address as people search, and each letter would count as a visit.
const BEACON = "https://static.cloudflareinsights.com/beacon.min.js";
const BEACON_TOKEN = "30f4cfa13d354993b93519ba81e53070";
const read = async (f) => JSON.parse(await readFile(f, "utf8"));
const disc = await read("data/discovered.json");
const checks = await read("data/checks.json");
const readmes = await read("data/readmes.json");
const all = listed(disc.packages, await read("data/official.json"));
const { internal } = all;
const cmp = (a, b) => a.split(".").reduce((r, x, i) => r || x - b.split(".")[i], 0);
const latest = [...new Set(Object.values(checks).flatMap((v) => Object.keys(v)))].sort(cmp).pop();
if (!latest) throw new Error("no check results: run npm run check first");
const packages = all.packages.filter((p) => !isProgram(p.name, checks[idOf(p)]?.[latest]));
const usage = usedBy(disc.packages, packages);
// Packages can share a name, so those say where they live.
const same = Map.groupBy(packages, (p) => p.name);
const where = (p) => (same.get(p.name).length > 1 ? (p.official ? "Blood's own" : idOf(p)) : "");

// Every kind of access, mildest first. "Native" is ours: it stands for --allow-ffi.
const CAPS = { Clock: "Clock", Random: "Random numbers", Stdio: "Terminal", Tty: "Interactive terminal", Scheduler: "Task scheduler", Env: "Environment", Fs: "Files", Net: "Network", Db: "Databases", Process: "Run programs", Native: "Native code" };
const cut = (s, n) => (s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, "") + "…");
const describe = (p) => {
  let d = p.doc.replace(/^`?[\w.-]+`?\s*(:|—|–| - )\s*/, "").trim();
  if (!d && p.siblings === 1) d = p.repoDescription;
  if (!d && readmes[idOf(p)]) d = summary(readmes[idOf(p)].text);
  if (!d) d = p.repoDescription ? "Part of " + p.repo.split("/")[1] + ": " + p.repoDescription : "";
  d = d.replace(/`/g, "").replace(/\s+/g, " ").trim();
  return cut(d ? d[0].toUpperCase() + d.slice(1) : "", 220);
};
// These strings end up in people's terminals, so escape sequences must not survive.
const safe = (s) => String(s).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
const quote = (a) => (/^[\w@:./,=-]+$/.test(a) ? a : "'" + a.replace(/'/g, "'\\''") + "'");

const items = packages.map((p) => {
  const id = idOf(p);
  const c = checks[id]?.[latest];
  const status = !c || c.status === "error" || c.status === "timeout" ? "unchecked" : c.status === "pass" ? "works" : c.stage === "add" ? "no-install" : "fails";
  const need = c?.need ?? { caps: [], ffi: false, callbacks: [], grants: [] };
  const granted = need.grants.flatMap((g) => [...(g.match(/caps:\s*\[([^\]]*)\]/)?.[1] ?? "").matchAll(/\.(\w+)/g)].map((m) => m[1]));
  const caps = [...new Set([...need.caps, ...granted])].sort();
  const ref = c?.ref ?? p.tag ?? p.sha;
  return { p, c, id, status, need, caps, native: need.ffi || need.grants.some((g) => /allow_ffi:\s*true/.test(g)), ref, description: describe(p),
    args: ["pkg", ...addArgs(p, ref, need)], page: "p/" + id.toLowerCase() + "/", history: checks[id] ?? {} };
});
// Packages with a repository or a description of their own come before pieces of larger projects.
const own = (i) => Number(i.p.siblings === 1 || !!i.p.doc);
const rank = { works: 0, fails: 1, "no-install": 2, unchecked: 3 };
items.sort((a, b) => rank[a.status] - rank[b.status] || !!a.p.official - !!b.p.official || own(b) - own(a) || b.p.stars - a.p.stars || a.p.name.localeCompare(b.p.name));
const LABEL = { works: "Works", fails: "Fails check", "no-install": "Won't install", unchecked: "Not checked" };
const benchNote = (i) => (i.c?.benchmarks ? `Your own blood check will report ${i.c.benchmarks} error${i.c.benchmarks === 1 ? "" : "s"} from this package's benchmarks. Programs that use it still build.` : "");
const command = (i) => "blood " + i.args.map(quote).join(" ");
const day = (s) => new Date(s).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

// A blood type sums up the strongest access a package needs.
const TYPES = { O: "Asks for nothing", A: "Clock, random numbers, terminal or tasks", B: "Files, network or environment", AB: "Runs programs or native code" };
const BAGS = { works: "Full bag: it works", fails: "Hatched bag: it fails the check", "no-install": "Empty bag: it won't install", unchecked: "Empty bag: not checked yet" };
const MILD = ["Clock", "Random", "Stdio", "Tty", "Scheduler"], STRONG = ["Process", "Native"];
for (const i of items) {
  const order = Object.keys(CAPS), at = (c) => (order.includes(c) ? order.indexOf(c) : order.length);
  i.needs = [...i.caps, ...(i.native ? ["Native"] : [])].sort((a, b) => at(a) - at(b));
  i.known = i.status === "works" || i.status === "fails";
  // Access we don't recognise counts as type B, never as harmless.
  i.type = !i.known ? "?" : i.needs.some((n) => STRONG.includes(n)) ? "AB" : i.needs.some((n) => !MILD.includes(n)) ? "B" : i.needs.length ? "A" : "O";
  i.typeText = TYPES[i.type] ?? (i.status === "unchecked" ? "Not checked, so its access is unknown" : "Won't install, so its access is unknown");
  i.tip = [i.type === "?" ? "Type unknown" : "Type " + i.type, i.typeText, BAGS[i.status]].join("|");
  // Blood's own packages share one repository, so its stars and pushes say nothing about any one of them.
  i.stars = i.p.official ? null : i.p.stars;
  i.pushed = i.p.official ? null : i.p.pushed;
  i.used = usage.get(i.id) ?? 0;
  i.license = i.p.license && i.p.license !== "NOASSERTION" ? i.p.license : "Not stated";
}
const access = [...new Set([...Object.keys(CAPS), ...items.flatMap((i) => i.needs)])].filter((c) => items.some((i) => i.needs.includes(c))).map((c) => [c, CAPS[c] ?? c]);

const sprite = `<svg width="0" height="0" class="defs" aria-hidden="true">
<filter id="ink" x="-6%" y="-6%" width="112%" height="112%"><feTurbulence type="fractalNoise" baseFrequency=".025 .0325" numOctaves="2" seed="3" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="2.2" xChannelSelector="R" yChannelSelector="G"/></filter>
<filter id="stamp" x="-12%" y="-25%" width="124%" height="150%"><feTurbulence type="fractalNoise" baseFrequency=".055 .085" numOctaves="2" seed="7" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="3.6" xChannelSelector="R" yChannelSelector="G"/></filter>
<linearGradient id="fluid" x1="0" x2="1"><stop offset="0" stop-color="#8f0f24"/><stop offset=".55" stop-color="#dc1f3a"/><stop offset="1" stop-color="#b8162e"/></linearGradient>
<pattern id="hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="#191919"/><rect width="2" height="5" fill="#5a5a5a"/></pattern>
<symbol id="shell" viewBox="0 0 80 124"><path d="M29 104v14h7v-14M44 104v18h7v-18" fill="#1b1b1b" stroke="#6b6b6b" stroke-width="1.5"/><path d="M14 4h52q8 0 8 8v76q0 18-20 18H26Q6 106 6 88V12q0-8 8-8Z" fill="#141414" stroke="#6b6b6b" stroke-width="1.5"/></symbol>
<symbol id="top" viewBox="0 0 80 124"><rect x="32" y="9" width="16" height="5" rx="2.5" fill="#0a0a0a" stroke="#6b6b6b"/><path d="M12 22v64q0 10 8 13" fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="2.5" stroke-linecap="round"/><rect x="18" y="40" width="44" height="40" rx="1.5" fill="#f1ece6"/></symbol>
<symbol id="bag-works" viewBox="0 0 80 124"><use href="#shell"/><path d="M8 25q16-5 32 0t32 0v63q0 16-18 16H26Q8 104 8 88Z" fill="url(#fluid)"/><use href="#top"/></symbol>
<symbol id="bag-fails" viewBox="0 0 80 124"><use href="#shell"/><path d="M8 58q16-4 32 0t32 0v30q0 16-18 16H26Q8 104 8 88Z" fill="url(#hatch)"/><use href="#top"/></symbol>
<symbol id="bag-no-install" viewBox="0 0 80 124"><use href="#shell"/><use href="#top"/></symbol><symbol id="bag-unchecked" viewBox="0 0 80 124"><use href="#shell"/><use href="#top"/></symbol></svg>`;
const lockup = `<span class="lockup"><svg viewBox="0 0 66 96" aria-hidden="true" fill="currentColor"><path fill-rule="evenodd" d="M10 0h46q10 0 10 10v56q0 16-16 16h-6v14h-8V82h-6v10h-8V82h-6Q0 82 0 66V10Q0 0 10 0Zm15 7v6h16V7ZM33 25 21 45a14 14 0 1 0 24 0Z"/></svg><span>${NAME}</span></span>`;
const works = items.filter((i) => i.status === "works").length;
const checkedAt = Object.values(checks).map((v) => v[latest]?.at).filter(Boolean).sort().pop();

// path is the page's address below SITE; link previews need full URLs.
const shell = (title, desc, path, root, body, scripts = "") => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><meta name="theme-color" content="#0a0a0a">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; script-src 'self' ${BEACON}; connect-src https://cloudflareinsights.com/cdn-cgi/rum; img-src 'self'; font-src 'self'; base-uri 'none'; form-action https://letters.console.so">
<link rel="canonical" href="${esc(SITE + path)}"><meta property="og:type" content="website"><meta property="og:site_name" content="${NAME}"><meta property="og:url" content="${esc(SITE + path)}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${SITE}og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${NAME}: a directory of packages for the Blood language">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${root}icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="${root}apple-touch-icon.png"><link rel="stylesheet" href="${root}style.css"></head>
<body>${sprite}
${body}
<footer class="foot"><div class="wrap"><div class="made"><a class="cl" href="https://console.so" rel="noopener"><span>built by</span><img src="${root}console-labs.png" alt="" width="30" height="30"><b>console_labs<i>_</i></b></a>
<nav aria-label="Project links"><a href="${root}about.html">How checks work</a><a href="${REPO}" rel="noopener">GitHub</a><a href="${REPO}/issues" rel="noopener">Report a wrong result</a><a href="https://blood-lang.org" rel="noopener">Blood language</a></nav></div>
<p>${NAME} is a community project. It isn't made by or affiliated with Blood or Anomaly.</p>
<p>Checked ${day(checkedAt)} on Blood ${esc(latest)}, Linux x86-64. "Works" means it installs and passes blood check. It isn't a security review.</p></div></footer>
${scripts}<script src="${root}site.js" defer></script><script type="module" src="${BEACON}" data-cf-beacon='{"token": "${BEACON_TOKEN}", "spa": false}'></script></body></html>
`;
const top = (root) => `<header class="wrap bar-top"><a class="brand" href="${root}index.html" aria-label="${NAME} home">${lockup}</a><a class="back" href="${root}index.html">All packages</a></header>`;
const bag = (i, cls) => `<span class="${cls}" data-tip="${esc(i.tip)}"><span class="sr">${esc(i.tip.split("|")[0])}, </span><svg aria-hidden="true"><use href="#bag-${i.status}"/></svg><span class="t2" aria-hidden="true">${i.type}</span></span>`;
const count = (f) => items.filter(f).length;
const labels = Object.fromEntries(Object.entries(LABEL).filter(([s]) => items.some((i) => i.status === s)));

// Without scripts the home page is a plain list of links; site.js replaces it.
const home = `<header class="wrap hero">${lockup}<h1 class="sr">${NAME}, a package directory for Blood</h1>
<p class="lead">a directory of packages for the Blood language.<br>each one is <span class="stamp">installed</span> in a new project, then <span class="stamp">type-checked</span>.<br><span class="dim">you see what works, what breaks, and what it can touch.</span></p>
<div class="find need-js"><label for="q">search</label><input id="q" type="search" autocomplete="off" spellcheck="false" placeholder="json, uuid, websocket"><button type="button" data-act="clear">clear</button></div></header>
<main><section class="wrap band"><div class="rail"><h2>In stock</h2><p class="dim"><span class="stamp" id="sum">${works} of ${items.length}</span> work on Blood ${esc(latest)}.</p></div><div class="stock" id="stock"></div></section>
<section class="wrap band"><div class="rail"><div class="stick"><h2>Packages</h2><p class="dim" id="count" role="status">${items.length} packages</p>
<div class="fit need-js" role="group" aria-label="What your project allows"><h3>My project allows</h3><p class="dim">Blood blocks a package from files, network and the rest until you allow it. Turn off what you wouldn't allow to see which packages still fit. This only filters the list.</p>
${access.map(([k, l]) => `<button type="button" data-act="allow" data-v="${esc(k)}" aria-pressed="true"><i class="well yes"></i>${esc(l)}</button>`).join("")}<div class="both"><button type="button" data-act="allow-none">nothing</button><button type="button" data-act="allow-all">everything</button></div></div></div></div>
<div><div class="tabs need-js" role="group" aria-label="Which packages">${[["community", "Community", count((i) => !i.p.official)], ["own", "Blood's own", count((i) => i.p.official)], ["all", "All", items.length]].map(([v, l, n]) => `<button type="button" data-act="from" data-v="${v}" aria-pressed="false">${l} ${n}</button>`).join("")}</div>
<div class="sorts need-js"><label for="sort">sort by</label><select id="sort"><option value="">recommended</option><option value="stars">most stars</option><option value="used">most used</option><option value="new">recently updated</option><option value="name">name</option></select>
<div role="group" aria-label="Only show packages that have">${[["stars", "has stars"], ["release", "has a release"], ["license", "has a license"]].map(([k, l]) => `<button type="button" data-act="has" data-v="${k}" aria-pressed="false">${l}</button>`).join("")}</div></div>
<div class="rows" id="list" tabindex="-1">${items.map((i) => `<a class="go" href="${esc(i.page)}index.html">${bag(i, "ico")}<span class="nm"><b>${esc(i.p.name)}</b>${where(i.p) ? `<small>${esc(where(i.p))}</small>` : ""}</span><span class="d">${esc(i.description || "No description")}</span><span class="st ${i.status}">${LABEL[i.status]}</span></a>`).join("\n")}</div><nav class="pages need-js" id="pages" aria-label="Pages of packages" hidden></nav></div></section>
<form class="wrap band tell" method="post" action="https://letters.console.so/join"><div class="rail"><img src="icon.svg" alt="" width="44" height="44"><h2>Liked this? We make a new one often.</h2></div>
<div><p>One mail when the next thing is ready. Nothing else.</p><input type="hidden" name="site" value="bloodbank.console.so"><div class="sr" aria-hidden="true"><input name="leave_empty" tabindex="-1" autocomplete="off"></div>
<div class="row"><label class="sr" for="tell-mail">Your mail address</label><input id="tell-mail" type="email" name="mail" placeholder="your mail" autocomplete="email" maxlength="254" required><button>Tell me</button></div>
<p class="note">We keep only your mail. Leave with one click. <a href="https://letters.console.so/privacy">What we keep</a></p></div></form></main>`;

const TEXT = {
  works: (i) => `Installs and ${i.c.benchmarks ? "builds" : "type-checks"} on Blood ${latest}.`,
  fails: (i) => `Installs, but blood check reports ${i.c.errors > 1 ? i.c.errors + " errors" : "an error"} on Blood ${latest}.`,
  "no-install": () => `Blood ${latest} couldn't install it.`,
  unchecked: (i) => (i.c?.status === "timeout" ? "The check ran out of time." : "No check result yet."),
};
const tagNote = (i) => (i.c?.tagFailed ? `This installs the latest commit, because the newest release, ${i.p.tag}, doesn't work on Blood ${latest}.` : "");
const source = (p) => `https://github.com/${p.repo}${p.path ? "/tree/" + p.sha + "/" + p.path.split("/").map(encodeURIComponent).join("/") : ""}`;
const copy = (text) => `<div class="cmd"><pre tabindex="0">${esc(text)}</pre><button type="button">copy</button></div>`;

const pkgPage = (i) => {
  const root = "../".repeat(i.page.split("/").length - 1);
  const p = i.p, rd = readmes[i.id], api = i.c?.api ?? [];
  const blob = `https://github.com/${p.repo}/blob/${p.sha}/`;
  const versions = Object.keys(i.history).sort(cmp).reverse();
  const fact = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
  return shell(`${p.name} · ${NAME}`, i.description || p.name + ", a Blood package", i.page, root, `${top(root)}<main class="wrap pkg">
<article class="det"><div class="main"><h1>${esc(p.name)}</h1><div class="state"><span class="stamp ${i.status}">${LABEL[i.status]}</span><span class="dim">${p.version ? "version " + esc(p.version) : "no version"}</span></div>
${i.description ? `<p>${esc(i.description)}</p>` : ""}<p class="dim">${esc(TEXT[i.status](i))}${i.c ? " Checked " + day(i.c.at) + "." : ""}</p>${[benchNote(i), tagNote(i)].filter(Boolean).map((t) => `<p class="dim">${esc(t)}</p>`).join("")}
${i.need.grants.length ? `<p class="dim">First add this inside Package { } in package.blood. It gives this package's own dependencies the access they need.</p>${copy(grantLines(i.need.grants))}<p class="dim">Then run:</p>` : ""}${copy(command(i))}
${["fails", "no-install"].includes(i.status) ? `<p>What Blood said:</p><pre class="err" tabindex="0">${esc(i.c.message)}</pre>` : ""}</div>
<dl>${fact("Type", bag(i, "big") + esc(i.typeText))}${i.needs.length ? fact("Can use", "<ul>" + i.needs.map((n) => "<li>" + esc(CAPS[n] ?? n) + "</li>").join("") + "</ul>") : ""}
${fact("Source", `<a href="${esc(source(p))}" rel="noopener">${esc(p.repo)}</a>`)}${fact("License", esc(i.license))}${i.stars === null ? "" : fact(p.siblings > 1 ? "Stars on its repo" : "Stars", i.stars)}${i.used ? fact("Used by", i.used + (i.used === 1 ? " project" : " projects")) : ""}${i.pushed ? fact("Last push", day(i.pushed)) : ""}
${p.deps.length ? fact("Depends on", p.deps.map((d) => esc(d.name)).join(", ")) : ""}${versions.length ? fact("Blood versions", versions.map((v) => esc(v) + ": " + { pass: "works", fail: "fails", timeout: "timed out", error: "not checked" }[i.history[v].status]).join("<br>")) : ""}</dl></article>
${api.length ? `<section><h2>Public API <span class="dim">${api.length}</span></h2><ul class="api" tabindex="0">${api.map((a) => `<li><code>${esc(cut(a.sig.replace(/^pub /, "").replace(/\s+/g, " "), 400))}</code>${a.doc ? `<p>${esc(cut(a.doc.replace(/\[\[([^\]]+)\]\]/g, "$1").replace(/\x60/g, "").replace(/\s+/g, " "), 300))}</p>` : ""}</li>`).join("")}</ul></section>` : ""}
${rd ? `<section class="readme"><h2>README</h2>${render(rd.text, { root: blob, dir: blob + rd.path.split("/").slice(0, -1).map((x) => x + "/").join("") })}</section>` : ""}</main>`);
};

const about = `${top("")}<main class="wrap prose"><h1>How checks work</h1>
<p>For every library, ${NAME} makes a new project, runs the install command shown on the page, then runs <code>blood check</code>. That checks the types and ownership rules of the whole package, not only the parts a small program would use.</p>
<h2>What each result means</h2><dl>
<dt>Works</dt><dd>The install command succeeded and <code>blood check</code> found no errors. A package whose only errors are in benchmarks it ships still counts as working, and its page says so.</dd>
<dt>Fails check</dt><dd>It installed, but Blood found errors in the package or something it depends on.</dd>
<dt>Won't install</dt><dd>The install command failed. The page shows why.</dd>
<dt>Not checked</dt><dd>There is no result yet, or the check ran out of time.</dd></dl>
<h2>Blood types</h2><p>Our shorthand for the strongest access a package needs. It isn't a safety rating, and it isn't part of Blood.</p><dl>${Object.entries(TYPES).map(([t, x]) => `<dt>Type ${t}</dt><dd>${x}</dd>`).join("")}<dt>Type ?</dt><dd>Won't install or isn't checked yet, so its access is unknown</dd></dl>
<h2>What a check doesn't tell you</h2><p>It is not a security review, and it doesn't run the package or its tests. Checks run on Linux x86-64 only, so a package made for macOS or Windows can fail here and work there.</p>
<h2>Which packages are listed</h2><p>Public GitHub repositories with a <code>package.blood</code> file that has no <code>entry</code>, the field that names a program to run. We leave out forks, tests, examples, copies of Blood's own packages, and ${internal} packages that look like internal parts of an app.</p>
<p>To be found, make your repository public and add the <code>blood-lang</code> topic. A comment starting with <code>///</code> at the top of <code>package.blood</code> becomes the description.</p>
<h2>Stars and use</h2><p>Stars belong to a whole GitHub repository, so every package in one repository shows the same number. "Used by" counts the public projects we found that depend on a package. Blood has no central registry, so nobody can count downloads.</p>
<p>"Recommended" puts working packages first, then ones with a repository or description of their own, then stars.</p>
<h2>Visitor statistics</h2><p>We use Cloudflare Web Analytics to count visits and see which pages people read. Its script runs in your browser and sends Cloudflare the page address, the site you came from and how fast the page loaded. What you type in the search box isn't sent.</p>
<h2>For tools</h2><p>The whole index is one file: <a href="index.json">index.json</a>.</p>
<p class="dim">${items.length} packages listed, ${works} working on Blood ${esc(latest)}. Last checked ${day(checkedAt)}.</p></main>`;

await rm("dist", { recursive: true, force: true });
await mkdir("dist", { recursive: true });
await cp("site", "dist", { recursive: true });
await writeFile("dist/index.html", shell(NAME + ": Blood packages that install and type-check", "Search packages for the Blood programming language, with tested install commands.", "", "", home, `<script src="packages.js" defer></script>`));
await writeFile("dist/about.html", shell("How checks work · " + NAME, "What " + NAME + " tests and what it doesn't.", "about.html", "", about));
for (const i of items) { await mkdir("dist/" + i.page, { recursive: true }); await writeFile("dist/" + i.page + "index.html", pkgPage(i)); }
await writeFile("dist/sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${["", "about.html", ...items.map((i) => i.page)].map((x) => `<url><loc>${esc(SITE + x)}</loc></url>`).join("\n")}\n</urlset>\n`);
await writeFile("dist/packages.js", "window.BLOOD_BANK = " + JSON.stringify({ access, status: labels, packages: items.map((i) => ({
  id: i.id, name: i.p.name, version: i.p.version ?? "", description: i.description, repo: i.p.repo, source: source(i.p), own: !!i.p.official, license: i.license, status: i.status, type: i.type, tip: i.tip, where: where(i.p), needs: i.known ? i.needs : [], stars: i.stars, used: i.used, pushed: i.pushed, day: i.pushed ? day(i.pushed) : "", release: !!(i.p.official || i.p.tag),
  note: [benchNote(i), tagNote(i)].filter(Boolean).join(" "), error: ["fails", "no-install"].includes(i.status) ? i.c.message.split("\n").slice(0, 6).join("\n").slice(0, 700) : "",
  grants: i.need.grants.length ? grantLines(i.need.grants) : "", command: command(i), page: i.page + "index.html", hasApi: !!i.c?.api?.length,
  words: cut((i.c?.api ?? []).slice(0, 60).map((a) => a.name.split(".").slice(1).join(".")).join(" "), 800) })) }) + ";\n");
await writeFile("dist/index.json", JSON.stringify({ format: 1, checked_at: checkedAt, blood: latest, packages: items.map((i) => ({
  id: safe(i.id), name: i.p.name, version: safe(i.p.version ?? ""), description: safe(i.description), repo: i.p.repo, official: !!i.p.official, stars: i.p.stars,
  license: safe(i.p.license ?? ""), status: i.status, message: i.status === "works" ? benchNote(i) : safe(i.c?.message ?? ""), args: i.args, access: i.caps, native: i.native, grants: i.need.grants })) }));
console.error(`${items.length} packages, ${works} working on ${latest}; ${internal} app-internal packages left out`);
