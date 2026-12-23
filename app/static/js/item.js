/* A page about one thing in the library: a film, a show, a season, an episode, an album, an artist, a book. */

/* ---------- one item ---------- */

const jmeta = (x) => [esc(x.year || ""), x.runtime && VIDEO.has(x.type) ? esc(runtimeText(x.runtime)) : "", esc(x.certification || ""),
  Number.isFinite(x.rating) ? `<span class="star">★</span> ${esc(x.rating.toFixed(1))}` : "", esc((x.genres || []).slice(0, 3).join(", "))]
  .filter(Boolean).map((m) => `<span>${m}</span>`).join("");
const runtimeText = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : s >= 60 ? `${Math.round(s / 60)}m` : `${Math.round(s)}s`);
/** watched, and my list: two of a detail page's five (item pages, the film player) */
const toggles = (x, [yes, ask] = ["Watched", "Mark watched"], short = "Watched") => act(ICON.ok, short, { on: x.played, attrs: `data-jf-played="${esc(x.id)}" data-on="${x.played ? 1 : 0}" aria-pressed="${!!x.played}" title="${x.played ? yes : ask}"` })
  + myList(x);
const myList = (x) => act(ICON.heart, "My list", { on: x.favourite, fill: true, attrs: `data-jf-fav="${esc(x.id)}" data-on="${x.favourite ? 1 : 0}" aria-pressed="${!!x.favourite}" title="${x.favourite ? "Take it off my list" : "Put it on my list"}"` });
/** a film's or an episode's row: carry on or play, from the start, watched, my list, on TV, save */
const watchBar = (x, last = "") => {
  const on = x.position && !x.played, words = !on ? "Play" : x.runtime ? `Resume · ${left(x)}` : "Resume";
  return actBar(`<a class="primary" href="#/jf/play/${esc(x.id)}">${ICON.play}<span>${esc(words)}</span></a>`,
    [on && act(ICON.start, "Start over", { href: `#/jf/play/${esc(x.id)}/start` }), toggles(x), tvButton("data-cast-jf", x.id), !onTv() && saveButton(x), last]);
};
/** a page's head with what its thing belongs to over the name, leading there: a season's show, an album's artist. On a TV that is the last button of the row instead */
const heroUp = (up, href, head) => { // hero() writes its kind as words: the link takes that line's place in the page's own nodes, not in its HTML
  if (onTv() || !up) return hero(head);
  const t = document.createElement("template");
  t.innerHTML = hero(head);
  const a = Object.assign(document.createElement("a"), { className: "kind up", href, innerHTML: `${esc(up)}${ICON.chev}` });
  t.content.querySelector(".kind").replaceWith(a);
  return t.innerHTML;
};
const upButton = (text, href) => onTv() && act(ICON.shelf, text, { href });

