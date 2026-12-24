/* What every player shares, and the song's own. The controls over a film's picture and its options (filmControls, filmOptions), the row of
   tiles under it, the lock screen, turning the phone, and the small film that goes on while you look around (#mini). And
   the dock: music and audiobooks keep playing while you move around Parlor. A queue you add to, reorder,
   shuffle and repeat; the next song loaded in a second player before this one ends, so it starts without a
   gap; the queue kept across reloads; and the system's media controls (lock screen, headset, keyboard).
   Jellyfin items stream through /api/jf; an audiobook (and any track you stop part way) keeps its place in
   Jellyfin, so another device picks it up there. */

/* ---------- small helpers of every player ---------- */

const byId = (id) => document.getElementById(id);
const phoneWide = () => innerWidth < 900;
const isTv = () => document.body.classList.contains("tv");
const FICON = {
  back: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M5.2 8.2A8 8 0 1 1 4 12.4M5.4 3.8v4.6H10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><text x="12.2" y="15.4" text-anchor="middle" font-size="8" font-weight="800" fill="currentColor">10</text></svg>',
  on: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M18.8 8.2A8 8 0 1 0 20 12.4M18.6 3.8v4.6H14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><text x="11.8" y="15.4" text-anchor="middle" font-size="8" font-weight="800" fill="currentColor">10</text></svg>',
  tune: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h9M17 17h3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><g fill="none" stroke="currentColor" stroke-width="2"><circle cx="15" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="15" cy="17" r="2"/></g></svg>',
  sound: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  mute: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="m16 9.5 5 5M21 9.5l-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  down: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="m5.5 9 6.5 6.5L18.5 9" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  left: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  none: '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"></svg>',
};

