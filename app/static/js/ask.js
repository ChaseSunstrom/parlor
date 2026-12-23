/* Request. The page of everything to ask for and its one search are at the end. Before them, the Games and Books pages:
   rows to browse and a title search, a page each with one Request button, and the requests followed to the end. Games come from Steam's store and go through Questarr (gamereq.py): a member's
   request waits for an admin's yes, and a release nobody could be sure of waits for an admin to pick it. Books come
   from Open Library and Parlor fetches them itself (bookreq.py): no yes needed, only book files reach the library. Music goes
   through Lidarr (musicreq.py), and is fetched from YouTube when Lidarr can't. The cards and rows they share are in media.js. */

const ASK = {
  game: { api: "/api/games/requests", at: "#/gamereq", box: "#gameReqs", word: "Game", icon: ICON.pad, id: (x) => x.app, again: ["searching", "choose", "failed"], short: { pending: "Waiting", choose: "Waiting" },
    sub: (x) => [x.year, x.rating && `★ ${x.rating}%`], line: (x) => [x.year, x.by],
    gone: "A download that has started is cancelled in Questarr." },
  book: { api: "/api/books/requests", at: "#/bookreq", box: "#bookReqs", word: "Book", icon: ICON.book, id: (x) => x.work, again: ["searching", "downloading", "failed"], short: { available: "In library" },
    sub: (x) => [x.author || x.year], line: (x) => [x.author, x.year, x.by],
    gone: "Its download goes too. A book that's already in your library stays." },
};
const GREQ_PILL = { pending: "pending", searching: "pending", choose: "requested", downloading: "processing", available: "available", failed: "failed", declined: "declined" };
const GREQ_LABEL = { pending: "Waiting for an admin", searching: "Searching", choose: "Pick a release", downloading: "Downloading", available: "Downloaded", failed: "Stuck", declined: "Declined" };
const GREQ_ACTIVE = new Set(["pending", "searching", "choose", "downloading"]);
const askable = (st) => !st || st === "failed" || st === "declined";
let gamesReady = true; // Questarr is set up: a game can be asked for

/** a game or a book on a shelf; on its picture the state is one or two short words */
function askCard(k, x) {
  const can = askable(x.status) && (k !== "game" || gamesReady);
  return askTile({ href: `${ASK[k].at}/${k}/${esc(x.id)}`, art: x.poster, title: x.title, sub: ASK[k].sub(x).filter(Boolean).join(" · "), data: `data-${k}="${esc(x.id)}"`,
    state: x.status ? GREQ_PILL[x.status] || "pending" : "", said: ASK[k].short[x.status] || GREQ_LABEL[x.status] || x.status, more: can ? ["asks", { k, id: x.id, title: x.title }] : null });
}
CARD_MORE.asks = ({ k, id, title }) => [[ICON.plus, "Request", () => askFor(k, id, title)], [ASK[k].icon, "About it", () => go(`${ASK[k].at}/${k}/${id}`)]];
const askStrip = (k, items) => (items?.length ? `<div class="pstrip">${items.map((x) => askCard(k, x)).join("")}</div>` : "");
/** the Request button of a game's or a book's own page */
const askButton = (k, x, label) => `<button class="primary" data-ask="${k}" data-key="${esc(x.id)}" data-title="${esc(x.title)}">${ICON.plus}${label}</button>`;

async function askFor(k, id, title, button) {
  if (button) button.disabled = true;
  try {
    const r = await post(`${ASK[k].api}/${k}/${encodeURIComponent(id)}`);
    toast(r.state === "pending" ? `Asked for “${title}”: an admin says yes first` : r.mine ? `Asked for “${title}”: Parlor is looking for it` : `“${title}” was already asked for`, ["Your requests", () => go("#/requests")]);
    $$(`.card[data-${k}="${CSS.escape(String(id))}"]`).forEach((c) => askedCard(c, GREQ_PILL[r.state] || "pending", ASK[k].short[r.state] || GREQ_LABEL[r.state] || r.state));
    if (location.hash.startsWith(`${ASK[k].at}/${k}/`)) { keepScroll = true; route(); }
  } catch (err) {
    if (button) button.disabled = false;
    toast(err.message);
  }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-ask]");
  if (b) askFor(b.dataset.ask, b.dataset.key, b.dataset.title, b);
});

