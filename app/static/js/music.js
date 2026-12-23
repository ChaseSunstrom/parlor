/* Music: music-fndr's pages, whole (from its static/index.html), under the Music section. */
const creditText = (list) => (list || []).map((a) => a.name).join(", ");
const KIND = { album: "Album", single: "Single", ep: "EP", compilation: "Compilation" };

/* ---------- building blocks ---------- */

const noDownloads = () => document.body.classList.contains("no-downloads"); // Downloads are closed to this account
const dlData = (item) => esc(JSON.stringify(item));
const bigButton = (item, label) =>
  `<button class="primary" data-dl="${dlData(item)}">${ICON.dl}<span>${esc(label)}</span></button>`;

/* A song on Spotify, on any page: pressed, it plays when it is in the music folder, with the page's others that are; else it opens what
   can be done with it, which is also behind its ⋯ */
const songsShown = new Map(); // by Spotify's id
const songItem = (t) => ({ kind: "track", id: t.id, title: t.name, subtitle: creditText(t.artists), image: t.image });
function trackRow(t, i, { art = false, album = true } = {}) {
  songsShown.set(t.id, t);
  const mine = have.has(t.id);
  return songRow({
    lead: art ? img(t.image, "thumb") : songNumber(i + 1), name: t.name, label: `${t.name} by ${creditText(t.artists)}`,
    by: `${t.explicit ? '<abbr class="e" title="Explicit">E</abbr>' : ""}${mine ? `<span class="mine" role="img" aria-label="In your library" title="In your library">${ICON.ok}</span>` : ""}${esc(creditText(t.artists))}`,
    alb: album && t.album?.name ? (onTv() ? esc(t.album.name) : `<a href="#/album/${esc(t.album.id)}">${esc(t.album.name)}</a>`) : "", dur: mmss(t.ms), attrs: mine ? `data-src="${esc(localSrc(have.get(t.id)))}"` : "",
    now: mine && dock.queue[dock.at]?.src === localSrc(have.get(t.id)), play: `data-song="${esc(t.id)}"${mine ? "" : ' aria-haspopup="dialog"'}`, more: `data-song-more="${esc(t.id)}" aria-haspopup="dialog"`,
  });
}
const rows = (tracks, opts) => (tracks.length ? `<ol class="rows songlist">${tracks.map((t, i) => trackRow(t, i, opts)).join("")}</ol>` : "");
function songSheet(t) {
  const s = have.get(t.id), artists = (t.artists || []).filter((a) => a.id).slice(0, 3);
  sheet({ title: `${t.name} · ${creditText(t.artists)}`, image: t.image ? artUrl(t.image) : "", items: [
    s && [ICON.play, "Play", () => dockPlay([localItem(s)], 0, false)],
    s && [ICON.queue, "Add to queue", () => dockAdd([localItem(s)], false)],
    !s && !noDownloads() && [ICON.dl, "Download", () => queueDownload(songItem(t))],
    s && [ICON.shelf, "Show in your library", libHref(s.album_artist, s.album)],
    t.album?.id && [ICON.disc, "Go to the album", `#/album/${esc(t.album.id)}`],
    ...artists.map((a) => [ICON.user, artists.length > 1 ? `Go to ${a.name}` : "Go to the artist", `#/artist/${esc(a.id)}`]),
  ].filter(Boolean) });
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-song], [data-song-more]");
  if (!b) return;
  const t = songsShown.get(b.dataset.song || b.dataset.songMore);
  if (b.dataset.songMore || !have.has(t.id)) return songSheet(t);
  const list = [...b.closest(".songlist").querySelectorAll("[data-song]")].map((x) => x.dataset.song).filter((id) => have.has(id));
  dockPlay(list.map((id) => localItem(have.get(id))), list.indexOf(t.id), false);
});

/** an album, an artist or a playlist on Spotify, as a card: behind its ⋯, the download */
function tile(kind, x, sub, downloadable = true) {
  return card({ href: `#/${kind}/${esc(x.id)}`, shape: kind === "artist" ? "round" : "square", art: x.image, title: x.name, sub: kind === "artist" && sub === "Artist" ? "" : sub,
    more: downloadable && !noDownloads() ? ["spotify", { kind, id: x.id, title: x.name, subtitle: sub, image: x.image }] : null });
}
CARD_MORE.spotify = (item) => [
  [ICON.dl, `Download the ${item.kind}`, () => queueDownload(item)],
  [item.kind === "playlist" ? ICON.queue : ICON.disc, `Open the ${item.kind}`, () => go(`#/${item.kind}/${item.id}`)],
];
/** puts the cursor in the search box, which on a phone lies behind its icon; a TV has a keyboard of its own */
document.addEventListener("click", (e) => {
  if (!e.target.closest("[data-find]")) return;
  if (onTv()) return go("#/tvsearch");
  document.body.classList.add("searching");
  input.focus();
});
const findButton = (words) => `<button class="primary small" data-find>${ICON.find}${esc(words)}</button>`;
/** the shape of a page of music while it is asked for */
const musicWait = (rowsToo = true) => `<div class="wrap" aria-busy="true">${rowsToo ? `<div class="shelf-head"><div class="skel line short"></div></div>` : ""}${skeletons(8, "q", rowsToo ? "strip" : "jgrid squares")}${rowsToo ? `<div class="shelf-head"><div class="skel line short"></div></div>${songsWait(8)}` : ""}</div>`;
const songsWait = (n) => `<ol class="rows" aria-busy="true">${`<li class="row"><span class="skel thumb"></span><span class="what"><span class="skel line"></span><span class="skel line short"></span></span></li>`.repeat(n)}</ol>`;
/* ---------- pages ---------- */

