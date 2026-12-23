/* Library: what's in Jellyfin, played right here. Films and shows with resume, next up and watched state kept in
   your Jellyfin account; music and audiobooks in the dock (player.js); books in a reader. Streams go through
   /api/jf, which holds the Jellyfin key: the browser never sees it. */

const JF_KINDS = {
  movies: { types: "Movie", title: "Films" },
  shows: { types: "Series", title: "Shows" },
  music: { types: "MusicAlbum", title: "Music" },
  artists: { types: "MusicArtist", title: "Artists" },
  books: { types: "Book,AudioBook", title: "Books" },
};
const JF_SORTS = [["SortName", "A–Z"], ["DateCreated", "Recently added"], ["ProductionYear", "Year"], ["CommunityRating", "Rating"], ["Random", "Shuffle"]];
const JF_FILTERS = [["all", "All"], ["IsUnplayed", "New to you"], ["IsResumable", "In progress"], ["IsFavorite", "Favourites"]];
const SQUARE = new Set(["MusicAlbum", "Audio", "AudioBook", "MusicArtist", "Playlist"]);
const VIDEO = new Set(["Movie", "Episode", "Video", "MusicVideo"]);
const PAGE = 60;
let jfStatus = null, jfViews = null;
const libraryOpen = () => !(ME?.sections && ME.sections.library === false);

async function jfReady(t) {
  if (!jfStatus?.connected || !jfStatus.user) jfStatus = await api("/api/jf/status"); // no answer is an error like any page's, never "not set up"
  if (jfStatus.connected && jfStatus.user) return true;
  const why = (jfStatus.configured ? "Parlor can't reach Jellyfin right now." : "Jellyfin isn't set up yet.");
  paint(t, `<section class="home"><h1>Library</h1>${subnav()}</section>` + stateBox({ icon: ICON.shelf, title: jfStatus.configured ? "The library doesn't answer" : "No library yet", failed: jfStatus.configured,
    text: ME?.admin && !jfStatus.configured ? "Add Jellyfin's address and an API key in Settings. Parlor's own stack does it for you." : esc(why),
    action: ME?.admin && !jfStatus.configured ? `<a class="primary small" href="#/settings">Open Settings</a>` : `<button class="primary small" onclick="route()">Try again</button>` }));
  if (t === ticket) onFailed();
  return false;
}

/* ---------- cards ---------- */