/** the last word as a page is left: it goes out even as the phone closes the page (the app sends it itself, so it always does) */
const lastWord = (path, body) => (NATIVE ? post(path, body) : api(path, { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

/** A line to go along, for a finger, a pointer and the arrow keys: it goes there when let go of. o: { len() in seconds, now(), to(seconds),
    show(seconds or null) while it is held or pointed at }. Returns draw(), and held() */
function seekLine(el, { len, now, to, show = () => {} }) {
  let held = false;
  el.classList.add("sline");
  if (!el.querySelector(".sl-done")) el.insertAdjacentHTML("beforeend", '<i class="sl-buf"></i><i class="sl-done"></i><b class="sl-knob"></b>');
  el.setAttribute("role", "slider");
  el.setAttribute("aria-valuemin", "0");
  el.tabIndex = 0;
  const at = (e) => { const r = el.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * len(); };
  const put = (s) => el.style.setProperty("--p", len() ? Math.min(1, Math.max(0, s / len())).toFixed(5) : 0);
  const draw = () => {
    if (!held) put(now());
    el.setAttribute("aria-valuemax", String(Math.round(len()) || 0));
    el.setAttribute("aria-valuenow", String(Math.round(now())));
    el.setAttribute("aria-valuetext", `${clock(now())} of ${clock(len())}`);
  };
  const end = (e) => {
    if (!held) return;
    held = false;
    el.classList.remove("held");
    e.stopPropagation(); // two quick ones on the line are no double tap on the picture
    if (e.type === "pointerup") to(at(e));
    show(null);
    draw();
  };
  el.addEventListener("pointerdown", (e) => {
    if (!len() || e.button > 0) return;
    e.preventDefault(); // no selecting, and the keys stay the player's
    held = true;
    el.setPointerCapture?.(e.pointerId);
    el.classList.add("held");
    put(at(e));
    show(at(e));
  });
  el.addEventListener("pointermove", (e) => { if (held) put(at(e)); if (len() && (held || e.pointerType === "mouse")) show(at(e)); });
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
  el.addEventListener("pointerleave", () => { if (!held) show(null); });
  el.addEventListener("keydown", (e) => {
    const by = { ArrowLeft: -10, ArrowRight: 10, ArrowDown: -10, ArrowUp: 10 }[e.key];
    if (!by || !len()) return;
    e.preventDefault();
    e.stopPropagation();
    to(Math.max(0, Math.min(len(), now() + by)));
    draw();
  });
  return { draw, held: () => held };
}

/** a finger takes `el` away: down (or, with side, to either side as well); up: what a flick upwards does. It comes back when let go of too soon */
function dragAway(el, close, { side = false, down = true, up = null, still = () => false } = {}) {
  let from = null, way = "", dx = 0, dy = 0;
  el.addEventListener("touchstart", (e) => {
    from = e.touches.length > 1 || still(e) ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY, t: e.timeStamp };
    way = ""; dx = dy = 0;
  }, { passive: true });
  el.addEventListener("touchmove", (e) => {
    if (!from) return;
    dx = e.touches[0].clientX - from.x; dy = e.touches[0].clientY - from.y;
    if (!way && Math.hypot(dx, dy) > 8) way = Math.abs(dy) > Math.abs(dx) ? "y" : side ? "x" : "no";
    if (way === "y" && down && dy > 0) el.style.transform = `translateY(${dy}px)`;
    else if (way === "x") { el.style.transform = `translateX(${dx}px)`; el.style.opacity = String(Math.max(0.2, 1 - Math.abs(dx) / 320)); }
  }, { passive: true });
  const end = (e) => {
    if (!from) return;
    const quick = Math.hypot(dx, dy) / Math.max(1, e.timeStamp - from.t) > 0.6, d = way === "x" ? Math.abs(dx) : dy;
    from = null;
    const was = el.style.transform;
    el.style.transform = el.style.opacity = "";
    if (e.type === "touchcancel") return;
    if (((way === "y" && down) || way === "x") && (d > 110 || (d > 30 && quick))) return close();
    if (way === "y" && up && dy < -30) return up();
    if (was) el.animate?.([{ transform: was }, { transform: "none" }], { duration: 180, easing: "ease-out" });
  };
  el.addEventListener("touchend", end);
  el.addEventListener("touchcancel", end);
}

/* ---------- what is playing: the song's bar, and all of it (its queue) ---------- */

document.body.insertAdjacentHTML("beforeend", `<div class="dock" id="dock" hidden>
  <div class="dock-line" aria-hidden="true"><i id="dockLine"></i></div>
  <a class="dock-art" id="dockArt" tabindex="-1" aria-hidden="true"></a>
  <div class="dock-what"><span class="title"><span class="eq" aria-hidden="true"><i></i><i></i><i></i></span><a id="dockTitle"></a></span><span class="by" id="dockBy"></span></div>
  <div class="dock-ctl">
    <button class="icon-btn" id="dockPrev" aria-label="Previous">${ICON.prev}</button>
    <button class="icon-btn big" id="dockPlay" aria-label="Pause">${ICON.pause}</button>
    <button class="icon-btn" id="dockNext" aria-label="Next">${ICON.next}</button>
  </div>
  <div class="dock-seek"><span id="dockAt">0:00</span><div id="dockSeek" aria-label="Where in the song"></div><span id="dockLen">0:00</span></div>
  <div class="dock-end">
    <button class="icon-btn" id="dockList" aria-label="Queue" aria-expanded="false" aria-controls="queuePanel">${ICON.queue}</button>
    <button class="icon-btn" id="dockClose" title="Stop and close" aria-label="Stop and close">${ICON.x}</button>
  </div>
</div>
<dialog class="qpanel" id="queuePanel" hidden aria-label="What is playing" tabindex="-1">
  <header><button class="icon-btn" id="queueClose" data-close aria-label="Close the queue"><span class="q-down">${FICON.down}</span><span class="q-x">${ICON.x}</span></button><strong>Playing</strong>
    <button class="ghost small" id="queueStop">Stop</button></header>
  <section class="qnow"><span class="qart" id="queueArt"></span>
    <div class="qwhat"><a class="t" id="queueTitle"></a><span class="s" id="queueBy"></span></div>
    <div class="qseek"><div id="queueSeek" aria-label="Where in the song"></div><span id="queueAt">0:00</span><span id="queueLen">0:00</span></div></section>
  <div class="qctl">
    <button class="icon-btn" id="queueShuffle" aria-pressed="false" aria-label="Shuffle" title="Shuffle">${ICON.shuffle}</button>
    <button class="icon-btn q-phone" id="queueBack10" aria-label="Back 10 seconds">${FICON.back}</button>
    <button class="icon-btn q-phone" id="queuePrev" aria-label="Previous">${ICON.prev}</button>
    <button class="icon-btn q-phone big" id="queuePlay" aria-label="Pause">${ICON.pause}</button>
    <button class="icon-btn q-phone" id="queueNext" aria-label="Next">${ICON.next}</button>
    <button class="icon-btn q-phone" id="queueOn30" aria-label="On 30 seconds">${FICON.on.replace(">10<", ">30<")}</button>
    <button class="icon-btn" id="queueRepeat" aria-pressed="false" aria-label="Repeat: off" title="Repeat">${ICON.repeat}</button></div>
  <div class="qhead"><h2>Queue</h2><span id="queueSum"></span></div>
  <button class="ghost small" id="queueClear">Clear</button>
  <ol class="qlist" id="queueList"></ol>
  <p class="vh" id="queueSaid" aria-live="polite"></p>
</dialog>`);

const REPEATS = ["off", "all", "one"];
// two players: `audio` plays, `spare` loads the next song; they swap when a song ends
// `playing` is the item whose stream is in `audio`: positions are only ever saved against it
const dock = { queue: [], at: -1, audio: new Audio(), spare: new Audio(), playing: null, next: null, order: null, repeat: "off",
  saved: 0, kept: 0, resume: 0, played: false, held: 0, token: 0 };
dock.audio.preload = dock.spare.preload = "auto";

/** listen to whichever player is playing (the spare's own events are ignored) */
function dockOn(type, fn) {
  for (const el of [dock.audio, dock.spare]) el.addEventListener(type, (e) => { if (e.target === dock.audio) fn(e); });
}

/** play a list of items from `at`; an item is { title, by, image, href, runtime, src } or { jf: Jellyfin id, keep: true for audiobooks } */
function dockPlay(queue, at = 0, shuffle = !!dock.order) {
  if (!queue.some(Boolean)) return;
  dockHalt();
  dock.queue = queue.filter(Boolean).map((x) => ({ ...x })); // copies: the same song can be queued twice, and each keeps its own place
  dock.order = null;
  dock.at = Math.max(0, Math.min(at, dock.queue.length - 1));
  if (shuffle) dockShuffle(true, false);
  dockGo(dock.at);
}

/** which song comes after this one: the next in the queue, the first again on repeat all, none at the end */
function dockAfter() {
  if (dock.at + 1 < dock.queue.length) return dock.at + 1;
  return dock.repeat === "all" && dock.queue.length ? 0 : -1;
}

async function dockGo(i, { start: from } = {}) {
  if (i < 0 || i >= dock.queue.length) return;
  dockSave();
  const token = ++dock.token, x = dock.queue[i];
  const ready = dock.next?.item === x && dock.next.src ? dock.next : null;
  dock.next = null;
  dock.playing = null; // until the new song's address is in: the old song's time isn't the new one's
  dock.audio.pause();
  dock.at = i;
  dock.saved = 0;
  dock.played = false;
  dock.resume = 0;
  drawDock(x);
  dockChanged(false);
  quiet(); // one thing plays at a time
  if (ready) { // loaded already in the spare player: swap, and it starts at once
    const old = dock.audio;
    [dock.audio, dock.spare] = [dock.spare, old];
    dockEmpty(old);
    dock.playing = x;
    dock.audio.play().catch(() => {});
    return dockStarted(x);
  }
  dockEmpty(dock.spare);
  let src = x.src, start = from || 0;
  const saved = offFind(x); // a copy on this device plays from there, network or not (offline.js)
  if (saved) {
    src = (await offBlob(saved)) || src;
    if (token !== dock.token) return;
  }
  if (!src && x.jf) {
    try {
      const p = await post(`/api/jf/playback/${x.jf}`, x.keep ? {} : { start: from || 0 }); // an audiobook resumes; a song starts at the top
      src = p.url;
      start = p.position || 0;
      x.runtime ||= p.runtime;
    } catch (err) {
      if (token === dock.token) { toast(err.message); if (dockAfter() > i) dockGo(i + 1); }
      return;
    }
  }
  if (token !== dock.token) return;
  dock.audio.src = src;
  dock.playing = x;
  if (start) dock.audio.addEventListener("loadedmetadata", () => { dock.audio.currentTime = start; }, { once: true });
  dock.audio.play().catch(() => {}); // a browser that blocks autoplay leaves it paused; the button starts it
  dockStarted(x);
}

/** the films and videos here pause: what starts last is what plays (a moving picture without sound may go on) */
const quiet = () => document.querySelectorAll("video").forEach((v) => { if (!v.muted || v.closest(".player")) v.pause(); });

function dockEmpty(el) {
  el.pause();
  if (el.hasAttribute("src")) { el.removeAttribute("src"); el.load(); } // lets go of the stream
}

function dockStarted(x) {
  dockKeep();
  dockKeys();
  session.meta(x);
}

/* the lock screen, notification and headset: the browser's Media Session, or in the Android app its native one
   (a media notification that also keeps the app playing in the background), which fetches artwork itself */
const appSession = () => (NATIVE ? window.Capacitor?.Plugins?.MediaSession : null);
const session = {
  meta(x) {
    const app = appSession(), art = x?.image && !x.image.startsWith("blob:") ? new URL(x.image, app ? SERVER + "/" : location.href).href : null;
    const info = x && { title: x.title || "", artist: x.by || "", album: x.album || "", artwork: art ? [{ src: art, sizes: "600x600" }] : [] };
    if (app) return Promise.resolve(app.setMetadata(info || { title: "" })).catch(() => {});
    if ("mediaSession" in navigator) navigator.mediaSession.metadata = info ? new MediaMetadata(info) : null;
  },
  action(name, fn) {
    const app = appSession();
    if (app) Promise.resolve(app.setActionHandler({ action: name }, fn)).catch(() => {}); // the plugin answers with an id, not a promise
    else if ("mediaSession" in navigator) { try { navigator.mediaSession.setActionHandler(name, fn); } catch { /* an action this browser lacks */ } }
  },
  state(playing) {
    const app = appSession(), state = playing == null ? "none" : playing ? "playing" : "paused";
    if (app) Promise.resolve(app.setPlaybackState({ playbackState: state })).catch(() => {});
    else if ("mediaSession" in navigator) navigator.mediaSession.playbackState = state;
  },
  position(duration, position, playbackRate) {
    const app = appSession();
    if (app) return Promise.resolve(app.setPositionState({ duration, position, playbackRate })).catch(() => {});
    try { navigator.mediaSession?.setPositionState?.({ duration, position, playbackRate }); } catch { /* not every browser has it */ }
  },
};

/** the next song loads into the spare player while this one finishes (audiobooks resume where they were, so they aren't) */
async function dockPreload() {
  const x = dock.queue[dockAfter()];
  if (!x || x === dock.queue[dock.at] || x.keep || dock.next?.item === x) return;
  const token = dock.token, next = (dock.next = { item: x }), saved = offFind(x);
  let src = (saved && (await offBlob(saved))) || x.src;
  if (!src && x.jf) {
    try {
      const p = await post(`/api/jf/playback/${x.jf}`, { start: 0 });
      src = p.url;
      x.runtime ||= p.runtime;
    } catch { return; } // it'll be asked for again when it starts
  }
  if (token !== dock.token || dock.next !== next) return;
  next.src = src;
  dock.spare.src = src;
  dock.spare.load();
}

function drawDock(x) {
  byId("dock").hidden = false;
  document.body.classList.add("docked");
  byId("dockArt").innerHTML = x.image ? `<img src="${esc(x.image)}" alt="">` : `<span class="blank"></span>`;
  byId("queueArt").innerHTML = x.image ? `<img src="${esc(x.image)}" alt="">` : `<span class="noart" style="--h:${hueOf(x.album || x.title || "")}">${esc(x.album || x.title || "")}</span>`;
  byId("dockArt").href = byId("dockTitle").href = byId("queueTitle").href = x.href || "#/jf";
  byId("dockTitle").textContent = byId("queueTitle").textContent = x.title || "";
  byId("dockBy").textContent = byId("queueBy").textContent = x.by || "";
  byId("queuePanel").classList.toggle("book", !!x.keep); // a book is moved through by seconds, not shuffled
  byId("dockSeek").tabIndex = isTv() ? -1 : 0; // a TV's arrows go past it, to the queue: its remote has keys to wind with
  drawAt();
}
/** where the song is: in the bar and in the full player */
let dockLines = [];
function drawAt() {
  const len = dockLength(), at = dockNow();
  byId("dockLine").style.transform = `scaleX(${len ? Math.min(1, at / len) : 0})`;
  for (const id of ["dockAt", "queueAt"]) byId(id).textContent = clock(at);
  for (const id of ["dockLen", "queueLen"]) byId(id).textContent = clock(len);
  dockLines.forEach((l) => l.draw());
}

/** where you are, saved to Jellyfin: audiobooks always, songs once they're played through */
function dockSave(ended = false, say = post) {
  const x = dock.playing, a = dock.audio;
  if (!x?.jf || !a.src) return;
  const at = a.currentTime || 0, len = a.duration || x.runtime || 0;
  if (!dock.played && (ended || (len && at / len > 0.95))) {
    dock.played = true;
    say("/api/jf/progress", { id: x.jf, played: true }).catch(() => {});
  } else if (x.keep && !dock.played && Math.abs(at - dock.saved) >= 5) {
    dock.saved = at;
    say("/api/jf/progress", { id: x.jf, position: Math.floor(at) }).catch(() => {});
  }
}

/** what's playing stops (its place saved); the queue stays */
function dockHalt() {
  dockSave();
  dock.token++;
  dock.playing = dock.next = null;
  dockEmpty(dock.audio);
  dockEmpty(dock.spare);
}

function dockStop() {
  dockHalt();
  dock.queue = [];
  dock.order = null;
  dock.at = -1;
  byId("dock").hidden = true;
  dock.held = 0;
  queueShow(false);
  document.body.classList.remove("docked", "dock-playing");
  session.state(null);
  session.meta(null);
  dockKeep();
}

/* ---------- the queue ---------- */

/** add songs after the one playing (`next`) or at the end; with nothing playing they start */
function dockAdd(items, next = false) {
  items = items.filter(Boolean).map((x) => ({ ...x }));
  if (!items.length) return;
  if (dock.at < 0) return dockPlay(items, 0, false);
  const now = dock.queue[dock.at];
  const put = (list, after) => list.splice(next ? after + 1 : list.length, 0, ...items);
  put(dock.queue, dock.at);
  if (dock.order) put(dock.order, dock.order.indexOf(now));
  dockChanged();
  toast(next ? (items.length === 1 ? `“${items[0].title}” plays next` : `${plural(items.length, "song")} play next`) : `Added ${plural(items.length, "song")} to the queue`);
}

/** move the song at `from` to `to`; the one playing carries on */
function dockMove(from, to) {
  const q = dock.queue;
  if (from === to || !(from >= 0 && to >= 0 && from < q.length && to < q.length)) return;
  const now = q[dock.at];
  q.splice(to, 0, ...q.splice(from, 1));
  dock.at = q.indexOf(now);
  dockChanged();
}

/** take a song out; taking the one playing moves on to the next (and closes the dock with nothing left) */
function dockRemove(i) {
  const x = dock.queue[i];
  if (!x) return;
  if (dock.queue.length === 1) return dockStop();
  const playing = i === dock.at, going = playing && !dock.audio.paused;
  if (playing) { dockHalt(); dock.at = -1; }
  dock.queue.splice(i, 1);
  dock.order?.splice(dock.order.indexOf(x), 1);
  if (!playing) {
    if (i < dock.at) dock.at--;
    return dockChanged();
  }
  const end = i >= dock.queue.length, at = end ? (dock.repeat === "all" ? 0 : dock.queue.length - 1) : i;
  if (going && !(end && dock.repeat !== "all")) return dockGo(at);
  dock.at = at; // paused, or the end of the queue: it waits for the play button
  drawDock(dock.queue[at]);
  dockChanged();
}

/** everything but the song playing goes */
function dockClear() {
  const now = dock.queue[dock.at];
  if (!now) return;
  dock.queue = [now];
  dock.order &&= [now];
  dock.at = 0;
  dockChanged();
}

function shuffled(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** shuffle: the song playing comes first and the rest follow in a random order; off puts them back as they were */
function dockShuffle(on = !dock.order, redraw = true) {
  const now = dock.queue[dock.at];
  if (on) {
    dock.order ||= dock.queue.slice();
    dock.queue = now ? [now, ...shuffled(dock.queue.filter((x) => x !== now))] : shuffled(dock.queue);
    dock.at = now ? 0 : -1;
  } else if (dock.order) {
    dock.queue = dock.order;
    dock.order = null;
    dock.at = dock.queue.indexOf(now);
  }
  if (redraw) dockChanged();
}

/** off → all → one */
function dockRepeat(mode = REPEATS[(REPEATS.indexOf(dock.repeat) + 1) % REPEATS.length]) {
  dock.repeat = mode;
  dockChanged();
}

/** after any change to the queue: a spare loaded for a song that's no longer next is dropped; redraw and keep */
function dockChanged(keep = true) {
  if (dock.next && dock.next.item !== dock.queue[dockAfter()]) { dock.next = null; dockEmpty(dock.spare); }
  byId("dockNext").disabled = byId("queueNext").disabled = dockAfter() < 0;
  const sh = byId("queueShuffle"), rp = byId("queueRepeat");
  sh.setAttribute("aria-pressed", String(!!dock.order));
  rp.setAttribute("aria-pressed", String(dock.repeat !== "off"));
  rp.setAttribute("aria-label", `Repeat: ${dock.repeat}`);
  rp.innerHTML = dock.repeat === "one" ? ICON.repeat1 : ICON.repeat;
  drawQueue();
  if (keep) dockKeep();
}

function drawQueue() {
  if (byId("queuePanel").hidden) return;
  // the list is drawn anew: keep keyboard focus on the same kind of control, in the same row (or the one that took its place)
  const had = document.activeElement?.closest?.("#queueList [data-q-grip], #queueList [data-q-play], #queueList [data-q-drop]");
  const kind = had && ["qGrip", "qPlay", "qDrop"].find((k) => k in had.dataset), row = had && +had.dataset[kind];
  const left = dock.queue.slice(dock.at + 1).reduce((n, x) => n + (x.runtime || 0), 0);
  const long = left < 3600 ? `${Math.max(1, Math.round(left / 60))}m` : `${Math.floor(left / 3600)}h ${Math.round((left % 3600) / 60)}m`;
  byId("queueSum").textContent = `${plural(dock.queue.length, dock.queue.every((x) => x.keep) ? "book" : "song")}${left ? ` · ${long} to go` : ""}`;
  byId("queueClear").hidden = dock.queue.length < 2;
  byId("queueList").innerHTML = dock.queue.map((x, i) => `<li class="qrow${i === dock.at ? " now" : i < dock.at ? " past" : ""}" data-q="${i}">
    <button class="qgrip" data-q-grip="${i}" aria-label="Move ${esc(x.title)}: drag, or up and down arrows">${ICON.grip}</button>
    ${x.image ? `<img src="${esc(x.image)}" alt="" loading="lazy">` : `<span class="blank" style="--h:${hueOf(x.album || x.title || "")}"></span>`}
    <button class="what linkish" data-q-play="${i}"><span class="title"><span class="eq" aria-hidden="true"><i></i><i></i><i></i></span>${esc(x.title)}</span><span class="by">${esc(x.by)}</span></button>
    <span class="dur">${x.runtime ? clock(x.runtime) : ""}</span>
    <button class="icon-btn" data-q-drop="${i}" aria-label="Remove ${esc(x.title)} from the queue">${ICON.x}</button></li>`).join("");
  if (had && dock.queue.length) {
    const attr = { qGrip: "data-q-grip", qPlay: "data-q-play", qDrop: "data-q-drop" }[kind];
    $(`[${attr}="${Math.min(row, dock.queue.length - 1)}"]`, byId("queueList"))?.focus();
  }
}

/** the queue: beside the page on a computer, all of what plays over the page on a phone and at the side of a TV (a dialog there: the page
    behind it is out of reach, and Back closes it) */
function queueShow(open = byId("queuePanel").hidden) {
  const p = byId("queuePanel");
  p.hidden = !open;
  byId("dockList").setAttribute("aria-expanded", String(open));
  if (!open) return p.open && p.close();
  drawQueue();
  drawAt();
  if ((phoneWide() || isTv()) && !p.open) p.showModal();
  p.scrollTop = 0;
  const now = $(".qrow.now", byId("queueList"));
  if (!phoneWide() || isTv()) now?.scrollIntoView({ block: "center" });
  (phoneWide() && !isTv() ? p : now?.querySelector("[data-q-play]"))?.focus({ preventScroll: true });
}

/* the queue kept on this device, per person: after a reload it's back, paused where you were */
const dockKey = () => (ME ? `parlor:queue:${ME.id}` : null);
function dockKeep() {
  const k = dockKey();
  if (!k) return;
  dock.kept = dock.audio.currentTime || 0;
  try {
    if (!dock.queue.length) return localStorage.removeItem(k);
    const queue = dock.queue.map((x) => (x.image?.startsWith("blob:") ? { ...x, image: null } : x)); // a blob: address dies with the page
    localStorage.setItem(k, JSON.stringify({ queue, at: dock.at, position: Math.floor(dock.audio.src ? dock.kept : dock.resume),
      order: dock.order?.map((x) => dock.queue.indexOf(x)), repeat: dock.repeat }));
  } catch { /* private mode or storage full: the queue just isn't kept */ }
}

function dockRestore() {
  if (dock.queue.length) return;
  let s;
  try { s = JSON.parse(localStorage.getItem(dockKey())); } catch { return; }
  const q = Array.isArray(s?.queue) ? s.queue.filter((x) => x && typeof x === "object" && (typeof x.src === "string" || typeof x.jf === "string")) : [];
  if (!q.length || q.length !== s.queue.length || !(s.at >= 0 && s.at < q.length)) return;
  const order = Array.isArray(s.order) && s.order.length === q.length && new Set(s.order).size === q.length && s.order.every((i) => q[i]) ? s.order.map((i) => q[i]) : null;
  Object.assign(dock, { queue: q, order, at: s.at, repeat: REPEATS.includes(s.repeat) ? s.repeat : "off", resume: Math.max(0, +s.position || 0) });
  drawDock(q[s.at]);
  dockPlays(false);
  dockChanged(false);
}

/** the marks of a song that plays, or doesn't */
function dockPlays(on) {
  document.body.classList.toggle("dock-playing", on);
  for (const id of ["dockPlay", "queuePlay"]) {
    byId(id).innerHTML = on ? ICON.pause : ICON.play;
    byId(id).setAttribute("aria-label", on ? "Pause" : "Play");
  }
}
const dockToggle = () => {
  dock.held = 0;
  if (!dock.audio.src) return dockGo(dock.at, { start: dock.resume }); // restored after a reload: start it where it was
  dock.audio.paused ? dock.audio.play().catch((err) => toast(err.message)) : dock.audio.pause();
};
const dockBack = () => (dock.audio.currentTime > 4 || dock.at <= 0 ? (dock.audio.currentTime = 0) : dockGo(dock.at - 1));
const dockSkip = () => { const n = dockAfter(); if (n >= 0) dockGo(n); };
const dockNow = () => (dock.audio.src ? dock.audio.currentTime || 0 : dock.resume);
const dockLength = () => (dock.audio.duration && isFinite(dock.audio.duration) ? dock.audio.duration : dock.queue[dock.at]?.runtime || 0);

dockOn("play", () => { dock.held = 0; quiet(); session.state(true); dockPlays(true); });
dockOn("pause", () => { session.state(false); dockPlays(false); dockSave(); dockKeep(); });
dockOn("ended", () => {
  dockSave(true);
  if (dock.repeat === "one") { dock.played = false; dock.audio.currentTime = 0; return dock.audio.play().catch(() => {}); }
  const n = dockAfter();
  n >= 0 ? dockGo(n) : document.body.classList.remove("dock-playing");
});
dockOn("error", () => {
  if (!dock.audio.src || dock.at < 0) return;
  toast("This one won't play here; skipping");
  if (dockAfter() > dock.at) dockGo(dock.at + 1); // forward only: with repeat all and nothing playable, it mustn't go round forever
});
dockOn("timeupdate", () => {
  const a = dock.audio, len = dockLength();
  drawAt();
  if (Math.abs(a.currentTime - dock.saved) >= 15) dockSave();
  if (Math.abs(a.currentTime - dock.kept) >= 10) dockKeep();
  if (len && len - a.currentTime < 30) dockPreload();
  if (len && a.currentTime <= len && Math.abs(a.currentTime - (dock.told || 0)) >= 1) { // once a second is plenty
    dock.told = a.currentTime;
    session.position(len, a.currentTime, a.playbackRate);
  }
});
const dockTo = (s) => { if (dock.audio.src) dock.audio.currentTime = s; else dock.resume = s; drawAt(); };
const dockBy = (d) => dockTo(Math.max(0, Math.min(dockLength() || Infinity, dockNow() + d)));
dockLines = ["dock", "queue"].map((k) => seekLine(byId(`${k}Seek`), { len: dockLength, now: dockNow, to: dockTo, show: (s) => { if (s != null) byId(`${k}At`).textContent = clock(s); else drawAt(); } }));
for (const k of ["dock", "queue"]) {
  byId(`${k}Play`).addEventListener("click", dockToggle);
  byId(`${k}Next`).addEventListener("click", dockSkip);
  byId(`${k}Prev`).addEventListener("click", dockBack);
}
byId("queueBack10").addEventListener("click", () => dockBy(-10));
byId("queueOn30").addEventListener("click", () => dockBy(30));
byId("dockClose").addEventListener("click", dockStop);
byId("queueStop").addEventListener("click", dockStop);
byId("dockList").addEventListener("click", () => queueShow());
byId("dock").addEventListener("click", (e) => { // on a phone the bar opens all of it; on a computer its name leads to the album
  if (!phoneWide() || isTv() || !e.target.closest(".dock-art, .dock-what")) return;
  e.preventDefault();
  queueShow(true);
});
dragAway(byId("dock"), () => {}, { down: false, up: () => queueShow(true), still: () => !phoneWide() });
addEventListener("pagehide", () => { dockSave(false, lastWord); dockKeep(); });
document.addEventListener("visibilitychange", () => { if (document.hidden) { dockSave(false, lastWord); dockKeep(); } });

/* One thing plays. A film that starts pauses the song; when the film is over within ten minutes the song goes on, later it waits for a press */
document.addEventListener("play", (e) => {
  if (e.target.tagName !== "VIDEO" || (e.target.muted && !e.target.closest(".player")) || dock.audio.paused) return;
  dock.audio.pause();
  dock.held = Date.now();
}, true);
/** a film or a video is over, or its page was left: the media keys and the lock screen are the song's again */
function filmGone() {
  dockKeys();
  session.meta(dock.queue[dock.at] || null);
  session.state(dock.queue.length ? !dock.audio.paused : null);
  if (!dock.held) return;
  setTimeout(() => { // the next one may follow at once
    if (!dock.held || [...document.querySelectorAll("video")].some((v) => !v.paused) || /^#\/(watch|jf\/play|live\/tw)\//.test(location.hash)) return;
    if (Date.now() - dock.held < 600e3 && dock.audio.src) dock.audio.play().catch(() => {});
    dock.held = 0;
  }, 700);
}

/* the queue panel: play, remove, and reorder by dragging the grip or with the arrow keys on it */
byId("queueClose").addEventListener("click", () => queueShow(false));
byId("queueShuffle").addEventListener("click", () => dockShuffle());
byId("queueRepeat").addEventListener("click", () => dockRepeat());
byId("queueClear").addEventListener("click", dockClear);
byId("queuePanel").addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); queueShow(false); byId("dockList").focus(); } });
byId("queuePanel").addEventListener("close", () => queueShow(false)); // Back, or a page that opens
byId("queuePanel").addEventListener("click", (e) => { if (e.target.closest("a")) queueShow(false); });
dragAway(byId("queuePanel"), () => queueShow(false), { still: (e) => !phoneWide() || byId("queuePanel").scrollTop > 0 || !!e.target.closest(".qgrip, .sline") });
byId("queueList").addEventListener("click", (e) => {
  const play = e.target.closest("[data-q-play]"), drop = e.target.closest("[data-q-drop]");
  if (play) dockGo(+play.dataset.qPlay);
  else if (drop) dockRemove(+drop.dataset.qDrop);
});
byId("queueList").addEventListener("keydown", (e) => {
  const g = e.target.closest("[data-q-grip]");
  if (!g || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
  e.preventDefault();
  const from = +g.dataset.qGrip, to = Math.max(0, Math.min(from + (e.key === "ArrowUp" ? -1 : 1), dock.queue.length - 1));
  dockMove(from, to);
  $(`[data-q-grip="${to}"]`, byId("queueList"))?.focus();
  byId("queueSaid").textContent = `${dock.queue[to]?.title || ""}: ${to + 1} of ${dock.queue.length}`;
});
byId("queueList").addEventListener("pointerdown", (e) => {
  const g = e.target.closest("[data-q-grip]");
  if (!g || e.button > 0) return;
  e.preventDefault();
  const list = byId("queueList"), row = g.closest("li"), from = +g.dataset.qGrip, h = row.getBoundingClientRect().height, y0 = e.clientY;
  let to = from;
  g.setPointerCapture(e.pointerId);
  row.classList.add("dragging");
  const move = (ev) => {
    const dy = ev.clientY - y0;
    to = Math.max(0, Math.min(dock.queue.length - 1, from + Math.round(dy / h)));
    row.style.transform = `translateY(${dy}px)`;
    [...list.children].forEach((r, i) => { // the rows it passes make room
      if (r !== row) r.style.transform = i > from && i <= to ? `translateY(${-h}px)` : i < from && i >= to ? `translateY(${h}px)` : "";
    });
  };
  const up = () => {
    for (const [k, f] of [["pointermove", move], ["pointerup", up], ["pointercancel", up]]) g.removeEventListener(k, f);
    from === to ? drawQueue() : dockMove(from, to);
  };
  for (const [k, f] of [["pointermove", move], ["pointerup", up], ["pointercancel", up]]) g.addEventListener(k, f);
});

/** a song's ⋯ (or an album's): play next, add to the queue, save for offline, play on a TV; `items()` gives the songs when one is picked */
function queueMenu(anchor, items) {
  const songs = items().filter(Boolean), one = songs.length === 1 ? songs[0] : null;
  const what = [["next", ICON.next, "Play next"], ["end", ICON.queue, "Add to queue"], ...(offWorks ? [["save", ICON.dl, "Save on this device"]] : []), ...(tvKnown.length && !tvMe ? [["tv", ICON.tv, "Play on TV"]] : [])];
  const does = {
    next: () => dockAdd(items(), true), end: () => dockAdd(items()), save: () => offSave(items()),
    tv: () => tvChoose(anchor, async () => ({ kind: "queue", id: "0", items: items().map((x) => ({ ...x, image: x.image?.startsWith("blob:") ? null : x.image })) })),
  };
  const m = sheet({ id: "queueMenu", title: one ? one.title : songs[0]?.album || plural(songs.length, "song"), image: songs[0]?.image, items: what.map(([k, icon, label]) => [icon, label, does[k]]) });
  what.forEach(([k], i) => { m.querySelector(`[data-i="${i}"]`).dataset.qm = k; });
  m.classList.add("square");
  if (!phoneWide() && !isTv()) nearBy(m, anchor);
  anchor.setAttribute("aria-expanded", "true");
  m.addEventListener("close", () => { anchor.setAttribute("aria-expanded", "false"); if (anchor.isConnected && !document.querySelector("dialog[open]")) anchor.focus({ preventScroll: true }); });
}
/** a sheet on a wide screen stands by the button that opened it, inside the window */
function nearBy(d, anchor) {
  const r = anchor.getBoundingClientRect();
  d.classList.add("near");
  d.style.left = `${r.left + d.offsetWidth < innerWidth - 12 ? r.left : Math.max(12, Math.min(r.right, innerWidth - 12) - d.offsetWidth)}px`;
  d.style.top = `${r.bottom + 6 + d.offsetHeight > innerHeight - 12 ? Math.max(12, r.top - d.offsetHeight - 6) : r.bottom + 6}px`;
}

/** the lock screen's and keyboard's media keys drive the dock (a video page takes them while it plays) */
function dockKeys() {
  session.action("play", () => dock.audio.play());
  session.action("pause", () => dock.audio.pause());
  session.action("nexttrack", dockSkip);
  session.action("previoustrack", dockBack);
  session.action("seekbackward", (d) => { dock.audio.currentTime = Math.max(0, dock.audio.currentTime - (d?.seekOffset || 10)); });
  session.action("seekforward", (d) => { dock.audio.currentTime = Math.min(dockLength() || Infinity, dock.audio.currentTime + (d?.seekOffset || 30)); });
  session.action("seekto", (d) => { if (d?.seekTime != null) dock.audio.currentTime = d.seekTime; });
}

/* ---------- a film's own controls, over its picture (a TV has a strip of its own, tvscreens.js) ---------- */

/** a video that can't be played, or stopped coming: said over it, with a way on; never a black picture with no word */
function filmFails(box, video, [what, why] = video.error?.code === 2 ? ["It stopped coming", "The connection dropped, or the server is busy."] : ["This won't play here", "This device can't play the file as it is, or the file didn't come."], more = "") {
  const at = video.currentTime || 0;
  box.querySelector(".overlay")?.remove();
  box.classList.add("asks");
  box.insertAdjacentHTML("beforeend", `<div class="overlay"><strong>${esc(what)}</strong><p>${esc(why)}</p><div class="actions"><button class="primary" data-film-again>Try again</button>${more}</div></div>`);
  const b = box.querySelector("[data-film-again]");
  b.addEventListener("click", () => {
    b.closest(".overlay").remove();
    box.classList.remove("asks");
    video.load();
    if (at) video.addEventListener("loadedmetadata", () => { video.currentTime = at; }, { once: true });
    video.play().catch(() => {});
    if (isTv()) tvBox()?.focus({ preventScroll: true });
  });
  if (isTv()) b.focus({ preventScroll: true });
}
/** Parlor's controls on a .player box, the same for a film, a video and a saved one. A tap shows them, they go by themselves while it plays.
    o: { title for full screen, tools: the box of its lists (Options), full(), len(), live, mapped: its line is
    the seek map under the picture, fails: what a video that can't play says (null: its page says it itself) }. Returns { wake(), marks([[seconds, name]]), say(words): a flash in the middle } */
function filmControls(box, video, { title = "", tools = null, full = () => fullToggle(box, video), len = () => (isFinite(video.duration) ? video.duration : 0), live = false, mapped = false, fails = () => filmFails(box, video) } = {}) {
  video.controls = false;
  if (fails) video.addEventListener("error", () => { if (video.error && video.getAttribute("src")) fails(); });
  if (isTv()) return { wake() {}, marks() {}, say() {} };
  box.querySelector(".fctl")?.remove();
  box.classList.toggle("mapped", mapped);
  box.classList.toggle("islive", live);
  const b = (k, icon, label, cls = "") => `<button type="button" class="fb ${cls}" data-f="${k}" aria-label="${label}" title="${label}">${icon}</button>`;
  box.insertAdjacentHTML("beforeend", `<span class="fspin" aria-hidden="true"></span><span class="fsay" aria-hidden="true"></span><div class="fctl">
    <div class="ftop"><button type="button" class="fb fsexit" data-fs-exit aria-label="Leave full screen">${FICON.left}</button><b>${esc(title)}</b>${tools ? b("options", FICON.tune, "Options") : ""}</div>
    <div class="fmid">${live ? "" : b("back", FICON.back, "Back 10 seconds")}${b("play", ICON.pause, "Pause", "fplay")}${live ? "" : b("on", FICON.on, "On 10 seconds")}</div>
    <div class="fbot"><div class="fline" aria-label="Where in it"></div>
      <div class="frow">${b("play", ICON.pause, "Pause", "fwide")}${live ? "" : b("back", FICON.back, "Back 10 seconds", "fwide") + b("on", FICON.on, "On 10 seconds", "fwide")}
        <span class="fvol fwide">${b("mute", FICON.sound, "Sound off")}<input type="range" min="0" max="1" step="0.05" aria-label="Volume"></span>
        <span class="ftime"></span><span class="fchap"></span>
        ${tools ? b("options", FICON.tune, "Options", "fwide") : ""}${b("full", ICON.full, "Full screen")}</div></div></div>`);
  const ctl = $(".fctl", box), line = $(".fline", ctl), time = $(".ftime", ctl), chap = $(".fchap", ctl), vol = $(".fvol input", ctl);
  const touch = matchMedia("(hover: none)").matches;
  let timer = 0, chapters = [], finger = touch;
  const wake = (ms = 2800) => {
    box.classList.add("fon");
    clearTimeout(timer);
    timer = setTimeout(() => { if (!video.paused && !seek.held() && !ctl.contains(document.activeElement?.matches(":focus-visible") ? document.activeElement : null)) box.classList.remove("fon"); }, ms);
  };
  const rest = () => { clearTimeout(timer); if (!video.paused) box.classList.remove("fon"); };
  const seek = seekLine(line, { len, now: () => video.currentTime, to: (s) => { video.currentTime = s; }, show: (s) => {
    if (s == null) return line.classList.remove("tip"), draw();
    line.dataset.tip = clock(s) + (at(s) ? ` · ${at(s)}` : "");
    line.style.setProperty("--t", (s / (len() || 1)).toFixed(4));
    line.classList.add("tip");
    wake();
  } });
  const at = (s) => chapters.filter((c) => c[0] <= s + 0.2).pop()?.[1] || "";
  const draw = () => {
    if (live) return;
    seek.draw();
    const d = len(), t = video.currentTime;
    time.textContent = d ? `${clock(t)} / ${clock(d)}` : clock(t);
    chap.textContent = at(t);
    const until = [...Array(video.buffered.length).keys()].map((i) => (video.buffered.start(i) <= t + 1 ? video.buffered.end(i) : 0)).reduce((m, x) => Math.max(m, x), 0);
    line.style.setProperty("--b", d ? Math.min(1, until / d).toFixed(4) : 0);
  };
  const plays = () => {
    const on = !video.paused;
    for (const x of $$("[data-f=play]", ctl)) { x.innerHTML = on ? ICON.pause : ICON.play; x.setAttribute("aria-label", on ? "Pause" : "Play"); x.title = on ? "Pause" : "Play"; }
  };
  const say = (words, where = "") => { // "10 s" at the side that was tapped
    const el = $(".fsay", box);
    el.className = `fsay ${where}`;
    void el.offsetWidth;
    el.innerHTML = words;
    el.classList.add("on");
  };
  const toggle = () => (video.paused ? video.play().catch(() => {}) : video.pause());
  const by = (d) => { video.currentTime = Math.max(0, video.currentTime + d); };
  const sounds = () => {
    const x = video.muted ? 0 : video.volume, m = $("[data-f=mute]", ctl);
    m.innerHTML = x ? FICON.sound : FICON.mute;
    m.title = x ? "Sound off" : "Sound on";
    m.setAttribute("aria-label", m.title);
    vol.value = x;
    vol.style.setProperty("--v", x);
  };
  if (!touch && !live) video.volume = Math.min(1, Math.max(0, pref("volume") ?? 1)); // a phone has keys for it
  sounds();
  vol.addEventListener("input", () => { video.muted = false; video.volume = +vol.value; setPref("volume", +vol.value); });
  ctl.addEventListener("mousedown", (e) => { if (e.target.closest("button")) e.preventDefault(); }); // a click takes no focus: the space bar stays the film's
  ctl.addEventListener("focusin", () => wake());
  ctl.addEventListener("click", (e) => {
    const k = e.target.closest("[data-f]")?.dataset.f;
    if (!k) return;
    e.stopPropagation();
    if (k === "play") toggle();
    else if (k === "back") by(-10);
    else if (k === "on") by(10);
    else if (k === "mute") { if (!video.muted && !video.volume) video.volume = 1; else video.muted = !video.muted; }
    else if (k === "full") full();
    else if (k === "options") filmOptions(tools, e.target.closest("[data-f]"), title);
    wake();
  });
  box.addEventListener("pointerdown", (e) => { finger = e.pointerType !== "mouse"; });
  let tapped = 0;
  box.addEventListener("click", (e) => { // on the picture itself: a finger shows and hides them, a mouse plays and pauses
    if (inMini(video) || e.target.closest("button, a, input, select, .sline, .overlay")) return;
    if (!finger) return toggle(), wake();
    if (e.timeStamp - tapped < 320) return void (tapped = e.timeStamp); // half of a double tap
    tapped = e.timeStamp;
    box.classList.contains("fon") ? box.classList.remove("fon") : wake();
  });
  box.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") wake(); });
  box.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") rest(); });
  if (!live) doubleTap(box, (d) => { if (inMini(video)) return; by(d); say(`${d < 0 ? FICON.back : FICON.on}<b>10 s</b>`, d < 0 ? "l" : "r"); rest(); }, () => !inMini(video) && full());
  for (const k of ["timeupdate", "progress", "durationchange", "seeking"]) video.addEventListener(k, () => { if (box.classList.contains("fon") || k !== "timeupdate") draw(); });
  for (const k of ["play", "pause"]) video.addEventListener(k, () => { plays(); wake(); });
  video.addEventListener("seeking", () => wake());
  video.addEventListener("volumechange", sounds);
  video.addEventListener("waiting", () => box.classList.add("fwait"));
  for (const k of ["playing", "canplay", "pause", "error", "ended"]) video.addEventListener(k, () => box.classList.remove("fwait"));
  filmFill(box);
  fillByPinch(box, say);
  plays();
  wake();
  return { wake, say, marks(list) {
    chapters = list;
    $$(".sl-mark", line).forEach((m) => m.remove());
    if (len()) list.slice(1).forEach(([s]) => line.insertAdjacentHTML("beforeend", `<i class="sl-mark" style="left:${(100 * s) / len()}%"></i>`));
    draw();
  } };
}

/** full screen shows the whole picture; spread with two fingers (or Options) it fills the screen instead, edges cut evenly: a wide film saved with
   black bars then has none on a long phone. Kept for the next film */
const filmFill = (box, on = !!pref("filmFill")) => box.classList.toggle("fill", on);
function fillByPinch(box, say) {
  let from = 0;
  const far = (e) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
  box.addEventListener("touchstart", (e) => { from = e.touches.length === 2 && document.fullscreenElement === box ? far(e) : 0; }, { passive: true });
  box.addEventListener("touchmove", (e) => {
    if (!from || e.touches.length !== 2) return;
    const by = far(e) / from;
    if (by > .85 && by < 1.18) return;
    from = 0;
    setFill(box, by > 1);
    say(`<b>${by > 1 ? "Fills the screen" : "Whole picture"}</b>`);
  }, { passive: true });
}
const setFill = (box, on) => { setPref("filmFill", on); filmFill(box, on); };

/** a list of choices (sound, subtitles, quality) with its name: <label class="popt">. A phone and a computer show it in Options, a TV in its strip */
const popt = (id, name, options = "", hidden = false) => `<label class="popt"${hidden ? " hidden" : ""}><b>${name}</b><select id="${id}" aria-label="${name}"${hidden ? " hidden" : ""}>${options}</select></label>`;
const poptShow = (sel, on) => { sel.hidden = sel.parentElement.hidden = !on; };
const SPEEDS = (now = 1) => [...new Set([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, now])].sort((a, b) => a - b).map((x) => `<option value="${x}"${x === now ? " selected" : ""}>${x === 1 ? "Normal" : `${x}×`}</option>`).join("");
/** what a film or a video can be set to: a line for each list with what it is now, which opens its choices; and its switches ([data-opt]) */
function filmOptions(tools, anchor, title = "") {
  const wide = !phoneWide() && !isTv() && !document.fullscreenElement && anchor;
  const open = (name, items) => {
    const d = sheet({ id: "filmOptions", title: name, items });
    if (wide) nearBy(d, anchor);
    return d;
  };
  const lists = $$("select", tools).filter((x) => !x.hidden && !x.disabled && x.options.length > 1);
  const video = document.querySelector("#view .player video"), away = []; // what the browser's own controls had: the film in a window over other apps, or on an Apple TV
  if (video && document.pictureInPictureEnabled && !NATIVE) away.push(["In a window over other apps", () => video.requestPictureInPicture().catch(() => toast("This browser won't do that for this one"))]);
  if (video?.webkitShowPlaybackTargetPicker && window.WebKitPlaybackTargetAvailabilityEvent) away.push(["AirPlay", () => video.webkitShowPlaybackTargetPicker()]);
  const choose = (sel) => {
    const now = sel.selectedIndex;
    const d = open(sel.getAttribute("aria-label"), [...sel.options].map((o, i) => [i === now ? ICON.ok : FICON.none, o.text, () => { sel.selectedIndex = i; sel.dispatchEvent(new Event("change", { bubbles: true })); }]));
    const on = d.querySelector(`[data-i="${now}"]`);
    on?.setAttribute("aria-current", "true");
    on?.scrollIntoView({ block: "center" });
  };
  open(title || "Options", [
    ...lists.map((sel) => [FICON.none, sel.getAttribute("aria-label"), () => choose(sel), false, sel.dataset.now ?? sel.options[sel.selectedIndex]?.text ?? ""]),
    ...away.map(([name, go_]) => [FICON.none, name, go_]),
    ...(document.fullscreenElement?.matches(".player") ? [[FICON.none, "Fill the screen", () => setFill(document.fullscreenElement, !pref("filmFill")), false, pref("filmFill") ? "On" : "Off"]] : []),
    ...$$("[data-opt]", tools).filter((x) => !x.hidden).map((x) => [FICON.none, x.textContent.trim(), () => x.click(), false, x.hasAttribute("aria-pressed") ? (x.getAttribute("aria-pressed") === "true" ? "On" : "Off") : ""]),
  ]).classList.add("bare");
}

/** the next episode takes this one's place in the history: Back leads to where the evening began, not through every episode of it */
const onward = (hash) => location.replace(hash);
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-onward]");
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  onward(a.getAttribute("href"));
});

