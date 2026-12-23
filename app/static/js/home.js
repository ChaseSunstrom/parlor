/* Home, You, search across everything, sign-in, who may use what, and start-up. */

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Up late" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}
const slot = (id, title, body = skeletons(4)) => `<div id="${id}">${title ? `<div class="shelf-head"><h2>${esc(title)}</h2></div>` : ""}${body}</div>`;
const fill = (t, id, html) => { const el = $(`#${id}`); if (t === ticket && el) el.innerHTML = html; };
const tag = (color, label) => `<span class="section-tag" style="--c:${color}"><i></i>${esc(label)}</span>`;

/* Home off a TV is the TV's Home (tvhome.js: the same rows, tiles and hero) on a page that scrolls: the hero shows the
   title the pointer, the keyboard or a swiped row rests on, and each row scrolls sideways by itself. */
const HH = { rows: [], html: [], rest: 0 };
const hhFilm = (x) => ({ id: `${x.type}${x.id}`, title: x.title, sub: "", kind: x.type === "tv" ? "Show" : "Film", href: `#/${x.type}/${esc(x.id)}`, img: artUrl(x.poster),
  back: artUrl(x.backdrop || x.poster) || "", amb: artUrl((x.poster || "").replace(/\/w\d+\//, "/w92/")), meta: [x.year, x.rating ? `★ ${x.rating}` : ""].filter(Boolean), over: x.overview || "", pct: 0, go: "Open" });
const hhAlbum = (a) => ({ id: a.id, title: a.name, sub: creditText(a.artists), kind: "Album", href: `#/album/${esc(a.id)}`, img: a.image, back: a.image, amb: a.image,
  meta: [creditText(a.artists)].filter(Boolean), over: "", pct: 0, go: "Open" });

/** the rows the TV's Home doesn't have: what to ask for, and this week's music */
async function hhLoad() {
  const quiet = (p) => p.catch(() => null), music = quiet(api("/music/api/home")), seerr = await quiet(api("/api/seerr/status"));
  const found = seerr?.connected ? await quiet(api("/api/seerr/discover")) : null;
  return { seerr: seerr ? !!seerr.connected : null, trend: (found?.trending || []).filter((x) => x.type !== "person").map(hhFilm), music: ((await music)?.new || []).map(hhAlbum) };
}

function hhDraw(data) {
  const box = $("#hhRows"), hero = $("#tvhHero");
  if (!box) return;
  const rows = HH.rows = tvhRows(data);
  if (data.trend?.length) rows.push({ key: "trend", title: "Trending films and shows", accent: "var(--violet)", shape: "tall", items: data.trend, more: "#/media" });
  if (data.music?.length) rows.push({ key: "music", title: "New music this week", accent: "var(--amber)", shape: "square", items: data.music, more: "#/music" });
  const html = rows.map((row, r) => `<section class="tvh-row on" data-r="${r}" style="--accent:${row.accent}">
    <h2>${esc(row.title)}${row.more ? `<a class="more" href="${row.more}">See all</a>` : ""}</h2><div class="tvh-track ${row.shape}">${row.items.map((x, i) => (row.key === "continue" ? tvhTile(x, i).replace(/<\/a>$/, `${hhDrop(x)}</a>`) : tvhTile(x, i))).join("")}</div></section>`);
  html.forEach((h, r) => { // a row that didn't change stays as it is, scrolled where it was
    if (HH.html[r] === h) return;
    if (box.children[r]) box.children[r].outerHTML = h; else box.insertAdjacentHTML("beforeend", h);
  });
  while (box.children.length > html.length) box.lastElementChild.remove();
  HH.html = html;
  const first = rows[0]?.items[0];
  if (!first) {
    TVH.shown = null;
    hero.innerHTML = `<p class="tvh-kind">Parlor</p><h1>${esc(greeting())}, ${esc(ME?.name || "")}</h1><p class="tvh-over">Your videos, films, shows and music, in one place and without ads.</p>`;
  } else if (TVH.shown?.id !== first.id && !(HH.picked && rows.some((row) => row.items.some((x) => x.id === TVH.shown?.id)))) tvhHero(rows[0], first); // the first title, until one is chosen
  $("#homeHint").innerHTML = [data.follows === false && !closedTo("watch") && `Follow some YouTube channels and their new videos land here. <a href="#/yt/channels">Import your subscriptions</a>.`,
    ME?.admin && data.seerr === false && `Connect Seerr in <a href="#/settings">Settings</a> to discover and request films and shows.`].filter(Boolean).join("<br>");
}

/* Continue watching's x: a film or an episode starts over, a video leaves the history; then Home is drawn again from what the server says */
const hhDrop = (x) => `<button class="tvt-drop" data-hh-drop tabindex="-1" title="Remove from Continue watching (Delete)" aria-label="Remove ${esc(x.title)} from Continue watching">${ICON.x}</button>`;
function hhForget(tile) {
  const x = HH.rows[tile.closest(".tvh-row").dataset.r]?.items[tile.dataset.i];
  if (x) (x.href.startsWith("#/watch/") ? del(`/api/me/history/${x.id}`) : post("/api/jf/progress", { id: x.id, position: 0 }))
    .then(() => { forgetLast("tvhome"); forgetLast("jfhome"); route(); }, (err) => toast(err.message));
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-hh-drop]");
  if (b) { e.preventDefault(); hhForget(b.closest("a.tvt")); }
});

/** the hero follows the tile: after the same rest as on the TV, so a sweep across a row doesn't load a picture per tile */
function hhShow(tile) {
  const row = HH.rows[tile?.closest(".tvh-row").dataset.r], x = row?.items[tile.dataset.i];
  clearTimeout(HH.rest);
  if (x) HH.rest = setTimeout(() => $("#hhRows") && (HH.picked = true, tvhHero(row, x)), 240);
}
document.addEventListener("pointermove", (e) => { // a move, not pointerover: a page that scrolls under a still pointer isn't the pointer choosing
  const tile = e.pointerType === "mouse" ? e.target.closest?.("#hhRows a.tvt") : null;
  if (tile !== HH.over) hhShow(HH.over = tile);
});
document.addEventListener("focusin", (e) => hhShow(e.target.closest?.("#hhRows a.tvt")));
document.addEventListener("scroll", (e) => { // a finger has nothing to hover with: the hero shows the tile a swiped row rests on
  const track = e.target.closest?.("#hhRows .tvh-track");
  if (track === e.target && matchMedia("(hover: none)").matches) hhShow([...track.children].find((a) => a.offsetLeft + a.offsetWidth / 2 > track.scrollLeft + track.children[0].offsetLeft));
}, true);
document.addEventListener("keydown", (e) => { // the arrows move in the rows, as on the TV; Tab goes from row to row
  const tile = e.target.closest?.("#hhRows a.tvt"), row = tile?.closest(".tvh-row");
  if (!tile || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === "Delete" && tile.querySelector("[data-hh-drop]")) return e.preventDefault(), hhForget(tile);
  const to = { ArrowLeft: tile.previousElementSibling, ArrowRight: tile.nextElementSibling,
    ArrowUp: row.previousElementSibling?.querySelector("a.tvt"), ArrowDown: row.nextElementSibling?.querySelector("a.tvt") }[e.key];
  if (to) { e.preventDefault(); to.focus(); }
});

async function showDashboard(t) {
  if (onTv()) try { return await showTvHome(t); } catch (err) { console.error(err); } // a TV has its own home (tvhome.js); if that can't draw, the one below
  paint(t, `<section class="hh"><div class="tvh-amb"><img alt=""><img alt=""></div><div class="tvh-art"><img alt=""><img alt=""></div><div class="tvh-hero" id="tvhHero"></div></section>
    <div class="hh-rows" id="hhRows"><section class="tvh-row"><h2>&nbsp;</h2><div class="tvh-track">${'<span class="tvt"><span class="tvt-art skel"></span></span>'.repeat(6)}</div></section></div>
    <div class="wrap"><p class="empty-state hh-hint" id="homeHint"></p><div class="stats-row" id="stats"></div></div>`);
  const stat = (href, color, icon, n, label) => `<a class="stat-card" href="${href}" style="--c:${color}"><span class="ic">${icon}</span><span><b>${n}</b><span>${esc(label)}</span></span></a>`;
  const stats = {};
  const drawStats = () => fill(t, "stats", [
    stats.subs != null && stat("#/yt/channels", "var(--coral)", ICON.tv, stats.subs, `${stats.subs === 1 ? "channel" : "channels"} you follow`),
    stats.videos != null && stat("#/yt/downloads", "var(--coral)", ICON.dl, stats.videos, `${stats.videos === 1 ? "video" : "videos"} saved${stats.used ? ` · ${bytes(stats.used)}` : ""}`),
    (stats.requests != null || stats.games > 0) && stat("#/requests", "var(--violet)", ICON.film, (stats.requests || 0) + (stats.games || 0),
      `${(stats.requests || 0) + (stats.games || 0) === 1 ? "request" : "requests"} waiting for approval`),  // films and shows in Seerr, games in Parlor
    stats.songs != null && stat("#/library", "var(--amber)", ICON.disc, compact.format(stats.songs), `${stats.songs === 1 ? "song" : "songs"} in your library`),
  ].filter(Boolean).join(""));

  // drawn at once from the last visit's answers, then again where the new ones differ
  const data = {};
  const draw = (more, first) => { if (Object.assign(data, more, first && { first }).first && t === ticket) hhDraw(data); }; // the rows under the TV's wait for the TV's: nothing is pushed down
  Object.assign(HH, { html: [], picked: false, over: null });
  TVH.shown = null;
  lastThen("tvhome", tvhLoad, (rows) => draw(rows, true)).catch(() => draw({}, true));
  lastThen("homeMore", hhLoad, draw).catch(() => {});
  api("/api/me/subs").then((s) => { stats.subs = s.length; drawStats(); }).catch(() => {});
  if (!closedTo("games")) api("/api/games/requests").then((r) => { stats.games = r.items.filter((x) => x.state === "pending").length; drawStats(); }).catch(() => {});
  api("/api/yt/library").then((r) => { stats.videos = r.items.length; stats.used = r.used; drawStats(); }).catch(() => {});
  api("/api/seerr/requests?filter=pending").then((mine) => { if (mine?.linked) { stats.requests = mine.items.length; drawStats(); } }).catch(() => {});
  (libraryOnce ||= loadLibrary().catch(() => { libraryOnce = null; })).then((songs) => { if (songs?.length) { stats.songs = songs.length; drawStats(); } });
}

/* You: your lists, your library and settings in one place (the phone's "more" page) */
async function showYou(t) {
  paint(t, `<section class="home">${aurora}<h1>${esc(ME?.name || "You")}</h1><p>Your lists, your library and your settings.</p></section>
    <div class="wrap">${youHtml()}${slot("youContinue", "", "")}${slot("youLater", "", "")}</div>`);
  api("/api/me/history?unfinished=true&limit=16").then((r) => fill(t, "youContinue", r.items.length ? shelf("Continue watching", `<div class="vstrip">${r.items.map((v) => vcard(v)).join("")}</div>`, "#/yt/continue") : ""), () => fill(t, "youContinue", ""));
  api("/api/me/later").then((r) => { const items = r.items || r; fill(t, "youLater", items.length ? shelf("Watch later", `<div class="vstrip">${items.slice(0, 16).map((v) => vcard(v)).join("")}</div>`, "#/yt/later") : ""); }, () => fill(t, "youLater", ""));
}

async function showSearchAll(t, parts) {
  const q = parts.join("/");
  input.value = q;
  const enc = encodeURIComponent(q);
  paint(t, `<div class="wrap">
    ${slot("sYt", "", skeletons(4))}
    ${slot("sMedia", "", "")}
    ${slot("sMusic", "", "")}
  </div>`);
  api(`/api/yt/search?q=${enc}`).then((r) => {
    if (r.link) return openYtLink(r.link);
    const vids = r.items.filter((i) => i.type === "video").slice(0, 8), chans = r.items.filter((i) => i.type === "channel").slice(0, 6);
    fill(t, "sYt", vids.length || chans.length ? `<div class="shelf-head"><h2>${tag("var(--coral)", "Videos")}</h2><a class="more" href="#/yt/search/${enc}">More videos</a></div>
      ${chans.length ? `<div class="strip" style="grid-auto-columns:minmax(150px,170px);margin-bottom:18px">${chans.map(ccard).join("")}</div>` : ""}${vgrid(vids)}` : "");
  }, (e) => fill(t, "sYt", `<p class="dim">YouTube search failed: ${esc(e.message)}</p>`));
  checkSeerr().then((ok) => (ok === true || ok.connected ? api(`/api/seerr/search?q=${enc}`) : { items: [] })).then((r) => {
    const titles = r.items.filter((x) => x.type !== "person");
    fill(t, "sMedia", titles.length ? `<div class="shelf-head"><h2>${tag("var(--violet)", "Films and shows")}</h2><a class="more" href="#/media/search/${enc}">More</a></div>${pstrip(titles)}` : "");
  }, () => fill(t, "sMedia", ""));
  api(`/music/api/search?q=${enc}`).then((r) => {
    if (r.link) return fill(t, "sMusic", `<div class="shelf-head"><h2>${tag("var(--amber)", "Music")}</h2></div><p><a class="ghost" href="#/${esc(r.link.type)}/${esc(r.link.id)}">Open the Spotify ${esc(r.link.type)}</a></p>`);
    const songs = rows(r.tracks.slice(0, 5), { art: true });
    const artists = r.artists.slice(0, 8).map((a) => tile("artist", a, "Artist", false)).join("");
    const albums = r.albums.slice(0, 8).map((a) => tile("album", a, [a.year, creditText(a.artists)].filter(Boolean).join(", "))).join("");
    fill(t, "sMusic", songs || artists || albums ? `<div class="shelf-head"><h2>${tag("var(--amber)", "Music")}</h2><a class="more" href="#/music/search/${enc}">More music</a></div>
      ${songs}${artists ? `<div class="strip" style="margin-top:22px">${artists}</div>` : ""}${albums ? `<div class="strip" style="margin-top:22px">${albums}</div>` : ""}` : "");
  }, () => fill(t, "sMusic", ""));
}

/* ---------- sign in ---------- */

async function showGate(mode, here = false) {
  ME = null;
  forgetMe();
  const state = await fetch("/api/auth/state").then((r) => r.json()).catch(() => ({}));
  if (TV_MODE && !here && !state.setup) return showTvPair(); // a TV pairs by a code instead (tv.js)
  mode ||= state.setup ? "setup" : "login";
  const titles = { setup: ["Welcome to Parlor", "Create the admin account. You can add everyone else after."], login: ["Sign in", state.jellyfin ? "Use your Parlor or Jellyfin account." : ""], signup: ["Create an account", ""] };
  const [title, blurb] = titles[mode];
  const pwHint = mode === "login" ? "current-password" : "new-password"; // the browser's autocomplete hint  pragma: allowlist secret
  $("#gate").innerHTML = `<div class="gate">${aurora}
    <form id="gateForm" autocomplete="on">
      <div class="brand"><img src="logo.svg" alt=""><span>Parlor</span></div>
      <h1>${esc(title)}</h1>${blurb ? `<p>${esc(blurb)}</p>` : ""}
      <label class="field"><span>Name</span><input id="gName" name="username" autocomplete="username" required maxlength="40" autofocus></label>
      <label class="field"><span>Password</span><input id="gPw" name="password" type="password" autocomplete="${pwHint}" required ${mode === "login" ? "" : 'minlength="8"'}></label>
      <p class="err" id="gErr" role="alert"></p>
      <button class="primary">${mode === "setup" ? "Create and sign in" : mode === "signup" ? "Create account" : "Sign in"}</button>
      ${mode === "login" && state.signup ? `<p class="alt">New here? <button type="button" data-mode="signup">Create an account</button></p>` : ""}
      ${mode === "signup" ? `<p class="alt"><button type="button" data-mode="login">I have an account</button></p>` : ""}
      <div class="marks"><span><i style="background:var(--coral)"></i>Videos</span><span><i style="background:var(--violet)"></i>Films &amp; TV</span><span><i style="background:var(--amber)"></i>Music</span></div>
    </form></div>`;
  $("#gate [data-mode]")?.addEventListener("click", (e) => showGate(e.target.dataset.mode));
  $("#gateForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const button = $("#gateForm .primary");
    button.disabled = true;
    try {
      await post(`/api/auth/${mode}`, { name: $("#gName").value.trim(), password: $("#gPw").value });
      $("#gate").innerHTML = "";
      await boot();
    } catch (err) {
      $("#gErr").textContent = err.message;
      button.disabled = false;
    }
  });
}

/** is this section closed to the person signed in (an admin's choice in Settings → Users)? */
const closedTo = (s) => !!ME?.sections && ME.sections[s] === false;
/** a person's own view: sections closed to them leave the menus, and download buttons go */
function applyAccess() {
  const closed = closedTo;
  const needs = { "#/games": "games" };  // pages whose section isn't their group's
  for (const g of NAV) if (g.pages) g.pages = g.pages.filter(([, href]) => !closed(needs[href]));
  const gone = { library: closed("library"), watch: closed("watch"), music: closed("music"), media: closed("media") && closed("music") && closed("games") && closed("library") };
  for (const key of Object.keys(gone)) {
    const i = NAV.findIndex((g) => g.key === key);
    if (i < 0 || !gone[key]) continue;
    if (key === "library" && !closed("games")) NAV[i] = { key: "games", label: "Games", icon: "pad", href: "#/games" };  // Games without the Library: a section of its own
    else NAV.splice(i, 1);
  }
  const you = NAV.find((g) => g.key === "you");
  if (you) you.pages = you.pages.filter(([, href]) => !(href.startsWith("#/yt") && (closed("watch") || href === "#/yt/downloads" && closed("downloads"))));
  document.body.classList.toggle("no-downloads", closed("downloads"));
}

/* ---------- locked: the encryption key waits for the owner's passphrase ---------- */

function showUnlock() {
  ME = null;
  if ($("#unlockForm")) return;
  $("#gate").innerHTML = `<div class="gate">${aurora}
    <form id="unlockForm" autocomplete="off">
      <div class="brand"><img src="logo.svg" alt=""><span>Parlor</span></div>
      <h1>Parlor is locked</h1><p>Its data is encrypted, and it opens only with the passphrase its owner set. Everything waits until then.</p>
      <label class="field"><span>Passphrase</span><input id="uPass" type="password" autocomplete="off" required autofocus></label>
      <p class="err" id="uErr" role="alert"></p>
      <button class="primary">Unlock</button>
    </form></div>`;
  $("#unlockForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const button = $("#unlockForm .primary");
    button.disabled = true;
    try {
      await post("/api/vault/unlock", { passphrase: $("#uPass").value });
      $("#gate").innerHTML = "";
      await boot();
    } catch (err) {
      $("#uErr").textContent = err.message;
      button.disabled = false;
    }
  });
}

/* ---------- start ---------- */

page("", showDashboard, "home");
page("search", showSearchAll, "home");
page("you", showYou, "settings");

async function boot() {
  if (APPED && !SERVER && !(await appServer())) return; // the Android or desktop app: which Parlor (pwa.js)
  try {
    ME = await api("/api/me");
  } catch (err) {
    if (err.offline) bootOffline(); // no network, or no server: what this device has (pwa.js)
    return; // otherwise api() showed the sign-in screen
  }
  keepMe();
  deviceEnroll(); // the Android app asks for its device token once (pwa.js)
  appUpdateCheck(); // ...and offers a newer build of itself
  applyAccess();
  offRun(); // anything still being saved for offline carries on
  jfFlush(); // places in films made with no server, not sent yet
  tvBoot(); // a TV listens for casts; anyone else learns their TVs (tv.js)
  $("#account").textContent = (ME.name || "?").trim()[0].toUpperCase();
  $("#account").title = ME.name;
  dockRestore();
  poll();
  route();
}
window.addEventListener("hashchange", () => { if (ME) route(); });
boot();