const epShown = new Map(); // the episodes on the page, by id: what a row's ⋯ is about
function episodeRows(eps, current) {
  return `<ol class="eps">${eps.map((e) => {
    epShown.set(e.id, e);
    const done = e.runtime && e.position && !e.played ? Math.min(1, e.position / e.runtime) : 0;
    const hide = pref("spoilers") && !e.played && !e.position && e.id !== current; // the spoiler shield: a still and a summary tell what happens
    const still = e.still || e.image;
    return `<li class="card has-more${e.id === current ? " now" : ""}"><a href="#/jf/play/${esc(e.id)}"${e.id === current ? ' aria-current="true"' : ""}>
      <span class="ethumb">${still && !hide ? `<img src="${esc(still)}" alt="" loading="lazy">` : `<span class="noart" style="--h:${hueOf(e.series || e.name)}">${e.episode ?? ""}</span>`}<span class="jgo">${ICON.play}</span>
        ${e.played ? `<span class="seen" title="Watched">${ICON.ok}</span>` : ""}${done > 0.004 ? `<span class="meter"><i style="width:${(100 * done).toFixed(1)}%"></i></span>` : ""}</span>
      <span class="ewhat"><span class="t et">${esc(e.episode != null ? `${e.episode}. ` : "")}${esc(e.name)}</span>
        <span class="es">${esc([e.runtime ? runtimeText(e.runtime) : "", left(e)].filter(Boolean).join(" · "))}</span>
        ${e.overview && !hide ? `<span class="eo">${esc(e.overview)}</span>` : ""}</span></a>
      <button class="card-more" data-card-more="${esc(JSON.stringify(["episode", e.id]))}" aria-label="More for ${esc(e.name)}" aria-haspopup="dialog">${ICON.more}</button></li>`;
  }).join("")}</ol>`;
}
CARD_MORE.episode = (id) => {
  const e = epShown.get(id), saved = offMine().some((x) => x.jf === id && !x.error);
  return [
    e.position && !e.played && [ICON.start, "Play from the start", () => go(`#/jf/play/${id}/start`)],
    [ICON.ok, e.played ? "Mark as not watched" : "Mark watched", () => post("/api/jf/progress", { id, played: !e.played }).then(() => {
      if (!location.hash.startsWith("#/jf/play/")) { keepScroll = true; return route(); }
      e.played = !e.played; // beside a film that plays the page isn't drawn again: only this row
      const thumb = $(`.eps [href="#/jf/play/${id}"] .ethumb`), seen = $(".seen", thumb);
      if (seen) seen.remove(); else thumb.insertAdjacentHTML("beforeend", `<span class="seen" title="Watched">${ICON.ok}</span>`);
    }, (err) => toast(err.message))],
    [ICON.film, "About it", () => go(`#/jf/item/${id}`)],
    !onTv() && [ICON.dl, saved ? "Saved on this device" : "Save on this device", () => (saved ? go("#/offline") : offSave([filmToSave(e)], "video"))],
  ].filter(Boolean);
};

/** a song in a list: its number or its picture, its name over who it's by, one thing at the end, ⋯. The whole row is pressed. play, more: the buttons' data-… */
const songRow = ({ lead, name, by = "", alb = "", dur = "", attrs = "", play, more, label, now = false }) => `<li class="row song${now ? " now" : ""}" ${attrs}>${lead}
    <span class="what"><button class="title linkish" ${play}>${esc(name)}</button>${by ? `<span class="by">${by}</span>` : ""}</span>
    <span class="alb">${alb}</span><span class="dur">${dur}</span>
    <button class="icon-btn" ${more} aria-label="More for ${esc(label || name)}" aria-expanded="false">${ICON.more}</button></li>`;
const songNumber = (n) => `<span class="num"><span class="n">${esc(n)}</span><span class="eq" aria-hidden="true"><i></i><i></i><i></i></span></span>`;

const dockItem = (s, album) => ({ jf: s.id, title: s.name, by: (s.artists?.length ? s.artists : album?.artists || []).join(", "), album: s.album || album?.name,
  image: s.image || album?.image, href: `#/jf/item/${esc(s.album_id || album?.id || s.id)}`, runtime: s.runtime, keep: s.type === "AudioBook" });

/** Jellyfin's songs: an album's by their number, those of a search by their picture */
function trackRows(tracks, album, art = false) {
  const many = art || tracks.some((s) => s.artists?.join() !== album.artists?.join());
  return `<ol class="rows jtracks" data-album="${esc(album.id)}">${tracks.map((s, i) => songRow({
    lead: art ? img(smallArt(s.image), "thumb") : songNumber(s.episode ?? i + 1), name: s.name, by: many ? esc((s.artists || []).join(", ")) : "", alb: art ? esc(s.album || "") : "", dur: clock(s.runtime),
    attrs: `data-track="${i}" data-jf="${esc(s.id)}"`, play: `data-track-play="${i}"`, more: `data-track-more="${i}" aria-haspopup="menu"`, now: dock.queue[dock.at]?.jf === s.id })).join("")}</ol>`;
}