/** a player's one row of tiles. A phone shows five at most: what comes after the fourth is behind More, whose lines press the tiles */
const tileRow = (tiles) => actBar("", [...tiles.filter(Boolean), act(ICON.more, "More", { attrs: 'data-tiles-more aria-haspopup="dialog"' })]).replace('class="acts5"', 'class="acts5 tiles"');
function fitTiles(row = $("#view .tiles")) {
  if (!row) return;
  const more = $("[data-tiles-more]", row), all = [...row.children].filter((x) => x !== more);
  const fit = () => {
    const shown = all.filter((x) => !x.hidden);
    all.forEach((x) => x.classList.toggle("behind", shown.length > 5 && shown.indexOf(x) > 3));
    more.classList.toggle("needed", shown.length > 5);
  };
  fit();
  new MutationObserver(fit).observe(row, { attributes: true, subtree: true, attributeFilter: ["hidden"] }); // On TV shows once the TVs are known
}
document.addEventListener("click", (e) => {
  const more = e.target.closest("[data-tiles-more]");
  if (!more) return;
  const row = more.parentElement;
  sheet({ title: $("#view h1")?.textContent || "More", items: $$(".behind", row).filter((x) => !x.hidden).map((x) => [$(".i", x)?.outerHTML || FICON.none, x.title ? x.title.replace(/ \([A-Z]\)$/, "") : x.textContent.trim(), () => x.click()]) });
});

