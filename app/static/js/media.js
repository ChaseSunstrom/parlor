/* Request → Films & shows: discover, search and request through Seerr, as your own Seerr user; and Your requests, every kind in one list. */

/** how far a request is, in one list of words for films, shows, music, games and books: never the name of the program behind it */
const STATUS_LABEL = { requested: "Requested", pending: "Waiting for approval", processing: "On its way", approved: "On its way", partial: "Partly here", available: "Available", completed: "Available",
  declined: "Declined", failed: "Needs a look", look: "Needs a look", blocked: "Blocked", deleted: "Not here yet", missing: "Not here yet" };
/** what each kind's own steps are in that list (gamereq.py, bookreq.py, musicreq.py) */
const STATUS_OF = { searching: "requested", expanding: "requested", choose: "look", needs_look: "look", downloading: "processing", importing: "processing", fetching: "processing", imported: "available" };
const stateOf = (st) => STATUS_OF[st] || (STATUS_LABEL[st] ? st : "requested");
const statusOf = (x) => (x.status && x.status !== "unknown" ? x.status : x.requested ? "requested" : null);
const canAskFor = (st) => !st || st === "deleted";
const pill = (st, text) => `<span class="pill ${esc(st)}"><span class="dot"></span>${esc(text || STATUS_LABEL[st] || st)}</span>`;
const runtime = (m) => (m ? (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`) : "");
let seerrOk = null; // null: unknown yet

/* ---------- what all of Request is drawn with (ask.js and sets.js too) ---------- */

/** a card of something to ask for: one word on its picture says how far it is; asking for it is in its ⋯ */
function askTile({ state = "", data = "", href = "", ...c }) {
  return card({ cls: "pcard", tag: STATUS_LABEL[state] || "", href, ...c }).replace("<article", () => `<article ${data}${state ? ` data-st="${esc(state)}"` : ""}`).replace(' href=""', "");
}
const pcards = (items, mixed = true) => (items || []).filter((x) => x.type !== "person").map((x) => pcard(x, mixed)).join(""); // Seerr's trending has people in it too
const pstrip = (items, mixed) => grid(pcards(items, mixed), "pstrip");
const pgrid = (items, mixed) => grid(pcards(items, mixed), "pgrid");
/** a page of Request: its name (a phone's bar says it, with Back) */
const askPage = (title) => `<section class="home"><h1>${esc(title)}</h1></section>`;
/** rows of cards on their way, in their own shape */
const askWaits = (n = 2) => Array.from({ length: n }, () => `<div class="shelf-head"><h2><span class="skel line askskel"></span></h2></div>${skeletons(8, "p", "pstrip")}`).join("");
/** a part of a page that didn't load: said in one line, with a way to try it again */
const askMiss = (what) => `<p class="askmiss"><span>${esc(what)} didn't load.</span><button class="ghost small" data-ask-again>Try again</button></p>`;
/** the way to the search: a TV's own, or the box in the bar */
const askFind = (words) => `<button class="ghost askfind" data-ask-find>${ICON.find}<span>${esc(words)}</span></button>`;
/** a page whose service isn't there: never set up is an admin's to do; not answering is worth another try */
const askOff = (s, name, { icon = ICON.film, set = "#/settings" } = {}) => (s.code === "not_set_up" || !s.code && (!s.reason || s.reason === "not set up")
  ? stateBox({ icon, title: `${name} isn't connected yet`, text: ME?.admin ? "Add its address and key in Settings, and this page fills." : "Ask an admin to connect it.", action: ME?.admin ? `<a class="primary small" href="${set}">Open Settings</a>` : "" })
  : stateBox({ icon: ICON.offline, title: `${name} isn't answering`, text: esc(s.reason), failed: true, action: `<button class="primary small" data-ask-again>Try again</button>` }));
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-ask-again]")) { keepScroll = true; route(); }
  if (e.target.closest("[data-ask-find]")) onTv() ? go("#/tvsearch") : $("#openSearch").offsetParent ? $("#openSearch").click() : input.focus();
});
/** the next page of a grid as you near its end, as the Library's lists do. next() answers the cards' html, or "" when there are no more */
function askMore(t, box, end, next) {
  let busy = false;
  const stop = () => { io.disconnect(); end.innerHTML = ""; };
  const io = new IntersectionObserver(async ([e]) => {
    if (!e.isIntersecting || busy) return;
    if (t !== ticket || !end.isConnected) return io.disconnect();
    busy = true;
    let html = "";
    try { html = await next(); } catch (err) { io.disconnect(); end.innerHTML = `<button class="ghost">Try again</button>`; end.firstChild.addEventListener("click", () => { end.innerHTML = SPIN; io.observe(end); }, { once: true }); busy = false; return toast(err.message); }
    if (t !== ticket) return io.disconnect();
    box.insertAdjacentHTML("beforeend", html);
    busy = false;
    if (!html) return stop();
    io.unobserve(end); io.observe(end); // a short page leaves the end in sight: look again
  }, { rootMargin: "800px" });
  end.innerHTML = SPIN;
  io.observe(end);
  return stop;
}

