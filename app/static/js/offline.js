/* Saved for offline: songs, albums, downloaded videos and Jellyfin films and episodes kept on this device, in the browser's private storage
   for this site (OPFS), so they play with no network, from the Offline page and in the dock (which plays a saved
   copy even online). offline-worker.js does the saving, in pieces it can carry on from; the list of what's saved
   is in this device's localStorage, per person. Playing needs no server and no sign-in token: a saved file plays
   from a blob: address. */

const offWorks = SECURE && !!navigator.storage?.getDirectory && typeof Worker === "function";
const offBlobs = new Map(), offSent = new Set();
let offWorker = null, offChunk = 8 << 20; // the piece size: the browser test makes it small, to break a download part way

/** everything saved on this device: { file: entry }; an entry is { file, who (server and person), key, kind: "song" | "video" | "image" | "sub",
    title, by, album, image (another entry's file), runtime, url, have, size, type, done, error, added }; a Jellyfin film or episode
    also has jf, film (what the player needs to draw its page with no server) and subs ([{ file (a "sub" entry), title, language, default }]) */
function offList() { try { return JSON.parse(localStorage.getItem("parlor:offline")) || {}; } catch { return {}; } }
function offKeep(all) { try { localStorage.setItem("parlor:offline", JSON.stringify(all)); } catch { /* storage full */ } }
const offWho = () => `${SERVER || location.origin} ${ME?.id}`; // whose: the same id on another Parlor is someone else
const offSmall = (e) => e.kind === "image" || e.kind === "sub"; // covers and subtitle files: kept beside what they belong to, never listed
const offMine = () => Object.values(offList()).filter((e) => e.who === offWho() && !offSmall(e));
const offKey = (x) => (x.jf ? `jf:${x.jf}` : x.yt ? `yt:${x.yt}` : x.src);
const offDir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("offline", { create: true });

/** a file's name: a hash of whose it is and what it is */
async function offName(key) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${offWho()}:${key}`)));
  return [...d.slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** save songs (dock items: Jellyfin's, or the music folder's) or videos ({ yt, src, ... }) on this device */
async function offSave(items, kind = "song") {
  if (!offWorks) return toast(SECURE ? "This browser can't save for offline" : "Saving for offline needs Parlor's https address: see Settings → This device");
  navigator.storage.persist?.().catch(() => {}); // ask the browser not to clear it when space runs low
  const all = offList(), fresh = [], notes = [];
  for (const x of items) {
    const file = await offName(offKey(x));
    if (all[file] && !all[file].error) continue; // saved, or on its way
    let url = x.src;
    const subs = []; // a film's text subtitles Jellyfin serves as files are saved beside it
    if (x.jf) {
      try {
        const p = await post(`/api/jf/playback/${x.jf}`, { start: 0 });
        if (p.method !== "direct") throw new Error("Jellyfin would have to convert it, so it can't be saved as it is");
        url = p.url;
        x.runtime ||= p.runtime;
        if (kind === "video") {
          for (const s of p.subtitles.filter((t) => t.url)) {
            const f = await offName(`sub:${x.jf}:${s.index}`);
            all[f] ||= { file: f, who: offWho(), kind: "sub", url: s.url, have: 0, size: 0, done: false };
            subs.push({ file: f, title: s.title, language: s.language, default: s.default });
          }
          const lost = p.subtitles.filter((t) => !t.url).map((t) => t.title || t.language).filter(Boolean);
          if (lost.length || p.subtitles.length > subs.length) notes.push(`Subtitles that are picture-based or inside the file aren't saved${lost.length ? ` (${lost.join(", ")})` : ""}`);
        }
      } catch (err) { notes.push(`“${x.title}”: ${err.message}`); continue; }
    }
    let image = null;
    if (x.image && !x.image.startsWith("blob:")) {
      image = await offName(`img:${x.image}`);
      all[image] ||= { file: image, who: offWho(), kind: "image", url: x.image, have: 0, size: 0, done: false };
    }
    all[file] = { file, who: offWho(), key: offKey(x), kind, title: x.title || "", by: x.by || "", album: x.album || "", image, runtime: x.runtime || 0,
      url, href: x.href || "", have: 0, size: 0, done: false, added: Date.now(), ...(x.jf ? { jf: x.jf } : {}), ...(x.film ? { film: x.film, subs } : {}) };
    fresh.push(all[file]);
  }
  offKeep(all);
  offRun();
  const said = fresh.length ? (fresh.length === 1 ? `Saving “${fresh[0].title}” on this device` : `Saving ${plural(fresh.length, kind)} on this device`) : notes.length ? "" : "Already saved on this device";
  toast([said, ...notes].filter(Boolean).join(". "), false);
  if (location.hash.startsWith("#/offline")) route();
}