const notReady = (s) => (s.ready ? "" : `<div class="panel"><div class="head"><div><h3>Questarr isn't set up yet</h3>
    <p>You can look around. Asking for a game works once ${ME?.admin ? "setup has run: Settings → Services → Set up again." : "an admin has finished setting up."}</p></div>
    ${ME?.admin ? `<a class="primary small" href="#/settings">Open Settings</a>` : ""}</div></div>`);

async function showGameReq(t, [what = "", ...rest]) {
  if (what === "search") return showAskSearch("game", t, rest.join("/"));
  if (what === "game") return showGame(t, rest[0]);
  if (!keepScroll) paint(t, `${askPage("Games")}<div class="wrap" aria-busy="true">${askWaits()}</div>`);
  const [s, d] = await Promise.all([api("/api/games/requests/status"), api("/api/games/requests/discover")]);
  gamesReady = s.ready;
  const rows = shelf("Popular now", askStrip("game", d.popular)) + shelf("New and popular", askStrip("game", d.new)) + shelf("Coming soon", askStrip("game", d.upcoming));
  paint(t, `${askPage("Games")}<div class="wrap">${notReady(s)}
      ${rows || stateBox({ icon: ICON.offline, title: "Steam's store didn't answer", text: "The rows come from it. Searching for a title may still work.", failed: true, action: `<button class="primary small" data-ask-again>Try again</button>` })}
      ${ME?.admin && s.ready ? `<label class="check gauto"><input type="checkbox" id="gameAuto"${s.auto ? " checked" : ""}><span>Take sure releases by itself
        <small>One that passes every check: the whole game, its exact title, a known group, people sharing it. Off: every request waits for your pick. A game is a program: scan it before you run it.</small></span></label>` : ""}
    </div>`);
  $("#gameAuto")?.addEventListener("change", (e) => put("/api/games/requests/auto", { on: e.target.checked }).then((r) => toast(r.auto ? "Parlor takes sure releases by itself" : "Every request waits for your pick"), (err) => { e.target.checked = !e.target.checked; toast(err.message); }));
}

async function showBookReq(t, [what = "", ...rest]) {
  if (what === "search") return showAskSearch("book", t, rest.join("/"));
  if (what === "book") return showBook(t, rest[0]);
  if (!keepScroll) paint(t, `${askPage("Books")}<div class="wrap" aria-busy="true">${askWaits()}</div>`);
  const d = await api("/api/books/requests/discover");
  const rows = shelf("Read a lot this week", askStrip("book", d.trending)) + shelf("Science fiction", askStrip("book", d.scifi)) + shelf("Mystery", askStrip("book", d.mystery));
  paint(t, `${askPage("Books")}<div class="wrap">${rows || stateBox({ icon: ICON.offline, title: "Open Library didn't answer", text: "The rows come from it. Searching for a title may still work.", failed: true, action: `<button class="primary small" data-ask-again>Try again</button>` })}</div>`);
}

async function showAskSearch(k, t, q) {
  input.value = q;
  const r = await api(`${ASK[k].api}/search?q=${encodeURIComponent(q)}`);
  paint(t, r.items.length ? `<div class="wrap">${shelf(`${ASK[k].word}s`, `<div class="pgrid">${r.items.map((x) => askCard(k, x)).join("")}</div>`)}</div>`
    : stateBox({ icon: ICON.find, title: `No ${k} is called “${q}”`, text: k === "game" ? "Try the title as Steam has it: a game Steam doesn't sell isn't found." : "Try the title, the author, or both." }));
}

