import test from "node:test";
import assert from "node:assert/strict";
import { latestTag, parseManifest, skipPath } from "./manifest.mjs";
import { render, summary } from "./markdown.mjs";
import { addArgs, doubts, idOf, isDue, isHiccup, isProgram, isLibrary, listed, mergeGrants, missingCaps, onlyBenchmarks, usedBy } from "./rules.mjs";
import { sandboxed } from "./sandbox.mjs";

test("reads a manifest, ignoring comments and nested names", () => {
  const m = parseManifest(`/// \`ssh\`: talks to servers.
Package {
    // name: "wrong"
    name: "ssh", version: "1.2.0"
    caps: [.Net, .Fs]
    deps: [
        Dep { name: "http", source: .Blood }
        Dep { name: "wire" }
    ]
}`);
  assert.equal(m.name, "ssh");
  assert.equal(m.version, "1.2.0");
  assert.equal(m.entry, null);
  assert.deepEqual(m.caps, ["Net", "Fs"]);
  assert.deepEqual(m.deps.map((d) => d.name), ["http", "wire"]);
  assert.equal(m.doc, "`ssh`: talks to servers.");
  assert.equal(parseManifest('{"type": "recipe"}'), null);
});

test("a package with an entry is an app", () => {
  assert.equal(isLibrary({ name: "x", entry: "x.main" }), false);
  assert.equal(isLibrary({ name: "x.y", entry: null }), true);
  assert.equal(isLibrary({ name: "x-y", entry: null }), false);
});

test("tests, examples and vendored code are skipped; ordinary folders aren't", () => {
  for (const p of ["tests/a/package.blood", "a/fixture-workspace/package.blood", "vendor/ui/package.blood"]) assert.ok(skipPath(p), p);
  for (const p of ["package.blood", "pkg/contest/package.blood", "latest/package.blood"]) assert.ok(!skipPath(p), p);
});

test("a package can't put shell or terminal codes in its version or folder", () => {
  const version = (v) => parseManifest(`Package {\n  name: "a"\n  version: "${v}"\n}`).version;
  assert.equal(version("1.2.3-rc.1+b"), "1.2.3-rc.1+b");
  for (const v of ["1\u001b[2K", "1; rm x", "$(x)"]) assert.equal(version(v), null);
  for (const p of ["lib;x", "a\u001b[31m", "a'b", "$(x)", "a\nb"]) assert.ok(skipPath(p + "/package.blood"), p);
  assert.ok(!skipPath("packages/my lib/package.blood"));
});

test("tags sort by number, not text", () => {
  assert.equal(latestTag(["v0.9.0", "v0.10.0", "v0.11.0-rc1", "nightly"]), "v0.10.0");
  assert.equal(latestTag(["nightly"]), null);
});

test("a hyphenated repository gets --name", () => {
  assert.deepEqual(addArgs({ repo: "t/blood-nfd", path: "", name: "nfd" }, "v0.1.0"), ["add", "github:t/blood-nfd@v0.1.0", "--name", "nfd"]);
  assert.deepEqual(addArgs({ repo: "t/uuid", path: "", name: "uuid" }, "v1.0.0", { caps: ["Random"], ffi: true }), ["add", "github:t/uuid@v1.0.0", "--caps", "Random", "--allow-ffi"]);
  assert.deepEqual(addArgs({ official: true, name: "csv", repo: "anomalyco/blood", path: "pkg/csv" }, "v0.0.19"), ["add", "csv"]);
});

test("app internals, duplicates and copies of Blood's packages aren't listed", () => {
  const p = (repo, path, name, more = {}) => ({ repo, path, name, entry: null, doc: "", siblings: 2, ...more });
  const r = listed([p("a/lib", "", "lib"), p("a/lib", "", "lib"), p("a/app", "app", "app", { entry: "app.main" }), p("a/app", "core", "core"),
    p("a/app", "wire", "wire", { doc: "Packet formats." }), p("b/fork", "pkg/csv", "csv")], [{ official: true, name: "csv" }]);
  assert.deepEqual(r.packages.map(idOf), ["csv", "a/lib", "a/app/wire"]);
  assert.equal(r.internal, 1);
});

test("access the type-checker asks for is found", () => {
  const d = "`m.load` needs `std.sys.Fs` (`.Fs`), which its external package was not granted: add `.Fs` to its `Dep { caps: [...] }`";
  assert.deepEqual(missingCaps([d, d, "type_mismatch: expected `u64`"]), [{ symbol: "m.load", cap: "Fs" }]);
});

test("benchmark errors alone don't count as a failure", () => {
  const b = "[access] rejected service_wiring: `std.perf.Bencher.step` uses the machine itself, whatever layer it is given";
  assert.ok(onlyBenchmarks([b, b]));
  assert.ok(!onlyBenchmarks([b, "[check] rejected type_mismatch"]));
  assert.ok(!onlyBenchmarks([]));
});

test("late grants merge with the ones Blood suggested", () => {
  assert.deepEqual(mergeGrants(['Grant { via: ["a", "b"], caps: [.Net], allow_ffi: true }'], { '["a","b"]': ["Fs"], '["a","c"]': ["Env"] }),
    ['Grant { via: ["a", "b"], caps: [.Fs, .Net], allow_ffi: true }', 'Grant { via: ["a", "c"], caps: [.Env] }']);
});