/** on a phone the bar's name waits until the page's own has gone under it: a page is named once */
let nameSpy = null;
function nameOnce() {
  nameSpy?.disconnect();
  const h1 = $("#view .vinfo h1");
  document.body.classList.toggle("named", !!h1);
  const over = 58 + (phoneWide() && innerHeight > innerWidth ? $("#view .player-wrap")?.offsetHeight || 0 : 0); // the bar, and under it the picture that stays
  if (h1) (nameSpy = new IntersectionObserver(([e]) => document.body.classList.toggle("named", e.isIntersecting), { rootMargin: `-${over}px 0px 0px` })).observe(h1);
}

/** the lock screen, the notification and the headset's keys, for a film: told before it first plays */
function filmSession(video, { title, artist = "", image = "", next = null, seek = true }) {
  if (!("mediaSession" in navigator)) return;
  const ms = navigator.mediaSession, set = (k, fn) => { try { ms.setActionHandler(k, fn); } catch { /* one this browser lacks */ } };
  ms.metadata = new MediaMetadata({ title, artist, artwork: image ? [{ src: new URL(artUrl(image), location.href).href, sizes: "600x900" }] : [] });
  set("play", () => video.play());
  set("pause", () => video.pause());
  set("seekbackward", seek ? (d) => { video.currentTime -= d?.seekOffset || 10; } : null);
  set("seekforward", seek ? (d) => { video.currentTime += d?.seekOffset || 10; } : null);
  set("seekto", seek ? (d) => { if (d?.seekTime != null) video.currentTime = d.seekTime; } : null);
  set("nexttrack", next);
  set("previoustrack", null);
}