let jfShown = null; // the film or episode on the page: what Save on this device saves
/** once saved (or saving) it's a link to Saved for offline, where it's removed */
const saveButton = (x) => (offMine().some((e) => e.jf === x.id && !e.error)
  ? `<a class="act on" href="#/offline" title="Saved on this device">${ICON.dl}<span>${offFind({ jf: x.id }) ? "Saved" : "Saving"}</span></a>`
  : act(ICON.dl, "Save", { attrs: `data-jf-save="${esc(x.id)}" title="Save on this device"` }));

/** what the device keeps of a film or an episode it saves */
const filmToSave = (x) => ({ jf: x.id, title: x.type === "Episode" ? `${x.series || ""} · ${epCode(x)}` : x.name, by: x.type === "Episode" ? x.name : String(x.year || ""), image: x.image, runtime: x.runtime, href: `#/jf/item/${x.id}`,
  film: { id: x.id, type: x.type, name: x.name, series: x.series, series_id: x.series_id, season: x.season, episode: x.episode, year: x.year, runtime: x.runtime, overview: x.overview } });

const seasonsOf = new Map(); // a show's seasons, once known: the way from one to the next
const missed = (x, row) => !!x.failed?.includes(row); // what Jellyfin didn't give of this page

/** who is in it; a TV has their names in the head instead, faces lead nowhere with a remote */
const castRow = (x) => (x.people?.length ? `<div class="shelf-head cast"><h2>Cast and crew</h2></div>${peopleRow(x.people)}` : "");

