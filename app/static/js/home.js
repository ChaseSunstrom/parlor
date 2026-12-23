/* Home, You, search across everything, sign-in, who may use what, and start-up. */

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Up late" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}
const slot = (id, title, body = skeletons(4)) => `<div id="${id}">${title ? `<div class="shelf-head"><h2>${esc(title)}</h2></div>` : ""}${body}</div>`;
const fill = (t, id, html) => { const el = $(`#${id}`); if (t === ticket && el) el.innerHTML = html; };
/** a row's name after a dot in its section's colour, on pages that mix the sections (Home, search) */
const dotHead = (title, color, to = "") => `<div class="shelf-head dotted" style="--c:${color}"><h2>${esc(title)}</h2>${to ? `<a class="more" href="${to}">See all</a>` : ""}</div>`;
/** "The library, YouTube and your requests": who didn't answer */
const lateWho = (late) => (late.length > 3 ? "The services behind Parlor" : late.map((x, i) => (i && !/^(YouTube|Seerr|Spotify)/.test(x) ? x[0].toLowerCase() + x.slice(1) : x)).join(", ").replace(/, ([^,]*)$/, " and $1"));
/** what didn't answer, in one line, and the way to ask it again: never the same as "there is nothing" */
const lateLine = (who, attrs = 'onclick="route()"') => `<p class="late">${ICON.offline}<span>${esc(who)} didn't answer.</span><button class="linkish" ${attrs}>Try again</button></p>`;

/* Home off a TV is the TV's Home (tvhome.js: the same rows and hero) on a page that scrolls, its titles the same cards as everywhere:
   the hero shows the title the pointer, the keyboard or a swiped row rests on, and each row scrolls sideways by itself. */
