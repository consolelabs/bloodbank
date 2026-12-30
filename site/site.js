// Search, filters, tooltips and copy buttons. The list also works without this script.
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");

document.addEventListener("click", async (e) => {
  const b = e.target.closest(".cmd button");
  if (!b) return;
  const pre = b.previousElementSibling;
  const done = await navigator.clipboard.writeText(pre.textContent).then(() => true, () => false);
  if (!done) getSelection().selectAllChildren(pre);
  b.textContent = done ? "copied" : "select it";
  b.dataset.done = 1;
  setTimeout(() => { b.textContent = "copy"; delete b.dataset.done; }, 1400);
});

// Point at a bag, or reach its row by keyboard, to see what it means. On touch, opening the package says the same.
const tip = document.body.appendChild(Object.assign(document.createElement("div"), { className: "tip", hidden: true }));
tip.setAttribute("role", "tooltip");
const hideTip = () => { tip.hidden = true; };
const showTip = (el) => {
  const [type, text, bag] = el.dataset.tip.split("|"), r = el.getBoundingClientRect();
  tip.innerHTML = `<b>${esc(type)}</b><span>${esc(text)}</span><span>${esc(bag)}</span><small>Types are our shorthand for the access a package needs, not a safety rating.</small>`;
  tip.hidden = false;
  const top = r.top - tip.offsetHeight - 10;
  tip.style.left = Math.max(12, Math.min(r.left, innerWidth - tip.offsetWidth - 12)) + "px";
  tip.style.top = (top < 8 ? r.bottom + 10 : top) + "px";
};
document.addEventListener("pointerover", (e) => { const el = e.pointerType !== "touch" && e.target.closest("[data-tip]"); el ? showTip(el) : hideTip(); });
document.addEventListener("focusin", (e) => { const el = e.target.matches(".go:focus-visible") && e.target.querySelector("[data-tip]"); el ? showTip(el) : hideTip(); });
for (const type of ["focusout", "click"]) document.addEventListener(type, hideTip);
addEventListener("scroll", hideTip, { passive: true });