/** one request: a game's or a book's. here: on its own page, whose head has its name and picture already */
function askRow(k, x) {
  const c = ASK[k], id = esc(x.id), own = x.mine || ME?.admin, waits = ME?.admin && x.state === "pending", ended = x.state === "available" || x.state === "declined";
  const run = (what, said, body) => () => askAgain(k, x.id, what, said, body);
  return askedRow({ key: `${k}:${x.id}`, cls: `mreq ${x.state}`, image: x.image, title: x.title, href: `${c.at}/${k}/${esc(c.id(x))}`, line: c.line(x).filter(Boolean).join(" · "), st: GREQ_PILL[x.state] || "pending", said: x.label || GREQ_LABEL[x.state],
    why: [x.why, x.release && `Release: ${x.release}`].filter(Boolean).join(" "),
    main: waits ? `<button class="primary small" data-greq="approve" data-kind="${k}" data-id="${id}">Approve</button>`
      : x.picks?.length ? `<button class="primary small" data-greq-picks="${k}:${id}">Pick</button>`
      : k === "book" && x.state === "available" ? `<a class="ghost small" href="#/jf/books">Open Books</a>` : "",
    more: [own && c.again.includes(x.state) && [ICON.start, x.state === "downloading" ? "Try another release" : "Search again", run("retry", "Searching again")],
      waits && [ICON.x, "Decline", run("decline", "Declined")],
      own && [ICON.trash, ended ? "Remove from the list" : "Cancel the request", () => (ended && k === "book" ? run("cancel", "Removed")() : sure(ended ? "Remove this request?" : "Cancel this request?", c.gone, ended ? "Remove it" : "Cancel it", run("cancel", ended ? "Removed" : "Cancelled"))), true]] });
}
/** what an admin picks from: a release a line, its whole name to read */
const askPicks = new Map();
function pickRelease(k, x) {
  const d = sheet({ label: "Pick a release", html: `<div class="sheet-head"><strong>Pick a release</strong></div><div class="sheet-list gpicks">${x.picks.map((p, i) => `<button class="mpick" data-pick="${i}">
      <span><b>${esc(p.title)}</b><small>${esc([p.size ? bytes(p.size) : "", p.seeders != null ? plural(p.seeders, "seeder") : "", p.indexer, (p.kind || "").replace("_", " ")].filter(Boolean).join(" · "))}</small>${p.sure ? `<small class="sure-one">${ICON.ok}Passes every check</small>` : ""}</span></button>`).join("")}</div>` });
  d.addEventListener("click", (e) => {
    const b = e.target.closest("[data-pick]");
    if (!b) return;
    d.close();
    askAgain(k, x.id, "pick", "Downloading that one", { pick: +b.dataset.pick, title: x.picks[+b.dataset.pick].title });
  });
}
async function askAgain(k, id, what, said, body) {
  const c = ASK[k], at = `${c.api}/${encodeURIComponent(id)}`;
  try {
    await (what === "cancel" ? del(at) : post(`${at}/${what}`, body));
    toast(said);
    const box = $(c.box);
    if (box) drawAsked(k, ticket, box.dataset.title); else { keepScroll = true; route(); }
  } catch (err) { toast(err.message); }
}
document.addEventListener("click", (e) => {
  const p = e.target.closest("[data-greq-picks]"), b = e.target.closest("[data-greq]");
  if (p && askPicks.has(p.dataset.greqPicks)) pickRelease(...askPicks.get(p.dataset.greqPicks));
  if (b) { b.disabled = true; askAgain(b.dataset.kind, b.dataset.id, b.dataset.greq, "Approved: Parlor is looking for it").then(() => { b.disabled = false; }); }
});
const askRows = (k, items) => items.map((x) => { if (x.picks?.length) askPicks.set(`${k}:${x.id}`, [k, x]); return askRow(k, x); }).join("");

/** the game or book requests into their box under `title`, and how many there are; nothing at all when there are none */
async function drawAsked(k, t, title) {
  const box = $(ASK[k].box);
  let r;
  try { r = await api(ASK[k].api); } catch (err) { r = err; }
  if (!box || t !== ticket) return 0;
  if (r instanceof Error) return (box.innerHTML = shelf(title || "Your requests", askMiss(`${ASK[k].word} requests`))).length;  // said, so the page doesn't claim there are none
  box.dataset.title = title;
  box.innerHTML = r.items.length ? shelf(title || "Your requests", `<ul class="reqs mreqs greqs">${askRows(k, r.items)}</ul>`) : "";
  if (r.items.some((x) => GREQ_ACTIVE.has(x.state) && x.state !== "choose")) setTimeout(() => t === ticket && $(ASK[k].box) === box && drawAsked(k, t, title), 15000);
  return r.items.length;
}

