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
  paint(t, `<section class="home"><h1>Library</h1>${subnav()}</section>` + stateBox({ icon: ICON.shelf, title: jfStatus.configured ? "The library doesn't answer" : "No library yet",
    text: ME?.admin && !jfStatus.configured ? "Add Jellyfin's address and an API key in Settings. Parlor's own stack does it for you." : esc(why),
    action: ME?.admin && !jfStatus.configured ? `<a class="primary small" href="#/settings">Open Settings</a>` : `<button class="primary small" onclick="jfStatus=null;route()">Try again</button>` }));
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
  if (x.type === "Episode") return [wide ? epCode(x) + " · " + x.name : epCode(x), left(x)].filter(Boolean).join(" · ");
  if (x.type === "MusicAlbum" || x.type === "Audio" || x.type === "AudioBook") return [(x.artists || []).join(", "), x.year].filter(Boolean).join(" · ");
  if (x.type === "MusicArtist") return "";
  return [x.year, left(x) || (x.runtime && x.type === "Movie" ? runtimeText(x.runtime) : "")].filter(Boolean).join(" · ");
}
function jcard(x, { wide = false, play = false, drop = false } = {}) {
  const shape = wide || x.type === "Episode" ? "wide" : x.type === "MusicArtist" ? "round" : SQUARE.has(x.type) ? "square" : "tall";
  return card({ href: jhref(x, play || wide), shape, art: shape === "wide" ? x.backdrop || x.image : x.image, title: wide && x.type === "Episode" ? x.series || x.name : x.name, sub: jsub(x, wide),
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
const jstrip = (items, opts) => (items?.length ? `<div class="jstrip${opts?.wide ? " wide" : ""}">${items.map((x) => jcard(x, opts)).join("")}</div>` : "");
const jgrid = (items) => items.map((x) => jcard(x)).join("");
/** a choice that opens another address: one small menu where a row of tabs would be */
const pick = (label, options, now) => `<label class="pick">${label === "Sort" ? ICON.sort : ICON.filter}<span class="vh">${label}</span><select data-go aria-label="${label}">${
  options.map(([href, text]) => `<option value="${esc(href)}"${href === now ? " selected" : ""}>${esc(text)}</option>`).join("")}</select></label>`;
document.addEventListener("change", (e) => {
  const s = e.target.closest("select[data-go]");
  if (!s) return;
  history.replaceState(history.state, "", s.value); // the same page, in another order: Back leaves it, however many were tried
  route();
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
  const [views, resume, next] = await Promise.all([api("/api/jf/views"), api("/api/jf/resume?limit=16").catch(() => was?.resume || []), api("/api/jf/nextup?limit=16").catch(() => was?.next || [])]);
  const latest = await Promise.all(jfShelves(views).map((v, i) => api(`/api/jf/latest?parent=${v.id}&limit=16`).catch(() => was?.latest?.[i] || [])));
  return { views, resume, next, latest };
}
// drawn at once from the last visit's rows, and again if what Jellyfin says now differs
const showJfHome = (t) => lastThen("jfhome", jfHomeLoad, ({ views, resume, next, latest }) => {
  if (t !== ticket) return;
  jfViews = views;
  const shown = jfShelves(views);
  const nextIds = new Set(resume.map((x) => x.id));
  const upNext = next.filter((x) => !nextIds.has(x.id));
  paint(t, `<section class="home"><h1>Library</h1>${subnav()}</section>
    ${shown.length ? `<div class="wrap">
      ${shelf("Continue watching", jstrip(resume, { wide: true, drop: true }))}
      ${shelf("Next up", jstrip(upNext, { wide: true }))}
      ${shown.map((v, i) => shelf(`New in ${v.name}`, jstrip(latest[i]), `#/jf/view/${esc(v.id)}`)).join("")}
      ${shelf("Your libraries", `<div class="jstrip wide">${shown.map((v) => `<article class="jcard wide view"><a class="card-a" href="#/jf/view/${esc(v.id)}"><span class="jart">${
        v.image ? `<img src="${esc(v.image)}" alt="" loading="lazy">` : ""}<span class="vname">${esc(v.name)}</span></span></a></article>`).join("")}</div>`)}</div>`
      : stateBox({ icon: ICON.shelf, title: "Nothing in the library yet", text: ME?.admin ? "Add a library in Jellyfin's dashboard. Parlor's own stack makes Films, Shows and Music for you." : "Ask an admin to add films, shows, music or books." })}`);
});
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
  const many = compact.format(r.total), what = { movies: "film", shows: "show", music: "album", artists: "artist", books: "book" }[chip];
  paint(t, `<section class="home"><h1>${esc(title)}</h1>${blurb ? `<p>${esc(blurb)}</p>` : ""}${chip !== undefined ? subnav() : ""}
      <div class="picks"><span class="n">${what ? `${many} ${what}${r.total === 1 ? "" : "s"}` : r.total ? `${many} in all` : ""}</span>${by ? pick("By", [[by[0], "Albums"], [by[1], "Artists"]], by[+(chip === "artists")]) : ""}
        ${pick("Sort", JF_SORTS.map(([k, label]) => [link(k, filter), label]), link(sort, filter))}
        ${pick("Show", JF_FILTERS.map(([k, label]) => [link(sort, k), label]), link(sort, filter))}</div></section>
    ${r.items.length ? `<div class="wrap"><div class="jgrid${square ? " squares" : ""}" id="jfMore">${jgrid(r.items)}</div><div class="sentinel" id="jfSentinel">${r.total > r.items.length ? SPIN : ""}</div></div>`
      : filter !== "all" ? stateBox({ icon: ICON.filter, title: `Nothing under “${JF_FILTERS.find(([k]) => k === filter)[1]}”`, action: `<a class="primary small" href="${esc(link(sort, "all"))}">Show all</a>` })
      : stateBox({ icon: ICON.shelf, title: "Nothing here yet", text: "What Jellyfin finds for this library shows here." })}`);
  let start = r.items.length, busy = false;
  if (start >= r.total) return;
  const io = new IntersectionObserver(async ([e]) => { // the next page as you reach the bottom
    if (!e.isIntersecting || busy || t !== ticket) return;
    busy = true;
    const more = await api(url(start)).catch((err) => { toast(err.message); return { items: [] }; });
    if (t !== ticket) return io.disconnect();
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
  const groups = [["Films", ["Movie"]], ["Shows", ["Series"]], ["Episodes", ["Episode"]], ["Artists", ["MusicArtist"]], ["Albums", ["MusicAlbum"]], ["Songs", ["Audio"]], ["Books", ["Book", "AudioBook"]]];
  const html = groups.map(([title, types]) => {
    const items = r.items.filter((x) => types.includes(x.type));
    return items.length ? shelf(title, `<div class="jgrid${types[0] === "Episode" ? " wide" : ""}">${jgrid(items)}</div>`) : "";
  }).join("");
  paint(t, html ? `<div class="wrap">${html}</div>` : stateBox({ icon: ICON.find, title: `Nothing here is called “${q}”`, text: "It isn't in your library. You can ask for it.", action: `<a class="primary small" href="#/request/search/${encodeURIComponent(q)}">Look in Request</a>` }));
}

const JF_ID = /^[0-9a-f]{32}$/i;
page("jf", async (t, [what = "", ...rest]) => {
  if (["view", "item", "play", "read"].includes(what) && !JF_ID.test(rest[0] || "")) return paint(t, stateBox({ title: "Not in your library", text: "That address leads to nothing here.", action: `<a class="primary small" href="#/jf">Open the library</a>` }));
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
  if (what === "play") return showJfPlay(t, rest);
  if (what === "read") return showJfRead(t, rest);
  if (what === "search") return showJfSearch(t, rest.join("/"));
  return showJfHome(t);
}, "library");