async function showHome(t) {
  input.value = "";
  const head = `<section class="home"><h1>Music</h1>${musicChips()}</section>`;
  if (!keepScroll) paint(t, head + musicWait());
  const feed = await api("/music/api/home").catch((err) => { paint(t, head + errorBox(err)); if (t === ticket) onFailed(); });
  if (!feed) return;
  await libraryKnown();
  if (t !== ticket) return;
  const html = shelf("New this week", grid(feed.new.map((a) => tile("album", a, creditText(a.artists))).join(""), "strip"))
    + shelf("Playlists", grid(feed.playlists.map((p) => tile("playlist", p, p.owner ? `By ${p.owner}` : "")).join(""), "strip"))
    + shelf("Top 10 worldwide", rows(feed.chart, { art: true }));
  paint(t, head + (html ? `<div class="wrap">${html}</div>` : stateBox({ icon: ICON.disc, title: "Nothing to discover right now", text: "Look for an artist, an album or a song, or paste a Spotify link.", action: findButton("Find music") })));
}

async function showSearch(t, q) {
  input.value = q;
  if (!keepScroll && !$(".songlist", stage)) paint(t, musicWait());
  const r = await api(`/music/api/search?q=${encodeURIComponent(q)}`);
  if (r.link) return openLink(t, r.link);
  await libraryKnown();
  const html = shelf("Songs", rows(r.tracks.slice(0, 8), { art: true }))
    + shelf("Artists", grid(r.artists.map((a) => tile("artist", a, "", false)).join(""), "strip"))
    + shelf("Albums", grid(r.albums.map((a) => tile("album", a, [creditText(a.artists), a.year].filter(Boolean).join(" · "))).join(""), "strip"))
    + shelf("Playlists", grid(r.playlists.map((p) => tile("playlist", p, p.owner ? `By ${p.owner}` : "")).join(""), "strip"));
  paint(t, html ? `<div class="wrap">${html}</div>`
    : stateBox({ icon: ICON.find, title: `Nothing matches “${q}”`, text: "Check the spelling, or try just the artist or the album's name." }));
}

/** what a page of songs is for: to download them, or to play them once they are all yours; the ones you have can be played meanwhile */
function songsBar(tracks, item, word, all = item.kind !== "artist") { // all: these are all the songs there are
  const mine = tracks.filter((x) => have.has(x.id)).length;
  return mine && mine === tracks.length && all ? actBar(`<button class="primary" data-songs-play>${ICON.play}<span>Play</span></button>`, [act(ICON.shuffle, "Shuffle", { attrs: "data-songs-shuffle" })])
    : actBar(bigButton(item, `Download ${mine && item.kind === "album" ? "the rest" : word}`), [mine > 0 && act(ICON.play, `Play ${mine} you have`, { attrs: "data-songs-play" })]);
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-songs-play], [data-songs-shuffle]");
  if (!b) return;
  const list = $$(".songlist [data-song]", stage).map((x) => x.dataset.song).filter((id) => have.has(id)).map((id) => localItem(have.get(id))), mix = b.matches("[data-songs-shuffle]");
  dockPlay(list, mix ? Math.floor(Math.random() * list.length) : 0, mix);
});

async function showAlbum(t, id) {
  const a = await api(`/music/api/album/${id}`);
  await libraryKnown();
  const kind = KIND[a.type] || "Album", by = creditText(a.artists), first = a.artists.find((x) => x.id);
  const owned = a.tracks.filter((x) => have.has(x.id)).length;
  const page = hero({ kind, title: a.name, image: a.image, tintColor: a.color, action: songsBar(a.tracks, { kind: "album", id: a.id, title: a.name, subtitle: by, image: a.image }, kind.toLowerCase()),
    meta: [onTv() ? by : first ? kind : "", a.year, `${plural(a.total, "song")}, ${minutes(a.tracks)} min`, owned && (owned === a.tracks.length ? "All in your library" : `${owned} in your library`)].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join("") });
  paint(t, (first ? upTo(page, by, `#/artist/${esc(first.id)}`) : page) + `<div class="wrap">${rows(a.tracks, { album: false })}${a.label ? `<p class="fine">${esc(a.label)}</p>` : ""}</div>`);
}

async function showPlaylist(t, id) {
  const p = await api(`/music/api/playlist/${id}`);
  await libraryKnown();
  const meta = [p.owner && `By ${p.owner}`, plural(p.total, "song")].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join("");
  paint(t, hero({ kind: "Playlist", title: p.name, image: p.image, tintColor: p.color, meta, blurb: plain(p.description),
    action: songsBar(p.tracks, { kind: "playlist", id: p.id, title: p.name, subtitle: p.owner ? `By ${p.owner}` : "Playlist", image: p.image }, "playlist", p.total <= p.tracks.length) }) +
    `<div class="wrap">${rows(p.tracks, { art: true })}${p.total > p.tracks.length ? `<p class="fine">These are the first ${p.tracks.length}. The download gets all ${p.total}.</p>` : ""}</div>`);
}