/** start (or carry on with) whatever isn't saved yet: covers first, they're small */
function offRun() {
  if (!offWorks || !ME) return;
  const todo = Object.values(offList()).filter((e) => e.who === offWho() && !e.done && (!e.error || offSmall(e)) && !offSent.has(e.file))
    .sort((a, b) => offSmall(b) - offSmall(a));
  if (!todo.length) return;
  offWorker ||= Object.assign(new Worker("js/offline-worker.js"), { onmessage: offHeard });
  for (const e of todo) {
    offSent.add(e.file);
    offWorker.postMessage({ file: e.file, url: new URL(e.url, location.href).href, chunk: offChunk, size: e.size || 0 });
  }
}

function offHeard({ data: m }) {
  const all = offList(), e = all[m.file];
  offSent.delete(m.done || m.error || m.dropped ? m.file : null);
  if (!e || m.dropped || m.busy) return; // busy: another window is saving it, and keeps the list up to date
  if (m.error) e.error = m.error;
  else {
    e.have = m.have ?? m.size ?? e.have;
    e.size = m.size || e.size;
    e.type = m.type || e.type;
    if (m.done) Object.assign(e, { done: true, have: m.size, size: m.size, error: null });
  }
  offKeep(all);
  offMark(e);
  if (m.done && !offSmall(e) && !Object.values(all).some((x) => x.who === offWho() && !x.done && !x.error)) toast("Saved on this device");
}

/** this person's saved copy of a dock item, if it's all here: the dock plays it instead of asking the server */
function offFind(x) {
  if (!offWorks || !ME) return null;
  const key = offKey(x);
  return Object.values(offList()).find((e) => e.who === offWho() && e.key === key && e.done) || null;
}
async function offBlob(e) {
  if (offBlobs.has(e.file)) return offBlobs.get(e.file);
  try {
    const f = await (await (await offDir()).getFileHandle(e.file)).getFile();
    const url = URL.createObjectURL(new Blob([f], { type: e.type || "" }));
    offBlobs.set(e.file, url);
    return url;
  } catch { return null; } // the browser cleared it: it plays from the server instead
}

async function offRemove(files) {
  const all = offList(), dir = await offDir();
  for (const f of files) {
    offWorker?.postMessage({ drop: f }); // still saving: the worker stops and deletes it
    offSent.delete(f);
    delete all[f];
    URL.revokeObjectURL(offBlobs.get(f));
    offBlobs.delete(f);
    await dir.removeEntry(f).catch(() => {});
  }
  const used = new Set(Object.values(all).flatMap((e) => [e.image, ...(e.subs || []).map((s) => s.file)]));
  for (const e of Object.values(all)) {
    if (offSmall(e) && !used.has(e.file)) {
      delete all[e.file];
      URL.revokeObjectURL(offBlobs.get(e.file));
      offBlobs.delete(e.file);
      await dir.removeEntry(e.file).catch(() => {});
    }
  }
  offKeep(all);
}

/* ---------- the Offline page ---------- */

page("offline", showOffline, "settings");

/** where a saved thing is: its size, how much is here so far, or why it isn't */
const offPart = (e) => (e.done || e.error ? 0 : e.size ? Math.max(0.03, e.have / e.size) : 0.03);
const offLine = (e) => (e.error ? `Not saved: ${e.error}` : e.done ? bytes(e.size) : `Saving${e.size ? ` ${Math.round((100 * e.have) / e.size)}%` : "…"}`);
const offUnder = (e) => [e.by, offLine(e)].filter(Boolean).join(" · ");
/** a saved thing's row and its bar, while it is on its way */
function offMark(e) {
  const box = $(`[data-off="${e.file}"]`), line = box && $(".by", box), bar = box && $(".meter", box);
  if (!line) return;
  line.textContent = offUnder(e);
  line.classList.toggle("bad", !!e.error);
  if (bar) { bar.hidden = !offPart(e); $("i", bar).style.width = `${(100 * offPart(e)).toFixed(1)}%`; }
}

/** where a saved video plays: a Jellyfin film or episode in the Library's player, any other in a plain one */
const offWatch = (e) => (e.film ? `#/jf/play/${esc(e.jf)}` : `#/offline/v/${esc(e.file)}`);

