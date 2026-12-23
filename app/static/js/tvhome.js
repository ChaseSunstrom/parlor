/* Parlor's home on a TV: a hero that follows the focused title, and rows of posters under it. The screen never scrolls:
   the rows slide under a fixed frame, so the focused tile is always in the same place. The TV's graphics chip is the
   slowest in the house and fills a 4K screen, so only transform and opacity ever animate, nothing blurs live (the
   colour wash behind is a 64-pixel picture stretched), and a picture is decoded before it fades in.
   Focus is two numbers (which row, which tile), not "whatever is nearest": it can't get lost, each row remembers its
   place, and Back from a title returns to the tile it was opened from. Keys come from tvDo (tv.js) through tvScreenKey. */

const TVH = { rows: [], r: 0, at: {}, ids: {}, shown: null, timer: 0 };
const onTv = () => document.body.classList.contains("tv");
const tvhSmall = (url) => (url || "").replace(/maxWidth=\d+/, "maxWidth=64"); // Jellyfin resizes it; stretched, it is the blur

/* ---------- what the rows hold ---------- */

const TVH_KIND = { Movie: "Film", Episode: "Episode", Series: "Show", Season: "Season", MusicAlbum: "Album", Audio: "Song", MusicArtist: "Artist", Book: "Book", AudioBook: "Audiobook" };
function tvhFromLibrary(x, wide) {
  const episode = x.type === "Episode";
  return {
    id: x.id, title: episode ? x.series || x.name : x.name, sub: wide && episode ? [epCode(x), x.name].filter(Boolean).join(" · ") : "",
    kind: TVH_KIND[x.type] || "", href: jhref(x, wide), img: wide ? x.backdrop || x.image : x.image, back: x.backdrop || x.image, amb: tvhSmall(x.backdrop || x.image),
    meta: [x.year, (x.artists || []).join(", "), left(x) || (x.runtime && VIDEO.has(x.type) ? runtimeText(x.runtime) : "")].filter(Boolean),
    over: x.overview || "", pct: x.runtime && x.position && !x.played ? Math.min(1, x.position / x.runtime) : 0, go: wide && VIDEO.has(x.type) ? (x.position ? "Resume" : "Play") : "Open",
  };
}
function tvhFromYoutube(v) {
  const thumb = (name) => artUrl(`https://i.ytimg.com/vi/${v.id}/${name}.jpg`);
  return {
    id: v.id, title: v.title, sub: v.channel || "", kind: "Video", href: `#/watch/${esc(v.id)}`, img: artUrl(v.thumb || ytThumb(v.id)),
    back: thumb("hq720"), back2: thumb("mqdefault"), amb: thumb("default"),
    meta: [v.channel, v.duration ? clock(v.duration) : "", since(v.published || v.watched || v.added)].filter(Boolean),
    over: "", pct: v.position && v.duration ? Math.min(1, v.position / v.duration) : 0, go: v.position ? "Resume" : "Play",
  };
}

async function tvhLoad(was) { // was: the last visit's rows, for what doesn't answer now
  const watch = !closedTo("watch"), quiet = (p) => Promise.race([p, new Promise((ok) => setTimeout(ok, 8000, null))]).catch(() => null); // one slow service never holds back the rest
  const [jf, cont, feed, later, mine, ready] = await Promise.all([
    libraryOpen() ? quiet(jfHomeLoad(was?.jf)) : null,
    watch ? quiet(api("/api/me/history?unfinished=true&limit=12")) : null,
    watch ? quiet(api("/api/yt/feed?limit=24")) : null,
    watch ? quiet(api("/api/me/later")) : null,
    libraryOpen() ? quiet(api("/api/jf/items?filters=IsFavorite&types=Movie,Series&sort=SortName&limit=24")) : null, // the hearts: this person's list
    closedTo("media") ? null : quiet(api("/api/seerr/requests?filter=available")), // their requests that arrived (none without Seerr)
  ]);
  const or = (now, key) => now ?? was?.[key] ?? [];
  return { jf: jf || (libraryOpen() && was?.jf) || null, follows: feed ? !!feed.channels : was?.follows ?? null, cont: watch ? or(cont?.items, "cont") : [], feed: !watch ? [] : feed?.channels ? hideShorts(feed.items).slice(0, 16) : feed ? [] : or(null, "feed"),
    later: watch ? or(later?.items, "later").slice(0, 16) : [], mine: libraryOpen() ? or(mine?.items, "mine") : [],
    ready: (closedTo("media") ? [] : or(ready?.items, "ready")).filter((q) => Date.now() - Date.parse(q.created) < READY_DAYS * 864e5).slice(0, 16) };
}