/** what a game's page and a book's share: the request under the hero, and a look again while it's moving */
const askedHere = (k, q) => (q ? `<div class="shelf-head"><h2>Your request</h2></div><ul class="reqs mreqs greqs here">${askRows(k, [q])}</ul>` : "");
const askWatch = (t, q) => { if (q && GREQ_ACTIVE.has(q.state) && q.state !== "choose") setTimeout(() => { if (t === ticket && !$("dialog[open]")) { keepScroll = true; route(); } else if (t === ticket) askWatch(t, q); }, 20000); };
/** a page's facts: a word, and what it is */
const factList = (facts) => { const rows = facts.filter(([, v]) => v); return rows.length ? `<dl class="facts">${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>` : ""; };
const storeLink = (word, href, title) => !onTv() && /^https?:\/\//.test(href || "") && act(ICON.out, word, { href: esc(href), attrs: `target="_blank" rel="noopener noreferrer" title="${title}"` });

async function showGame(t, id) {
  const x = await api(`/api/games/requests/game/${encodeURIComponent(id)}`), q = x.request;
  const main = !x.ready ? `<p class="askwhom">${ICON.lock}<span>Asking works once Questarr is set up.</span></p>` : !q ? askButton("game", x, "Request") : askable(q.state) ? askButton("game", x, "Request again") : "";
  const facts = [x.year, x.soon ? "Coming soon" : x.early ? "Early access" : ""].filter(Boolean);
  paint(t, hero({
    kind: "Game", title: x.title, backdrop: x.screenshots[0], image: x.poster, poster: true,
    meta: facts.map((f) => `<span>${esc(f)}</span>`).join("") + (x.rating ? `<span><span class="star">★</span> ${esc(x.rating)}%${x.reviews ? ` of ${esc(compact.format(x.reviews))} reviews` : ""}</span>` : "") + (x.genres.length ? `<span>${esc(x.genres.slice(0, 3).join(", "))}</span>` : ""),
    blurb: x.summary, action: actBar(main, [storeLink("On Steam", x.store, "Its page in Steam's store")]),
  }) + `<div class="wrap">${askedHere("game", q)}
      ${x.screenshots.length ? `<div class="shelf-head"><h2>Screenshots</h2></div><div class="gshots">${x.screenshots.map((s) => `<img src="${esc(s)}" alt="" loading="lazy" referrerpolicy="no-referrer">`).join("")}</div>` : ""}
      ${factList([["Made by", x.developers.join(", ")], ["Published by", x.publishers.join(", ")], ["Runs on", x.platforms.map((p) => p.replace(/^PC \((.*)\)$/, "$1")).join(", ")], ["Played", x.modes.join(", ")]])}
    </div>`);
  askWatch(t, q);
}

async function showBook(t, id) {
  const x = await api(`/api/books/requests/book/${encodeURIComponent(id)}`), q = x.request;
  const main = !q ? askButton("book", x, "Request") : q.state === "failed" ? askButton("book", x, "Request again") : q.state === "available" ? `<a class="primary" href="#/jf/books">${ICON.book}Open Books</a>` : "";
  paint(t, hero({
    kind: "Book", title: x.title, image: x.poster?.replace("-M.jpg", "-L.jpg"), poster: true,
    meta: [x.author, x.year].filter(Boolean).map((f) => `<span>${esc(f)}</span>`).join("") + (x.rating ? `<span><span class="star">★</span> ${esc(x.rating)} of 5</span>` : ""),
    blurb: x.summary, action: actBar(main, [storeLink("On Open Library", x.store, "Its page at Open Library")]),
  }) + `<div class="wrap">${askedHere("book", q)}${factList([["About", x.subjects.join(", ")], ["First published", x.year], ["Editions", x.editions > 1 && x.editions.toLocaleString()]])}</div>`);
  askWatch(t, q);
}

/* ---------- music: Lidarr finds, downloads and keeps the best copy ---------- */

const musicSaid = (x) => [x.type === "album" ? [x.artist, x.year].filter(Boolean).join(" · ") : x.have ? "Artist · followed" : "Artist"].join("");
const musicName = (x) => (x.type === "album" ? x.title : x.name);
/** among everything else that matches: a card, whose page is the music list with its Request button */
const musicCard = (x) => askTile({ href: `#/lidarr/${encodeURIComponent(x.type === "album" ? [x.title, x.artist].filter(Boolean).join(" ") : x.name)}`, shape: x.type === "album" ? "square" : "round", cls: `pcard ${x.type}`, art: x.image, title: musicName(x), sub: musicSaid(x),
  more: ["music", { type: x.type, id: x.id, have: !!x.have }] });