async function showArtist(t, id) {
  const a = await api(`/music/api/artist/${id}`);
  await libraryKnown();
  const releases = a.albums.length + a.singles.length, byYear = (r) => String(r.year || "");
  const meta = [a.listeners && `${compact.format(a.listeners)} monthly listeners`, a.albums.length && plural(a.albums.length, "album"), a.singles.length && plural(a.singles.length, "single")].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join("");
  paint(t, hero({ kind: "Artist", title: a.name, image: a.image, round: true, tintColor: a.color, photo: a.header, meta,
    action: releases ? songsBar(a.top, { kind: "artist", id: a.id, title: a.name, subtitle: "Discography", image: a.image }, "everything") : "" }) +
    `<div class="wrap">
      ${shelf("Popular", rows(a.top, { art: true }))}
      ${shelf("Albums", grid(a.albums.map((r) => tile("album", r, byYear(r))).join("")))}
      ${shelf("Singles and EPs", grid(a.singles.map((r) => tile("album", r, [byYear(r), KIND[r.type]].filter(Boolean).join(" · "))).join("")))}
      ${shelf("Compilations", grid(a.compilations.map((r) => tile("album", r, byYear(r))).join("")))}
    </div>`);
}

let have = new Map(); // the songs in the music folder, by their Spotify id
let unorganized = 0; // songs not yet in Artist/Album folders
async function loadLibrary() {
  const lib = await api("/music/api/library");
  have = new Map(lib.songs.filter((s) => s.id).map((s) => [s.id, s]));
  unorganized = lib.unorganized;
  return lib.songs;
}

/** a song's cover from the disk, no bigger than it is shown: w is 128 in a row */
const coverUrl = (s, w = 0) => `/music/api/library/cover?path=${encodeURIComponent(s.path)}${w ? `&w=${w}` : ""}`;
const libHref = (artist, album) => `#/library/${encodeURIComponent(artist)}/${encodeURIComponent(album)}`;

// artist -> albums -> songs, artists A to Z, newest albums first
function shelves(songs) {
  const artists = new Map();
  for (const s of songs) {
    if (!artists.has(s.album_artist)) artists.set(s.album_artist, new Map());
    const albums = artists.get(s.album_artist);
    if (!albums.has(s.album)) albums.set(s.album, { artist: s.album_artist, album: s.album, year: s.year, songs: [] });
    const a = albums.get(s.album);
    a.songs.push(s);
    a.year ||= s.year;
    if (!a.cover && s.art) a.cover = coverUrl(s);
  }
  return [...artists]
    .sort(([x], [y]) => x.localeCompare(y, undefined, { sensitivity: "base" }))
    .map(([name, albums]) => ({ name, albums: [...albums.values()].sort((x, y) => (y.year || 0) - (x.year || 0)) }));
}

const localTile = (a) => card({ href: libHref(a.artist, a.album), shape: "square", art: a.cover, title: a.album || "No album tag", sub: [a.artist, a.year].filter(Boolean).join(" · "), more: ["local", [a.artist, a.album]] });
CARD_MORE.local = ([artist, album]) => {
  const list = () => localItems(localSongs(artist, album));
  return [
    [ICON.play, "Play", () => dockPlay(list(), 0, false)],
    [ICON.queue, "Add to queue", () => dockAdd(list(), false)],
    completable(artist) && !noDownloads() && [ICON.dl, `Get what's missing by ${artist}`, () => askComplete([artist])],
  ].filter(Boolean);
};

let librarySongs = [];
const completable = (name) => !/^(various artists|unknown artist)$/i.test(name);

// Find the artist on Spotify (from one of their songs here) and queue the
// discography: songs already in the folder come back "Already there".
async function completeArtist(name) {
  const song = librarySongs.find((s) => s.album_artist === name && s.id);
  const params = new URLSearchParams({ name, ...(song ? { track: song.id } : {}) });
  const artist = await api(`/music/api/library/artist?${params}`);
  await api("/music/api/downloads", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind: "artist", id: artist.id, title: artist.name, subtitle: "Missing songs", image: song && coverUrl(song) }),
  });
}

/** queue what is missing by these artists: a big thing, so it is said first what comes */
function askComplete(names) {
  sheet({ title: names.length > 1 ? `Download everything missing by your ${plural(names.length, "artist")}? Songs you have are skipped.` : `Download everything missing by ${names[0]}? Songs you have are skipped.`, items: [
    unorganized > 0 && [ICON.shelf, `Tidy the folder first: ${plural(unorganized, "song")} could come twice`, tidySheet],
    [ICON.dl, names.length > 1 ? "Download them all" : "Download them", () => completeArtists(names)],
  ].filter(Boolean) });
}
async function completeArtists(names) {
  let queued = 0;
  const missed = [];
  for (const name of names) {
    if (names.length > 1) toast(`Looking up ${queued + missed.length + 1} of ${names.length}: ${name}`);
    try { await completeArtist(name); queued++; } catch { missed.push(name); }
  }
  toast(missed.length
    ? `${queued ? `Queued ${plural(queued, "artist")}. ` : ""}Couldn't find ${missed.slice(0, 3).join(", ")}${missed.length > 3 ? " and others" : ""} on Spotify.`
    : `Queued ${names.length > 1 ? plural(queued, "artist") : names[0]}. Songs you already have are skipped.`, queued > 0);
  poll();
}