/** may this person ask for films and shows? A member no admin has linked to a Seerr user can't: the pages say so before they press */
let mayAsk = null;
async function askAllowed() {
  if (!ME?.admin && !mayAsk) mayAsk = await api("/api/seerr/requests?scope=mine&filter=failed").then((r) => r.linked !== false, () => null);
  return mayAsk !== false;
}
const ASK_WHOM = `<p class="askwhom">${ICON.lock}<span>You can look around, but not request yet: an admin links your account in Settings, People.</span></p>`;

/* ---------- films and shows as cards ---------- */

/** mixed: films and shows stand together, so the line under the name says which */
function pcard(x, mixed = true) {
  const st = statusOf(x), kind = x.type === "tv" ? "Show" : "Film";
  return askTile({ href: `#/${esc(x.type)}/${esc(x.id)}`, art: x.poster, title: x.title, state: st || "", data: `data-media="${esc(x.type)}/${esc(x.id)}"`,
    sub: (x.role ? [x.year, x.role] : mixed ? [`${kind} ${x.year || ""}`.trim()] : [x.year, x.rating && `★ ${x.rating}`]).filter(Boolean).join(" · "),
    more: canAskFor(st) && mayAsk !== false ? ["ask", { type: x.type, id: x.id, title: x.title }] : null });
}
CARD_MORE.ask = (m) => [
  ...(m.type === "tv" ? [[ICON.plus, "Request every season", () => request(m, "all")], [ICON.shelf, "Choose seasons…", () => { seasonsFor = m.id; go(`#/tv/${m.id}`); }]] : [[ICON.plus, "Request", () => request(m)]]),
  [m.type === "tv" ? ICON.tv : ICON.film, "About it", () => go(`#/${m.type}/${m.id}`)],
];
let seasonsFor = null; // a show whose page is opened to choose seasons on