function jhref(x, play = false) {
  if (x.type === "CollectionFolder" || x.type === "UserView") return `#/jf/view/${esc(x.id)}`;
  if (play && VIDEO.has(x.type)) return `#/jf/play/${esc(x.id)}`;
  if (x.type === "Audio" && x.album_id) return `#/jf/item/${esc(x.album_id)}`;
  return `#/jf/item/${esc(x.id)}`;
}
const epCode = (x) => (x.season != null && x.episode != null ? `S${x.season}:E${x.episode}` : x.episode != null ? `E${x.episode}` : "");
const left = (x) => (x.runtime && x.position && !x.played ? `${runtimeText(Math.max(60, x.runtime - x.position))} left` : "");
function jsub(x, wide) {
  if (x.type === "Episode") return [wide ? "" : x.series, epCode(x), wide ? x.name : "", left(x)].filter(Boolean).join(" · ");
  if (x.type === "MusicAlbum" || x.type === "Audio" || x.type === "AudioBook") return [(x.artists || []).join(", "), x.year].filter(Boolean).join(" · ");
  if (x.type === "MusicArtist") return "";
  return [x.year, left(x) || (x.runtime && x.type === "Movie" ? runtimeText(x.runtime) : "")].filter(Boolean).join(" · ");
}
function jcard(x, { wide = false, play = false, drop = false, sub = jsub(x, wide) } = {}) {
  const shape = wide || x.type === "Episode" ? "wide" : x.type === "MusicArtist" ? "round" : SQUARE.has(x.type) ? "square" : "tall";
  return card({ href: jhref(x, play || wide), shape, art: shape === "wide" ? x.still || x.backdrop || x.image : x.image, title: wide && x.type === "Episode" ? x.series || x.name : x.name, sub,
    pct: x.runtime && x.position && !x.played ? Math.min(1, x.position / x.runtime) : 0, played: x.played, play: VIDEO.has(x.type) || (SQUARE.has(x.type) && x.type !== "MusicArtist"),
    more: drop ? ["jfresume", x.id, x.position] : null });
}
/* what a title you're partway through offers beside playing on */
CARD_MORE.jfresume = (id, box) => [
  [ICON.start, "Play from the start", () => go(`#/jf/play/${id}/start`)],
  [ICON.film, "About it", () => go(`#/jf/item/${id}`)],
  [ICON.ok, "Mark watched", () => jfDrop(id, box, { played: true })],
  [ICON.x, "Remove from Continue watching", () => jfDrop(id, box, { position: 0 })],
];
/** off Continue watching: watched, or its place put back at the start (it stays in the library, not marked); Undo puts the place back */
function jfDrop(id, box, body) {
  const forget = () => { forgetLast("jfhome"); forgetLast("tvhome"); }, at = JSON.parse(box.querySelector?.("[data-card-more]")?.dataset.cardMore || "[]")[2];
  return post("/api/jf/progress", { id, ...body }).then(() => {
    const before = box.nextElementSibling, row = box.parentElement;
    forget();
    box.remove();
    toast(body.played ? "Marked watched" : "Removed from Continue watching", at && ["Undo", () => (body.played ? post("/api/jf/progress", { id, played: false }) : Promise.resolve()).then(() => post("/api/jf/progress", { id, position: at })).then(() => { forget(); row.insertBefore(box, before); }, (err) => toast(err.message))]);
  }, (err) => toast(err.message));
}
const jstrip = (items, opts) => (items?.length ? `<div class="jstrip${opts?.wide || items[0].type === "Episode" ? " wide" : ""}">${items.map((x) => jcard(x, opts)).join("")}</div>` : "");
const jgrid = (items, opts) => items.map((x) => jcard(x, opts)).join("");
/** a picture of Jellyfin's no bigger than a row's thumbnail needs */
const smallArt = (src) => (src || "").replace(/maxWidth=\d+/, "maxWidth=128");
/** a row that didn't come, where it would have been: "couldn't load" isn't "nothing there" */
const shelfFailed = (title) => `<div class="shelf-head"><h2>${esc(title)}</h2></div><p class="row-failed">Couldn't load this just now. <button class="ghost small" data-again>Try again</button></p>`;
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-again]")) { keepScroll = true; route(); }
  const swap = e.target.closest("a[data-swap]"); // the same kind of page beside this one (another season): Back leaves them all at once
  if (!swap || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
  e.preventDefault();
  history.replaceState(history.state, "", swap.getAttribute("href"));
  keepScroll = true;
  route().then(() => onTv() && $("[data-swap][aria-current]", stage)?.focus({ preventScroll: true }));
});
/** a choice that opens another address: one small menu where a row of tabs would be. Under a finger and on a TV it is a button whose
    sheet shows every choice at once, the one in force marked; with a pointer the browser's own list */
const pick = (label, options, now) => pickMany(label, [[label, options, now]]);
/** two menus behind one button, where a phone has no room for both. groups: [name, [[address, words], …], the one in force] */
function pickMany(label, groups) {
  const icon = label === "Sort" ? ICON.sort : ICON.filter, said = groups.map(([, options, now], i) => (i && options[0][0] === now ? "" : options.find(([href]) => href === now)?.[1])).filter(Boolean).join(" · ");
  if (innerWidth < 900 || onTv()) return `<span class="pick"><button data-pick="${esc(JSON.stringify(groups))}" aria-label="${esc(`${label}: ${said}`)}" aria-haspopup="dialog">${icon}<span>${esc(said)}</span></button></span>`;
  return groups.map(([name, options, now]) => `<label class="pick">${name === "Sort" ? ICON.sort : ICON.filter}<span class="vh">${name}</span><select data-go aria-label="${name}">${
    options.map(([href, text]) => `<option value="${esc(href)}"${href === now ? " selected" : ""}>${esc(text)}</option>`).join("")}</select></label>`).join("");
}
const pickGo = (href) => { history.replaceState(history.state, "", href); return route(); }; // the same page, in another order: Back leaves it, however many were tried
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-pick]");
  if (!b) return;
  const groups = JSON.parse(b.dataset.pick), i = $$("[data-pick]").indexOf(b), many = groups.length > 1;
  const d = sheet({ label: b.getAttribute("aria-label"), html: groups.map(([name, options, now]) => `<div class="sheet-head"><strong>${esc(name)}</strong></div>
    <div class="sheet-list">${options.map(([href, text]) => `<button type="button" data-href="${esc(href)}"${href === now ? ' aria-current="true"' : ""}><span>${esc(text)}</span>${href === now ? ICON.ok : ""}</button>`).join("")}</div>`).join("") });
  d.classList.add("picking");
  d.classList.toggle("many", many);
  if (onTv()) $("[aria-current]", d)?.focus();
  else d.focus();
  d.addEventListener("click", (c) => {
    const to = c.target.closest("[data-href]");
    if (!to) return;
    d.close();
    if (!to.hasAttribute("aria-current")) pickGo(to.dataset.href).then(() => onTv() && $$("[data-pick]")[i]?.focus({ preventScroll: true }));
  });
});
document.addEventListener("change", (e) => {
  const s = e.target.closest("select[data-go]");
  if (!s) return;
  pickGo(s.value);
  // the page is drawn again with a new menu: the arrow keys change a closed menu, so the focus goes back on it
  // (it waits as long as a slow list may take: four seconds lost the focus on a busy server)
  const o = new MutationObserver(() => {
    const menu = document.activeElement === document.body && $(`select[aria-label="${s.getAttribute("aria-label")}"]`);
    if (menu && menu !== s) { menu.focus(); o.disconnect(); }
  });
  o.observe(stage, { childList: true, subtree: true });
  setTimeout(() => o.disconnect(), 30000);
});