/* A phone turned on its side while a film plays fills its screen with it, and turned back gives the page back. The button's full screen turns the
   picture to the film's own shape instead (the Android app does that part itself: it leaves alone a box that is data-turned) */
const isPhone = () => !isTv() && Math.min(screen.width, screen.height) < 600;
screen.orientation?.addEventListener?.("change", () => {
  const box = document.querySelector("#view .player"), v = box?.querySelector("video"), flat = screen.orientation.type.startsWith("landscape");
  if (!isPhone() || !v) return;
  if (flat && !document.fullscreenElement && !v.paused && v.videoWidth >= v.videoHeight && box.requestFullscreen) { box.dataset.turned = ""; fullToggle(box, v); }
  else if (!flat && document.fullscreenElement === box && "turned" in box.dataset) document.exitFullscreen().catch(() => {});
});
document.addEventListener("fullscreenchange", () => {
  const box = document.fullscreenElement, v = box?.matches(".player") && box.querySelector("video");
  if (!box) { document.querySelectorAll(".player[data-turned]").forEach((x) => x.removeAttribute("data-turned")); if (!NATIVE) try { screen.orientation?.unlock?.(); } catch { /* not every browser has it */ } return; }
  if (v && isPhone() && !NATIVE && !("turned" in box.dataset)) screen.orientation?.lock?.(v.videoWidth >= v.videoHeight ? "landscape" : "portrait")?.catch(() => {});
});