async function showJfItem(t, [id, , ...order]) {
  const x = await api(`/api/jf/item/${encodeURIComponent(id)}`);
  if (t !== ticket) return;
  jfShown = x;
  const similar = x.similar?.length ? shelf("More like this", jstrip(x.similar)) : missed(x, "similar") ? shelfFailed("More like this") : "";
  if (x.type === "Movie" || x.type === "Video" || x.type === "MusicVideo") {
    return paint(t, hero({ kind: x.type === "Movie" ? "Film" : "Video", title: x.name, image: x.image, poster: true, backdrop: x.backdrop, meta: jmeta(x),
      blurb: x.overview, people: x.people, action: watchBar(x) }) + `<div class="wrap">${castRow(x)}${similar}</div>`);
  }
  if (x.type === "Series") {
    const n = x.next_up, first = x.seasons?.find((s) => s.season !== 0) || x.seasons?.[0];
    seasonsOf.set(x.id, x.seasons || []);
    const action = actBar(n ? `<a class="primary" href="#/jf/play/${esc(n.id)}">${ICON.play}<span>${n.position ? "Resume" : "Play"} ${esc(epCode(n))}</span></a>` // all of it seen: its episodes, to see again
      : first ? `<a class="primary" href="#/jf/item/${esc(first.id)}">${ICON.tv}<span>Episodes</span></a>` : "", [toggles(x)]);
    return paint(t, hero({ kind: "Show", title: x.name, image: x.image, poster: true, backdrop: x.backdrop, meta: jmeta(x), blurb: x.overview, people: x.people, action }) +
      `<div class="wrap">${n ? `<h2>Next up</h2>${episodeRows([n])}` : missed(x, "next_up") ? shelfFailed("Next up") : ""}${shelf("Seasons", jstrip(x.seasons))}${castRow(x)}${similar}</div>`);
  }
  if (x.type === "Season") {
    if (x.series_id && !seasonsOf.has(x.series_id)) await Promise.race([sleep(1500), api(`/api/jf/item/${x.series_id}`).then((s) => seasonsOf.set(x.series_id, s.seasons || []), () => {})]);
    if (t !== ticket) return;
    const next = x.episodes.find((e) => !e.played) || x.episodes[0], all = seasonsOf.get(x.series_id) || [], show = `#/jf/item/${esc(x.series_id)}`;
    return paint(t, heroUp(x.series || "The show", show, { kind: x.series || "Season", title: x.name, image: x.image, poster: true, backdrop: x.backdrop, meta: `<span>${plural(x.episodes.length, "episode")}</span>`, blurb: x.overview,
      action: actBar(next ? `<a class="primary" href="#/jf/play/${esc(next.id)}">${ICON.play}<span>${next.position ? "Resume" : "Play"} ${esc(epCode(next))}</span></a>` : "", [toggles(x), upButton("The show", show)]) }) +
      `<div class="wrap">${all.length > 1 ? `<nav class="chips seasonrow" aria-label="Seasons">${all.map((s) => `<a data-swap href="#/jf/item/${esc(s.id)}"${s.id === x.id ? ' aria-current="true"' : ""}>${esc(s.name)}</a>`).join("")}</nav>` : ""}
        ${x.episodes.length ? `<h2${all.length > 1 ? ' class="vh"' : ""}>Episodes</h2>${episodeRows(x.episodes)}` : stateBox({ icon: ICON.tv, title: "No episodes here yet" })}</div>`);
  }
  if (x.type === "Episode") {
    const season = x.season_id ? await api(`/api/jf/item/${x.season_id}`).catch(() => null) : null, show = `#/jf/item/${esc(x.series_id)}`;
    if (t !== ticket) return;
    const page = heroUp(x.series_id && `${x.series || "The show"} · ${epCode(x)}`, show, { kind: [x.series, epCode(x)].filter(Boolean).join(" · "), title: x.name, image: x.image, backdrop: x.backdrop, meta: jmeta(x), blurb: x.overview,
      action: watchBar(x, x.series_id && upButton("The show", show)) });
    return paint(t, page +
      `<div class="wrap">${season?.episodes?.length ? shelf(season.name, episodeRows(season.episodes, x.id), `#/jf/item/${esc(x.season_id)}`) : x.season_id && !season ? shelfFailed("The rest of the season") : ""}</div>`);
  }
  if (x.type === "MusicAlbum" || x.type === "Playlist") {
    const list = x.type === "Playlist"; // its songs come with it; an older Parlor leaves them to be asked for
    const tracks = x.tracks || (list ? (await api(`/api/jf/items?parent=${x.id}&types=Audio&limit=200`)).items : []);
    if (t !== ticket) return;
    const length = tracks.reduce((n, s) => n + (s.runtime || 0), 0), by = (x.artists || []).join(", ");
    const one = x.artists?.length === 1 && !/^(various artists|unknown artist)$/i.test(by) && !list;
    jfAlbum = { album: x, tracks };
    const page = heroUp(one && by, `#/jf/artist/${encodeURIComponent(by)}`, { kind: list ? "Playlist" : "Album", title: x.name, image: x.image,
      meta: [by && (!one || onTv()) ? `<span>${esc(by)}</span>` : "", one && !onTv() ? "<span>Album</span>" : "", x.year ? `<span>${x.year}</span>` : "", `<span>${plural(tracks.length, "song")}${length ? `, ${Math.max(1, Math.round(length / 60))} min` : ""}</span>`].join(""),
      action: tracks.length ? actBar(`<button class="primary" data-album-play>${ICON.play}<span>Play</span></button>`, [act(ICON.shuffle, "Shuffle", { attrs: "data-album-shuffle" }),
        list ? myList(x) : toggles(x, ["Played", "Mark played"], "Played"), act(ICON.more, "More", { attrs: 'data-album-more title="Play next, add to the queue, save" aria-haspopup="menu" aria-expanded="false"' })]) : "" });
    return paint(t, page +
      `<div class="wrap">${tracks.length ? trackRows(tracks, x, list) : missed(x, "tracks") ? shelfFailed("Songs") : stateBox({ icon: ICON.disc, title: `No songs in this ${list ? "playlist" : "album"}` })}</div>`);
  }
  if (x.type === "MusicArtist") {
    return paint(t, hero({ kind: "Artist", title: x.name, image: x.image, round: true, meta: `<span>${plural((x.albums || []).length, "album")}</span>`, blurb: x.overview, action: "" }) +
      `<div class="wrap">${x.albums?.length ? `<h2>Albums</h2><div class="jgrid squares">${x.albums.map((a) => jcard(a, { sub: String(a.year || "") })).join("")}</div>` : stateBox({ icon: ICON.disc, title: "No albums here" })}</div>`);
  }
  if (x.type === "Audio") { // a song's page is its album's: in its place, so Back doesn't lead here again
    history.replaceState(history.state, "", x.album_id ? `#/jf/item/${x.album_id}` : "#/jf/music");
    return route();
  }
  if (x.type === "Book") {
    const at = pref(`book:${x.id}:pct`);
    return paint(t, hero({ kind: "Book", title: x.name, image: x.image, poster: true, meta: jmeta(x), blurb: x.overview,
      action: actBar(`<a class="primary" href="#/jf/read/${esc(x.id)}">${ICON.book}${at ? `Carry on · ${at}%` : "Read"}</a>`, [toggles(x, ["Read", "Mark read"], "Finished")]) }));
  }
  if (x.type === "AudioBook") {
    jfAlbum = { album: x, tracks: [x] };
    return paint(t, hero({ kind: "Audiobook", title: x.name, image: x.image, meta: jmeta(x) + (x.runtime ? `<span>${runtimeText(x.runtime)}</span>` : ""), blurb: x.overview,
      action: actBar(`<button class="primary" data-album-play>${ICON.play}${x.position && !x.played ? `Carry on · ${left(x)}` : "Listen"}</button>`, [toggles(x, ["Finished", "Mark finished"], "Finished")]) }));
  }
  // a collection, folder or anything else with children: show what's inside
  return showJfBrowse(t, { title: x.name, blurb: x.overview || "", query: `parent=${encodeURIComponent(x.id)}`, base: `#/jf/item/${x.id}/x` }, order);
}
let jfAlbum = null;

document.addEventListener("click", async (e) => {
  const played = e.target.closest("[data-jf-played]"), fav = e.target.closest("[data-jf-fav]");
  const b = played || fav;
  if (b) {
    b.disabled = true;
    const body = played ? { id: b.dataset.jfPlayed, played: b.dataset.on !== "1" } : { id: b.dataset.jfFav, favourite: b.dataset.on !== "1" };
    post("/api/jf/progress", body).then(() => {
      if (!location.hash.startsWith("#/jf/play/")) { keepScroll = true; return route(); }
      const on = b.dataset.on !== "1";
      b.dataset.on = on ? "1" : "0";
      b.classList.toggle("on", on);
      b.disabled = false;
      b.classList.toggle("fill", on && !!fav);
      b.setAttribute("aria-pressed", String(on));
      if (played) {
        if (jfp?.id === body.id) jfp.marked = on; // watched: no more position saves for it
      }
    }, (err) => { b.disabled = false; toast(err.message); });
    return;
  }
  const save = e.target.closest("[data-jf-save]");
  if (save && jfShown?.id === save.dataset.jfSave) {
    const x = jfShown, span = $("span", save), was = span.textContent;
    span.textContent = "Saving…";
    await offSave([filmToSave(x)], "video");
    if (save.isConnected) { if (offMine().some((e) => e.jf === x.id && !e.error)) save.outerHTML = saveButton(x); else span.textContent = was; } // refused: the button stays
    return;
  }
  if (!jfAlbum) return;
  const one = e.target.closest("[data-track-play]"), more = e.target.closest("[data-track-more], [data-album-more]");
  const queue = () => jfAlbum.tracks.map((s) => dockItem(s, jfAlbum.album));
  if (one) dockPlay(queue(), +one.dataset.trackPlay);
  else if (more) queueMenu(more, () => (more.dataset.trackMore ? [queue()[+more.dataset.trackMore]] : queue()));
  else if (e.target.closest("[data-album-play]")) dockPlay(queue(), 0, false);
  else if (e.target.closest("[data-album-shuffle]")) dockPlay(queue(), Math.floor(Math.random() * jfAlbum.tracks.length), true);
});
// the album you're looking at marks the song that's playing
dockOn("play", () => {
  const id = dock.queue[dock.at]?.jf;
  document.querySelectorAll(".jtracks .row[data-jf]").forEach((r) => r.classList.toggle("now", r.dataset.jf === id)); // the music folder's rows are music.js's
});