/* ---------- home: carry on, then what's new in each library ---------- */

const jfShelves = (views) => views.filter((v) => v.collection !== "livetv" && v.collection !== "playlists");
async function jfHomeLoad(was) {
  const failed = [], row = (name, path, had) => api(path).catch(() => { if (!had?.length) failed.push(name); return had || []; }); // a row that didn't come keeps the last visit's, or says so
  const [views, resume, next] = await Promise.all([api("/api/jf/views"), row("resume", "/api/jf/resume?limit=16", was?.resume), row("next", "/api/jf/nextup?limit=16", was?.next)]);
  const latest = await Promise.all(jfShelves(views).map((v) => row(v.id, `/api/jf/latest?parent=${v.id}&limit=16`, was?.latest?.[jfShelves(was.views).findIndex((x) => x.id === v.id)])));
  return { views, resume, next, latest, failed };
}
// drawn at once from the last visit's rows, and again if what Jellyfin says now differs
const showJfHome = (t) => lastThen("jfhome", jfHomeLoad, ({ views, resume, next, latest, failed = [] }) => {
  if (t !== ticket) return;
  jfViews = views;
  const shown = jfShelves(views);
  const nextIds = new Set(resume.map((x) => x.id));
  const upNext = next.filter((x) => !nextIds.has(x.id));
  const row = (name, title, body, more) => shelf(title, body, more) || (failed.includes(name) ? shelfFailed(title) : "");
  const all = { movies: "#/jf/movies", tvshows: "#/jf/shows", music: "#/jf/music", books: "#/jf/books" }; // the only library of its kind is the page in the row above
  const whole = (v) => (all[v.collection] && shown.filter((x) => x.collection === v.collection).length === 1 ? all[v.collection] : `#/jf/view/${esc(v.id)}`);
  const shared = jfStatus?.via === "default" && resume.length ? `<p class="row-note">Shared with everyone here who has no Jellyfin user of their own.</p>` : ""; // two people, one list: said where it shows
  paint(t, `<section class="home"><h1>Library</h1>${subnav()}</section>
    ${shown.length ? `<div class="wrap">
      ${row("resume", "Continue watching", jstrip(resume, { wide: true, drop: true }))}${shared}
      ${row("next", "Next up", jstrip(upNext, { wide: true }))}
      ${shown.map((v, i) => row(v.id, `New in ${v.name}`, jstrip(latest[i]), `${whole(v)}/DateCreated/all`)).join("")}
      ${shelf("Your libraries", `<div class="jstrip wide">${shown.map((v) => `<article class="jcard wide view"><a class="card-a" href="${whole(v)}"><span class="jart">${
        v.image ? `<img src="${esc(v.image)}" alt="" loading="lazy">` : ""}<span class="vname">${esc(v.name)}</span></span></a></article>`).join("")}</div>`)}</div>`
      : stateBox({ icon: ICON.shelf, title: "Nothing in the library yet", text: ME?.admin ? "Add a library in Jellyfin's dashboard. Parlor's own stack makes Films, Shows and Music for you." : "Ask an admin to add films, shows, music or books." })}`);
});
/** the library's first page before anything is known of it: its own head, and rows in the shape of what comes */
const jfHomeWait = (t) => paint(t, `<section class="home"><h1>Library</h1>${subnav()}</section><div class="wrap" aria-busy="true">${[["v", "jstrip wide"], ["p", "jstrip"]].map(([kind, cls]) =>
  `<div class="shelf-head"><div class="skel line short"></div></div>${skeletons(8, kind, cls)}`).join("")}</div>`);