const letters = (name) => { const w = String(name).trim().split(/\s+/); return ((w[0]?.[0] || "?") + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase(); };
/** the small picture of a row whose title has none: its letters, on its own colour */
const noPic = (name) => `<span class="spic"><span class="noart" style="--h:${hueOf(name)}">${esc(letters(name))}</span></span>`;
/** a TV's focus starts on the first thing to look at, not on the "See all" over it */
const tvFirst = (sel = ".card-a") => { if (onTv() && [document.body, null].includes(document.activeElement)) $(sel, stage)?.focus({ preventScroll: true }); };
/** people, each the way to what else they are in: a face, or their letters */
const askPeople = (list) => (list?.length ? `<div class="people">${list.map((p) => `<a class="person" href="#/person/${esc(p.id)}">${p.photo ? img(p.photo) : `<span class="face" style="--h:${hueOf(p.name)}" aria-hidden="true">${esc(letters(p.name))}</span>`}
  <span class="t">${esc(p.name)}</span><span class="s">${esc(p.role || (p.known_for || []).join(", "))}</span></a>`).join("")}</div>` : "");

/* what Sonarr and Radarr are fetching and what's coming up, as posters */
function dayLabel(iso) {
  // a release date is a calendar day at 00:00 UTC: read it as that day wherever you are
  const d = /T00:00:00(\.0+)?Z$/.test(iso) ? new Date(`${iso.slice(0, 10)}T00:00:00`) : new Date(iso), today = new Date();
  const days = Math.round((new Date(d.toDateString()) - new Date(today.toDateString())) / 86400000);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}
const ucard = (x, label, pct = 0) => askTile({ href: esc(x.link || ""), art: x.image, title: x.title, sub: label, pct, state: x.have ? "available" : ["stuck", "failed"].includes(x.state) ? "failed" : "", });
async function arrShelves(t) {
  const [q, c] = await Promise.allSettled([api("/api/arr/queue"), api("/api/arr/calendar?days=14")]);
  const box = $("#arrShelves");
  if (!box || t !== ticket) return;
  const video = (r) => (r.status === "fulfilled" ? r.value.items.filter((x) => x.app !== "lidarr") : []);
  const fetching = video(q).map((x) => ucard(x, [x.state === "downloading" ? `${Math.floor(100 * x.progress)}%` : ARR_SHORT[x.state] || x.state, x.subtitle].filter(Boolean).join(" · "), x.state === "downloading" ? x.progress : 0));
  const soon = video(c).map((x) => ucard(x, [dayLabel(x.date), x.app === "sonarr" ? x.subtitle : x.what].filter(Boolean).join(" · ")));
  box.innerHTML = shelf("Downloading now", fetching.length ? `<div class="pstrip">${fetching.join("")}</div>` : "")
    + shelf("Coming up", soon.length ? `<div class="pstrip">${soon.join("")}</div>` : "");
}
const ARR_SHORT = { importing: "On its way", queued: "On its way", paused: "Paused", stuck: "Needs a look", failed: "Needs a look" };

/* ---------- the pages ---------- */

async function checkSeerr() {
  if (seerrOk) return true;
  const s = await api("/api/seerr/status");
  seerrOk = s.connected || null;
  return s;
}
/** the page of a service that isn't there. True: it is, go on */
async function seerrReady(t, title) {
  const [s] = await Promise.all([checkSeerr(), askAllowed()]);
  if (s === true || s.connected) return true;
  paint(t, askPage(title) + askOff(s, "Seerr"));
  return false;
}

const MEDIA_ROWS = [["trending", "Trending this week", true], ["movies", "Popular films"], ["tv", "Popular shows"], ["upcoming", "Coming soon to cinemas"], ["upcoming_tv", "New and upcoming shows"]];

async function showMedia(t, [what = "", ...rest]) {
  if (what === "search") return showMediaSearch(t, rest.join("/"));
  if (what === "more") return showMore(t, rest[0]);
  if (!keepScroll) paint(t, `${askPage("Films & shows")}<div class="wrap" aria-busy="true">${askWaits()}</div>`);
  if (!(await seerrReady(t, "Films & shows"))) return;
  const d = await api("/api/seerr/discover"), failed = d.failed || [];
  const rows = MEDIA_ROWS.map(([key, title, mixed]) => shelf(title, pstrip(d[key], !!mixed) || (failed.includes(key) ? askMiss("This row") : ""), `#/media/more/${key}`));
  paint(t, `${askPage("Films & shows")}<div class="wrap">${mayAsk === false ? ASK_WHOM : ""}
      ${rows[0]}<div id="arrShelves"></div><div id="setShelf"></div>${rows.slice(1).join("")}
      ${rows.some(Boolean) ? "" : stateBox({ icon: ICON.film, title: "Nothing to look through just now", text: "Seerr sent no lists. Searching works.", action: askFind("Find a film or a show") })}</div>`);
  if (t !== ticket) return;
  tvFirst();
  arrShelves(t);
  // whole sets to ask for at once: a row of franchises, or at least the way to Collections
  api("/api/seerr/sets").catch(() => ({ franchises: [] })).then((s) => { const box = $("#setShelf"); if (box && t === ticket) box.innerHTML = s.franchises.length
    ? shelf("Whole collections", `<div class="pstrip">${s.franchises.slice(0, 18).map(setCard).join("")}</div>`, "#/sets")
    : linkRow("#/sets", ICON.shelf, "Whole collections", "A franchise, a studio's films, a network's shows"); });
}
/** a line that leads on: a mark, two lines, an arrow */
const linkRow = (href, icon, title, note) => `<a class="partof" href="${href}">${icon}<span><b>${esc(title)}</b><small>${esc(note)}</small></span>${ICON.chev}</a>`;

async function showMore(t, which) {
  const [, title = "Discover", mixed] = MEDIA_ROWS.find(([key]) => key === which) || [], load = (page) => api(`/api/seerr/discover/${encodeURIComponent(which)}?page=${page}`);
  if (!keepScroll) paint(t, `${askPage(title)}<div class="wrap" aria-busy="true">${skeletons(12, "p", "pgrid")}</div>`);
  const [r] = await Promise.all([load(1), askAllowed()]);
  paint(t, `${askPage(title)}<div class="wrap"><div class="pgrid" id="more">${pcards(r.items, !!mixed)}</div><div class="sentinel" id="moreEnd"></div></div>`);
  let at = 1;
  if (t !== ticket) return;
  tvFirst();
  askMore(t, $("#more"), $("#moreEnd"), async () => pcards((await load(at + 1).then((more) => { at++; return more; })).items, !!mixed));
}

async function showMediaSearch(t, q) {
  input.value = q;
  if (!(await seerrReady(t, "Films & shows"))) return;
  const r = await api(`/api/seerr/search?q=${encodeURIComponent(q)}`);
  const people = r.items.filter((x) => x.type === "person"), titles = r.items.filter((x) => x.type !== "person");
  const html = shelf("Films and shows", pgrid(titles)) + shelf("People", askPeople(people));
  paint(t, html ? `<div class="wrap">${html}</div>` : stateBox({ icon: ICON.find, title: `Nothing is called “${q}”`, text: "Try the original title, or fewer words." }));
  tvFirst();
}

/** who made it, in one line: each role once, however many share it */
const crewLine = (crew) => { const by = {}; for (const c of crew) (by[c.role] ||= []).push(`<a href="#/person/${esc(c.id)}">${esc(c.name)}</a>`); return Object.entries(by).map(([role, names]) => `${esc(role)}: ${names.join(", ")}`).join(" · "); };

async function showTitle(t, kind, [id]) {
  const [x] = await Promise.all([api(`/api/seerr/${kind}/${encodeURIComponent(id)}`), askAllowed()]);
  x.can_request = x.can_request && mayAsk !== false; // no admin has linked this person yet: the page says so instead of a button that is refused
  const st = statusOf(x), film = kind === "movie", failed = x.failed || [];
  const missing = (x.seasons || []).filter((s) => s.status === "missing");
  const canAsk = x.can_request && (film ? canAskFor(st) : missing.length > 0);
  const m = esc(JSON.stringify({ type: x.type || (film ? "movie" : "tv"), id: x.id, title: x.title }));
  const play = x.jellyfin && libraryOpen() ? `<a class="primary" href="#/jf/${film ? "play" : "item"}/${esc(x.jellyfin)}">${ICON.play}${film ? "Play" : "Watch"}</a>` : "";
  const outside = !play && !onTv() && /^https?:\/\//.test(x.url || "");
  const askWords = film ? "Request" : st ? `Request ${missing.length === 1 ? "the missing season" : "more seasons"}` : "Request";
  const main = play || (canAsk ? `<button class="primary" data-request="${m}">${ICON.plus}${askWords}</button>`
    : !x.can_request && canAskFor(st) ? ASK_WHOM.replace("You can look around, but not request yet: an", "You can't request yet: an") : outside ? `<a class="primary" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${ICON.out}Watch in your library</a>` : "");
  const action = actBar(main, [
    x.trailer && act(ICON.play, "Trailer", { href: `#/watch/${esc(x.trailer.id)}` }),
    play && canAsk && act(ICON.plus, "Request", { attrs: `data-request="${m}" title="${askWords}"` }),
    !film && x.seasons.length > 0 && act(ICON.shelf, "Seasons", { attrs: "data-seasons" }),
    outside && canAsk && act(ICON.out, "Library", { href: esc(x.url), attrs: 'target="_blank" rel="noopener noreferrer" title="Watch in your library"' }),
  ]);
  const seasons = !film && x.seasons.length ? `<section id="askSeasonsBox"><div class="shelf-head"><h2>Seasons</h2>${missing.length > 1 && x.can_request ? `<button class="headbtn" id="allSeasons">Choose all</button>` : ""}</div>
    <ul class="seasons" id="seasons">${x.seasons.map((s) => { const open = s.status === "missing" && x.can_request; return `<li><${open ? "label" : "div"} class="season">
      ${s.poster ? img(s.poster) : noPic(String(s.number))}<span><span class="t">${esc(s.name)}</span><span class="s">${esc([s.air, s.episodes && plural(s.episodes, "episode")].filter(Boolean).join(" · "))}</span></span>
      ${open ? `<input type="checkbox" class="switch" value="${s.number}" aria-label="Request ${esc(s.name)}">` : pill(s.status)}</${open ? "label" : "div"}></li>`; }).join("")}</ul>
    ${missing.length && x.can_request ? `<div class="askbar" id="askBar" hidden><button class="primary" id="askSeasons">Request seasons</button></div>` : ""}</section>` : "";
  const reqs = x.requests.length ? `<div class="shelf-head"><h2>Who asked</h2></div><ul class="reqs people-asked">${x.requests.map((r) => `<li><span class="who">${avatar(r.by || "?")}</span><div>
      <span class="t">${esc(r.by || "Someone")}</span><span class="s">${esc([r.seasons.length ? `${r.seasons.length > 1 ? "Seasons" : "Season"} ${r.seasons.join(", ")}` : "", r.created && since(Date.parse(r.created) / 1000), r.is4k ? "4K" : ""].filter(Boolean).join(" · "))}</span></div>
      <div class="acts">${pill(r.status)}</div></li>`).join("")}</ul>` : "";
  const sets = [...(x.studios || []).map((a) => ({ ...a, kind: "studio" })), ...(x.networks || []).map((a) => ({ ...a, kind: "network" })), ...(x.keywords || []).map((a) => ({ ...a, kind: "keyword" }))];
  const facts = [x.year, runtime(x.runtime), x.certification, x.seasons_count && plural(x.seasons_count, "season"), x.network || (film ? "" : x.studio)].filter(Boolean);
  const crew = crewLine(x.crew);
  paint(t, hero({
    kind: film ? "Film" : `Show${x.show_status ? ` · ${x.show_status}` : ""}`, title: x.title, backdrop: x.backdrop, image: x.poster, poster: true, tagline: x.tagline,
    meta: facts.map((f) => `<span>${esc(f)}</span>`).join("") + (x.rating ? `<span><span class="star">★</span> ${x.rating}</span>` : "") + (x.genres.length ? `<span>${esc(x.genres.slice(0, 3).join(", "))}</span>` : "") + (st ? pill(st) : ""),
    blurb: x.overview, action, people: x.cast,
  }) + `<div class="wrap">
      ${x.watch.length ? `<div class="providers"><span>Streams on</span>${x.watch.map((p) => `<img src="${esc(artUrl(p.logo))}" alt="${esc(p.name)}" title="${esc(p.name)}">`).join("")}</div>` : ""}
      ${seasons}${reqs}
      ${x.collection ? linkRow(setHref("collection", x.collection.id), ICON.shelf, `Part of ${x.collection.name}`, "See every film in it, and request the ones that are missing") : ""}
      ${shelf("Cast", askPeople(x.cast))}${crew ? `<p class="dim crew">${crew}</p>` : ""}
      ${shelf("More like this", pstrip(x.recommended) || (failed.includes("recommended") ? askMiss("This row") : ""))}
      ${sets.length ? `<div class="shelf-head"><h2>More from</h2></div><nav class="chips wrapped">${setChips(sets)}</nav>` : ""}
    </div>`);
  if (t !== ticket) return;
  const boxes = $$("#seasons input"), askBtn = $("#askSeasons"), chosen = () => boxes.filter((b) => b.checked);
  const update = () => {
    const n = chosen().length;
    if (askBtn) { $("#askBar").hidden = !n; askBtn.textContent = `Request ${plural(n, "season")}`; }
    if ($("#allSeasons")) $("#allSeasons").textContent = n === boxes.length ? "Choose none" : "Choose all";
  };
  boxes.forEach((b) => b.addEventListener("change", update));
  $("#allSeasons")?.addEventListener("click", () => { const on = chosen().length < boxes.length; boxes.forEach((b) => (b.checked = on)); update(); });
  askBtn?.addEventListener("click", () => request({ type: "tv", id: x.id, title: x.title }, chosen().map((b) => +b.value), askBtn));
  if (String(seasonsFor) === String(id)) toSeasons();
  seasonsFor = null;
}
const toSeasons = () => { $("#askSeasonsBox")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches || onTv() ? "auto" : "smooth", block: "start" }); $("#seasons input")?.focus({ preventScroll: true }); };