async function showLibrary(t, [artist, album] = []) {
  const one = artist !== undefined && album !== undefined, head = `<section class="home"><h1>Your library</h1>${musicChips()}`;
  let slow = 0;
  if (!one && !keepScroll) {
    paint(t, `${head}<div class="picks"><span class="n"></span></div></section>${musicWait(false)}`);
    slow = setTimeout(() => { const n = t === ticket && $(".picks .n", stage); if (n) n.textContent = "Reading your music folder. The first time can take a minute."; }, 4000);
  }
  const songs = (librarySongs = await loadLibrary().finally(() => clearTimeout(slow)));
  if (one) return showLocalAlbum(t, songs, artist, album);
  const all = shelves(songs).flatMap((a) => a.albums), artists = new Set(songs.map((s) => s.album_artist)).size;
  const lists = `<a class="ghost small" href="#/playlists">${ICON.queue}Playlists</a>`;
  if (!songs.length) return paint(t, `${head}<div class="picks"><span class="n"></span>${lists}</div></section>${stateBox({ icon: ICON.disc, title: "Your music folder is empty", text: noDownloads() ? "What is put in it shows here." : "Find something you like and download it: it lands here.", action: findButton("Find music") })}`);
  const render = (q) => {
    const needle = q.trim().toLowerCase(), has = (text) => (text || "").toLowerCase().includes(needle);
    const hits = needle ? all.filter((a) => has(a.artist) || has(a.album) || a.songs.some((s) => has(s.name))) : all;
    return hits.length ? `<div class="jgrid squares">${hits.map(localTile).join("")}</div>` : stateBox({ icon: ICON.find, title: `Nothing here matches “${q}”`, action: `<button class="primary small" data-unfilter>Show all</button>` });
  };
  paint(t, `${head}
      <div class="picks mine"><span class="n">${plural(all.length, "album")}<i class="wideonly"> by ${plural(artists, "artist")}, ${plural(songs.length, "song")}</i></span>
        <input class="filter" id="filter" type="search" placeholder="Artist, album or song" aria-label="Filter your library" autocomplete="off">
        <button class="ghost-round" id="filterOpen" aria-label="Filter your library" aria-expanded="false" aria-controls="filter">${ICON.find}</button>${lists}
        ${onTv() || noDownloads() ? "" : `<button class="ghost-round" id="libMore" aria-label="More for your library" aria-haspopup="dialog">${ICON.more}</button>`}</div></section>
    <div class="wrap" id="shelf">${render("")}</div>`);
  const box = $("#filter");
  box.addEventListener("input", () => { $("#shelf").innerHTML = render(box.value); });
  $("#shelf").addEventListener("click", (e) => { if (e.target.closest("[data-unfilter]")) { box.value = ""; $("#shelf").innerHTML = render(""); } });
  $("#filterOpen").addEventListener("click", () => { // a phone's field takes the line's place, and gives it back empty
    const open = $(".picks.mine").classList.toggle("finding");
    $("#filterOpen").innerHTML = open ? ICON.x : ICON.find;
    $("#filterOpen").setAttribute("aria-expanded", String(open));
    $("#filterOpen").setAttribute("aria-label", open ? "Close the filter" : "Filter your library");
    if (open) box.focus(); else if (box.value) { box.value = ""; $("#shelf").innerHTML = render(""); }
  });
  $("#libMore")?.addEventListener("click", () => sheet({ title: "Your library", items: [
    [ICON.dl, "Get missing songs for every artist", () => askComplete([...new Set(librarySongs.map((s) => s.album_artist))].filter(completable))],
    [ICON.shelf, unorganized ? `Tidy the folder: ${plural(unorganized, "song")} loose` : "Tidy the music folder", tidySheet],
  ] }));
}

const localSongs = (artist, album) => librarySongs.filter((s) => s.album_artist === artist && s.album === album)
  .sort((a, b) => a.disc - b.disc || (a.track ?? 1e9) - (b.track ?? 1e9) || a.name.localeCompare(b.name));
/** a song of the music folder as the player takes it; art: a song of its album that has a picture, when it has none */
const localItem = (s, art) => ({ src: localSrc(s), title: s.name, by: (s.artists || []).join(", "), album: s.album, image: s.art ? coverUrl(s) : art && coverUrl(art), href: libHref(s.album_artist, s.album), runtime: (s.ms || 0) / 1000 });
const localItems = (list) => list.map((s) => localItem(s, list.find((x) => x.art)));