/** the shape of what's coming, while Jellyfin is asked: the head is the page's own, so nothing jumps */
const jfWait = (t, head, square) => paint(t, `${head}<div class="wrap"><div class="jgrid${square ? " squares" : ""}" aria-busy="true">${`<div><div class="skel ${square ? "q" : "p"}"></div><div class="skel line"></div></div>`.repeat(18)}</div></div>`);

/* ---------- a whole library, or every film / show / album / book ---------- */

async function showJfBrowse(t, { title, blurb, query, base, chip }, [sort, filter]) {
  if (!JF_SORTS.some(([k]) => k === sort)) sort = "SortName";  // an address with an order or a filter there isn't: the usual one
  if (!JF_FILTERS.some(([k]) => k === filter)) filter = "all";
  const order = ["DateCreated", "ProductionYear", "CommunityRating"].includes(sort) ? "Descending" : "Ascending";
  const url = (start) => `/api/jf/items?${query}&sort=${encodeURIComponent(sort)}&order=${order}&start=${start}&limit=${start ? PAGE : Math.min(200, Math.max(PAGE, place?.cards || 0))}` // Back: as many as there were
    + (filter !== "all" ? `&filters=${encodeURIComponent(filter)}` : "");
  const square = ["music", "artists"].includes(chip);
  if (!keepScroll) jfWait(t, `<section class="home"><h1>${esc(title)}</h1>${chip !== undefined ? subnav() : ""}<div class="picks"><span class="n"></span></div></section>`, square);
  const r = await api(url(0));
  if (t !== ticket) return;
  const link = (s, f) => `${base}/${s}/${f}`;
  const by = { music: ["#/jf/music", "#/jf/artists"], artists: ["#/jf/music", "#/jf/artists"] }[chip];  // the music, by album or by artist
  const kinds = by ? `<span class="chips two"><a href="${by[0]}" data-swap${chip === "music" ? ' aria-current="true"' : ""}>Albums</a><a href="${by[1]}" data-swap${chip === "artists" ? ' aria-current="true"' : ""}>Artists</a></span>` : "";
  const sorts = ["Sort", JF_SORTS.map(([k, label]) => [link(k, filter), label]), link(sort, filter)], shows = ["Show", JF_FILTERS.map(([k, label]) => [link(sort, k), label]), link(sort, filter)];
  const many = compact.format(r.total), what = { movies: "film", shows: "show", music: "album", artists: "artist", books: "book" }[chip];
  paint(t, `<section class="home"><h1>${esc(title)}</h1>${blurb ? `<p>${esc(blurb)}</p>` : ""}${chip !== undefined ? subnav() : ""}
      <div class="picks">${by && innerWidth < 900 ? kinds : ""}<span class="n">${what ? `${many} ${what}${r.total === 1 ? "" : "s"}` : r.total ? `${many} in all` : ""}</span>${by && innerWidth >= 900 ? kinds : ""}
        ${by && innerWidth < 900 ? pickMany("Sort", [sorts, shows]) : pick(...sorts) + pick(...shows)}</div></section>
    ${r.items.length ? `<div class="wrap"><div class="jgrid${square ? " squares" : ""}" id="jfMore">${jgrid(r.items)}</div><div class="sentinel" id="jfSentinel">${r.total > r.items.length ? SPIN : ""}</div></div>`
      : filter !== "all" ? stateBox({ icon: ICON.filter, title: `Nothing under “${JF_FILTERS.find(([k]) => k === filter)[1]}”`, action: `<a class="primary small" href="${esc(link(sort, "all"))}">Show all</a>` })
      : stateBox({ icon: ICON.shelf, title: "Nothing here yet", text: "What Jellyfin finds for this library shows here." })}`);
  let start = r.items.length, busy = false;
  if (start >= r.total) return;
  const io = new IntersectionObserver(async ([e]) => { // the next page as you reach the bottom
    if (!e.isIntersecting || busy || t !== ticket) return;
    busy = true;
    const more = await api(url(start)).catch(() => null);
    if (t !== ticket) return io.disconnect();
    if (!more) { // the rest is still there: ask again when told to, not the end of the list
      $("#jfSentinel").innerHTML = `<button class="ghost">Couldn't load more. Try again</button>`;
      $("#jfSentinel button").onclick = () => { $("#jfSentinel").innerHTML = SPIN; busy = false; io.unobserve($("#jfSentinel")); io.observe($("#jfSentinel")); };
      return;
    }
    $("#jfMore").insertAdjacentHTML("beforeend", jgrid(more.items));
    start += more.items.length;
    busy = false;
    if (!more.items.length || start >= r.total) { io.disconnect(); $("#jfSentinel").innerHTML = ""; }
  }, { rootMargin: "800px" });
  io.observe($("#jfSentinel"));
}