const READY_DAYS = 30; // a request that arrived longer ago than this has had its turn on Home

/** a request of yours that arrived: it opens its own page, which plays it */
const tvhFromRequest = (q) => ({ id: `req:${q.id}`, title: q.title, img: q.poster, href: `#/${q.type === "tv" ? "tv" : "movie"}/${q.tmdb}`,
  kind: q.type === "tv" ? "Show" : "Film", meta: [q.year, "You asked for it"].filter(Boolean), over: "", pct: 0, go: "Open" });

function tvhRows({ jf, cont = [], feed = [], later = [], mine = [], ready = [] }) {
  const rows = [], lib = "var(--sky)", yt = "var(--coral)";
  const add = (key, title, accent, shape, items, more) => { if (items.length) rows.push({ key, title, accent, shape, items, more }); }; // more: the row's own page, linked from its name off a TV
  add("continue", "Continue watching", "var(--amber)", "wide", [...(jf?.resume || []).map((x) => tvhFromLibrary(x, true)), ...cont.map(tvhFromYoutube)]);
  add("next", "Next up", lib, "wide", (jf?.next || []).map((x) => tvhFromLibrary(x, true)), "#/jf");
  add("ready", "Ready for you", "var(--mint)", "tall", ready.map(tvhFromRequest), "#/requests/mine/available");
  add("mine", "My list", "var(--coral)", "tall", mine.map((x) => tvhFromLibrary(x, false)));
  jfShelves(jf?.views || []).forEach((v, n) => add(`new:${v.id}`, `New in ${v.name}`, v.collection === "music" ? "var(--amber)" : lib,
    v.collection === "music" ? "square" : "tall", [].concat(jf.latest?.[n] || []).filter((x) => x?.id).map((x) => tvhFromLibrary(x, false)), `#/jf/view/${esc(v.id)}`));
  add("subs", "New from your subscriptions", yt, "wide", feed.map(tvhFromYoutube), "#/yt/subs");
  add("later", "Watch later", yt, "wide", later.map(tvhFromYoutube), "#/yt/later");
  add("libraries", "Your libraries", lib, "wide", jfShelves(jf?.views || []).map((v) => ({ ...tvhFromLibrary(v, false), img: v.image, kind: "Library", go: "Open" })));
  return rows;
}

/* ---------- drawing ---------- */

const tvhTile = (x, i) => `<a class="tvt" href="${x.href}" tabindex="${onTv() || i ? -1 : 0}" data-i="${i}" aria-label="${esc(x.title)}">
  <span class="tvt-art"><span class="tvt-name">${esc(x.title)}</span>${x.img ? `<img src="${esc(x.img)}" alt="" loading="${i < 7 && onTv() ? "eager" : "lazy"}" decoding="async" onerror="this.remove()">` : ""}
    ${x.pct > 0.004 ? `<span class="tvt-bar"><i style="width:${(100 * x.pct).toFixed(1)}%"></i></span>` : ""}</span>
  <span class="tvt-cap">${esc(x.title)}</span>${x.sub ? `<span class="tvt-sub">${esc(x.sub)}</span>` : ""}</a>`;

async function showTvHome(t) {
  paint(t, `<div class="tvh still${TVH.lite ? " lite" : ""}" id="tvh" tabindex="-1" aria-label="Home">
    <div class="tvh-amb"><img alt=""><img alt=""></div><div class="tvh-art"><img alt=""><img alt=""></div>
    <div class="tvh-hero" id="tvhHero"></div><div class="tvh-clock" id="tvhClock">${esc(tvTime())}</div>
    <div class="tvh-rows"><div class="tvh-stack" id="tvhStack"><section class="tvh-row on"><h2>&nbsp;</h2><div class="tvh-track">${'<span class="tvt wide"><span class="tvt-art skel"></span></span>'.repeat(5)}</div></section></div></div></div>`);
  $("#tvh")?.focus({ preventScroll: true }); // the focus is on this screen from the first frame, never on nothing
  TVH.rows = [];
  TVH.shown = null;
  const draw = (data) => { if (t === ticket && $("#tvh")) tvhDraw(tvhRows(data || {})); };
  await lastThen("tvhome", tvhLoad, draw).catch(() => draw({}));
}

