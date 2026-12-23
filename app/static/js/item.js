/* A page about one thing in the library: a film, a show, a season, an episode, an album, an artist, a book. */

/* ---------- one item ---------- */

const jmeta = (x) => [esc(x.year || ""), x.runtime && VIDEO.has(x.type) ? esc(runtimeText(x.runtime)) : "", esc(x.certification || ""),
  Number.isFinite(x.rating) ? `<span class="star">★</span> ${esc(x.rating.toFixed(1))}` : "", esc((x.genres || []).slice(0, 3).join(", "))]
  .filter(Boolean).map((m) => `<span>${m}</span>`).join("");
const runtimeText = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : s >= 60 ? `${Math.round(s / 60)}m` : `${Math.round(s)}s`);
/** watched, and my list: two of a detail page's five (item pages, the film player) */
const toggles = (x, [yes, ask] = ["Watched", "Mark watched"], short = "Watched") => act(ICON.ok, short, { on: x.played, attrs: `data-jf-played="${esc(x.id)}" data-on="${x.played ? 1 : 0}" aria-pressed="${!!x.played}" title="${x.played ? yes : ask}"` })
  + act(ICON.heart, "My list", { on: x.favourite, fill: true, attrs: `data-jf-fav="${esc(x.id)}" data-on="${x.favourite ? 1 : 0}" aria-pressed="${!!x.favourite}" title="${x.favourite ? "Take it off my list" : "Put it on my list"}"` });
/** a film's or an episode's row: carry on or play, from the start, watched, my list, on TV, save */
const watchBar = (x) => {
  const on = x.position && !x.played, words = !on ? "Play" : x.runtime ? `Resume · ${left(x)}` : "Resume";
  return actBar(`<a class="primary" href="#/jf/play/${esc(x.id)}">${ICON.play}<span>${esc(words)}</span></a>`,
    [on && act(ICON.start, "Start over", { href: `#/jf/play/${esc(x.id)}/start` }), toggles(x), tvButton("data-cast-jf", x.id), saveButton(x)]);
};
function episodeRows(eps, current) {
  return `<ol class="eps">${eps.map((e) => {
    const done = e.runtime && e.position && !e.played ? Math.min(1, e.position / e.runtime) : 0;
    const hide = pref("spoilers") && !e.played && !e.position && e.id !== current; // the spoiler shield: a still and a summary tell what happens
    return `<li${e.id === current ? ' class="now"' : ""}><a href="#/jf/play/${esc(e.id)}">
      <span class="ethumb">${e.image && !hide ? `<img src="${esc(e.image)}" alt="" loading="lazy">` : `<span class="noart" style="--h:${hueOf(e.series || e.name)}">${e.episode ?? ""}</span>`}<span class="jgo">${ICON.play}</span>
        ${done > 0.004 ? `<span class="meter"><i style="width:${(100 * done).toFixed(1)}%"></i></span>` : ""}</span>
      <span class="ewhat"><span class="et">${esc(e.episode != null ? `${e.episode}. ` : "")}${esc(e.name)}${e.played ? ` <span class="tick" title="Watched">${ICON.ok}</span>` : ""}</span>
        <span class="es">${esc([e.runtime ? runtimeText(e.runtime) : "", left(e)].filter(Boolean).join(" · "))}</span>
        ${e.overview && !hide ? `<span class="eo">${esc(e.overview)}</span>` : ""}</span></a></li>`;
  }).join("")}</ol>`;
}

const dockItem = (s, album) => ({ jf: s.id, title: s.name, by: (s.artists?.length ? s.artists : album?.artists || []).join(", "), album: s.album || album?.name,
  image: s.image || album?.image, href: `#/jf/item/${esc(s.album_id || album?.id || s.id)}`, runtime: s.runtime, keep: s.type === "AudioBook" });

function trackRows(tracks, album) {
  const many = tracks.some((s) => s.artists?.join() !== album.artists?.join());
  return `<ol class="rows jtracks" data-album="${esc(album.id)}">${tracks.map((s, i) => `<li class="row${dock.queue[dock.at]?.jf === s.id ? " now" : ""}" data-track="${i}" data-jf="${esc(s.id)}">
    <span class="num"><span class="n">${esc(s.episode ?? i + 1)}</span><span class="eq" aria-hidden="true"><i></i><i></i><i></i></span></span>
    <span class="what"><button class="title linkish" data-track-play="${i}">${esc(s.name)}</button>${many ? `<span class="by">${esc((s.artists || []).join(", "))}</span>` : ""}</span>
    <span class="alb"></span><span class="dur">${clock(s.runtime)}</span>
    <button class="icon-btn play" data-track-play="${i}" aria-label="Play ${esc(s.name)}">${ICON.play}</button>
    <button class="icon-btn" data-track-more="${i}" aria-label="More for ${esc(s.name)}" aria-haspopup="menu" aria-expanded="false">${ICON.more}</button></li>`).join("")}</ol>`;
}

let jfShown = null; // the film or episode on the page: what Save on this device saves
/** once saved (or saving) it's a link to Saved for offline, where it's removed */
const saveButton = (x) => (offMine().some((e) => e.jf === x.id && !e.error)
  ? act(ICON.dl, offFind({ jf: x.id }) ? "Saved" : "Saving", { href: "#/offline", attrs: 'title="Saved on this device"' }).replace('class="act"', 'class="act on"')
  : act(ICON.dl, "Save", { attrs: `data-jf-save="${esc(x.id)}" title="Save on this device"` }));