/* ---------- search ---------- */

async function showJfSearch(t, q) {
  input.value = q;
  const r = await api(`/api/jf/items?search=${encodeURIComponent(q)}&types=Movie,Series,Episode,MusicAlbum,MusicArtist,Audio,Book,AudioBook&limit=120`);
  if (t !== ticket) return;
  const of = (...types) => r.items.filter((x) => types.includes(x.type)), songs = of("Audio").slice(0, 20);
  jfAlbum = { album: { id: "" }, tracks: songs }; // a song found plays, and the others found come after it
  const html = [["Films", of("Movie")], ["Shows", of("Series")], ["Episodes", of("Episode")], ["Artists", of("MusicArtist")], ["Albums", of("MusicAlbum")], ["Books", of("Book", "AudioBook")]]
    .map(([title, items]) => shelf(items.length > 3 ? `${title} · ${items.length}` : title, jstrip(items))).join("") + shelf("Songs", songs.length ? trackRows(songs, jfAlbum.album, true) : "");
  paint(t, html ? `<div class="wrap">${html}</div>` : stateBox({ icon: ICON.find, title: `Nothing here is called “${q}”`, text: "It isn't in your library. You can ask for it.", action: `<a class="primary small" href="#/request/search/${encodeURIComponent(q)}">Look in Request</a>` }));
}

const JF_ID = /^[0-9a-f]{32}$/i;
page("jf", failing(async (t, [what = "", ...rest]) => {
  if (["view", "item", "play", "read"].includes(what) && !JF_ID.test(rest[0] || "")) return paint(t, stateBox({ title: "Not in your library", text: "That address leads to nothing here.", action: `<a class="primary small" href="#/jf">Open the library</a>` }));
  if (!what && !keepScroll) jfHomeWait(t);
  if (what === "play" && document.body.classList.contains("offline") && offFind({ jf: rest[0] })?.film) return showJfPlay(t, rest); // no Jellyfin to ask: the device's copy
  if (!(await jfReady(t))) return;
  if (JF_KINDS[what]) {
    const k = JF_KINDS[what];
    return showJfBrowse(t, { title: k.title, query: `types=${k.types}`, base: `#/jf/${what}`, chip: what }, rest);
  }
  if (what === "view") {
    jfViews ||= await api("/api/jf/views").catch(() => []);
    const v = jfViews.find((x) => x.id === rest[0]);
    return showJfBrowse(t, { title: v?.name || "Library", query: `parent=${encodeURIComponent(rest[0])}`, base: `#/jf/view/${rest[0]}` }, rest.slice(1));
  }
  if (what === "item") return showJfItem(t, rest);
  if (what === "artist") { // by name, which is all an album knows of who made it
    const name = rest.join("/"), found = (await api(`/api/jf/items?types=MusicArtist&limit=20&search=${encodeURIComponent(name)}`)).items.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (t !== ticket) return;
    history.replaceState(history.state, "", found ? `#/jf/item/${found.id}` : `#/jf/search/${encodeURIComponent(name)}`);
    return route();
  }
  if (what === "play") return showJfPlay(t, rest);
  if (what === "read") return showJfRead(t, rest);
  if (what === "search") return showJfSearch(t, rest.join("/"));
  return showJfHome(t);
}), "library");
