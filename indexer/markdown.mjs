// A small Markdown renderer for READMEs written by strangers. Everything is escaped first; raw HTML is dropped,
// images are left out, and only http(s) links survive.
export const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// Finished HTML is parked behind these two control characters while the rest of a line is escaped.
const A = String.fromCharCode(1), Z = String.fromCharCode(2);
const PARKED = new RegExp(A + "(\\d+)" + Z, "g"), MARKS = new RegExp("[" + A + Z + "]", "g");

export function render(md, base) {
  const resolve = (u) => {
    if (/^https?:\/\//i.test(u)) return u;
    if (/^[a-z][a-z0-9+.-]*:/i.test(u) || u.startsWith("//") || u.startsWith("#")) return null;
    try { return new URL(u.replace(/^\//, ""), u.startsWith("/") ? base.root : base.dir).href; } catch { return null; }
  };
  const link = (html, u) => { const r = resolve(u); return r ? `<a href="${esc(r)}" rel="nofollow noopener">${html}</a>` : html; };
  const text = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, "$1<em>$2</em>");
  const inline = (raw) => {
    const kept = [];
    const keep = (h) => A + (kept.push(h) - 1) + Z;
    let s = raw.replace(MARKS, "");
    s = s.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, t, c) => keep("<code>" + esc(c.trim()) + "</code>"));
    s = s.replace(/<(https?:\/\/[^\s>]+)>/g, (_, u) => keep(link(esc(u), u))).replace(/<\/?[a-z][^>]*>/gi, "");
    s = s.replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, "").replace(/!\[[^\]]*\]\([^)]*\)/g, "");
    s = s.replace(/\[([^\]]+)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g, (_, t, u) => keep(link(text(t), u)));
    s = text(s);
    for (let n = 0; n < 4 && s.includes(A); n++) s = s.replace(PARKED, (_, i) => kept[i] ?? "");
    return s;
  };

  const lines = md.replace(/\r/g, "").replace(/<!--[\s\S]*?-->/g, "").split("\n");
  const out = [];
  let para = [];
  const flush = () => { const t = inline(para.join(" ")).trim(); if (t) out.push("<p>" + t + "</p>"); para = []; };
  const cells = (l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m;
    if ((m = l.match(/^\s*(```+|~~~+)/))) {
      flush();
      const body = [];
      while (++i < lines.length && !lines[i].trim().startsWith(m[1])) body.push(lines[i]);
      out.push('<pre tabindex="0"><code>' + esc(body.join("\n")) + "</code></pre>");
    } else if (!l.trim()) flush();
    else if ((m = l.match(/^(#{1,6})\s+(.*?)\s*#*$/))) {
      flush();
      const h = Math.min(6, m[1].length + 2);
      const t = inline(m[2]).trim();
      if (t) out.push(`<h${h}>${t}</h${h}>`);
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) flush();
    else if (l.includes("|") && (lines[i + 1] ?? "").includes("|") && /^[\s|:-]*-[\s|:-]*$/.test(lines[i + 1])) {
      flush();
      const head = cells(l); i++;
      const rows = [];
      while (lines[i + 1]?.includes("|")) rows.push(cells(lines[++i]));
      out.push('<div class="scroll" tabindex="0"><table><thead><tr>' + head.map((c) => "<th>" + inline(c) + "</th>").join("") + "</tr></thead><tbody>" +
        rows.map((r) => "<tr>" + r.map((c) => "<td>" + inline(c) + "</td>").join("") + "</tr>").join("") + "</tbody></table></div>");
    } else if ((m = l.match(/^\s*([-*+]|\d+[.)])\s+(.*)$/))) {
      flush();
      const tag = /\d/.test(m[1]) ? "ol" : "ul";
      const items = [m[2]];
      while (i + 1 < lines.length && lines[i + 1].trim() && !/^\s*(```|~~~|#{1,6}\s)/.test(lines[i + 1])) {
        const n = lines[++i].match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/);
        if (n) items.push(n[1]); else items[items.length - 1] += " " + lines[i].trim();
      }
      out.push(`<${tag}>` + items.map((t) => "<li>" + inline(t) + "</li>").join("") + `</${tag}>`);
    } else if ((m = l.match(/^\s*>\s?(.*)$/))) {
      flush();
      const q = [m[1]];
      while (/^\s*>/.test(lines[i + 1] ?? "")) q.push(lines[++i].replace(/^\s*>\s?/, ""));
      const t = inline(q.join(" ").replace(/\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/g, "")).trim();
      if (t) out.push("<blockquote><p>" + t + "</p></blockquote>");
    } else para.push(l.trim());
  }
  flush();
  return out.join("\n");
}

const plain = (h) => h.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/** What a README says before its second heading, as plain text: the first paragraph there, else the title. */
export function summary(md) {
  // Quotes at the top are usually warnings, not descriptions.
  const html = render(md, { dir: "https://x.invalid/", root: "https://x.invalid/" }).replace(/<blockquote>[\s\S]*?<\/blockquote>/g, "");
  const parts = html.split(/(?=<h[3-6]>)/).filter((s) => s.trim());
  const intro = parts[0]?.startsWith("<h") || parts.length < 2 ? parts[0] ?? "" : parts[0] + parts[1];
  const p = [...intro.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((m) => plain(m[1])).find((t) => t.length > 25);
  return p ?? plain(intro.match(/<h[3-6]>([\s\S]*?)<\/h/)?.[1] ?? "");
}
