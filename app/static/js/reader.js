/* A book, read here. */

/* ---------- the reader: EPUB with epub.js, PDF in the browser's own viewer ---------- */

let jfBook = null, jfBookKeys = null, jfBlob = null;
function closeBook() {
  jfBook?.destroy();
  jfBookKeys?.();
  if (jfBlob) URL.revokeObjectURL(jfBlob);
  jfBook = jfBookKeys = jfBlob = null;
}
async function showJfRead(t, [id]) {
  closeBook();
  const x = await api(`/api/jf/item/${encodeURIComponent(id)}`);
  if (t !== ticket) return;
  const frame = (inside) => `<div class="reader" id="reader">
    <header class="rbar"><button class="icon-btn" id="rClose" aria-label="Back to the book">${FICON.left}</button>
      <h1 class="rtitle">${esc(x.name)}</h1><span class="stat" id="rAt"></span>
      <button class="icon-btn" id="rMenu" aria-label="Contents and text size" aria-haspopup="dialog" hidden>${FICON.tune}</button></header>
    <div class="rstage"><button class="rturn prev" id="rPrev" aria-label="Previous page">${FICON.left}</button><div class="rpage" id="rPage">${inside}</div><button class="rturn next" id="rNext" aria-label="Next page">${ICON.chev}</button></div>
    <div class="rline"><i id="rLine"></i></div></div>`;
  const show = (inside) => {
    stage.classList.remove("page-in"); // a page still rising in would hold the reader (it is fixed) to itself: no height, and a blank book
    paint(t, frame(inside));
    $("#rClose").addEventListener("click", () => ((history.state?.n || 0) > 1 ? history.back() : go(`#/jf/item/${x.id}`)));
  };
  const no = (title, text, again = true) => {
    show(stateBox({ icon: ICON.book, title, text: esc(text), action: again ? '<button class="primary small" onclick="route()">Try again</button>' : "", failed: again }));
    $("#reader").classList.add("pdf"); // no pages to turn
  };
  show(`<div class="note wait">${SPIN}<p>Opening the book…</p></div>`);
  let buf;
  try {
    const r = await fetch(`/api/jf/stream/Items/${encodeURIComponent(id)}/Download`, { credentials: "same-origin" });
    if (t !== ticket) return;
    if (r.status === 403) return no("You can't read this here", "Reading here needs the right to download from Jellyfin. Ask an admin to give it to you.", false);
    if (!r.ok) return no("Couldn't open this book", "Jellyfin didn't send it. Try again in a moment.");
    buf = await r.arrayBuffer();
  } catch { return t === ticket && no("Couldn't open this book", "Parlor can't be reached. Check that this device is online."); }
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
  if (!head.startsWith("PK")) return no("This book is in another format", "Parlor reads EPUB and PDF. Open this one in Jellyfin or a reader app.", false);
  await loadScript("vendor/jszip.min.js");
  await loadScript("vendor/epub.min.js");
  if (t !== ticket) return;
  page.innerHTML = "";
  await new Promise((ok) => { const seen = new ResizeObserver(() => { if (page.clientHeight > 100 || !page.isConnected) { seen.disconnect(); ok(); } }); seen.observe(page); }); // epub.js measures it once, so not before it is there
  if (t !== ticket) return;
  const book = (jfBook = ePub(buf));
  const room = () => { const pad = getComputedStyle(page); return [page.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight), page.clientHeight - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom)]; };
  const rendition = book.renderTo(page, { width: "100%", height: "100%", flow: "paginated", spread: "auto", allowScriptedContent: false });
  const css = getComputedStyle(document.body);
  const bg = css.getPropertyValue("--bg").trim();
  rendition.themes.default({ html: { background: bg, "color-scheme": css.getPropertyValue("color-scheme").trim() || "dark" },
    body: { color: css.getPropertyValue("--text").trim(), background: bg, "font-family": "Georgia, 'Iowan Old Style', serif", "line-height": "1.65" },
    a: { color: css.getPropertyValue("--link").trim() }, "img, svg": { "max-width": "100%" } });
  let size = pref("bookSize") || (isTv() && document.documentElement.dataset.old ? 150 : 100); // a TV's zoom doesn't reach into the book in an engine of 2022
  rendition.themes.fontSize(`${size}%`);
  const resize = (d) => { size = Math.min(200, Math.max(70, size + d)); setPref("bookSize", size); rendition.themes.fontSize(`${size}%`); setTimeout(() => keep && t === ticket && rendition.display(keep), 80); };
  /* The place is the one a person turned to (keep): a phone turned on its side and back shows other pages, and comes back to the very same line */
  let keep = pref(`book:${id}`) || "", turning = false;
  const turn = (d) => { turning = true; d < 0 ? rendition.prev() : rendition.next(); };
  const show_ = (to) => { turning = true; rendition.display(to); };
  $("#rPrev").addEventListener("click", () => turn(-1));
  $("#rNext").addEventListener("click", () => turn(1));
  const keys = (e) => {
    if (document.querySelector("dialog[open]") || e.ctrlKey || e.metaKey || e.altKey) return;
    const d = { ArrowLeft: -1, PageUp: -1, ArrowRight: 1, PageDown: 1, " ": 1 }[e.key];
    if (!d || (e.key === " " && document.activeElement?.matches("button"))) return;
    e.preventDefault();
    turn(d);
  };
  const tvKey = (e) => { // a TV's keys, its own remote's and a phone's, come through tv.js: it keeps the screen awake first, and asks a page for its own keys (tvScreenKey)
    const d = { left: -1, pageup: -1, right: 1, pagedown: 1 }[e.detail];
    if (!d || document.querySelector("dialog[open]")) return;
    e.preventDefault();
    turn(d);
  };
  if (!isTv()) addEventListener("keydown", keys, true);
  document.addEventListener("parlor:key", tvKey);
  const light = matchMedia("(prefers-color-scheme: light)"), dress = () => t === ticket && route(); // day turns to night while you read: the page follows, at the same line
  light.addEventListener("change", dress);
  jfBookKeys = () => { light.removeEventListener("change", dress); removeEventListener("keydown", keys, true); document.removeEventListener("parlor:key", tvKey); };
  rendition.on("keydown", isTv() ? (e) => { e.preventDefault(); document.body.dispatchEvent(new KeyboardEvent("keydown", { key: tvKeyName(e), bubbles: true, cancelable: true })); } : keys); // pressed inside the book's own page
  // a finger: a swipe turns, and so does a tap in the outer thirds; in the middle it does nothing (a link or a chosen word is never a turn)
  let x0 = null, y0 = 0, swiped = 0;
  rendition.on("touchstart", (e) => { x0 = e.changedTouches[0].screenX; y0 = e.changedTouches[0].screenY; });
  rendition.on("touchend", (e) => {
    const dx = e.changedTouches[0].screenX - x0, dy = e.changedTouches[0].screenY - y0;
    if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy)) return;
    swiped = Date.now();
    turn(dx < 0 ? 1 : -1);
  });
  rendition.on("click", (e) => {
    if (Date.now() - swiped < 500 || e.target.closest?.("a[href]") || e.view?.getSelection?.()?.toString()) return;
    const page_ = $("#rPage").getBoundingClientRect(), left = e.view?.frameElement?.getBoundingClientRect().left ?? 0, at = (left + e.clientX - page_.left) / page_.width;
    if (at < 0.33) turn(-1); else if (at > 0.67) turn(1);
  });
  let finished = false;
  rendition.on("relocated", (loc) => {
    if (turning || !keep) setPref(`book:${id}`, (keep = loc.start.cfi));
    turning = false;
    const pct = book.locations.length() ? Math.round(100 * book.locations.percentageFromCfi(keep)) : null;
    if (pct != null) { setPref(`book:${id}:pct`, pct); $("#rAt").textContent = `${pct}%`; $("#rLine").style.width = `${pct}%`; }
    if (loc.atEnd && !finished) { finished = true; post("/api/jf/progress", { id: x.id, played: true }).catch(() => {}); }
  });
  let again = 0, was = `${page.clientWidth} ${page.clientHeight}`;
  const grown = new ResizeObserver(() => { // a song's bar came or went under it
    const now = `${page.clientWidth} ${page.clientHeight}`;
    if (now === was || !page.clientHeight || jfBook !== book) return;
    was = now;
    rendition.resize(...room());
  });
  grown.observe(page);
  rendition.on("resized", () => { clearTimeout(again); again = setTimeout(() => t === ticket && rendition.display(keep || undefined), 60); }); // epub.js empties the page as it measures again: also before the first one was there, which left it blank
  const parts = []; // the book's contents
  book.loaded.navigation.then((nav) => {
    const walk = (items, depth) => items.forEach((i) => { parts.push([i.href, i.label.trim(), depth]); walk(i.subitems || [], depth + 1); });
    walk(nav.toc, 0);
  }).catch(() => {});
  $("#rMenu").hidden = false;
  if (isTv()) $("#rMenu").focus({ preventScroll: true }); // not on the way out
  $("#rMenu").addEventListener("click", () => {
    const now = rendition.currentLocation()?.start?.href;
    const d = sheet({ id: "bookMenu", label: "Contents and text size", html: `<div class="sheet-head"><strong>${esc(x.name)}</strong></div>
      <div class="rsize"><span>Text size</span><button type="button" class="ghost" id="rSmaller" aria-label="Smaller text">A−</button><b id="rSize" aria-live="polite">${size}%</b><button type="button" class="ghost" id="rBigger" aria-label="Larger text">A+</button></div>
      ${parts.length ? `<div class="sheet-list" id="rToc">${parts.map(([href, label, depth]) => `<button type="button" data-to="${esc(href)}" style="padding-left:${16 + 16 * Math.min(depth, 3)}px"${now && href.split("#")[0].endsWith(now) && !depth ? ' aria-current="true"' : ""}><span>${esc(label)}</span></button>`).join("")}</div>` : ""}` });
    d.classList.add("plain");
    $("#rSmaller").addEventListener("click", () => { resize(-10); $("#rSize").textContent = `${size}%`; });
    $("#rBigger").addEventListener("click", () => { resize(10); $("#rSize").textContent = `${size}%`; });
    $("#rToc")?.addEventListener("click", (e) => { const b = e.target.closest("[data-to]"); if (b) { d.close(); show_(b.dataset.to); } });
  });
  await rendition.display(keep || undefined).catch(() => rendition.display()); // a place this copy of the book doesn't have: its start
  book.ready.then(() => book.locations.generate(1200)).then(() => {
    const loc = rendition.currentLocation();
    if (loc?.start && t === ticket) rendition.emit("relocated", loc);
  }).catch(() => {});
}
addEventListener("hashchange", () => { if (!location.hash.startsWith("#/jf/read/")) closeBook(); });