test("counts the other repositories that use a package, each once", () => {
  const list = [{ name: "http", official: true, repo: "anomalyco/blood", path: "" }, { name: "x", repo: "a/x", path: "" }];
  const http = { name: "http", source: "Blood" }, x = { name: "x", source: "Git", repo: "A/x", path: "" };
  const n = usedBy([{ repo: "b/app", deps: [http, x] }, { repo: "b/app", deps: [http] }, { repo: "a/x", deps: [x, { name: "http", source: "Workspace" }] }], list);
  assert.deepEqual([n.get(idOf(list[0])), n.get(idOf(list[1]))], [1, 1]);
});

test("network trouble isn't blamed on the package", () => {
  for (const m of ["fatal: unable to access 'https://github.com/a/b/': Could not resolve host: github.com", "error: RPC failed; curl 56", "The requested URL returned error: 503"]) assert.ok(isHiccup(m), m);
  for (const m of ["a fetched package cannot be called 'cli': 'cli' is reserved", "package subdirectory blood in the fetched repository: NotFound", undefined]) assert.ok(!isHiccup(m), m);
});

test("checks what is new, changed or unfinished, and failures again after a week", () => {
  const p = { sha: "1", tag: null }, now = Date.parse("2027-01-10T00:00:00Z");
  const old = (status, at = "2027-01-09T00:00:00Z") => ({ sha: "1", tag: null, os: "linux", status, at });
  assert.ok(isDue(undefined, p, "linux", now));
  assert.ok(isDue({ ...old("pass"), os: undefined }, p, "linux", now), "a Mac result is checked again on Linux");
  assert.ok(isDue(old("pass"), { ...p, sha: "2" }, "linux", now));
  assert.ok(isDue(old("error"), p, "linux", now) && isDue(old("timeout"), p, "linux", now));
  assert.ok(!isDue(old("pass", "2026-01-01T00:00:00Z"), p, "linux", now) && !isDue(old("fail"), p, "linux", now));
  assert.ok(isDue(old("fail", "2027-01-01T00:00:00Z"), p, "linux", now));
});

test("refuses results that lost many packages, but accepts a new Blood version", () => {
  const data = (n, checks) => ({ "discovered.json": { packages: Array(n).fill({}) }, "official.json": Array(100), "checks.json": checks });
  const all = (v, k) => Object.fromEntries(Array.from({ length: 10 }, (_, i) => ["p" + i, { [v]: { status: i < k ? "pass" : "fail" } }]));
  assert.deepEqual(doubts(data(100, all("0.0.19", 9)), data(99, all("0.0.19", 9))), []);
  assert.equal(doubts(data(100, all("0.0.19", 9)), data(40, all("0.0.19", 3))).length, 2);
  const both = Object.fromEntries(Object.entries(all("0.0.19", 9)).map(([k, v]) => [k, { ...v, ...all("0.0.20", 2)[k] }]));
  assert.deepEqual(doubts(data(100, all("0.0.19", 9)), data(100, both)), []);
});

test("spots a program that has no entry", () => {
  const c = { status: "fail", stage: "check", message: "`std.sys.Host` is the whole machine, and only a program root grants it: … (related.main) at main.blood:215:15" };
  assert.ok(isProgram("related", c));
  assert.ok(!isProgram("other", c) && !isProgram("related", { ...c, status: "pass" }) && !isProgram("related", undefined));
});

test("the Linux sandbox shows only what it lists, and has no network while checking", () => {
  const at = { work: "/t/w", cache: "/t/c", toolchain: "/home/me/.blood/toolchains/v1" };
  const [cmd, check] = sandboxed("check", at, ["blood", "check"], "linux");
  const fetch = sandboxed("fetch", at, ["blood"], "linux")[1];
  assert.equal(cmd, "/usr/bin/bwrap");
  assert.ok(check.includes("--unshare-all") && !check.includes("--share-net") && fetch.includes("--share-net"));
  const bound = (a, flag) => a.flatMap((x, i) => (x === flag ? [a[i + 1]] : []));
  assert.deepEqual(bound(check, "--bind"), ["/t/w"]);
  assert.deepEqual(bound(fetch, "--bind"), ["/t/c", "/t/w"]);
  assert.ok(![...bound(check, "--ro-bind"), ...bound(fetch, "--ro-bind")].some((d) => ["/", "/home", "/home/me", "/run", "/var", "/etc"].includes(d)));
  assert.throws(() => sandboxed("check", at, ["blood"], "win32"));
  assert.throws(() => sandboxed("other", at, ["blood"], "linux"));
});

const base = { root: "https://github.com/a/b/blob/s/", dir: "https://github.com/a/b/blob/s/docs/" };
test("a hostile README can't add markup or unsafe links", () => {
  const html = render(`<script>alert(1)</script> <img src=x onerror=alert(1)>
[a](javascript:alert(1)) [b](data:text/html,x) [c](https://ok.dev/"onmouseover="x) **<b onclick=x>hi</b>**

\`\`\`
<script>x</script>
\`\`\``, base);
  assert.doesNotMatch(html, /<(script|img|b)\b/i);
  assert.doesNotMatch(html, /href="(javascript|data)/i);
  assert.doesNotMatch(html, /<[^>]*\son\w+=/i);
  assert.match(html, /&lt;script&gt;x/);
});

test("links resolve inside the repository, and code is left alone", () => {
  assert.match(render("[g](guide.md) and `a * b * c`", base), /href="https:\/\/github.com\/a\/b\/blob\/s\/docs\/guide.md".*<code>a \* b \* c<\/code>/);
  assert.equal(summary("# T\n\n[![x](y)](z)\n\n> Experimental. Do not use this in production.\n\nReads **files** quickly and safely.\n"), "Reads files quickly and safely.");
  assert.equal(summary("# Shiba for Blood\n\n> Careful.\n\n## Install\n\nAdd these lines to your manifest file.\n"), "Shiba for Blood");
});