const HH = { rows: [], html: [], rest: 0, late: [] };
const hhFilm = (x) => ({ id: `${x.type}${x.id}`, title: x.title, line: x.year ? String(x.year) : "", kind: x.type === "tv" ? "Show" : "Film", href: `#/${x.type}/${esc(x.id)}`, img: artUrl(x.poster),
  back: artUrl(x.backdrop || x.poster) || "", amb: artUrl((x.poster || "").replace(/\/w\d+\//, "/w92/")), meta: [x.year, x.rating ? `★ ${x.rating}` : ""].filter(Boolean), over: x.overview || "", pct: 0, go: "Open" });
const hhAlbum = (a) => ({ id: a.id, title: a.name, line: creditText(a.artists), kind: "Album", href: `#/album/${esc(a.id)}`, img: a.image, back: a.image, amb: a.image,
  meta: [creditText(a.artists)].filter(Boolean), over: "", pct: 0, go: "Open" });

/** the rows the TV's Home doesn't have: what to ask for, and this week's music */
async function hhLoad(was) {
  const late = [], quiet = (who, p) => p.catch((err) => { if (tvhDown(err)) late.push(who); return null; });
  const music = closedTo("music") ? null : quiet("Music", api("/music/api/home")), seerr = closedTo("media") ? null : await quiet("Films to request", api("/api/seerr/status"));
  const found = seerr?.connected ? await quiet("Films to request", api("/api/seerr/discover")) : null, fresh = await music;
  HH.late = late;
  return { trend: found ? (found.trending || []).filter((x) => x.type !== "person").map(hhFilm) : late.length ? was?.trend || [] : [], music: fresh ? (fresh.new || []).map(hhAlbum) : (!closedTo("music") && was?.music) || [] };
}

/** one title: the card every page has (ui.js), which the hero and the arrow keys know by its .tvt and number */
const hhCard = (x, i, shape) => card({ href: x.href, shape, art: x.img, title: x.title, sub: x.line, pct: x.pct, len: x.len, more: x.more, play: x.go !== "Open" })
  .replace('<a class="card-a"', () => `<a class="card-a tvt" data-i="${i}" tabindex="${i ? -1 : 0}" aria-label="${esc(x.title)}"`);
const hhItem = (tile) => HH.rows[tile?.closest(".tvh-row")?.dataset.r]?.items[tile.dataset.i];

/** ready: everything was asked, so what isn't here is really missing; err: why the rows of the household didn't come */
function hhDraw(data, ready, err) {
  const box = $("#hhRows");
  if (!box) return;
  const rows = tvhRows(data);
  if (data.trend?.length) rows.push({ key: "trend", title: "Trending films and shows", accent: "var(--violet)", shape: "tall", items: data.trend, more: "#/media" });
  if (data.music?.length) rows.push({ key: "music", title: "New music this week", accent: "var(--amber)", shape: "square", items: data.music, more: "#/music" });
  if (!rows.length && !ready) return; // still asking: the grey shapes stay
  HH.rows = rows;
  const late = [...new Set([...TVH.late, ...HH.late])];
  $("#hhLate").innerHTML = ready && rows.length && late.length && !document.body.classList.contains("offline") ? lateLine(lateWho(late)) : "";
  $(".hh").hidden = !rows.length;
  if (!rows.length) {
    HH.html = [];
    TVH.shown = null;
    return void (box.innerHTML = err || late.length ? errorBox(err || Object.assign(new Error(`${lateWho(late)} didn't answer.`), { do: "Try again in a moment." })) : hhNothing(data));
  }
  if (!HH.html.length) box.innerHTML = "";
  const html = rows.map((row, r) => `<section class="tvh-row" data-r="${r}" style="--c:${row.accent}">${dotHead(row.title, row.accent, row.more)}
    <div class="jstrip${row.shape === "wide" ? " wide" : ""}">${row.items.map((x, i) => hhCard(x, i, row.shape)).join("")}</div></section>`);
  html.forEach((h, r) => { // a row that didn't change stays as it is, scrolled where it was
    if (HH.html[r] === h) return;
    if (box.children[r]) box.children[r].outerHTML = h; else box.insertAdjacentHTML("beforeend", h);
  });
  while (box.children.length > html.length) box.lastElementChild.remove();
  HH.html = html;
  const first = rows[0].items[0];
  if (TVH.shown?.id !== first.id && !(HH.picked && rows.some((row) => row.items.some((x) => x.id === TVH.shown?.id)))) tvhHero(rows[0], first); // the first title, until one is chosen
}
/** a household with nothing yet: the one thing to do next */
function hhNothing(data) {
  const [text, to, open] = ME?.admin && libraryOpen() && !data.jf ? ["Connect Jellyfin, and your films, shows and music stand here.", "#/settings", "Open Settings"]
    : data.follows === false && !closedTo("watch") ? ["Follow a few channels and their new videos land here.", "#/yt/channels", "Find channels"]
    : libraryOpen() ? ["What you're partway through and what's new stands here.", "#/jf", "Open the library"] : ["What you're partway through stands here.", "#/you", "Your pages"];
  return stateBox({ icon: ICON.home, title: `${greeting()}, ${ME?.name || ""}`, text: esc(text), action: `<a class="primary small" href="${to}">${esc(open)}</a>` });
}

/* a video's ⋯ on Home. at: how far in it is, when it stands in Continue watching */
CARD_MORE.hhvideo = (id, box) => {
  const here = box ? HH.rows : TVH.rows, at = box ? JSON.parse($("[data-card-more]", box).dataset.cardMore)[2] : here[TVH.r]?.items[TVH.at[TVH.key]]?.more?.[2];
  const v = here.flatMap((row) => row.items).find((x) => x.yt && x.id === id)?.yt;
  if (!v) return [];
  const later = () => (v.later ? del(`/api/me/later/${id}`) : post("/api/me/later", hhVideo(v))).then(() => { v.later = !v.later; forgetLast("tvhome"); toast(v.later ? "Saved to Watch later" : "Removed from Watch later"); }, (err) => toast(err.message));
  return [
    at && [ICON.start, "Play from the start", () => go(`#/watch/${id}/0`)],
    [v.later ? ICON.ok : ICON.clock, v.later ? "Remove from Watch later" : "Watch later", later],
    !closedTo("downloads") && !v.downloaded && [ICON.dl, "Download", () => askDownload(box || document.activeElement, v)],
    v.channel_id && [ICON.tv, v.channel || "The channel", `#/channel/${esc(v.channel_id)}`],
    at && [ICON.x, "Remove from Continue watching", () => hhForget(v, at, box)],
  ].filter(Boolean);
};
const hhVideo = (v) => ({ id: v.id, title: v.title || "", channel: v.channel || "", channel_id: v.channel_id || "", duration: v.duration ?? null, views: v.views ?? null });
/** a video off Continue watching leaves the history; Undo puts it back, at the place it was */
function hhForget(v, at, box) {
  const forget = () => { forgetLast("tvhome"); forgetLast("jfhome"); };
  return del(`/api/me/history/${v.id}`).then(() => {
    forget();
    if (!box) return route(); // a TV: Home is drawn again, the focus on the title that took its place
    const before = box.nextElementSibling, row = box.parentElement;
    box.remove();
    toast("Removed from Continue watching", ["Undo", () => post("/api/me/history", { video: hhVideo(v), position: at }).then(() => { forget(); if (row.isConnected) row.insertBefore(box, before); else if (location.hash.length < 3) route(); }, (err) => toast(err.message))]);
  }, (err) => toast(err.message));
}

/** the hero follows the tile: after the same rest as on the TV, so a sweep across a row doesn't load a picture per tile */
function hhShow(tile) {
  const x = hhItem(tile);
  clearTimeout(HH.rest);
  if (x) HH.rest = setTimeout(() => $("#hhRows") && (HH.picked = true, tvhHero(HH.rows[tile.closest(".tvh-row").dataset.r], x)), 240);
}
/** the hero's own title was taken off its row: the first one left is the hero now, and with none left Home is drawn again */
const hhGone = new MutationObserver(() => {
  const tiles = $$("#hhRows a.tvt"), x = hhItem(tiles[0]);
  if (!TVH.shown || !HH.html.length || tiles.some((a) => hhItem(a)?.id === TVH.shown.id && HH.rows[a.closest(".tvh-row").dataset.r].key === TVH.from)) return; // the same film may stand in "New in Films" too
  if (x) tvhHero(HH.rows[tiles[0].closest(".tvh-row").dataset.r], x); else route();
});
document.addEventListener("pointermove", (e) => { // a move, not pointerover: a page that scrolls under a still pointer isn't the pointer choosing
  const tile = e.pointerType === "mouse" ? e.target.closest?.("#hhRows a.tvt") : null;
  if (tile !== HH.over) hhShow(HH.over = tile);
});
document.addEventListener("focusin", (e) => hhShow(e.target.closest?.("#hhRows a.tvt")));
document.addEventListener("scroll", (e) => { // a finger has nothing to hover with: the hero shows the tile a swiped row rests on
  const track = e.target.closest?.("#hhRows .jstrip");
  if (track && track === e.target && track.children.length && matchMedia("(hover: none)").matches) hhShow($("a.tvt", [...track.children].find((a) => a.offsetLeft + a.offsetWidth / 2 > track.scrollLeft + track.children[0].offsetLeft) || track));
}, true);
document.addEventListener("keydown", (e) => { // the arrows move in the rows, as on the TV; Tab goes from row to row
  const tile = e.target.closest?.("#hhRows a.tvt"), box = tile?.closest("article"), row = tile?.closest(".tvh-row");
  if (!tile || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === "Delete" && $("[data-card-more]", box)) return e.preventDefault(), $("[data-card-more]", box).click();
  const to = $("a.tvt", { ArrowLeft: box.previousElementSibling, ArrowRight: box.nextElementSibling, ArrowUp: row.previousElementSibling, ArrowDown: row.nextElementSibling }[e.key] || document.createElement("i"));
  if (to) { e.preventDefault(); to.focus(); }
});

async function showDashboard(t) {
  if (onTv()) try { return await showTvHome(t); } catch (err) { console.error(err); } // a TV has its own home (tvhome.js); if that can't draw, the one below
  paint(t, `<section class="hh"><div class="tvh-amb"><img alt=""><img alt=""></div><div class="tvh-art"><img alt=""><img alt=""></div><div class="tvh-hero" id="tvhHero"><span class="skel line"></span><span class="skel line"></span><span class="skel line"></span><span class="skel line"></span></div></section>
    <div id="hhLate"></div>
    <div class="hh-rows" id="hhRows" aria-label="Your rows"><section class="tvh-row"><div class="shelf-head"><span class="skel line"></span></div><div class="jstrip wide">${'<span class="skel v"></span>'.repeat(5)}</div></section></div>
    <div class="stats-row" id="stats"></div>`);
  hhGone.disconnect();
  hhGone.observe($("#hhRows"), { childList: true, subtree: true });

  // drawn at once from the last visit's answers, then again where the new ones differ
  const data = {};
  let asked = 0, failed = null;
  const draw = (more, first) => { if (Object.assign(data, more, first && { first }).first && t === ticket) hhDraw(data, asked > 1, failed); }; // the rows under the TV's wait for the TV's: nothing is pushed down
  Object.assign(HH, { html: [], picked: false, over: null, late: [] });
  TVH.shown = null;
  TVH.late = [];
  const done = () => { asked++; if (asked > 1) draw({}, true); }; // both have answered: now what is missing can be said
  lastThen("tvhome", tvhLoad, (rows) => draw(rows, true)).catch((err) => { failed = err; }).then(done);
  lastThen("homeMore", hhLoad, draw).catch(() => {}).then(done);
  // who asked for something that waits for a yes: films and shows in Seerr, games in Parlor
  const waits = {}, count = (key, n) => {
    waits[key] = n;
    const all = Object.values(waits).reduce((a, b) => a + b, 0);
    fill(t, "stats", all ? `<a class="stat-card" href="#/requests">${ICON.clock}<span>${plural(all, "request")} waiting for approval</span>${ICON.chev}</a>` : "");
  };
  if (!closedTo("games")) api("/api/games/requests").then((r) => count("games", r.items.filter((x) => x.state === "pending").length)).catch(() => {});
  if (!closedTo("media")) api("/api/seerr/requests?filter=pending").then((mine) => { if (mine?.linked) count("films", mine.items.length); }).catch(() => {});
}

/* You: your lists, what this device and this Parlor keep, and settings, in one place (the phone's "more" page) */
async function showYou(t) {
  const tile = ([label, href, note, icon]) => `<a class="you-tile" href="${href}"><span class="ic">${ICON[icon || "user"]}</span><span><b>${esc(label)}</b><small>${esc(note || "")}</small></span></a>`;
  const pages = pagesOf(NAV.find((g) => g.key === "you")).filter(([, href]) => !(onTv() && href === "#/offline")); // a TV keeps nothing on itself
  const tabs = $$(".nav a").map((a) => a.dataset.nav), rest = NAV.filter((g) => g.key !== "you" && tabs.length && !tabs.includes(g.key)); // a section with no tab of its own is found here
  paint(t, `<section class="home"><h1>${esc(ME?.name || "You")}</h1></section>
    <div class="wrap"><div class="you-grid">${pages.map(tile).join("")}${rest.map((g) => tile([g.label, groupHref(g), "", g.icon])).join("")}
      <button class="you-tile" data-sign-out><span class="ic">${ICON.door}</span><span><b>Sign out</b><small>On this ${onTv() ? "TV" : "device"}</small></span></button></div>
    ${slot("youContinue", "", "")}${slot("youLater", "", "")}</div>`);
  if (closedTo("watch")) return;
  const row = (id, title, more, load, opts) => load.then((r) => { const items = (r.items || r).slice(0, 16); fill(t, id, shelf(title, items.length ? `<div class="vstrip">${items.map((v) => vcard(v, opts)).join("")}</div>` : "", more)); },
    (err) => fill(t, id, tvhDown(err) ? lateLine(title) : ""));
  row("youContinue", "Continue watching", "#/yt/continue", api("/api/me/history?unfinished=true&limit=16"), { forget: true });
  row("youLater", "Watch later", "#/yt/later", api("/api/me/later"));
}

/** signing out is asked for: on a TV it also means pairing again */
function askSignOut() {
  const out = () => deviceForget().then(() => post("/api/auth/logout")).finally(() => location.reload());
  sure("Sign out?", onTv() ? "This TV must be paired again to come back." : `${ME?.name || "You"} signs in again with a password to come back.`, "Sign out", out);
}
document.addEventListener("click", (e) => { if (e.target.closest("[data-sign-out]")) askSignOut(); });

/* ---------- search across everything: what you have first, then what there is, a row a kind; the pills keep one kind ---------- */

const SA = { q: "", enc: "", kind: "", got: {}, kinds: [], t: 0 };
const SA_KINDS = [["lib", "Library", "The library"], ["video", "Videos", "YouTube"], ["ask", "To request", "Seerr"], ["music", "Music", "Music"]];
const SA_ASK = {
  lib: (enc) => api(`/api/jf/items?search=${enc}&types=Movie,Series,Episode,MusicAlbum,MusicArtist,Audio,Book,AudioBook&limit=80`),
  video: (enc) => api(`/api/yt/search?q=${enc}`),
  ask: async (enc) => { const s = await checkSeerr(); return s === true || s.connected ? api(`/api/seerr/search?q=${enc}`) : { items: [] }; },
  music: (enc) => api(`/music/api/search?q=${enc}`),
};
/* each kind's rows; all: it is the one kind chosen, so its cards stand in a grid */
const SA_ROWS = {
  lib({ items = [] }, all, enc) {
    const of = (...types) => items.filter((x) => types.includes(x.type)), to = `#/jf/search/${enc}`;
    const row = (title, xs, shape) => (xs.length ? dotHead(title, "var(--sky)", to) + `<div class="${all ? "jgrid" : "jstrip"}${shape}">${xs.map((x) => jcard(x)).join("")}</div>` : "");
    return row("In your library", of("Movie", "Series", "Book"), "") + row("Episodes in your library", of("Episode"), " wide") + row("Music in your library", of("MusicArtist", "MusicAlbum", "AudioBook", "Audio"), all ? " squares" : "");
  },
  video({ items = [] }, all, enc) {
    const vids = hideShorts(items.filter((i) => i.type === "video")).slice(0, 24), chans = items.filter((i) => i.type === "channel").slice(0, 8);
    return (vids.length ? dotHead("Videos", "var(--coral)", `#/yt/search/${enc}`) + `<div class="${all ? "vgrid" : "vstrip"}">${vids.map((v) => vcard(v)).join("")}</div>` : "")
      + (chans.length ? dotHead("Channels", "var(--coral)") + `<div class="${all ? "jgrid squares" : "jstrip"}">${chans.map((c) => card({ href: `#/channel/${esc(c.id)}`, shape: "round", art: c.avatar, title: c.name,
        sub: c.followers != null ? `${compact.format(c.followers)} subscribers` : c.handle || "" })).join("")}</div>` : "");
  },
  ask({ items = [] }, all, enc) {
    const titles = items.filter((x) => x.type !== "person");
    return titles.length ? dotHead("Films and shows to request", "var(--violet)", `#/request/search/${enc}`) + (all ? pgrid(titles) : pstrip(titles)) : "";
  },
  music(r, all, enc) {
    if (r.link) return dotHead("Spotify", "var(--amber)") + `<div class="actions"><a class="primary" href="#/${esc(r.link.type)}/${esc(r.link.id)}">Open the ${esc(r.link.type)}</a></div>`;
    const row = (title, html) => (html ? dotHead(title, "var(--amber)", `#/music/search/${enc}`) + `<div class="${all ? "grid" : "strip"}">${html}</div>` : "");
    return (r.tracks?.length ? dotHead("Songs", "var(--amber)", `#/music/search/${enc}`) + rows(r.tracks.slice(0, all ? 12 : 4), { art: true }) : "")
      + row("Albums", (r.albums || []).slice(0, 12).map((a) => tile("album", a, [a.year, creditText(a.artists)].filter(Boolean).join(" · "))).join(""))
      + row("Artists", (r.artists || []).slice(0, 12).map((a) => tile("artist", a, "", false)).join(""));
  },
};

function showSearchAll(t, parts) {
  const q = parts.join("/"), open = { lib: libraryOpen(), video: !closedTo("watch"), ask: !closedTo("media"), music: !closedTo("music") };
  if (input.value.trim() !== q) input.value = q;
  Object.assign(SA, { q, enc: encodeURIComponent(q), got: {}, kinds: SA_KINDS.filter(([k]) => open[k]), t });
  if (!open[SA.kind]) SA.kind = "";
  const wait = { lib: ["p", "jstrip"], video: ["v", "vstrip"], ask: ["p", "pstrip"], music: ["q", "strip"] };
  paint(t, `<section class="home"><h1>“${esc(q)}”</h1></section><div class="wrap sa">
    <div class="chips" id="saKinds" role="group" aria-label="What to look for"${onTv() ? " hidden" : ""}>${[["", "All"], ...SA.kinds].map(([k, label]) => `<button data-sa="${k}" aria-pressed="${SA.kind === k}">${label}</button>`).join("")}</div>
    ${SA.kinds.map(([k]) => `<div id="sa-${k}" aria-busy="true"${SA.kind && SA.kind !== k ? " hidden" : ""}><div class="shelf-head"><span class="skel line"></span></div>${skeletons(6, ...wait[k])}</div>`).join("")}
    <div id="saNone"></div></div>`);
  for (const [k] of SA.kinds) saAsk(k);
}
async function saAsk(k) {
  const { t, enc } = SA;
  let r;
  try { r = await SA_ASK[k](enc); } catch (err) { r = tvhDown(err) ? { err } : {}; }
  const el = $(`#sa-${k}`);
  if (t !== ticket || enc !== SA.enc || !el) return; // gone elsewhere, or on to other words: a late answer changes nothing
  if (k === "video" && r.link) return openYtLink(r.link);
  SA.got[k] = r;
  el.dataset.done = "";
  if (SA.kind === k && !r.err && !SA_ROWS[k](r, true, enc)) SA.kind = ""; // the kind kept from the last words has nothing for these
  saDraw();
}
function saDraw(again) {
  let any = false, first = true;
  const failed = SA.kinds.every(([k]) => SA.got[k]?.err); // nothing answered at all: one word about it, not four
  for (const [k, , who] of SA.kinds) {
    const r = SA.got[k], el = $(`#sa-${k}`), pill = $(`#saKinds [data-sa="${k}"]`);
    if (!el) return;
    el.hidden = failed || (!!SA.kind && SA.kind !== k);
    pill.setAttribute("aria-pressed", String(SA.kind === k));
    if (!r) { any = true; continue; } // still asking
    if (el.dataset.done !== `${k}${SA.kind}` || again) {
      el.innerHTML = r.err ? lateLine(who, `data-sa-again="${k}"`) : SA_ROWS[k](r, SA.kind === k, SA.enc);
      el.dataset.done = `${k}${SA.kind}`;
      el.removeAttribute("aria-busy");
    }
    pill.disabled = !r.err && !el.childElementCount;
    any ||= !!el.childElementCount;
    el.classList.toggle("first", first && !el.hidden && !!el.childElementCount);
    if (el.classList.contains("first")) first = false;
  }
  $('#saKinds [data-sa=""]').setAttribute("aria-pressed", String(!SA.kind));
  $("#saNone").innerHTML = failed ? errorBox({ message: `${lateWho(SA.kinds.map(([, , who]) => who))} didn't answer.`, do: "Try again in a moment.", offline: SA.got[SA.kinds[0][0]].err.offline }) : any ? "" : stateBox({ icon: ICON.find, title: `Nothing is called “${SA.q}”`, text: "Try fewer words, or another spelling." });
  if (!onTv()) return;
  const card = $("#view .card-a, #view .vcard a, #view .pcard a, #view .tile a"), at = document.activeElement;
  if (card || !any) $("#saKinds").hidden = !any;
  if (card && card !== at && (at === document.body || at === SA.lit || at.matches("#saKinds *"))) { // on a TV the first thing found has the focus, also when something better comes in above it, until a key was pressed
    card.focus({ preventScroll: true });
    SA.lit = card;
    scrollTo(0, 0);
  }
}
document.addEventListener("click", (e) => {
  const kind = e.target.closest("[data-sa]"), again = e.target.closest("[data-sa-again]");
  if (kind) { SA.kind = kind.dataset.sa; saDraw(true); if (!onTv()) scrollTo(0, 0); }
  if (again) { again.disabled = true; delete SA.got[again.dataset.saAgain]; saAsk(again.dataset.saAgain); }
});

/* ---------- the screens before Parlor: sign in, unlock, which Parlor, no network. One card, on a phone without its frame ---------- */

const gateCard = (inner, form = "") => `<div class="gate"><${form ? `form id="${form}"` : "div"} class="gate-card"><div class="brand"><img src="logo.svg" alt=""><span>Parlor</span></div>${inner}</${form ? "form" : "div"}></div>`;
const gateField = (label, input) => `<label class="field"><span>${label}</span>${input}</label>`;
/** a password's field, with the way to see what was typed */
const gatePassword = (label, input) => `<div class="field"><label for="${/id="(\w+)"/.exec(input)[1]}">${label}</label><span class="shown">${input}<button type="button" data-show aria-pressed="false">Show</button></span></div>`;
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-show]"), box = b?.previousElementSibling;
  if (!b) return;
  box.type = box.type === "password" ? "text" : "password";
  b.textContent = box.type === "password" ? "Show" : "Hide";
  b.setAttribute("aria-pressed", String(box.type === "text"));
  box.focus();
});
/** a form of these screens: its button waits for the answer, and what is wrong is said in red under the fields */
function gateSend(form, said, send) {
  $(form).addEventListener("submit", async (e) => {
    e.preventDefault();
    const button = $(`${form} .primary`), line = $(said);
    button.disabled = true;
    line.textContent = "";
    try { await send(); } catch (err) {
      line.textContent = err.offline ? "Can't reach Parlor. Check that this device is online." : err.fields?.length ? err.fields.map((f) => f.why).join(". ") : err.message;
      button.disabled = false;
      $(`${form} input[type=password], ${form} [data-show]`)?.closest(".field")?.querySelector("input").select();
    }
  });
}
async function gateDone() {
  $("#gate").innerHTML = "";
  await boot();
}