function tvhDraw(rows) {
  const stack = $("#tvhStack"), was = TVH.key, inRail = $("#side").contains(document.activeElement);
  TVH.rows = rows;
  if (!rows.length) {
    $("#tvhHero").innerHTML = `<p class="tvh-kind">Parlor</p><h1>${esc(greeting())}, ${esc(ME?.name || "")}</h1><p class="tvh-over">Nothing to carry on with yet. Open the Library or Watch from the menu on the left, or play something from your phone.</p>`;
    stack.innerHTML = "";
    return tvhRail();
  }
  stack.innerHTML = rows.map((row, r) => `<section class="tvh-row" data-r="${r}" style="--accent:${row.accent}"><h2>${esc(row.title)}</h2>
    <div class="tvh-track ${row.shape}">${row.items.map(tvhTile).join("")}</div></section>`).join("");
  const r = Math.max(0, rows.findIndex((row) => row.key === was));
  const i = (key) => { const n = rows.find((row) => row.key === key).items.findIndex((x) => x.id === TVH.ids[key]); return n < 0 ? TVH.at[key] || 0 : n; }; // the same title, wherever it is now
  for (const row of rows) TVH.at[row.key] = i(row.key);
  $("#tvh").classList.add("still"); // placed, not slid there
  tvhFocus(r, TVH.at[rows[r].key], !inRail);
  requestAnimationFrame(() => requestAnimationFrame(() => $("#tvh")?.classList.remove("still")));
}

/** put the focus on tile i of row r: slide the rows and the row's track so that tile sits in the frame, light the hero */
function tvhFocus(r, i, take = true, slide = true) {
  const rows = TVH.rows, stack = $("#tvhStack");
  if (!rows.length || !stack) return;
  r = Math.max(0, Math.min(rows.length - 1, r));
  i = Math.max(0, Math.min(rows[r].items.length - 1, i));
  const row = rows[r], el = stack.children[r], track = el.querySelector(".tvh-track"), tile = track.children[i];
  Object.assign(TVH, { r, key: row.key }); // the row by name: Home is drawn again when you come back to it
  TVH.at[row.key] = i;
  TVH.ids[row.key] = row.items[i].id;
  for (const other of stack.children) other.classList.toggle("on", other === el);
  if (slide) stack.style.transform = `translate3d(0,${-el.offsetTop}px,0)`;
  if (slide) track.style.transform = `translate3d(${-Math.min(tile.offsetLeft, Math.max(0, track.scrollWidth - el.clientWidth + 48))}px,0,0)`; // + the left margin at the end too: the last tile lifted and glowing stays whole
  if (take) tile.focus({ preventScroll: true });
  clearTimeout(TVH.timer); // the hero waits for the focus to rest: a held arrow doesn't load a picture per tile
  TVH.timer = setTimeout(() => tvhHero(row, row.items[i]), TVH.shown ? 240 : 0);
}

function tvhHero(row, x) {
  const hero = $("#tvhHero");
  if (!hero || TVH.shown === x) return;
  TVH.shown = x;
  hero.style.setProperty("--accent", row.accent);
  hero.innerHTML = `<p class="tvh-kind">${esc([row.title, x.kind].filter(Boolean).join(" · "))}</p><h1>${esc(x.title)}</h1>
    <p class="tvh-meta">${[x.sub && x.kind === "Episode" ? x.sub : "", ...x.meta].filter(Boolean).map((m) => `<span>${esc(m)}</span>`).join("")}</p>
    ${x.over ? `<p class="tvh-over">${esc(x.over)}</p>` : ""}
    <p class="tvh-go">${onTv() ? "<b>" : `<a href="${x.href}" tabindex="-1">`}${x.go === "Open" ? "" : ICON.play}${esc(x.go)}${onTv() ? "</b>" : "</a>"}${x.pct > 0.004 ? `<span class="tvh-prog"><i style="width:${(100 * x.pct).toFixed(1)}%"></i></span>` : ""}</p>`;
  hero.classList.remove("in");
  void hero.offsetWidth; // the entrance plays again
  hero.classList.add("in");
  tvhSwap(".tvh-art", x.back, x.back2);
  tvhSwap(".tvh-amb", x.amb);
}