function showLocalAlbum(t, songs, artist, album) {
  const list = localSongs(artist, album);
  if (!list.length) {
    return paint(t, stateBox({ icon: ICON.disc, title: "That album isn't here any more", text: "It may have been moved or renamed.", action: `<a class="primary small" href="#/library">Your library</a>` }));
  }
  const art = list.find((s) => s.art), year = list.find((s) => s.year)?.year, many = list.some((s) => (s.artists || []).join() !== artist);
  localAlbum = localItems(list);
  paint(t, hero({ kind: artist, title: album || "Songs without an album tag", image: art && coverUrl(art), meta: [year, `${plural(list.length, "song")}, ${minutes(list)} min`].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join(""),
    action: actBar(`<button class="primary" data-local-play="0">${ICON.play}<span>Play</span></button>`, [act(ICON.shuffle, "Shuffle", { attrs: "data-local-shuffle" }),
      act(ICON.more, "More", { attrs: 'data-local-more="all" title="Play next, add to the queue, save" aria-haspopup="menu" aria-expanded="false"' })]) }) +
    `<div class="wrap"><ol class="rows jtracks">${list.map((s, i) => songRow({ lead: songNumber(s.track ?? ""), name: s.name, by: many ? esc((s.artists || []).join(", ")) : "", dur: mmss(s.ms), attrs: `data-src="${esc(localSrc(s))}"`,
      play: `data-local-play="${i}"`, more: `data-local-more="${i}" aria-haspopup="menu"` })).join("")}</ol>
      ${onTv() ? "" : `<p class="fine">In the folder ${esc(list[0].path.split("/").slice(0, -1).join("/") || "of all your music")}</p>`}</div>`);
  markPlaying();
}
/* songs in your music folder play in the dock, straight from the disk */
const localSrc = (s) => "/api/jf/music/" + s.path.split("/").map(encodeURIComponent).join("/");
let localAlbum = [];
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-local-play]"), more = e.target.closest("[data-local-more]");
  if (b) dockPlay(localAlbum, +b.dataset.localPlay, false);
  else if (more) queueMenu(more, () => (more.dataset.localMore === "all" ? localAlbum : [localAlbum[+more.dataset.localMore]]));
  else if (e.target.closest("[data-local-shuffle]")) dockPlay(localAlbum, Math.floor(Math.random() * localAlbum.length), true);
});
function markPlaying() {
  const src = dock.queue[dock.at]?.src;
  document.querySelectorAll(".row[data-src]").forEach((r) => r.classList.toggle("now", !!src && r.dataset.src === src));
}
dockOn("play", markPlaying);

function movesList(items, total) {
  const more = total > items.length ? `<li>…and ${total - items.length} more</li>` : "";
  return `<ul class="moves">${items.map((m) => typeof m === "string"
    ? `<li>${esc(m)}</li>`
    : `<li><span>${esc(m.from)}</span><span class="to">to ${esc(m.to)}</span></li>`).join("")}${more}</ul>`;
}

/** every song into its artist's and album's folder: what would move is shown first */
function tidySheet() {
  sheet({ label: "Tidy the music folder", html: `<div class="sheet-in"><h2>Tidy the music folder</h2><p class="dim">Every song into its artist's and album's folder, so nothing comes twice. Nothing is overwritten or deleted.</p><div id="tidyResult" aria-live="polite"></div></div>` });
  organize(false);
}
let previewed = ""; // the plan the user saw; "Move" applies exactly that
async function organize(apply, button) {
  const out = $("#tidyResult");
  if (button) button.disabled = true;
  out.innerHTML = `<p class="at-work"><i class="spin-sm"></i>${apply ? "Moving songs…" : "Reading every song's tags…"}</p>`;
  try {
    const r = await api(`/music/api/organize?apply=${apply}&plan=${apply ? previewed : ""}`, { method: "POST" });
    previewed = r.plan;
    const n = r.counts;
    if (apply) {
      toast(`Moved ${plural(r.moved, "song")} into artist and album folders`);
      out.closest("dialog")?.close();
      return location.hash.startsWith("#/library") && route();
    }
    let html = n.moves
      ? `<p><strong>${plural(n.moves, "song")} will move</strong>, ${r.in_place} already in the right place.</p>
         <details><summary>See where they go</summary>${movesList(r.moves, n.moves)}</details>
         <div class="actions"><button class="primary" data-tidy="apply">Move ${plural(n.moves, "song")}</button></div>`
      : `<p><strong>Everything is already in the right place.</strong></p>`;
    if (n.conflicts) html += `<details><summary>${plural(n.conflicts, "song")} would land on a file that's already there (probably a duplicate), so ${n.conflicts === 1 ? "it stays" : "they stay"} put</summary>${movesList(r.conflicts, n.conflicts)}</details>`;
    if (n.untagged) html += `<details><summary>${plural(n.untagged, "file")} with missing or unusable tags ${n.untagged === 1 ? "stays" : "stay"} where ${n.untagged === 1 ? "it is" : "they are"}</summary>${movesList(r.untagged, n.untagged)}</details>`;
    out.innerHTML = html;
  } catch (e) {
    out.innerHTML = `<p class="err">${esc(e.message)}</p><div class="actions"><button class="ghost" data-tidy="check">Try again</button></div>`;
  } finally {
    if (button) button.disabled = false;
  }
}