/* ---------- the small film ----------
   A film or video left while it plays goes on small as Parlor is used: on a phone a bar on the song's, on a computer a window in a corner. Its
   whole page moves aside alive (listeners, timers, the buffer, a YouTube video's own sound) and comes back as it was when its page is opened
   again. On a TV only a Small button would do it: Back is how a film is left there. This listener runs before the players' own on hashchange
   (watch.js, ytplay.js and play.js load later), so their "stop when its page is left" sees it gone small. */
const MINI_FROM = /^#\/(watch|jf\/play)\//;
let mini = null, miniAsk = false, miniBack = null, miniLeft = "#/", miniCorner = "br";
const inMini = (el) => !!el?.closest?.("#mini");
function miniOff() { // closed: its film stops and keeps its place
  if (!mini) return;
  mini.box.remove();
  mini = null;
  globalThis.stopPlayer?.(); globalThis.stopJf?.();
}
function miniSmall() { // the Small tile, or I: back to where the film was opened from, the film along
  miniAsk = true;
  go(miniLeft);
}
addEventListener("hashchange", (e) => {
  const was = new URL(e.oldURL).hash, now = location.hash, asked = miniAsk;
  miniAsk = false;
  if (!MINI_FROM.test(was) && !MINI_FROM.test(now)) miniLeft = now;
  else if (!MINI_FROM.test(was)) miniLeft = was;
  if (mini && now === mini.hash) { // its page again: put it back
    stage.replaceChildren(...mini.box.querySelector(".minipage").childNodes);
    mini.box.remove();
    mini = null;
    miniBack = now;
    $("#barTitle").textContent = $("h1", stage)?.textContent || "";
    nameOnce();
    return;
  }
  nameSpy?.disconnect();
  document.body.classList.remove("named");
  if (MINI_FROM.test(now)) return miniOff(); // another film: one plays at a time
  const v = MINI_FROM.test(was) && !mini && stage.querySelector(".player video");
  if (!v || v.ended || !(asked || (!isTv() && (!v.paused || v.currentTime > 1)))) return;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  const name = stage.querySelector(".vinfo h1")?.textContent || "", box = document.createElement("div");
  box.id = "mini";
  box.className = `${v.paused ? "paused " : ""}${miniCorner}`;
  box.innerHTML = `<div class="minibar" role="group" aria-label="The small film"><i class="mini-line" aria-hidden="true"></i>
    <button class="mini-open" data-mini="full" title="Back to full size" aria-label="${esc(name)}: back to full size"><b>${esc(name)}</b><span class="mini-left"></span></button>
    <button class="icon-btn" data-mini="play" title="Play or pause" aria-label="Play or pause"><span class="minipause">${ICON.pause}</span><span class="miniplay">${ICON.play}</span></button>
    <button class="icon-btn" data-mini="close" title="Stop and close" aria-label="Stop and close">${ICON.x}</button></div><div class="minipage"></div>`;
  box.lastChild.append(...stage.childNodes);
  document.body.append(box);
  mini = { hash: was, box, v };
  miniTime();
  dragAway(box, miniOff, { side: true, up: () => mini && go(mini.hash), still: () => !phoneWide() || isTv() });
  miniMove(box);
});
/** how far it is: a line along the top, and what is left in words */
function miniTime() {
  const v = mini?.v, d = v && isFinite(v.duration) ? v.duration : 0;
  if (!v) return;
  $(".mini-line", mini.box).style.transform = `scaleX(${d ? Math.min(1, v.currentTime / d) : 0})`;
  const words = d ? `${d - v.currentTime >= 60 ? runtimeText(d - v.currentTime) : "Less than a minute"} left` : "";
  if ($(".mini-left", mini.box).textContent !== words) $(".mini-left", mini.box).textContent = words;
}
document.addEventListener("timeupdate", (e) => { if (e.target === mini?.v) miniTime(); }, true);
/** on a computer the window is dragged to another corner, and stays in it for the next film */
function miniMove(box) {
  let moved = false;
  box.addEventListener("pointerdown", (e) => {
    moved = false;
    if (phoneWide() || isTv() || e.button > 0 || e.target.closest("[data-mini=play], [data-mini=close]")) return;
    const from = { x: e.clientX, y: e.clientY };
    const move = (m) => {
      const x = m.clientX - from.x, y = m.clientY - from.y;
      if (!moved && Math.hypot(x, y) < 6) return;
      moved = true;
      box.classList.add("moving");
      box.style.transform = `translate(${x}px, ${y}px)`;
    };
    const up = () => {
      for (const [k, fn] of [["pointermove", move], ["pointerup", up], ["pointercancel", up]]) removeEventListener(k, fn);
      if (!moved) return;
      const r = box.getBoundingClientRect(), was = [r.x, r.y];
      box.style.transform = "";
      box.classList.remove("moving", miniCorner);
      miniCorner = `${r.y + r.height / 2 < innerHeight / 2 ? "t" : "b"}${r.x + r.width / 2 < innerWidth / 2 ? "l" : "r"}`;
      box.classList.add(miniCorner);
      const now = box.getBoundingClientRect();
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) box.animate([{ transform: `translate(${was[0] - now.x}px, ${was[1] - now.y}px)` }, { transform: "none" }], { duration: 260, easing: "cubic-bezier(.2, .8, .2, 1)" });
    };
    for (const [k, fn] of [["pointermove", move], ["pointerup", up], ["pointercancel", up]]) addEventListener(k, fn);
  });
  box.addEventListener("dragstart", (e) => e.preventDefault());
  box.addEventListener("click", (e) => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true); // the click that ends a drag opens nothing
}
document.addEventListener("click", (e) => {
  if (!mini) return;
  const b = e.target.closest("[data-mini]"), k = b?.dataset.mini || (e.target.closest("#mini .player") ? "full" : ""), v = mini.v;
  if (k === "full") go(mini.hash);
  else if (k === "play") v.paused ? v.play().catch(() => {}) : v.pause();
  else if (k === "close") miniOff();
});
document.addEventListener("click", (e) => { if (e.target.closest("[data-mini-ask]")) miniSmall(); });
for (const k of ["play", "pause"]) document.addEventListener(k, (e) => {
  if (e.target === mini?.v) mini.box.classList.toggle("paused", k === "pause");
  else if (mini && k === "play" && e.target.closest?.("#view .player")) miniOff(); // a stream, a clip or a broadcast opened beside it: one plays at a time
}, true);