CARD_MORE.music = (x) => [[x.have ? ICON.start : ICON.plus, x.have ? "Search again" : x.type === "album" ? "Request the album" : "Request everything they make", () => askMusic(x)]];
/** in the music list: a row, and Request at its end */
const musicRow = (x) => `<li class="${esc(x.type)} square">${x.image ? img(x.image) : `<span class="spic">${noArt(musicName(x))}</span>`}<div><span class="t">${esc(musicName(x))}</span><span class="s">${esc(x.type === "album" ? musicSaid(x) : x.have ? "Followed: new albums come by themselves" : "Everything they make")}</span></div>
  <div class="acts"><button class="ghost small lreq" data-lreq="${esc(JSON.stringify({ type: x.type, id: x.id }))}" aria-label="${esc(`${x.have ? "Search again" : "Request"}: ${musicName(x)}`)}">${x.have ? "Search again" : "Request"}</button></div></li>`;
const askMusic = (x, button) => post("/api/arr/music/request", { type: x.type, id: x.id }).then((r) => {
  if (button) button.textContent = "Requested";
  toast(`${r.already ? "Searching again for" : "Looking for"} ${r.title}: it shows in Downloads once it's found`, ["Your requests", () => go("#/requests")]);
}, (err) => { if (button) button.disabled = false; toast(err.message); });
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-lreq]");
  if (b) { b.disabled = true; askMusic(JSON.parse(b.dataset.lreq), b); }
});

async function showLidarr(t, parts) {
  const q = parts.join("/"), head = askPage("Request music");
  input.value = q;
  if (!keepScroll) paint(t, `${head}<div class="wrap" aria-busy="true"><ul class="reqs">${`<li class="square"><span class="skel q"></span><div><span class="skel line"></span><span class="skel line short"></span></div></li>`.repeat(6)}</ul></div>`);
  const { apps } = await api("/api/arr/apps");
  if (!apps.includes("lidarr")) return paint(t, head + stateBox({ icon: ICON.disc, title: "Lidarr isn't connected yet", text: ME?.admin ? "Music requests go to Lidarr. Settings, Services sets it up." : "Ask an admin to connect it.", action: ME?.admin ? `<a class="primary small" href="#/settings">Open Settings</a>` : "" }));
  if (!q) {
    paint(t, `${head}<div class="wrap">${askFind("Find an artist or an album")}<div id="musicReqs"></div></div>`);
    return drawRequests(t);
  }
  const r = await api(`/api/arr/music/search?q=${encodeURIComponent(q)}`), of = (type) => r.items.filter((x) => x.type === type);
  const rows = (items) => (items.length ? `<ul class="reqs musics">${items.map(musicRow).join("")}</ul>` : "");
  paint(t, r.items.length ? `${head}<div class="wrap" id="lidarrOut">${shelf("Artists", rows(of("artist")))}${shelf("Albums", rows(of("album")))}</div>`
    : head + stateBox({ icon: ICON.find, title: `No music is called “${q}”`, text: "Try just the artist, or just the album.", action: onTv() ? askFind("Search again") : "" }));
}

/* ---------- your music requests: followed through Lidarr, and fetched from YouTube when Lidarr can't ---------- */

const REQ_PILL = { searching: "pending", downloading: "processing", importing: "processing", fetching: "processing", expanding: "pending",
  needs_look: "requested", imported: "available", failed: "failed" };