/** cross-fade a layer's two pictures: the new one is fetched and decoded first, so the fade never stutters on it */
async function tvhSwap(sel, src = "", alt = "") {
  const box = $(sel); // the TV's Home or the site's (home.js): one of them is on the page
  if (!box || box.dataset.src === src) return;
  box.dataset.src = src;
  const [a, b] = box.querySelectorAll("img"), cur = a.classList.contains("on") ? a : b, next = cur === a ? b : a;
  if (src) {
    next.src = src;
    try { await next.decode(); } catch { if (box.dataset.src === src) { box.dataset.src = ""; return alt ? tvhSwap(sel, alt) : cur.classList.remove("on"); } }
    if (box.dataset.src !== src) return; // the focus moved on while it loaded
    next.classList.add("on");
    if (sel === ".tvh-amb" && cur.classList.contains("on")) tvhPace();
  }
  cur.classList.remove("on");
}

/** a screen drawn with no graphics chip's help can't fade a whole 4K picture: count the frames of a fade of the wash,
    and when two fades running come slower than 24 a second, the wash changes at once from then on (.lite, app.css) */
function tvhPace() {
  if (TVH.lite || TVH.pacing || !onTv()) return;
  TVH.pacing = true;
  const t0 = performance.now();
  let n = 0;
  const tick = (now) => {
    if (now - t0 < 500) return void (n++, requestAnimationFrame(tick));
    TVH.pacing = false;
    TVH.slow = n < 12 ? (TVH.slow || 0) + 1 : 0;
    if (TVH.slow < 2) return;
    TVH.lite = true;
    $("#tvh")?.classList.add("lite");
  };
  requestAnimationFrame(tick);
}

const tvhRail = () => ($("#side a[aria-current]") || $("#side a"))?.focus({ preventScroll: true });

/* ---------- keys ---------- */

/** a key on the home screen; true when it was dealt with here */
function tvhKey(key) {
  if (!$("#tvh") || $("#tvAsk")) return false;
  const rows = TVH.rows, r = TVH.r, i = TVH.at[rows[r]?.key] || 0, rail = $("#side").contains(document.activeElement);
  if (rail) return key === "left" || ((key === "right" || key === "back") && rows.length ? (tvhFocus(r, i), true) : false); // nothing is left of the menu (a tile slid off the screen isn't); up and down walk the menu itself
  if (!rows.length) return key === "left" ? (tvhRail(), true) : false;
  if (!$("#tvhStack").contains(document.activeElement)) tvhFocus(r, i); // wherever the focus went, it is back on its tile
  if (key === "left") i > 0 ? tvhFocus(r, i - 1) : tvhRail();
  else if (key === "right") tvhFocus(r, i + 1);
  else if (key === "up" || key === "down") { const to = rows[r + (key === "up" ? -1 : 1)]; if (to) tvhFocus(rows.indexOf(to), TVH.at[to.key] || 0); } // at the first and last row it stays
  else if (key === "back") r || i ? tvhFocus(0, 0) : tvhRail();
  else return false;
  return true;
}

// a pointer (a mouse, an LG Magic Remote) moving over a poster takes the focus there; the rows stay put, so the poster under it stays the one it points at
document.addEventListener("pointermove", (e) => {
  const tile = e.pointerType === "touch" ? null : e.target.closest?.("#tvhStack a.tvt");
  if (tile && tile !== document.activeElement) tvhFocus(+tile.closest(".tvh-row").dataset.r, +tile.dataset.i, true, false);
});

// a tile that takes the focus any other way (the browser's own Tab, a screen reader) is slid into the frame like any other
document.addEventListener("focusin", (e) => {
  const tile = e.target.closest?.("#tvhStack a.tvt"), r = +tile?.closest(".tvh-row").dataset.r;
  if (tile && (r !== TVH.r || +tile.dataset.i !== TVH.at[TVH.key])) tvhFocus(r, +tile.dataset.i, false);
});