async function request(m, seasons, button) {
  if (button) button.disabled = true;
  let st;
  try {
    const r = await post("/api/seerr/request", { type: m.type, id: m.id, seasons: seasons ?? (m.type === "tv" ? "all" : null) });
    st = r.status === "approved" ? "approved" : "pending";
    toast(st === "approved" ? `“${m.title}” is on its way` : `Asked for “${m.title}”: an admin says yes first`, ["Your requests", () => go("#/requests")]);
  } catch (e) {
    if (button) button.disabled = false;
    if (e.code !== "already_requested") return toast(e.message);
    st = "requested";
    toast(`“${m.title}” was already asked for`);
  }
  $$(`[data-media="${m.type}/${m.id}"]`).forEach((c) => askedCard(c, st));
  if (location.hash.startsWith(`#/${m.type}/${m.id}`)) { keepScroll = true; route(); }
}
/** a card just asked for: its picture says so, and its ⋯ goes */
function askedCard(c, st) {
  const had = c.contains(document.activeElement);
  $(".tag", c)?.remove();
  c.dataset.st = st;
  $(".jart", c).insertAdjacentHTML("beforeend", `<span class="tag">${esc(STATUS_LABEL[st])}</span>`);
  $(".card-more", c)?.remove();
  c.classList.remove("has-more");
  if (had) $(".card-a", c).focus({ preventScroll: true });
}
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-seasons]")) return toSeasons();
  const b = e.target.closest("[data-request]");
  if (!b) return;
  const m = JSON.parse(b.dataset.request), open = $$("#seasons input");
  if (m.type !== "tv") return request(m, null, b);
  if (open.length === 1) return request(m, [+open[0].value], b);
  popover(b, m.title, [["Every missing season", plural(open.length, "season"), () => request(m, open.map((x) => +x.value), b)], ["Choose seasons…", "", toSeasons]]);
});