function ago(ts) {
  if (!ts) return "not synced yet";
  const mins = Math.round((Date.now() / 1000 - ts) / 60);
  if (mins < 2) return "synced just now";
  if (mins < 90) return `synced ${mins} min ago`;
  const hours = Math.round(mins / 60);
  return hours < 36 ? `synced ${plural(hours, "hour")} ago` : `synced ${plural(Math.round(hours / 24), "day")} ago`;
}

async function showPlaylists(t) {
  const head = `<section class="home"><h1>Your playlists</h1>${musicChips()}`;
  if (!keepScroll) paint(t, `${head}<div class="picks"><span class="n"></span></div></section><div class="wrap">${songsWait(6)}</div>`);
  const { playlists, jellyfin, sync_hours } = await api("/music/api/playlists");
  const links = onTv() || noDownloads() ? "" : `<button class="ghost small" data-import-open>${ICON.link}${playlists.length ? "Import or export" : "Import"}</button>`; // a TV has no hand to paste with
  const row = (p) => {
    const status = jellyfin ? p.jellyfin : "", bad = status?.startsWith("Couldn't");
    return `<li class="card has-more"><a href="#/playlist/${esc(p.id)}">${img(p.image)}<span class="what"><span class="t">${esc(p.name || "Playlist")}</span>
      <span class="s${bad ? " bad" : ""}">${esc(bad ? status : [p.owner && `By ${p.owner}`, p.songs ? plural(p.songs, "song") : "", ago(p.synced)].filter(Boolean).join(" · "))}</span></span></a>
      ${noDownloads() ? "" : `<button class="card-more" data-card-more="${esc(JSON.stringify(["synced", { id: p.id, name: p.name || "This playlist" }]))}" aria-label="More for ${esc(p.name || "this playlist")}" aria-haspopup="dialog">${ICON.more}</button>`}</li>`;
  };
  paint(t, `${head}<div class="picks"><span class="n">${playlists.length ? plural(playlists.length, "playlist") : ""}</span>${links}</div></section>
    ${playlists.length ? `<div class="wrap"><ul class="lists lines">${playlists.map(row).join("")}</ul></div>`
      : stateBox({ icon: ICON.queue, title: "No playlists yet", text: `Open one from Spotify and press Download playlist. ${sync_hours > 0 ? `Every ${plural(sync_hours, "hour")} its new songs come by themselves.` : "Its new songs come when you sync it."}`, action: findButton("Find a playlist") })}`);
  showPlaylists.any = playlists.length > 0;
}
CARD_MORE.synced = ({ id, name }) => [
  [ICON.repeat, "Sync now", () => post(`/music/api/playlists/${id}/sync`).then(() => { toast("Syncing. Only new songs download.", true); poll(); }, (err) => toast(err.message))],
  [ICON.queue, "Open the playlist", () => go(`#/playlist/${id}`)],
  [ICON.x, "Stop syncing: its songs stay", () => del(`/music/api/playlists/${id}`).then(() => {
    keepScroll = true;
    route();
    toast(`${name} no longer syncs`);
  }, (err) => toast(err.message)), true],
];
/** Spotify links in, one to a line; and the playlists there are out again, as such a list */
function importSheet() {
  const d = sheet({ label: "Import links", html: `<form class="importing"><h2>Import links</h2><p class="dim">Spotify links, one to a line: playlists, albums, artists and songs. Playlists stay in sync.</p>
    <label class="field"><span class="vh">Spotify links</span><textarea id="importText" rows="4" spellcheck="false" placeholder="https://open.spotify.com/playlist/…"></textarea></label>
    <div class="actions"><button class="primary" type="submit" data-import>Download them</button><label class="ghost">Open a text file<input type="file" accept=".txt,text/plain" id="importFile" class="vh"></label></div>
    ${showPlaylists.any ? `<p class="dim line">Your playlists as such a list: ${APPED ? `<button type="button" class="ghost small" data-export>Copy it</button>` : `<a class="ghost small" href="/music/api/playlists/export" download>Download it</a>`}</p>` : ""}</form>` });
  $("#importFile", d).addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (file) $("#importText").value = await file.text();
  });
  $("[data-export]", d)?.addEventListener("click", async () => { // an app's window can't save a file: the list goes to the clipboard
    try {
      const r = await fetch("/music/api/playlists/export");
      if (!r.ok) throw new Error();
      await navigator.clipboard.writeText(await r.text());
      toast("Copied. Paste it where you keep it.");
    } catch { toast("Couldn't copy the list"); }
  });
  $("form", d).addEventListener("submit", (e) => {
    e.preventDefault();
    const text = $("#importText").value.trim(), b = $("[data-import]", d);
    if (!text) return $("#importText").focus();
    b.disabled = true;
    post("/music/api/import", { text }).then((r) => {
      d.close();
      toast(`Queued ${plural(r.queued, "download")}${r.ignored.length ? `. ${r.ignored.length === 1 ? "One line wasn't a Spotify link." : `${r.ignored.length} lines weren't Spotify links.`}` : ""}`, true);
      poll();
      route();
    }, (err) => { toast(err.message); b.disabled = false; });
  });
}

// Album, artist and playlist links open their page; a song link asks first.
function openLink(t, link) {
  if (link.type !== "track") {
    history.replaceState(history.state, "", `#/${link.type}/${link.id}`);
    return route();
  }
  paint(t, stateBox({ icon: ICON.note, title: "That's a link to a song", text: "Download it, and it plays from your library.", action: bigButton({ kind: "track", id: link.id }, "Download song") }));
}