const ACTIVE = new Set(["searching", "downloading", "importing", "fetching", "expanding"]);
const musicPicks = new Map(); // a request's albums to choose from
function requestRow(x) {
  const run = (what, said, body) => () => musicAgain(x.id, what, said, body);
  if (x.candidates?.length) musicPicks.set(String(x.id), x);
  return askedRow({ key: `music:${x.id}`, cls: `mreq ${x.state}`, square: true, image: x.image, title: x.title || "An album", line: [x.by, x.mine === false && "from Lidarr's wanted list"].filter(Boolean).join(" · "),
    st: REQ_PILL[x.state] || "pending", said: x.label, via: x.via === "youtube" ? "via YouTube" : "", why: x.why,
    main: x.state === "needs_look" && x.candidates.length ? `<button class="primary small" data-music-picks="${x.id}">Pick</button>` : "",
    more: [x.state === "failed" && [ICON.start, "Try again", run("retry", "Trying again")],
      ["searching", "downloading"].includes(x.state) && [ICON.tv, "Get it from YouTube now", run("youtube", "Getting it from YouTube")]] });
}
const musicAgain = (id, what, said, body) => post(`/api/arr/music/requests/${id}/${what}`, body).then(() => { toast(said); drawRequests(ticket, reqTitle); }, (err) => toast(err.message));
document.addEventListener("click", (e) => {
  const x = musicPicks.get(e.target.closest("[data-music-picks]")?.dataset.musicPicks);
  if (!x) return;
  const d = sheet({ label: "Pick the right album", html: `<div class="sheet-head"><strong>Which one is “${esc(x.title || "it")}”?</strong></div><div class="sheet-list mpicks">${x.candidates.map((c) => `<button class="mpick" data-spotify="${esc(c.id)}">
      ${img(c.image)}<span><b>${esc(c.name)}</b><small>${esc([c.artist, c.year, c.tracks ? plural(c.tracks, "song") : ""].filter(Boolean).join(" · "))}</small></span></button>`).join("")}</div>` });
  d.addEventListener("click", (ev) => { const b = ev.target.closest("[data-spotify]"); if (b) { d.close(); musicAgain(x.id, "choose", "Getting that one from YouTube", { spotify: b.dataset.spotify }); } });
});
/** the music requests into #musicReqs, and how many there are. On Request → Music the list is headed "Your requests" and an
    empty one says how to ask; on Your requests it is headed by `title` and an empty one shows nothing. */
let reqTitle; // the heading the list was last drawn under: a press on one of its buttons draws it again the same way
async function drawRequests(t, title) {
  reqTitle = title;
  const box = $("#musicReqs");
  let r;
  try { r = await api("/api/arr/music/requests"); } catch (err) { r = err; }
  if (!box || t !== ticket) return 0;
  if (r instanceof Error) return (box.innerHTML = shelf(title || "Your requests", askMiss("Music requests"))).length;
  const open = r.items.filter((x) => x.state !== "imported"), done = r.items.filter((x) => x.state === "imported").slice(0, 12);
  const list = (items) => (items.length ? `<ul class="reqs mreqs">${items.map(requestRow).join("")}</ul>` : "");
  box.innerHTML = r.items.length ? shelf(title || "Your requests", list(open)) + shelf(title ? `${title}: arrived lately` : "Arrived lately", list(done))
    : title ? "" : stateBox({ icon: ICON.disc, title: "No music requested yet", text: "Ask for one album, or an artist and everything they make.", action: title === undefined ? "" : `<a class="primary small" href="#/lidarr">Find music</a>` });
  if (open.some((x) => ACTIVE.has(x.state))) setTimeout(() => t === ticket && $("#musicReqs") === box && drawRequests(t, title), 15000);
  return r.items.length;
}

/* ---------- Request: everything you can ask for on one page, a row a kind, and one search box over all of them ---------- */