async function showAskPerson(t, [id]) {
  const [p] = await Promise.all([api(`/api/seerr/person/${encodeURIComponent(id)}`), askAllowed()]);
  const day = (iso) => (/^\d{4}-\d\d-\d\d/.test(iso || "") ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }) : iso);
  const life = [p.born && `Born ${day(p.born)}`, p.died && `Died ${day(p.died)}`, p.place].filter(Boolean);
  paint(t, hero({ kind: p.department || "Person", title: p.name, image: p.photo, round: true, tintColor: "#2e2648", meta: life.map((x) => `<span>${esc(x)}</span>`).join(""), blurb: p.bio, action: "" }) +
    `<div class="wrap">${shelf("Known for", pgrid(p.items)) || stateBox({ icon: ICON.film, title: "Nothing listed for them" })}</div>`);
}

/* ---------- your requests: one kind of row for everything asked for ---------- */

/** a request, whatever was asked for. pic: its picture; line: what it is and who asked; main: what an admin or you should do about it, on the row; more: the rest,
    a sheet's items behind ⋯ */
const askedMore = new Map(); // key -> the sheet it opens
function askedRow({ key, cls = "", square = false, image, title, href = "", line = "", st, via = "", why = "", main = "", more = [] }) {
  more = more.filter(Boolean);
  askedMore.set(key, { title, image: image ? artUrl(image) : "", items: more });
  return `<li class="${esc(cls)}${square ? " square" : ""}">${image ? img(image) : noPic(title)}
    <div>${href ? `<a class="t" href="${href}">${esc(title)}</a>` : `<span class="t">${esc(title)}</span>`}<span class="s">${esc(line)}</span>
      <span class="how">${pill(st)}${via ? `<span class="via">${esc(via)}</span>` : ""}</span>${why ? `<p class="why">${esc(why)}</p>` : ""}</div>
    <div class="acts">${main}${more.length ? `<button class="icon-btn" data-asked-more="${esc(key)}" aria-label="More for ${esc(title)}" aria-haspopup="dialog">${ICON.more}</button>` : ""}</div></li>`;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-asked-more]");
  if (b && askedMore.has(b.dataset.askedMore)) sheet(askedMore.get(b.dataset.askedMore));
});
/** press again on what a sheet's line stands for, and draw the page anew when it is done */
const askedDo = (run, said) => run().then(() => { toast(said); keepScroll = true; route(); }, (err) => toast(err.message));