const D = window.BLOOD_BANK;
if (D) {
  const all = D.packages, keys = D.access.map((a) => a[0]), LABEL = Object.fromEntries(D.access);
  const url = new URLSearchParams(location.search);
  const S = { q: url.get("q") ?? "", from: url.get("from"), status: D.status[url.get("status")] ? url.get("status") : "", allow: url.has("allow") ? url.get("allow").split(",").filter((k) => keys.includes(k)) : keys, sort: ["stars", "used", "new", "name"].includes(url.get("sort")) ? url.get("sort") : "", has: (url.get("has") ?? "").split(",").filter((k) => ["stars", "release", "license"].includes(k)), page: Number.parseInt(url.get("page"), 10) || 1, open: "" };
  if (!["community", "own", "all"].includes(S.from)) S.from = null;
  // A search looks everywhere until a tab is picked.
  const from = () => S.from ?? (S.q.trim() ? "all" : "community");
  const plural = (n, w) => n + " " + w + (n === 1 ? "" : "s");
  const soft = (s) => esc(s).replace(/([.\/_])/g, "$1<wbr>");
  for (const p of all) p.text = [p.name, p.id, p.description, p.words].join(" ").toLowerCase();

  // Every sort falls back to the recommended order, which is how the packages arrive.
  const SORT = { stars: (a, b) => (b.stars ?? -1) - (a.stars ?? -1), used: (a, b) => b.used - a.used, new: (a, b) => (b.pushed ?? "").localeCompare(a.pushed ?? ""), name: (a, b) => a.name.localeCompare(b.name) };
  const HAS = { stars: (p) => p.stars > 0, release: (p) => p.release, license: (p) => p.license !== "Not stated" };
  const hits = () => {
    const words = S.q.toLowerCase().split(/\s+/).filter(Boolean), set = from();
    const rank = (p) => { const n = p.name.toLowerCase(); return !words.length || n === words.join(" ") ? 0 : words.every((w) => n.includes(w)) ? 1 : words.every((w) => p.description.toLowerCase().includes(w)) ? 2 : 3; };
    return all.filter((p) => (set === "all" || (set === "own") === p.own) && words.every((w) => p.text.includes(w)) && S.has.every((k) => HAS[k](p))).map((p) => [rank(p), p]).sort((a, b) => (S.sort ? SORT[S.sort](a[1], b[1]) : 0) || a[0] - b[0]).map((x) => x[1]);
  };
  const bag = (p, cls) => `<span class="${cls}" data-tip="${esc(p.tip)}"><span class="sr">${esc(p.tip.split("|")[0])}, </span><svg aria-hidden="true"><use href="#bag-${p.status}"/></svg><span class="t2" aria-hidden="true">${p.type}</span></span>`;
  const cmd = (text) => `<div class="cmd"><pre>${esc(text)}</pre><button type="button">copy</button></div>`;
  const detail = (p) => `<article class="det"><div class="main"><h3>${soft(p.name)}</h3>
<div class="state"><span class="stamp ${p.status}">${D.status[p.status]}</span><span class="dim">${p.version ? "version " + esc(p.version) : "no version"}</span></div>
${p.description ? `<p>${esc(p.description)}</p>` : ""}${p.note ? `<p class="dim">${esc(p.note)}</p>` : ""}
${p.grants ? `<p class="dim">First add this inside Package { } in package.blood:</p>${cmd(p.grants)}<p class="dim">Then run:</p>` : ""}${cmd(p.command)}
${p.error ? `<p>What Blood said:</p><pre class="err" tabindex="0">${esc(p.error)}</pre>` : ""}
<p><a href="${esc(p.page)}">Full page${p.hasApi ? ", with its public API" : ""}</a></p></div>
<dl><div><dt>Type</dt><dd>${bag(p, "big")}${esc(p.tip.split("|")[1])}</dd></div>
${p.needs.length ? `<div><dt>Can use</dt><dd><ul>${p.needs.map((n) => `<li>${esc(LABEL[n])}</li>`).join("")}</ul></dd></div>` : ""}
<div><dt>License</dt><dd>${esc(p.license)}</dd></div>${p.stars === null ? "" : `<div><dt>Stars</dt><dd>${p.stars}</dd></div>`}${p.used ? `<div><dt>Used by</dt><dd>${plural(p.used, "project")}</dd></div>` : ""}<div><dt>Source</dt><dd><a href="${esc(p.source)}" rel="noopener">${soft(p.repo)}</a></dd></div></dl></article>`;
  const lacks = (p) => p.needs.filter((n) => !S.allow.includes(n));
  const facts = (p) => {
    const f = [p.stars ? plural(p.stars, "star") : "", p.used ? "used by " + p.used : "", S.sort === "new" && p.day ? p.day : ""].filter(Boolean);
    return f.length ? `<small>${f.join(" · ")}</small>` : "";
  };
  const row = (p) => {
    const l = lacks(p);
    return `<button type="button" class="go" data-act="open" data-v="${esc(p.id)}" aria-expanded="${S.open === p.id}">${bag(p, "ico")}<span class="nm"><b>${soft(p.name)}</b>${p.where ? `<small>${soft(p.where)}</small>` : ""}${facts(p)}</span><span class="d">${esc(p.description || "No description")}</span><span class="st ${p.status}">${D.status[p.status]}${p.status === "works" && l.length ? `<small>needs ${esc(l.slice(-2).map((n) => LABEL[n].toLowerCase()).join(", "))}${l.length > 2 ? " and " + (l.length - 2) + " more" : ""}</small>` : ""}</span></button>${S.open === p.id ? detail(p) : ""}`;
  };
  const PER_PAGE = 25;
  // The first, the last and the pages around this one. A gap of a single page shows that page instead of dots.
  const pager = (page, pages) => {
    if (pages < 2) return "";
    const shown = Array.from({ length: pages }, (_, i) => i + 1).filter((n) => n === 1 || n === pages || Math.abs(n - page) <= 1 || (n === 2 && page === 4) || (n === pages - 1 && page === pages - 3));
    const step = (n, text) => `<button type="button" data-act="page" data-v="${n}"${n < 1 || n > pages ? " disabled" : ""}>${text}</button>`;
    return step(page - 1, "previous") + shown.map((n, i) => `${i && n - shown[i - 1] > 1 ? '<span aria-hidden="true">…</span>' : ""}<button type="button" data-act="page" data-v="${n}" aria-label="Page ${n}"${n === page ? ' aria-current="page"' : ""}>${n}</button>`).join("") + step(page + 1, "next");
  };
  const draw = () => {
    const base = hits(), h = base.filter((p) => !S.status || p.status === S.status), any = S.allow.length === keys.length;
    const n = (s) => base.filter((p) => p.status === s).length;
    $("#sum").textContent = n("works") + " of " + base.length;
    $("#stock").innerHTML = Object.entries(D.status).map(([s, l]) => `<button type="button" data-act="status" data-v="${s}" aria-pressed="${S.status === s}"><span>${l}</span><span class="bar ${s}"><i data-n="${base.length ? 100 * n(s) / base.length : 0}"></i></span><span>${n(s)} <em>of ${base.length}</em></span></button>`).join("");
    for (const i of document.querySelectorAll("#stock i")) i.style.width = i.dataset.n + "%";
    for (const t of document.querySelectorAll("[data-act=from]")) t.setAttribute("aria-pressed", t.dataset.v === from());
    for (const t of document.querySelectorAll("[data-act=allow]")) { const on = S.allow.includes(t.dataset.v); t.setAttribute("aria-pressed", on); t.firstElementChild.className = "well" + (on ? " yes" : ""); }
    for (const t of document.querySelectorAll("[data-act=has]")) t.setAttribute("aria-pressed", S.has.includes(t.dataset.v));
    const works = h.filter((p) => p.status === "works"), yes = works.filter((p) => !lacks(p).length), no = works.filter((p) => lacks(p).length), bad = h.filter((p) => p.status !== "works");
    // Pages run through the list in the order it is shown, so a group can carry on over several of them.
    const order = any ? h : [...yes, ...no, ...bad], pages = Math.max(1, Math.ceil(order.length / PER_PAGE));
    S.page = Math.min(Math.max(1, S.page), pages);
    const first = (S.page - 1) * PER_PAGE, now = order.slice(first, first + PER_PAGE), here = new Set(now);
    const part = (title, l) => { const some = l.filter((p) => here.has(p)); return some.length ? `<h3 class="part">${title} <span class="dim">${l.length}</span></h3>${some.map(row).join("")}` : ""; };
    $("#count").textContent = (any ? plural(h.length, "package") + (S.status ? ", only “" + D.status[S.status] + "”" : "") + "." : yes.length + " of " + plural(works.length, "working package") + " fit your project.") + (pages > 1 ? ` Showing ${first + 1} to ${first + now.length}${any ? "" : ` of ${order.length}`}.` : "");
    $("#list").innerHTML = !h.length ? '<p class="none">No package matches. Try a shorter word, fewer filters, or the All tab.</p>' : any ? now.map(row).join("") : part("Fits your project", yes) + part("Needs more access", no) + part("Doesn't work yet", bad);
    $("#pages").innerHTML = pager(S.page, pages);
    $("#pages").hidden = pages < 2;
    const u = new URLSearchParams();
    if (S.q.trim()) u.set("q", S.q.trim());
    if (S.from) u.set("from", S.from);
    if (S.status) u.set("status", S.status);
    if (S.sort) u.set("sort", S.sort);
    if (S.has.length) u.set("has", S.has.join(","));
    if (!any) u.set("allow", S.allow.join(","));
    if (S.page > 1) u.set("page", S.page);
    try { history.replaceState(null, "", u.size ? "?" + u : location.pathname); } catch { /* opened from disk */ }
  };
  $("#q").value = S.q;
  $("#sort").value = S.sort;
  $("#sort").addEventListener("change", (e) => { S.sort = e.target.value; S.page = 1; draw(); });
  $("#q").addEventListener("input", (e) => { S.q = e.target.value; S.page = 1; draw(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !e.target.matches?.("input, textarea") && !e.target.isContentEditable && !e.metaKey && !e.ctrlKey) { e.preventDefault(); $("#q").focus(); }
    if (e.key === "Escape") { hideTip(); if (S.open) { S.open = ""; draw(); } }
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const { act, v } = b.dataset;
    // Anything that changes which packages are listed starts again from the first page.
    if (act !== "open") S.page = act === "page" ? Number(v) : 1;
    if (act === "page") S.open = "";
    if (act === "clear") { S.q = $("#q").value = ""; $("#q").focus(); }
    if (act === "from") S.from = v;
    if (act === "status") S.status = S.status === v ? "" : v;
    if (act === "open") S.open = S.open === v ? "" : v;
    if (act === "has") S.has = S.has.includes(v) ? S.has.filter((k) => k !== v) : [...S.has, v];
    if (act === "allow") S.allow = keys.filter((k) => (k === v) !== S.allow.includes(k));
    if (act === "allow-none") S.allow = [];
    if (act === "allow-all") S.allow = keys;
    draw();
    if (act === "open" || act === "status") [...document.querySelectorAll("[data-act=" + act + "]")].find((x) => x.dataset.v === v)?.focus({ preventScroll: true });
    if (act === "page") { $("#list").focus({ preventScroll: true }); $("#list").scrollIntoView(); }
  });
  document.documentElement.classList.add("js");
  draw();
}