async function showOffline(t, [sub, file] = []) {
  if (sub === "v" && file) return showOfflineVideo(t, file);
  const gone = document.body.classList.contains("offline");
  const head = (more = "") => `<section class="home"><h1>${gone ? "You're offline" : "Saved for offline"}</h1>${more}</section>`;
  if (!offWorks) {
    return paint(t, head() + stateBox({ icon: ICON.offline, title: SECURE ? "This browser can't save for offline" : "Saving needs a secure address",
      text: SECURE ? "Chrome, Edge, Firefox and Safari 16 and later can." : "Open Parlor at its https address, and films and music can be kept on this device.",
      action: SECURE ? "" : `<a class="primary small" href="#/settings">Open Settings</a>` }));
  }
  const kept = await navigator.storage.persisted?.().catch(() => false);
  const mine = offMine(), all = offList(), covers = {};
  for (const e of mine) if (e.image && all[e.image]?.done) covers[e.image] ||= await offBlob(all[e.image]);
  if (t !== ticket) return;
  if (!mine.length) {
    return paint(t, head() + (gone ? stateBox({ icon: ICON.offline, title: "Nothing is saved here", text: "Parlor can't be reached. It tries again by itself.", action: `<button class="primary small" onclick="pwaCheck()">Try again</button>` })
      : stateBox({ icon: ICON.offline, title: "Nothing saved yet", text: "Press Save on a film, an episode or an album, and it plays on this device with no network.", action: closedTo("library") ? "" : `<a class="primary small" href="#/jf">Open the library</a>` })));
  }
  const used = mine.reduce((n, e) => n + (e.have || 0), 0), albums = new Map(), videos = mine.filter((e) => e.kind === "video"), songs = mine.filter((e) => e.kind === "song");
  for (const e of songs) albums.set(`${e.album}\n${e.by}`, [...(albums.get(`${e.album}\n${e.by}`) || []), e]);
  const open = albums.size < 3; // few albums show their songs at once; many are a list to choose from
  const songRow = (e, n) => `<li class="row" data-off="${esc(e.file)}"><span class="num">${n + 1}</span>
    <span class="what"><button class="title linkish" data-off-play="${esc(e.file)}">${esc(e.title)}</button><span class="by${e.error ? " bad" : ""}">${esc(offUnder(e))}</span></span>
    <button class="icon-btn" data-off-more="${esc(e.file)}" aria-label="More for ${esc(e.title)}" aria-haspopup="dialog">${ICON.more}</button></li>`;
  const album = (list) => {
    const e = list[0], name = e.album || "Songs", cover = covers[e.image];
    return `<section class="offalbum"><div class="offhead"><span class="cover">${cover ? `<img src="${esc(cover)}" alt="">` : noArt(name)}</span>
        <button class="what" data-off-open aria-expanded="${open}"><span class="title">${esc(name)}</span><span class="by">${esc([e.by, plural(list.length, "song"), bytes(list.reduce((n, x) => n + (x.have || 0), 0))].filter(Boolean).join(" · "))}</span></button>
        <button class="ghost-round" data-off-album="${esc(e.file)}" aria-label="Play ${esc(name)}">${ICON.play}</button>
        <button class="icon-btn" data-off-more="${esc(list.map((x) => x.file).join(","))}" aria-label="More for ${esc(name)}" aria-haspopup="dialog">${ICON.more}</button></div>
      <ol class="rows offsongs"${open ? "" : " hidden"}>${list.map(songRow).join("")}</ol></section>`;
  };
  const video = (e) => `<li class="row" data-off="${esc(e.file)}"><a class="offvid" href="${offWatch(e)}"><span class="ethumb">${covers[e.image] ? `<img src="${esc(covers[e.image])}" alt="">` : noArt(e.title)}<span class="meter"${offPart(e) ? "" : " hidden"}><i style="width:${(100 * offPart(e)).toFixed(1)}%"></i></span></span>
      <span class="what"><span class="title">${esc(e.title)}</span><span class="by${e.error ? " bad" : ""}">${esc(offUnder(e))}</span></span></a>
    <button class="icon-btn" data-off-more="${esc(e.file)}" aria-label="More for ${esc(e.title)}" aria-haspopup="dialog">${ICON.more}</button></li>`;
  const what = [videos.length && plural(videos.length, "video"), songs.length && plural(songs.length, "song")].filter(Boolean).join(", ");
  paint(t, head(`${gone ? "<p>What's saved on this device still plays.</p>" : ""}<div class="picks"><span class="n">${esc(`${what} · ${bytes(used) || "0 MB"}`)}</span>
      <button class="ghost small" data-off-all>${ICON.trash}Remove all</button></div>`) + `<div class="wrap offline-page">
    ${videos.length ? `${shelf("Films, episodes and videos", `<ul class="rows offvids">${videos.map(video).join("")}</ul>`)}` : ""}
    ${albums.size ? shelf("Music", [...albums.values()].map(album).join("")) : ""}
    ${kept ? "" : `<p class="offnote">The browser may clear this when the device runs low on space.</p>`}
  </div>`);
}