/** one word for how a film's or a show's request stands: the answer while there is none, then how far the title is */
const filmAsked = (q) => (["pending", "declined", "failed"].includes(q.status) ? q.status : ["available", "partial", "processing"].includes(q.media) ? q.media : q.status === "completed" ? "available" : "processing");
function filmRow(q, whose) {
  const mine = q.mine || ME?.admin, waits = q.status === "pending", at = `/api/seerr/requests/${q.id}`;
  return askedRow({ key: `film:${q.id}`, image: q.poster, title: q.title, href: `#/${esc(q.type)}/${esc(q.tmdb)}`, st: filmAsked(q),
    line: [q.type === "tv" ? "Show" : "Film", q.type === "tv" && q.seasons.length ? `${q.seasons.length > 1 ? "seasons" : "season"} ${q.seasons.join(", ")}` : "", whose || (ME?.admin && !q.mine) ? q.by : "", since(Date.parse(q.created) / 1000)].filter(Boolean).join(" · "),
    main: ME?.admin && waits ? `<button class="primary small" data-decide="${q.id}">Approve</button>` : "",
    more: [ME?.admin && waits && [ICON.x, "Decline", () => askedDo(() => post(`${at}/decline`), "Declined")],
      mine && waits && [ICON.trash, "Remove the request", () => sure("Remove this request?", `“${q.title}” isn't fetched then. You can ask for it again.`, "Remove it", () => askedDo(() => del(at), "Removed")), true]] });
}
document.addEventListener("click", (e) => {
  const d = e.target.closest("[data-decide]");
  if (!d) return;
  d.disabled = true;
  askedDo(() => post(`/api/seerr/requests/${d.dataset.decide}/approve`), "Approved: it's on its way").then(() => { d.disabled = false; });
});