/** signed out, a TV unpaired, or Parlor locked: nothing goes on playing behind the screen that says so, and nothing lies over it */
function hush() {
  dockKeep(); // the queue waits for whoever it belongs to
  ME = null;
  for (const p of [jfp, player]) if (p) p.save = () => {}; // refused by now
  dock.playing = null;
  miniOff(); stopJf(); stopPlayer(); liveStop(); dockStop(); closeBook();
  $$("video, audio").forEach((el) => el.pause());
  $$("dialog[open]").forEach((d) => d.close());
}
let gateComing = null;
/** a request was refused: the sign-in screen, once, however many are refused together */
const gateUp = () => { if (!$("#gateForm, #tvCode")) gateComing ||= showGate().finally(() => { gateComing = null; }); };
async function showGate(mode, here = false) {
  hush();
  forgetMe();
  const state = await fetch("/api/auth/state").then((r) => r.json()).catch(() => ({}));
  if (TV_MODE && !here && !state.setup) return showTvPair(); // a TV pairs by a code instead (tv.js)
  mode ||= state.setup ? "setup" : "login";
  const [title, blurb, does] = { setup: ["Welcome to Parlor", "Make the admin's account. Everyone else comes after.", "Create and sign in"], login: ["Sign in", state.jellyfin ? "With your Parlor or Jellyfin account." : "", "Sign in"],
    signup: ["Create an account", "", "Create account"] }[mode];
  const pwHint = mode === "login" ? "current-password" : "new-password"; // the browser's autocomplete hint  pragma: allowlist secret
  $("#gate").innerHTML = gateCard(`<div class="gate-say"><h1>${esc(title)}</h1>${blurb ? `<p>${esc(blurb)}</p>` : ""}</div>
      ${gateField("Name", `<input id="gName" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required maxlength="40" autofocus>`)}
      ${gatePassword("Password", `<input id="gPw" name="password" type="password" autocomplete="${pwHint}" required ${mode === "login" ? "" : 'minlength="8"'}>`)}
      <p class="err" id="gErr" role="alert"></p>
      <button class="primary">${does}</button>
      ${mode === "login" && state.signup ? `<button type="button" class="ghost" data-mode="signup">Create an account</button>` : ""}
      ${mode === "signup" ? `<button type="button" class="ghost" data-mode="login">I have an account</button>` : ""}`, "gateForm");
  $("#gate [data-mode]")?.addEventListener("click", (e) => showGate(e.target.dataset.mode, here));
  gateSend("#gateForm", "#gErr", async () => {
    await post(`/api/auth/${mode}`, { name: $("#gName").value.trim(), password: $("#gPw").value });
    await gateDone();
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
  if ($("#unlockForm")) return;
  hush();
  $("#gate").innerHTML = gateCard(`<div class="gate-say"><h1>Parlor is locked</h1><p>Everything here is encrypted. It opens with the passphrase its owner set.</p></div>
      ${gatePassword("Passphrase", `<input id="uPass" type="password" autocomplete="off" required autofocus>`)}
      <p class="err" id="uErr" role="alert"></p>
      <button class="primary">Unlock</button>`, "unlockForm");
  gateSend("#unlockForm", "#uErr", async () => {
    await post("/api/vault/unlock", { passphrase: $("#uPass").value });
    await gateDone();
  });
}

/* ---------- start ---------- */

page("", showDashboard, "home");
page("search", showSearchAll, "home");
page("you", showYou, "settings");

/** until the server has said who this is: the frame of the last visit, or Parlor's own mark; never a frame with nothing in it */
function bootWait() {
  const me = keptMe();
  if ($("#gate").childElementCount || ME) return;
  if (!me?.id || Object.values(me.sections || {}).includes(false)) return void ($("#gate").innerHTML = `<div class="gate wait" role="status" aria-label="Starting"><img src="logo.svg" alt=""></div>`); // whose menu is shorter waits for it
  current = (PAGES[location.hash.split("/")[1] || ""] || PAGES[""]).section;
  document.body.dataset.section = current;
  drawNav();
  stage.innerHTML = `<div class="note wait">${SPIN}</div>`;
}

let bootAgain = 0;
async function boot() {
  clearTimeout(bootAgain);
  bootWait();
  if (APPED && !SERVER && !(await appServer())) return; // the Android or desktop app: which Parlor (pwa.js)
  try {
    ME = await api("/api/me");
  } catch (err) {
    if (err.offline) bootOffline(); // no network, or no server: what this device has (pwa.js)
    else if (!/^(Sign in first|Parlor is locked)$/.test(err.message)) { // api() is putting those two screens up itself; anything else is Parlor's own trouble (it may still be starting)
      $("#gate").innerHTML = gateCard(`<div class="gate-say again"><h1>Parlor isn't ready</h1><p>${esc(errSays(err))} It tries again by itself.</p></div><button class="primary" onclick="gateDone()">Try again</button>`);
      bootAgain = setTimeout(() => $("#gate .again") && gateDone(), 10000);
    }
    return;
  }
  if ($("#gate .wait")) $("#gate").innerHTML = "";
  keepMe();
  deviceEnroll(); // the Android app asks for its device token once (pwa.js)
  appUpdateCheck(); // ...and offers a newer build of itself
  noticeBar(); // an admin hears what happened to the database (pwa.js)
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
