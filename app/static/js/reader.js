/* A book, read here. */

/* ---------- the reader: EPUB with epub.js, PDF in the browser's own viewer ---------- */

let jfBook = null, jfBookKeys = null, jfBlob = null;
function closeBook() {
  jfBook?.destroy();
  document.removeEventListener("keyup", jfBookKeys);
  if (jfBlob) URL.revokeObjectURL(jfBlob);
  jfBook = jfBookKeys = jfBlob = null;
}
async function showJfRead(t, [id]) {
  closeBook();
  const x = await api(`/api/jf/item/${encodeURIComponent(id)}`);
  if (t !== ticket) return;
  paint(t, `<div class="reader" id="reader">
    <header class="rbar"><a class="ghost icon" href="#/jf/item/${esc(x.id)}" aria-label="Back to the book">${ICON.x}</a>
      <strong class="rtitle">${esc(x.name)}</strong><span class="grow"></span>
      <select id="rToc" aria-label="Contents" hidden></select>
      <button class="ghost icon" id="rSmaller" aria-label="Smaller text">A−</button><button class="ghost icon" id="rBigger" aria-label="Larger text">A+</button>
      <span class="stat" id="rAt"></span></header>
    <div class="rstage"><button class="rturn prev" id="rPrev" aria-label="Previous page">‹</button><div class="rpage" id="rPage"><div class="note">${SPIN}<p>Opening the book…</p></div></div><button class="rturn next" id="rNext" aria-label="Next page">›</button></div>
    <div class="rline"><i id="rLine"></i></div></div>`);
  const r = await fetch(`/api/jf/stream/Items/${encodeURIComponent(id)}/Download`, { credentials: "same-origin" });
  if (!r.ok) {
    const why = r.status === 403 ? "Your Jellyfin account isn't allowed to download, and reading here needs that. Ask an admin." : `Jellyfin answered ${r.status}.`;
    return paint(t, `<div class="note"><strong>Couldn't open this book</strong>${esc(why)}</div>`);
  }
  const buf = await r.arrayBuffer();
  if (t !== ticket) return;
  const head = new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(5, buf.byteLength)));
  const page = $("#rPage");
  if (head.startsWith("%PDF")) {
    $("#reader").classList.add("pdf");
    const url = (jfBlob = URL.createObjectURL(new Blob([buf], { type: "application/pdf" })));
    page.innerHTML = `<iframe title="${esc(x.name)}" src="${url}"></iframe>`;
    post("/api/jf/progress", { id: x.id, position: 1 }).catch(() => {});
    return;
  }
  if (!head.startsWith("PK")) {
    return paint(t, `<div class="note"><strong>Parlor reads EPUB and PDF books</strong>This one is in another format; open it in Jellyfin or a reader app.</div>`);
  }
  await loadScript("vendor/jszip.min.js");
  await loadScript("vendor/epub.min.js");
  if (t !== ticket) return;
  page.innerHTML = "";
  const book = (jfBook = ePub(buf));
  const rendition = book.renderTo(page, { width: "100%", height: "100%", flow: "paginated", spread: "auto", allowScriptedContent: false });
  const css = getComputedStyle(document.body);
  const bg = css.getPropertyValue("--bg").trim();
  rendition.themes.default({ html: { background: bg, "color-scheme": css.getPropertyValue("color-scheme").trim() || "dark" },
    body: { color: css.getPropertyValue("--text").trim(), background: bg, "font-family": "Georgia, 'Iowan Old Style', serif", "line-height": "1.65" },
    a: { color: css.getPropertyValue("--link").trim() }, "img, svg": { "max-width": "100%" } });
  let size = pref("bookSize") || 100;
  rendition.themes.fontSize(`${size}%`);
  const resize = (d) => { size = Math.min(180, Math.max(70, size + d)); setPref("bookSize", size); rendition.themes.fontSize(`${size}%`); };
  $("#rSmaller").addEventListener("click", () => resize(-10));
  $("#rBigger").addEventListener("click", () => resize(10));
  $("#rPrev").addEventListener("click", () => rendition.prev());
  $("#rNext").addEventListener("click", () => rendition.next());
  const keys = (e) => { if (e.key === "ArrowLeft") rendition.prev(); if (e.key === "ArrowRight" || e.key === " ") rendition.next(); };
  document.addEventListener("keyup", (jfBookKeys = keys));
  rendition.on("keyup", keys);
  let x0 = null; // swipe to turn
  rendition.on("touchstart", (e) => { x0 = e.changedTouches[0].screenX; });
  rendition.on("touchend", (e) => { const dx = e.changedTouches[0].screenX - x0; if (Math.abs(dx) > 40) dx < 0 ? rendition.next() : rendition.prev(); });
  let finished = false;
  rendition.on("relocated", (loc) => {
    setPref(`book:${id}`, loc.start.cfi);
    const pct = book.locations.length() ? Math.round(100 * book.locations.percentageFromCfi(loc.start.cfi)) : null;
    if (pct != null) { setPref(`book:${id}:pct`, pct); $("#rAt").textContent = `${pct}%`; $("#rLine").style.width = `${pct}%`; }
    if (loc.atEnd && !finished) { finished = true; post("/api/jf/progress", { id: x.id, played: true }).catch(() => {}); }
  });
  book.loaded.navigation.then((nav) => {
    const flat = [];
    const walk = (items, depth) => items.forEach((i) => { flat.push([i.href, "  ".repeat(depth) + i.label.trim()]); walk(i.subitems || [], depth + 1); });
    walk(nav.toc, 0);
    if (!flat.length) return;
    const toc = $("#rToc");
    toc.innerHTML = `<option value="">Contents</option>` + flat.map(([href, label]) => `<option value="${esc(href)}">${esc(label)}</option>`).join("");
    toc.hidden = false;
    toc.addEventListener("change", () => { if (toc.value) rendition.display(toc.value); toc.value = ""; });
  });
  await rendition.display(pref(`book:${id}`) || undefined);
  book.ready.then(() => book.locations.generate(1200)).then(() => {
    const loc = rendition.currentLocation();
    if (loc?.start) rendition.emit("relocated", loc);
  }).catch(() => {});
}
addEventListener("hashchange", () => { if (!location.hash.startsWith("#/jf/read/")) closeBook(); });