/* ---------- downloads ---------- */

async function queueDownload(item, button) {
  if (button) button.disabled = true;
  try {
    await api("/music/api/downloads", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(item) });
    if (button?.classList.contains("primary")) $("span", button).textContent = "Added to downloads";
    toast(item.title ? `Added “${item.title}” to downloads` : "Added to downloads", true);
    poll();
  } catch (e) {
    if (button) button.disabled = false;
    toast(`Couldn't add it: ${e.message}`);
  }
}

document.addEventListener("click", (e) => {
  const dl = e.target.closest("[data-dl]");
  if (dl) queueDownload(JSON.parse(dl.dataset.dl), dl);
  if (e.target.closest("[data-import-open]")) importSheet();
  const again = e.target.closest("[data-retry]");
  if (again) {
    again.disabled = true;
    api(`/music/api/downloads/${again.dataset.retry}/retry`, { method: "POST" }).then(
      () => { toast("Queued again. Songs already saved are skipped."); poll(); },
      (err) => { again.disabled = false; toast(err.message); });
  }
  const tidy = e.target.closest("[data-tidy]");
  if (tidy) organize(tidy.dataset.tidy === "apply", tidy);
  const rm = e.target.closest("[data-remove]");
  if (rm) {
    rm.disabled = true;
    api(`/music/api/downloads/${rm.dataset.remove}`, { method: "DELETE" }).then(
      (r) => { if (r.stopping) toast("Stopping after the songs in progress"); poll(); },
      (err) => { rm.disabled = false; toast(err.message); });
  }
});

/* ---------- Parlor: the Music section's routes ---------- */

const musicChips = () => subnav();

// which songs you already have; the first scan of a big folder can take a while, so a page waits for it at most 1.5 s
/** on a TV a page that failed has the focus on Try again, not on the links over it */
function onFailed() {
  setTimeout(() => {
    const at = document.activeElement, b = $("[data-failed] button", stage);
    if (onTv() && b && (at === document.body || at?.closest("#pages"))) b.focus({ preventScroll: true });
  }, 0);
}
const failing = (fn) => (t, parts) => fn(t, parts).catch((err) => { if (t === ticket) onFailed(); throw err; });
let libraryOnce;
const libraryKnown = () => Promise.race([libraryOnce ||= loadLibrary().catch(() => { libraryOnce = null; }), sleep(1500)]);
page("music", failing((t, parts) => (parts[0] === "search" && parts[1] ? showSearch(t, parts.slice(1).join("/")) : showHome(t))), "music");
page("album", failing((t, parts) => showAlbum(t, parts.join("/"))), "music");
page("playlist", failing((t, parts) => showPlaylist(t, parts.join("/"))), "music");
page("artist", failing((t, parts) => showArtist(t, parts.join("/"))), "music");
page("library", failing((t, parts) => showLibrary(t, parts)), "music");
page("playlists", failing((t) => showPlaylists(t)), "music");

/* ---------- requests through Lidarr: it finds, downloads and keeps the best copy ---------- */

function lidarrCard(x) {
  const album = x.type === "album";
  const ask = x.have ? "Search again" : album ? "Request album" : "Request artist";
  return `<article class="tile ${album ? "album" : "artist"}">
    <div class="cover">${img(x.image)}</div>
    <span class="name">${esc(album ? x.title : x.name)}</span>
    <span class="sub">${esc(album ? [x.artist, x.year].filter(Boolean).join(", ") : x.have ? "In Lidarr" : "Artist")}</span>
    <button class="ghost lreq" data-lreq="${esc(JSON.stringify({ type: x.type, id: x.id }))}" aria-label="${esc(`${ask}: ${album ? x.title : x.name}`)}">${esc(ask)}</button>
  </article>`;
}
async function showLidarr(t, parts) {
  const q = parts.join("/");
  paint(t, `<section class="home">${aurora}<h1>Request music</h1>
      <p>Ask for one album, or an artist and everything they make. Lidarr fetches the best copy; if it can't, Parlor gets it from YouTube.</p>
      ${musicChips("lidarr")}
      <form id="lidarrForm" class="actions"><label class="field grow"><span class="vh">Artist or album</span><input id="lidarrQ" type="search" placeholder="Artist or album" value="${esc(q)}"></label><button class="primary">Search</button></form>
    </section><div class="wrap" id="lidarrOut">${q ? SPIN : ""}</div><div class="wrap" id="musicReqs"></div>`);
  $("#lidarrForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = $("#lidarrQ").value.trim();
    if (v) go(`#/lidarr/${encodeURIComponent(v)}`);
  });
  const out = (html) => { if (t === ticket) $("#lidarrOut").innerHTML = html; };
  const { apps } = await api("/api/arr/apps").catch(() => ({ apps: [] }));
  if (!apps.includes("lidarr")) {
    return out(`<div class="note"><strong>Lidarr isn't connected</strong>Music requests go to Lidarr. In the full stack Parlor sets it up for you; for a Lidarr elsewhere, set LIDARR_URL and LIDARR_API_KEY.</div>`);
  }
  if (!q) { $("#lidarrQ").focus(); return drawRequests(t); }
  let r;
  try { r = await api(`/api/arr/music/search?q=${encodeURIComponent(q)}`); } catch (err) {
    return out(`<div class="note"><strong>Lidarr didn't answer</strong>${esc(err.message)}</div>`);
  }
  const artists = r.items.filter((x) => x.type === "artist").map(lidarrCard).join("");
  const albums = r.items.filter((x) => x.type === "album").map(lidarrCard).join("");
  out((artists || albums) ? section("Artists", grid(artists, "strip")) + section("Albums", grid(albums))
    : `<div class="note"><strong>Nothing matches “${esc(q)}”</strong>Try just the artist, or the album's name.</div>`);
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-lreq]");
  if (!b) return;
  b.disabled = true;
  try {
    const r = await post("/api/arr/music/request", JSON.parse(b.dataset.lreq));
    b.textContent = "Requested";
    toast(`${r.already ? "Lidarr is searching again for" : "Lidarr is looking for"} ${r.title}. It shows in Downloads once it's found.`);
  } catch (err) { b.disabled = false; toast(err.message); }
});

