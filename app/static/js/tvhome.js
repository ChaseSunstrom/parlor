/* Parlor's home on a TV: a hero that follows the focused title, and rows of posters under it. The screen never scrolls:
   the rows slide under a fixed frame, so the focused tile is always in the same place. The TV's graphics chip is the
   slowest in the house and fills a 4K screen, so only transform and opacity ever animate, nothing blurs live (the
   colour wash behind is a 64-pixel picture stretched), and a picture is decoded before it fades in.
   Focus is two numbers (which row, which tile), not "whatever is nearest": it can't get lost, each row remembers its
   place, and Back from a title returns to the tile it was opened from. Keys come from tvDo (tv.js) through tvScreenKey. */

const TVH = { rows: [], r: 0, at: {}, ids: {}, shown: null, timer: 0, late: [], untouched: true };
const onTv = () => document.body.classList.contains("tv");
const tvhSmall = (url) => (url || "").replace(/maxWidth=\d+/, "maxWidth=64"); // Jellyfin resizes it; stretched, it is the blur

/* ---------- what the rows hold ---------- */

const TVH_KIND = { Movie: "Film", Episode: "Episode", Series: "Show", Season: "Season", MusicAlbum: "Album", Audio: "Song", MusicArtist: "Artist", Book: "Book", AudioBook: "Audiobook" };
// sub: the line under its tile on a TV, where the hero says the rest; line: the one under its card on a phone and a computer
function tvhFromLibrary(x, wide) {
  const episode = x.type === "Episode";
  return {
    id: x.id, title: episode ? x.series || x.name : x.name, sub: wide && episode ? [epCode(x), x.name].filter(Boolean).join(" · ") : "", line: jsub(x, wide),
    kind: TVH_KIND[x.type] || "", href: jhref(x, wide), img: wide ? x.still || x.backdrop || x.image : x.image, back: x.backdrop || x.image, amb: tvhSmall(x.backdrop || x.image),
    meta: [x.year, (x.artists || []).join(", "), left(x) || (x.runtime && VIDEO.has(x.type) ? runtimeText(x.runtime) : "")].filter(Boolean),
    over: x.overview || "", pct: x.runtime && x.position && !x.played ? Math.min(1, x.position / x.runtime) : 0, go: wide && VIDEO.has(x.type) ? (x.position ? "Resume" : "Play") : "Open",
  };
}
function tvhFromYoutube(v) {
  const thumb = (name) => artUrl(`https://i.ytimg.com/vi/${v.id}/${name}.jpg`), when = since(v.published || v.watched || v.added);
  return {
    id: v.id, title: v.title, sub: v.channel || "", line: [v.channel, when].filter(Boolean).join(" · "), kind: "Video", href: `#/watch/${esc(v.id)}`, img: artUrl(v.thumb || ytThumb(v.id)),
    back: thumb("hq720"), back2: thumb("mqdefault"), amb: thumb("default"),
    meta: [v.channel, v.duration ? runtimeText(v.duration) : "", when].filter(Boolean),
    over: "", len: v.duration ? clock(v.duration) : "", pct: v.position && v.duration ? Math.min(1, v.position / v.duration) : 0, go: v.position ? "Resume" : "Play", more: ["hhvideo", v.id], yt: v,
  };
}

