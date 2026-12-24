// Reads the parts of package.blood the index needs. This is not a Blood parser:
// it handles literal manifests and returns null for anything it can't recognise.

/** Blanks out comments and string contents' effect on nesting; returns top-level field text by name. */
export function parseManifest(text) {
  const doc = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\/\/\/ ?(.*)$/);
    if (m) doc.push(m[1]);
    else if (/^\s*Package\s*\{/.test(line)) break;
  }
  const start = text.search(/^\s*Package\s*\{/m);
  if (start < 0) return null;
  const src = stripComments(text.slice(start));
  const fields = topFields(src.slice(src.indexOf("{") + 1));
  const str = (v) => v?.match(/^"((?:[^"\\]|\\.)*)"/)?.[1] ?? null;
  const list = (v) => [...(v ?? "").matchAll(/\.([A-Z][A-Za-z]*)/g)].map((m) => m[1]);
  const name = str(fields.name);
  if (!name || !/^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/.test(name)) return null;
  const deps = [...(fields.deps ?? "").matchAll(/Dep\s*\{\s*name:\s*"([^"]+)"([^}]*)/g)]
    .map((m) => {
      const dep = { name: m[1], source: m[2].match(/source:\s*\.(\w+)/)?.[1] ?? "Workspace" };
      const repo = m[2].match(/url:\s*"https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?"/)?.[1];
      if (repo) { dep.repo = repo; dep.path = m[2].match(/path:\s*"([^"]*)"/)?.[1] ?? ""; }
      return dep;
    });
  return {
    name, version: /^[\w.+-]{1,64}$/.test(str(fields.version) ?? "") ? str(fields.version) : null, entry: str(fields.entry), doc: doc.join(" ").trim(),
    caps: fields.caps === undefined ? null : list(fields.caps),
    ffi: /^true/.test(fields.ffi ?? "") || /\S/.test((fields.ffi ?? "").replace(/^(false|\[\s*\])/, "")),
    toolchain: str(fields.toolchain), deps,
  };
}

function stripComments(s) {
  let out = "", i = 0, q = false;
  while (i < s.length) {
    const c = s[i];
    if (q) { out += c; if (c === "\\") out += s[++i] ?? ""; else if (c === '"') q = false; i++; continue; }
    if (c === '"') { q = true; out += c; i++; continue; }
    if (c === "/" && s[i + 1] === "/") { while (i < s.length && s[i] !== "\n") i++; continue; }
    out += c; i++;
  }
  return out;
}

function topFields(s) {
  const fields = {};
  let i = 0;
  while (i < s.length) {
    const m = s.slice(i).match(/^[\s,]*([a-z_]+)\s*:\s*/);
    if (!m) break;
    i += m[0].length;
    const from = i;
    let depth = 0, q = false;
    for (; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c === "\\") i++; else if (c === '"') q = false; continue; }
      if (c === '"') q = true;
      else if ("[{(".includes(c)) depth++;
      else if ("]})".includes(c)) { if (depth === 0) break; depth--; }
      else if (depth === 0 && (c === "\n" || c === ",")) break;
    }
    fields[m[1]] = s.slice(from, i).trim();
    if (s[i] === "}") break;
  }
  return fields;
}

const SKIP = /(^|\/)(tests?|fixtures?[^/]*|conformance|smoke|probes?|examples?|samples?|vendor|vendored|third_party|node_modules|bench(es|marks?)?|prototypes?|experiments?|spikes?|lab|\.blood|upstream|compare|acceptance|demos?|e2e)(\/|$)/i;
// Paths end up in commands that people paste, so ones with anything but ordinary characters are left out too.
const ORDINARY = /^[\w@+., /-]*$/;
export const skipPath = (p) => SKIP.test(p.replace(/\/?package\.blood$/, "")) || !ORDINARY.test(p);

/** The highest plain semantic version tag (v1.2.3 or 1.2.3), or null. Prereleases don't count. */
export function latestTag(tags) {
  const v = tags.map((t) => [t, t.match(/^v?(\d+)\.(\d+)\.(\d+)$/)]).filter(([, m]) => m);
  v.sort(([, a], [, b]) => b[1] - a[1] || b[2] - a[2] || b[3] - a[3]);
  return v[0]?.[0] ?? null;
}