/* ---------- your requests: followed through Lidarr, and fetched from YouTube when Lidarr can't ---------- */

const REQ_PILL = { searching: "pending", downloading: "processing", importing: "processing", fetching: "processing", expanding: "pending",
  needs_look: "requested", imported: "available", failed: "failed" };
const ACTIVE = new Set(["searching", "downloading", "importing", "fetching", "expanding"]);
function requestRow(x) {
  const acts = [
    x.state === "failed" ? `<button class="ghost small" data-mreq="retry" data-id="${x.id}">Retry</button>` : "",
    ["searching", "downloading"].includes(x.state) ? `<button class="ghost small" data-mreq="youtube" data-id="${x.id}" title="Don't wait for Lidarr">Get it from YouTube</button>` : "",
  ].join("");
  const picks = x.state === "needs_look" && x.candidates.length ? `<div class="mpicks">${x.candidates.map((c) => `<button class="mpick" data-mreq="choose" data-id="${x.id}" data-spotify="${esc(c.id)}">
      ${img(c.image)}<span><b>${esc(c.name)}</b><small>${esc([c.artist, c.year, c.tracks ? plural(c.tracks, "song") : ""].filter(Boolean).join(" · "))}</small></span></button>`).join("")}</div>` : "";
  return `<li class="mreq ${esc(x.state)}">${img(x.image)}
    <div><span class="t">${esc(x.title || "An album")}</span><span class="s">${esc(x.by || "")}${x.mine === false ? " · from Lidarr's wanted list" : ""}</span>
      <div class="s">${pill(REQ_PILL[x.state] || "pending", x.label)}${x.via === "youtube" ? `<span class="via">via YouTube</span>` : ""}</div>
      ${x.why ? `<p class="why">${esc(x.why)}</p>` : ""}${picks}</div>
    <div class="acts">${acts}</div></li>`;
}
/** the music requests into #musicReqs, and how many there are. On Request → Music the list is headed "Your requests" and an
    empty one says how to ask; on Your requests it is headed by `title` and an empty one shows nothing. */
let reqTitle; // the heading the list was last drawn under: a press on one of its buttons draws it again the same way
async function drawRequests(t, title) {
  reqTitle = title;
  const box = $("#musicReqs");
  const r = await api("/api/arr/music/requests").catch(() => null);
  if (!box || t !== ticket || !r) return 0;
  const open = r.items.filter((x) => x.state !== "imported"), done = r.items.filter((x) => x.state === "imported").slice(0, 12);
  box.innerHTML = r.items.length ? (open.length ? shelf(title || "Your requests", `<ul class="reqs mreqs">${open.map(requestRow).join("")}</ul>`) : "") +
      (done.length ? shelf(title ? `${title}: arrived lately` : "Arrived lately", `<ul class="reqs mreqs">${done.map(requestRow).join("")}</ul>`) : "")
    : title !== undefined ? (title ? "" : `<div class="empty-state"><strong>No music requested yet</strong>Ask for an album or an artist in <a href="#/lidarr">Music</a>.</div>`)
    : `<div class="empty-state"><strong>Nothing requested yet</strong>Search above. Lidarr looks first; if it finds nothing or stalls, Parlor gets it from YouTube instead, so a request never just sits there.</div>`;
  if (open.some((x) => ACTIVE.has(x.state))) setTimeout(() => t === ticket && $("#musicReqs") === box && drawRequests(t, title), 15000);
  return r.items.length;
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-mreq]");
  if (!b) return;
  b.disabled = true;
  const what = b.dataset.mreq;
  try {
    await post(`/api/arr/music/requests/${b.dataset.id}/${what}`, what === "choose" ? { spotify: b.dataset.spotify } : undefined);
    toast({ retry: "Trying again", youtube: "Getting it from YouTube", choose: "Getting that one from YouTube" }[what]);
    drawRequests(ticket, reqTitle);
  } catch (err) { b.disabled = false; toast(err.message); }
});
page("lidarr", showLidarr, "musicreq");  // a page of Request; its search box asks Lidarr