/** the service is in trouble, not merely "not set up" or "not for you" */
const tvhDown = (err) => !!err?.offline || !err?.status || (err.status >= 500 && err.code !== "not_set_up" && !/isn't (set up|connected)/.test(err.message || ""));

/** what every Home is made of. was: the last visit's rows, for what doesn't answer now. TVH.late: who that was, by name. When
    nothing came and nothing is kept from before it throws: silence is never taken for an empty household, or kept as one */
async function tvhLoad(was) {
  const watch = !closedTo("watch"), late = new Set();
  const quiet = (who, p) => Promise.race([p, new Promise((_, no) => setTimeout(no, 8000, { status: 504 }))]) // one slow service never holds back the rest
    .catch((err) => { if (tvhDown(err)) late.add(who); return null; });
  const [jf, cont, feed, later, mine, ready] = await Promise.all([
    libraryOpen() ? quiet("The library", jfHomeLoad(was?.jf)) : null,
    watch ? quiet("Your videos", api("/api/me/history?unfinished=true&limit=12")) : null,
    watch ? quiet("YouTube", api("/api/yt/feed?limit=24")) : null,
    watch ? quiet("Your videos", api("/api/me/later")) : null,
    libraryOpen() ? quiet("The library", api("/api/jf/items?filters=IsFavorite&types=Movie,Series&sort=SortName&limit=24")) : null, // the hearts: this person's list
    closedTo("media") ? null : quiet("Your requests", api("/api/seerr/requests?filter=available")), // their requests that arrived (none without Seerr)
  ]);
  const or = (now, key) => now ?? was?.[key] ?? [];
  const got = { jf: jf || (libraryOpen() && was?.jf) || null, follows: feed ? !!feed.channels : was?.follows ?? null, cont: watch ? or(cont?.items, "cont") : [], feed: !watch ? [] : feed?.channels ? hideShorts(feed.items).slice(0, 16) : feed ? [] : or(null, "feed"),
    later: watch ? or(later?.items, "later").slice(0, 16) : [], mine: libraryOpen() ? or(mine?.items, "mine") : [],
    ready: (closedTo("media") ? [] : or(ready?.items, "ready")).filter((q) => Date.now() - Date.parse(q.created) < READY_DAYS * 864e5).slice(0, 16) };
  TVH.late = [...late];
  if (late.size && !tvhRows(got).length) throw Object.assign(new Error(`${lateWho(TVH.late)} didn't answer.`), { offline: document.body.classList.contains("offline"), do: "Try again in a moment." });
  return got;
}

const READY_DAYS = 30; // a request that arrived longer ago than this has had its turn on Home

/** a request of yours that arrived: it opens its own page, which plays it */
const tvhFromRequest = (q) => ({ id: `req:${q.id}`, title: q.title, line: q.year ? String(q.year) : "", img: artUrl(q.poster), href: `#/${q.type === "tv" ? "tv" : "movie"}/${q.tmdb}`,
  back: artUrl(q.backdrop) || "", amb: artUrl((q.backdrop || "").replace(/\/w\d+\//, "/w300/")), // never the poster: stretched, its lettering runs across the screen
  kind: q.type === "tv" ? "Show" : "Film", meta: [q.year, "You asked for it"].filter(Boolean), over: "", pct: 0, go: "Open" });

function tvhRows({ jf, cont = [], feed = [], later = [], mine = [], ready = [] }) {
  const rows = [], lib = "var(--sky)", yt = "var(--coral)", tv = onTv();
  const add = (key, title, accent, shape, items, more) => { if (items.length) rows.push({ key, title, accent, shape, items, more }); }; // more: the row's own page, linked from its name off a TV
  add("continue", "Continue watching", "var(--amber)", "wide", [...(jf?.resume || []).map((x) => ({ ...tvhFromLibrary(x, true), more: [tv ? "tvresume" : "jfresume", x.id, x.position] })),
    ...cont.map((v) => ({ ...tvhFromYoutube(v), more: ["hhvideo", v.id, v.position || 1] }))]); // an item's more: what else its card can do (CARD_MORE), behind its ⋯ or a held OK
  add("next", "Next up", lib, "wide", (jf?.next || []).map((x) => tvhFromLibrary(x, true)), "#/jf");
  add("ready", "Ready for you", "var(--mint)", "tall", ready.map(tvhFromRequest), "#/requests/mine/available");
  add("mine", "My list", "var(--coral)", "tall", mine.map((x) => tvhFromLibrary(x, false)));
  jfShelves(jf?.views || []).forEach((v, n) => add(`new:${v.id}`, `New in ${v.name}`, v.collection === "music" ? "var(--amber)" : lib,
    v.collection === "music" ? "square" : "tall", [].concat(jf.latest?.[n] || []).filter((x) => x?.id).map((x) => tvhFromLibrary(x, false)), `#/jf/view/${esc(v.id)}`));
  add("subs", "New from your subscriptions", yt, "wide", feed.map(tvhFromYoutube), "#/yt/subs");
  add("later", "Watch later", yt, "wide", later.map(tvhFromYoutube), "#/yt/later");
  if (tv) add("libraries", "Your libraries", lib, "wide", jfShelves(jf?.views || []).map((v) => ({ ...tvhFromLibrary(v, false), img: v.image, kind: "Library", go: "Open" }))); // a phone has them one tap away, in the Library
  return rows;
}

/* ---------- drawing ---------- */

const tvhTile = (x, i) => `<a class="tvt${x.more ? " has-more" : ""}" href="${x.href}" tabindex="-1" data-i="${i}" aria-label="${esc(x.title)}">
  <span class="tvt-art">${noArt(x.title)}${x.img ? `<img src="${esc(x.img)}" alt="" loading="${i < 7 ? "eager" : "lazy"}" decoding="async" onerror="this.remove()">` : ""}
    ${x.pct > 0.004 ? `<span class="tvt-bar"><i style="width:${(100 * x.pct).toFixed(1)}%"></i></span>` : ""}</span>
  <span class="tvt-cap">${esc(x.title)}</span>${x.sub ? `<span class="tvt-sub">${esc(x.sub)}</span>` : ""}${x.more ? `<span hidden data-card-more="${esc(JSON.stringify(x.more))}"></span>` : ""}</a>`;

/* OK held on a tile asks for its sheet (tv.js presses the hidden mark). The mark lies in the tile's own link, which must not open for it */
document.addEventListener("click", (e) => {
  const b = e.target.closest("#tvhStack [data-card-more]"), x = b && TVH.rows[TVH.r]?.items[TVH.at[TVH.key]];
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  if (x) sheet({ title: x.title, items: CARD_MORE[x.more[0]](x.id, null) });
}, true);
CARD_MORE.tvresume = (id) => CARD_MORE.jfresume(id, { remove: route }); // gone: Home is drawn again, the focus on the title that took its place

async function showTvHome(t) {
  paint(t, `<div class="tvh still${TVH.lite ? " lite" : ""}" id="tvh" tabindex="-1" aria-label="Home">
    <div class="tvh-amb"><img alt=""><img alt=""></div><div class="tvh-art"><img alt=""><img alt=""></div>
    <div class="tvh-hero" id="tvhHero"></div><div class="tvh-clock" id="tvhClock">${esc(tvTime())}</div>
    <div class="tvh-rows"><div class="tvh-stack" id="tvhStack"><section class="tvh-row on"><h2>&nbsp;</h2><div class="tvh-track">${'<span class="tvt wide"><span class="tvt-art skel"></span></span>'.repeat(5)}</div></section></div></div></div>`);
  $("#tvh")?.focus({ preventScroll: true }); // the focus is on this screen from the first frame, never on nothing
  TVH.rows = [];
  TVH.shown = null;
  const draw = (data) => { if (t === ticket && $("#tvh")) tvhDraw(tvhRows(data || {})); };
  await lastThen("tvhome", tvhLoad, draw).catch((err) => { if (t === ticket) tvhNothing(err); });
}

/** no title to show: what is the matter, or what to do first, where the hero stands, with one button that has the focus */
function tvhNothing(err) {
  const hero = $("#tvhHero"), stack = $("#tvhStack"), [to, open] = libraryOpen() ? ["#/jf", "Open the library"] : closedTo("watch") ? ["#/you", "Your pages"] : ["#/yt/home", "Open Watch"];
  if (!hero || !stack) return;
  TVH.rows = [];
  stack.innerHTML = "";
  $("#tvh").classList.add("none");
  hero.innerHTML = err ? `<h1>${err.offline ? "Can't reach Parlor" : "Couldn't load this"}</h1>
      <p class="tvh-over">${esc(err.offline ? "It tries again by itself." : [err.message, err.do].filter(Boolean).join(" "))}</p><p class="tvh-go" data-failed><button class="primary" onclick="route()">Try again</button></p>`
    : `<h1>${esc(greeting())}, ${esc(ME?.name || "")}</h1><p class="tvh-over">What you're partway through and what's new will stand here.</p><p class="tvh-go"><a class="primary" href="${to}">${open}</a></p>`;
  if (!$("#side").contains(document.activeElement)) $("a, button", hero).focus({ preventScroll: true });
}

function tvhDraw(rows) {
  const stack = $("#tvhStack"), was = TVH.key, inRail = $("#side").contains(document.activeElement);
  if (!rows.length) return tvhNothing();
  TVH.rows = rows;
  $("#tvh").classList.remove("none");
  stack.innerHTML = rows.map((row, r) => `<section class="tvh-row" data-r="${r}" style="--accent:${row.accent}"><h2>${esc(row.title)}</h2>
    <div class="tvh-track ${row.shape}">${row.items.map(tvhTile).join("")}</div></section>`).join("");
  if (TVH.untouched) { TVH.ids = {}; TVH.at = {}; } // nobody has chosen anything yet: the first title, also when a slow service brings a better one
  const r = TVH.untouched ? 0 : Math.max(0, rows.findIndex((row) => row.key === was));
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
  const last = track.lastElementChild, end = last.offsetLeft + last.offsetWidth + 48; // the left margin at the end too, so the last tile lifted stays whole; a row that fits never moves
  if (slide) stack.style.transform = `translate3d(0,${-el.offsetTop}px,0)`;
  if (slide) track.style.transform = `translate3d(${-Math.min(tile.offsetLeft, Math.max(0, end - el.clientWidth))}px,0,0)`;
  if (take) tile.focus({ preventScroll: true });
  clearTimeout(TVH.timer); // the hero waits for the focus to rest: a held arrow doesn't load a picture per tile
  TVH.timer = setTimeout(() => tvhHero(row, row.items[i]), TVH.shown ? 240 : 0);
}

/** the hero of every Home. long: a title of two lines or three, in smaller letters, so it is said whole */
function tvhHero(row, x) {
  const hero = $("#tvhHero");
  if (!hero || TVH.shown === x) return;
  Object.assign(TVH, { shown: x, from: row.key });
  hero.style.setProperty("--accent", row.accent);
  hero.innerHTML = `<p class="tvh-kind">${esc([row.title, x.kind].filter(Boolean).join(" · "))}</p><h1 class="${x.title.length > 62 ? "long longer" : x.title.length > 24 ? "long" : ""}">${esc(x.title)}</h1>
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
    and when two fades running come slower than 24 a second, the wash changes at once from then on (.lite, home.css) */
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

/** what plays along the foot of the screen, as stops in one line: the small film's buttons, then the song's */
const tvhBar = () => [...document.querySelectorAll("#mini button, #dock button")].filter((b) => !b.disabled && tvShown(b));

/** a key on the home screen; true when it was dealt with here */
function tvhKey(key) {
  if (!$("#tvh") || tvScope()) return false; // a question or a sheet is up: the arrows are its own
  TVH.untouched = false;
  const rows = TVH.rows, r = TVH.r, i = TVH.at[rows[r]?.key] || 0, rail = $("#side").contains(document.activeElement);
  if (rail) return key === "left" || ((key === "right" || key === "back") && rows.length ? (tvhFocus(r, i), true) : false); // nothing is left of the menu (a tile slid off the screen isn't); up and down walk the menu itself
  if (!rows.length) return key === "left" ? (tvhRail(), true) : false;
  const bar = tvhBar(), at = bar.indexOf(document.activeElement);
  if (at >= 0) { // on what plays: Left and Right walk its buttons, Up and Back return to the rows
    if (key === "up" || key === "back") return tvhFocus(r, i), true;
    if (key === "left" || key === "right") bar[at + (key === "left" ? -1 : 1)]?.focus({ preventScroll: true });
    return key !== "enter";
  }
  if (!$("#tvhStack").contains(document.activeElement)) tvhFocus(r, i); // wherever the focus went, it is back on its tile
  if (key === "left") i > 0 ? tvhFocus(r, i - 1) : tvhRail();
  else if (key === "right") tvhFocus(r, i + 1);
  else if (key === "up" || key === "down") {
    const to = rows[r + (key === "up" ? -1 : 1)];
    if (to) tvhFocus(rows.indexOf(to), TVH.at[to.key] || 0);
    else if (key === "down") (bar.find((b) => b.matches("[data-mini=full], .big")) || bar[0])?.focus({ preventScroll: true }); // past the last row: what plays, if something does; else it stays, as at the first
  } else if (key === "back") r || i ? tvhFocus(0, 0) : tvhRail();
  else return false;
  if (rows[TVH.r].items[TVH.at[TVH.key]]?.more && $("#tvhStack").contains(document.activeElement)) tvHint(); // once: how the rest of what it can do is asked for
  return true;
}

// a pointer (a mouse, an LG Magic Remote) moving over a poster takes the focus there; the rows stay put, so the poster under it stays the one it points at
document.addEventListener("pointermove", (e) => {
  const tile = e.pointerType === "touch" ? null : e.target.closest?.("#tvhStack a.tvt");
  if (!tile || tile === document.activeElement) return;
  TVH.untouched = false;
  tvhFocus(+tile.closest(".tvh-row").dataset.r, +tile.dataset.i, true, false);
});

// a tile that takes the focus any other way (the browser's own Tab, a screen reader) is slid into the frame like any other
document.addEventListener("focusin", (e) => {
  const tile = e.target.closest?.("#tvhStack a.tvt"), r = +tile?.closest(".tvh-row").dataset.r;
  if (tile && (r !== TVH.r || +tile.dataset.i !== TVH.at[TVH.key])) tvhFocus(r, +tile.dataset.i, false);
});