async function showOfflineVideo(t, file) {
  const e = offList()[file];
  const src = e?.done && e.who === offWho() ? await offBlob(e) : null;
  if (t !== ticket) return;
  if (!src) return paint(t, `<section class="home"><h1>Saved for offline</h1></section>` + stateBox({ icon: ICON.offline, title: "Not on this device", text: "It was removed, or saved somewhere else.", action: `<a class="primary small" href="#/offline">What's saved here</a>` }));
  paint(t, `<div class="wrap offline-video"><video id="offVideo" controls autoplay playsinline src="${esc(src)}"></video>
    <h1>${esc(e.title)}</h1><p class="dim">${esc(offUnder(e))}</p></div>`);
}

/* songs from the Offline page play in the dock, the album's saved songs in order */
const offItem = (e) => ({ ...(e.jf ? { jf: e.jf } : { src: e.key }), title: e.title, by: e.by, album: e.album, runtime: e.runtime, href: "#/offline",
  image: offBlobs.get(e.image) || null });
/** what a saved thing (a video, a song, an album) offers: its files go together */
function offMore(files) {
  const all = offList(), list = files.map((f) => all[f]).filter(Boolean), failed = list.filter((e) => e.error);
  const again = () => { const now = offList(); for (const e of failed) if (now[e.file]) now[e.file].error = null; offKeep(now); offRun(); keepScroll = true; route(); };
  return [failed.length && [ICON.start, "Try saving again", again],
    [ICON.trash, "Remove from this device", () => offGone(files), true, bytes(list.reduce((n, e) => n + (e.have || 0), 0))]].filter(Boolean);
}

async function offGone(files) {
  await offRemove(files);
  toast(files.length === 1 ? "Removed from this device" : `Removed ${plural(files.length, "item")} from this device`);
  if (!location.hash.startsWith("#/offline")) return;
  keepScroll = true;
  route();
}
document.addEventListener("click", (ev) => {
  const on = (sel) => ev.target.closest(sel), play = on("[data-off-play]"), album = on("[data-off-album]"), more = on("[data-off-more]"), fold = on("[data-off-open]");
  if (play || album) {
    const one = offList()[play ? play.dataset.offPlay : album.dataset.offAlbum];
    if (!one) return;
    const list = offMine().filter((e) => e.kind === "song" && e.done && e.album === one.album && e.by === one.by);
    if (play && !one.done) return toast("Still saving: it plays once it's all here");
    if (!list.length) return toast("Nothing here is saved yet");
    dockPlay(list.map(offItem), play ? list.findIndex((e) => e.file === one.file) : 0, false);
  } else if (fold) {
    const list = fold.closest(".offalbum").querySelector(".offsongs");
    list.hidden = !list.hidden;
    fold.setAttribute("aria-expanded", String(!list.hidden));
  } else if (more) {
    const files = more.dataset.offMore.split(","), box = more.closest(".row, .offhead");
    sheet({ title: $(".title", box).textContent, image: $("img", more.closest(".offalbum, .row"))?.src, items: offMore(files) });
  } else if (on("[data-off-all]")) {
    const mine = offMine();
    sheet({ title: "Remove everything saved on this device?", items: [[ICON.trash, `Remove ${plural(mine.length, "item")}`, () => offGone(mine.map((e) => e.file)), true, bytes(mine.reduce((n, e) => n + (e.have || 0), 0))]] });
  }
});

/* a downloaded video's save button (Watch → Downloaded) */
document.addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-voffline]"), card = b?.closest("[data-video]");
  if (!card) return;
  ev.preventDefault();
  const v = JSON.parse(card.dataset.video);
  offSave([{ yt: v.id, src: `/api/yt/file/${v.id}`, title: v.title, by: v.channel, image: `/api/yt/file/${v.id}/thumb`, runtime: v.duration }], "video");
});