const few = (items) => (items || []).slice(0, 14);
// each kind: the section it needs open, its own page, whether it is set up, its row here, its matches, and its own search page
const ASK_KINDS = [
  { key: "films", title: "Films & shows", needs: "media", at: "#/media", name: "Seerr", more: (q) => `#/media/search/${q}`,
    up: async () => { const [s] = await Promise.all([checkSeerr(), askAllowed()]); if (s === true || s.connected) return true; if (s.code ? s.code !== "not_set_up" : s.reason && s.reason !== "not set up") throw new Error(s.reason); return false; },
    row: async () => pstrip(few((await api("/api/seerr/discover")).trending)),
    find: async (q) => pstrip(few((await api(`/api/seerr/search?q=${q}`)).items.filter((x) => x.type !== "person"))) },
  { key: "games", title: "Games", needs: "games", at: "#/gamereq", more: (q) => `#/gamereq/search/${q}`, up: async () => true,
    row: async () => askStrip("game", few((await api("/api/games/requests/discover")).popular)),
    find: async (q) => askStrip("game", few((await api(`/api/games/requests/search?q=${q}`)).items)) },
  { key: "books", title: "Books", needs: "library", at: "#/bookreq", more: (q) => `#/bookreq/search/${q}`, up: async () => true,
    row: async () => askStrip("book", few((await api("/api/books/requests/discover")).trending)),
    find: async (q) => askStrip("book", few((await api(`/api/books/requests/search?q=${q}`)).items)) },
  { key: "music", title: "Music", needs: "music", at: "#/lidarr", name: "Lidarr", more: (q) => `#/lidarr/${q}`,
    up: async () => (await api("/api/arr/apps")).apps.includes("lidarr"),
    row: async () => askFind("Find an artist or an album"),
    find: async (q) => { const items = few((await api(`/api/arr/music/search?q=${q}`)).items); return items.length ? `<div class="pstrip musicstrip">${items.map(musicCard).join("")}</div>` : ""; } },
];
const askHead = (k, href, word) => `<div class="shelf-head"><h2>${esc(k.title)}</h2><a class="more" href="${href}">${word}</a></div>`;
/** every kind's row as it arrives: its cards, nothing for one that isn't set up (an admin reads what to connect), and one that failed says so
    with its own Try again. All failed: one message for the page. */
async function askAll(t, kinds, draw, link, word) {
  let answers = 0, trouble = null;
  await Promise.all(kinds.map(async (k) => {
    let html;
    try {
      html = (await k.up()) ? await draw(k) : ME?.admin ? `<p class="askmiss"><span>${k.name} isn't connected yet.</span><a class="ghost small" href="#/settings">Settings</a></p>` : "";
      answers++;
    } catch (err) { trouble = err; html = askMiss("This row"); }
    fill(t, `ask-${k.key}`, html ? askHead(k, link(k), word) + html : "");
  }));
  if (t !== ticket || answers || !trouble) return;
  $("#askRows").innerHTML = errorBox(trouble);
}

async function showRequest(t, [what = "", ...rest]) {
  if (what === "search") return showAskAll(t, rest.join("/"));
  const kinds = ASK_KINDS.filter((k) => !closedTo(k.needs));
  if (!keepScroll || !$("#askRows")) paint(t, `<section class="home"><h1>Request</h1>${subnav()}</section>
    <div class="wrap" id="askRows"><div id="askWho"></div>${kinds.map((k) => `<div id="ask-${k.key}">${askHead(k, k.at, "See all")}${k.key === "music" ? askFind("Find an artist or an album") : skeletons(8, "p", "pstrip")}</div>`).join("")}</div>`);
  if (kinds.some((k) => k.needs === "media")) askAllowed().then((may) => { if (!may) fill(t, "askWho", ASK_WHOM); });
  await askAll(t, kinds, (k) => k.row().then((html) => html || `<p class="askmiss"><span>Nothing to look through just now.</span></p>`), (k) => k.at, "See all");
}

/** one search over every kind you may ask for: a row each as it arrives, with a link to the kind's own, longer list */
async function showAskAll(t, q) {
  input.value = q;
  const enc = encodeURIComponent(q), kinds = ASK_KINDS.filter((k) => !closedTo(k.needs));
  paint(t, `<div class="wrap" id="askRows">${kinds.map((k) => `<div id="ask-${k.key}">${askHead(k, k.more(enc), "More")}${skeletons(8, "p", "pstrip")}</div>`).join("")}
    <div id="askNone" hidden>${stateBox({ icon: ICON.find, title: `Nothing to ask for is called “${q}”`, text: "Try the title alone, or the name as its maker writes it.", action: onTv() ? askFind("Search again") : "" })}</div></div>`);
  let found = false;
  await askAll(t, kinds, async (k) => { const html = await k.find(enc); if (html) found = true; return html; }, (k) => k.more(enc), "More");
  if (t === ticket && !found && !$("#askRows .askmiss, #askRows [data-failed]") && $("#askNone")) $("#askNone").hidden = false;
}

page("request", showRequest, "media");
page("gamereq", showGameReq, "gamereq");
page("bookreq", showBookReq, "bookreq");
page("lidarr", showLidarr, "musicreq");