const REQ_FILTERS = [["all", "All"], ["pending", "Waiting for approval"], ["processing", "On its way"], ["available", "Available"], ["failed", "Needs a look"]];
// Your requests: every kind in one list (#/requests), or one kind: #/requests/mine and /all are films & shows (yours, everyone's), /music is music, /games is games, /books is books
async function showRequests(t, [a = "", filter = "all"]) {
  const kind = ["music", "games", "books"].includes(a) ? a : a ? "mine" : "", scope = a === "all" ? "all" : "mine";
  const one = (k, section) => (!kind || kind === k) && !closedTo(section);
  const films = one("mine", "media"), music = one("music", "music"), games = one("games", "games"), books = one("books", "library");
  if (kind && !(films || music || games || books)) return go("#/requests");  // a kind that's closed to you: the list of what isn't
  const head = `<section class="home"><h1>Your requests</h1>${kind ? "" : subnav()}`;
  if (!keepScroll) paint(t, `${head}</section><div class="wrap" aria-busy="true"><ul class="reqs">${`<li><span class="skel p"></span><div><span class="skel line"></span><span class="skel line short"></span></div></li>`.repeat(5)}</ul></div>`);
  let r = null, list = "";
  if (films) {
    const asked = () => api(`/api/seerr/requests?scope=${encodeURIComponent(scope)}&filter=${encodeURIComponent(filter)}`);
    let s;
    try { s = await checkSeerr(); if (s === true || s.connected) r = await asked(); } catch (err) { if (kind) throw err; s = { reason: err.message }; list = askMiss("Films & shows"); }
    if (!r && kind) return paint(t, `${head}</section>${askOff(s, "Seerr")}`);
    if (!r && !list && !(s.code === "not_set_up" || s.reason === "not set up")) list = askMiss("Films & shows");  // the music below still shows
  }
  if (r) list = r.linked === false ? (kind ? stateBox({ icon: ICON.lock, title: "You can't request films yet", text: "An admin links your account in Settings, People." }) : ASK_WHOM)
    : r.items.length ? `<ul class="reqs">${r.items.map((q) => filmRow(q, scope === "all")).join("")}</ul>`
    : !kind ? "" : filter !== "all" ? stateBox({ icon: ICON.filter, title: "Nothing here", text: `No request is under “${esc(REQ_FILTERS.find(([k]) => k === filter)?.[1] || filter)}”.`, action: `<a class="primary small" href="#/requests/${scope}/all">Show all</a>` })
    : stateBox({ icon: ICON.film, title: "No films or shows asked for", action: `<a class="primary small" href="#/media">Look around</a>` });
  paint(t, `${head}
      ${kind === "mine" ? `<div class="picks"><span class="n">${r.items.length ? `${plural(r.total || r.items.length, "request")}` : ""}</span>${ME?.admin ? pick("Whose", [[`#/requests/mine/${filter}`, "Yours"], [`#/requests/all/${filter}`, "Everyone's"]], `#/requests/${scope}/${filter}`) : ""}
        ${pick("Show", REQ_FILTERS.map(([k, label]) => [`#/requests/${scope}/${k}`, label]), `#/requests/${scope}/${filter}`)}</div>` : ""}</section>
    <div class="wrap">${kind || !list ? list : shelf("Films & shows", list, r?.items?.length ? "#/requests/mine" : "")}</div>
    ${music ? `<div class="wrap" id="musicReqs"></div>` : ""}${games ? `<div class="wrap" id="gameReqs"></div>` : ""}${books ? `<div class="wrap" id="bookReqs"></div>` : ""}
    <div id="noReqs" hidden>${stateBox({ icon: ICON.plus, title: "Nothing requested yet", text: "What you ask for is listed here until it has arrived.", action: `<a class="primary small" href="#/request">Find something</a>` })}</div>`);
  const [had, got, read] = await Promise.all([music ? drawRequests(t, kind ? "" : "Music") : 0, games ? drawAsked("game", t, kind ? "" : "Games") : 0, books ? drawAsked("book", t, kind ? "" : "Books") : 0]);
  if (t === ticket && kind !== "music" && !had && !got && !read && !list) $("#noReqs").hidden = false;  // music alone says how to ask by itself
}

page("media", showMedia, "media");
page("movie", (t, parts) => showTitle(t, "movie", parts), "media");
page("tv", (t, parts) => showTitle(t, "tv", parts), "media");
page("person", showAskPerson, "media");
page("requests", showRequests, "media");