async function showJfItem(t, [id, , ...order]) {
  const x = await api(`/api/jf/item/${encodeURIComponent(id)}`);
  if (t !== ticket) return;
  jfShown = x;
  const similar = x.similar?.length ? shelf("More like this", jstrip(x.similar)) : "";
  if (x.type === "Movie" || x.type === "Video" || x.type === "MusicVideo") {
    return paint(t, hero({ kind: x.type === "Movie" ? "Film" : "Video", title: x.name, image: x.image, poster: true, backdrop: x.backdrop, meta: jmeta(x),
      blurb: x.overview, people: x.people, action: watchBar(x) }) + `<div class="wrap">${shelf("Cast and crew", peopleRow(x.people)).replace("shelf-head", "shelf-head cast")}${similar}</div>`);
  }
  if (x.type === "Series") {
    const n = x.next_up;
    const action = actBar(n ? `<a class="primary" href="#/jf/play/${esc(n.id)}">${ICON.play}${n.position ? "Resume" : "Play"} ${esc(epCode(n))}</a>` : "", [toggles(x)]);
    return paint(t, hero({ kind: "Show", title: x.name, image: x.image, poster: true, backdrop: x.backdrop, meta: jmeta(x), blurb: x.overview, people: x.people, action }) +
      `<div class="wrap">${n ? `<h2>Next up</h2>${episodeRows([n])}` : ""}${shelf("Seasons", jstrip(x.seasons))}${shelf("Cast and crew", peopleRow(x.people)).replace("shelf-head", "shelf-head cast")}${similar}</div>`);
  }
  if (x.type === "Season") {
    const next = x.episodes.find((e) => !e.played) || x.episodes[0];
    return paint(t, hero({ kind: "Season", title: x.name, image: x.image, poster: true, backdrop: x.backdrop,
      meta: `<span><a href="#/jf/item/${esc(x.series_id)}">${esc(x.series || "The show")}</a></span><span>${plural(x.episodes.length, "episode")}</span>`, blurb: x.overview,
      action: actBar(next ? `<a class="primary" href="#/jf/play/${esc(next.id)}">${ICON.play}${next.position ? "Resume" : "Play"} ${esc(epCode(next))}</a>` : "", [toggles(x)]) }) +
      `<div class="wrap"><h2>Episodes</h2>${episodeRows(x.episodes)}</div>`);
  }
  if (x.type === "Episode") {
    const season = x.season_id ? await api(`/api/jf/item/${x.season_id}`).catch(() => null) : null;
    if (t !== ticket) return;
    return paint(t, hero({ kind: x.series ? `${x.series} · ${epCode(x)}` : epCode(x), title: x.name, image: x.image, backdrop: x.backdrop, meta: jmeta(x) + (x.series_id ? `<span><a href="#/jf/item/${esc(x.series_id)}">The show</a></span>` : ""), blurb: x.overview,
      action: watchBar(x) }) +
      `<div class="wrap">${season?.episodes?.length ? `<h2>${esc(season.name)}</h2>${episodeRows(season.episodes, x.id)}` : ""}</div>`);
  }
  if (x.type === "MusicAlbum" || x.type === "Playlist") {
    const tracks = x.tracks || [];
    const length = tracks.reduce((n, s) => n + (s.runtime || 0), 0);
    jfAlbum = { album: x, tracks };
    return paint(t, hero({ kind: "Album", title: x.name, image: x.image,
      meta: [`<span>${esc((x.artists || []).join(", "))}</span>`, x.year ? `<span>${x.year}</span>` : "", `<span>${plural(tracks.length, "song")}, ${Math.round(length / 60)} min</span>`].join(""),
      action: tracks.length ? actBar(`<button class="primary" data-album-play>${ICON.play}Play</button>`, [act(ICON.shuffle, "Shuffle", { attrs: "data-album-shuffle" }), toggles(x, ["Played", "Mark played"], "Played"),
        act(ICON.more, "More", { attrs: 'data-album-more title="Play next, add to the queue, save" aria-haspopup="menu" aria-expanded="false"' })]) : "" }) +
      `<div class="wrap">${tracks.length ? trackRows(tracks, x) : stateBox({ icon: ICON.disc, title: "No songs in this album" })}</div>`);
  }
  if (x.type === "MusicArtist") {
    return paint(t, hero({ kind: "Artist", title: x.name, image: x.image, round: true, meta: `<span>${plural((x.albums || []).length, "album")}</span>`, blurb: x.overview, action: "" }) +
      `<div class="wrap">${x.albums?.length ? `<h2>Albums</h2><div class="jgrid squares">${jgrid(x.albums)}</div>` : ""}</div>`);
  }
  if (x.type === "Audio") return go(x.album_id ? `#/jf/item/${x.album_id}` : "#/jf/music");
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
    const x = jfShown, ep = x.type === "Episode", span = $("span", save), was = span.textContent;
    span.textContent = "Saving…";
    await offSave([{ jf: x.id, title: ep ? `${x.series || ""} · ${epCode(x)}` : x.name, by: ep ? x.name : String(x.year || ""), image: x.image, runtime: x.runtime, href: `#/jf/item/${x.id}`,
      film: { id: x.id, type: x.type, name: x.name, series: x.series, series_id: x.series_id, season: x.season, episode: x.episode, year: x.year, runtime: x.runtime, overview: x.overview } }], "video");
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
