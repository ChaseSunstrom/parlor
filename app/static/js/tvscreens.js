/* A TV's other screens: the strip over a film and its options, search with a keyboard on the screen, the idle pictures and
   the dimming, who's watching, add a remote. Every key asks here first (tvScreenKey). */

/* ---------- a film or a video on a TV: the whole screen, with a strip that shows itself and goes ---------- */

/** the box of the video playing on this TV's page (app.css makes it the whole screen) */
const tvBox = () => (onTv() ? [...document.querySelectorAll("#view video")].find(tvShown)?.closest(".player") : null);
const tvOpts = () => document.body.classList.contains("tvopts");
let tvOsdTimer = 0, tvOsdPausedFor = 10e3;

/** show the strip (what's playing, where it is); it goes again by itself, playing or paused, unless the film's options are open */
function tvOsd() {
  const box = tvBox(), v = box?.querySelector("video");
  if (!box) return;
  v.controls = false; // the browser's own bar wants a mouse
  if (!box.hasAttribute("tabindex")) tvLand([]); // a fresh player: the keys are the player's
  if (!$(".tvosd", box)) {
    box.insertAdjacentHTML("beforeend", `<div class="tvosd"><p class="tvosd-top"><b></b></p><span class="tvosd-pause" role="img" aria-label="Paused">${ICON.pause}</span>
      <div class="tvosd-bot"><span class="tvosd-at"></span><span class="tvosd-bar"><i></i></span><span class="tvosd-left"></span></div>
      <p class="tvosd-hint">OK <i>pause</i> · ◀ ▶ 10 seconds<span> · ▼ options</span> · Back to leave</p></div>`);
  }
  $(".tvosd-top b", box).textContent = $("#view .vinfo h1")?.textContent || "";
  box.classList.toggle("paused", v.paused && !v.ended && v.played.length > 0);
  $(".tvosd-hint i", box).textContent = v.paused ? "play" : "pause";
  $(".tvosd-hint span", box).hidden = !tvTools().length;
  tvOsdTime(v);
  box.classList.add("osd");
  clearTimeout(tvOsdTimer);
  tvOsdTimer = setTimeout(() => { if (!tvOpts()) box.classList.remove("osd"); }, v.paused ? tvOsdPausedFor : 4000); // paused, it goes too: a still strip is what an OLED keeps
}
function tvOsdTime(v) {
  const osd = v.closest(".player")?.querySelector(".tvosd"), d = v.duration;
  if (!osd) return;
  $(".tvosd-at", osd).textContent = clock(v.currentTime || 0);
  $(".tvosd-left", osd).textContent = isFinite(d) && d ? `-${clock(Math.max(0, d - v.currentTime))}` : "";
  $(".tvosd-bar i", osd).style.transform = `scaleX(${isFinite(d) && d ? Math.min(1, v.currentTime / d) : 0})`;
}
for (const k of ["loadedmetadata", "pause", "seeking", "waiting"]) document.addEventListener(k, (e) => { if (e.target === tvBox()?.querySelector("video")) tvOsd(); }, true);
document.addEventListener("play", (e) => { if (e.target === tvBox()?.querySelector("video")) tvOsd(); }, true);
document.addEventListener("timeupdate", (e) => { if (e.target.closest?.(".player.osd")) tvOsdTime(e.target); }, true);

/** the player's options (sound, subtitles, quality, chapters, what comes next: .ptools, play.js and ytplay.js) over the film's foot;
    the arrows stay in them, OK on a list opens it (tvPick) */
const tvTools = () => $$(TV_FOCUSABLE, $("#view .ptools") || document.createElement("i")).filter((el) => !el.closest("[hidden]") && !el.matches(".vh, [data-mini-ask], #theater, #fullscreen, #jfFull, #volume"));
function tvOptions(on) {
  const tools = on ? tvTools() : [];
  document.body.classList.toggle("tvopts", !!tools.length);
  (tools.find(tvShown) || tvBox())?.focus({ preventScroll: true });
  tvOsd();
}
/** the subtitles key: their list at once */
function tvSubtitles() { const el = tvTools().find((x) => x.matches("#jfSubs, #captions")); if (el) tvPick(el); }

/** every choice of a list, the one in force lit: OK takes it */
function tvList(title, items, lit = 0) {
  const d = sheet({ title, items: items.map(([note, text, press]) => ["", text, press, false, note]) });
  d.classList.add("tvpick");
  const b = $$(".sheet-list button", d)[Math.max(0, lit)];
  b?.setAttribute("aria-current", "true");
  b?.focus({ preventScroll: true });
  b?.scrollIntoView({ block: "center" });
}
function tvPick(el) {
  const list = [...el.options].filter((o) => !o.disabled && !o.hidden);
  tvList(el.getAttribute("aria-label") || el.labels?.[0]?.querySelector("span")?.textContent || "Choose",
    list.map((o) => ["", o.text, () => { el.value = o.value; el.dispatchEvent(new Event("change", { bubbles: true })); }]), list.findIndex((o) => o.value === el.value));
}
addEventListener("hashchange", () => document.body.classList.remove("tvopts"));

/** a question over the film (Up next, an error with Try again): the arrows and OK are its buttons' */
const tvOver = () => [...(tvBox()?.querySelectorAll(".overlay") || [])].find((el) => tvShown(el) && el.querySelector("button, a[href]"));

/** where the arrows may go: a question on the screen, a player's question or options, or (null) anywhere */
const tvScope = () => tvLayer() || (tvOpts() ? $("#view .ptools") : tvOver() || null);

function tvPlayerKey(key) {
  const box = tvBox(), v = box?.querySelector("video"), over = tvOver();
  if (!box) return false;
  if (tvOpts()) { // in the options: the arrows walk them; Up off the top, or Back, returns to the film
    const was = document.activeElement;
    if (key === "back") return tvOptions(false), true;
    if (key === "enter") return false;
    tvMove(key);
    if (key === "up" && document.activeElement === was) tvOptions(false);
    return true;
  }
  if (over) {
    if (key === "back") return false;
    if (!over.contains(document.activeElement)) over.querySelector("button, a[href]").focus({ preventScroll: true }); // the first press lands on it
    else if (key !== "enter") tvMove(key);
    return key !== "enter"; // OK presses what the focus is on (tv.js)
  }
  const skip = [...box.querySelectorAll(".skip, .skip-toast button")].find(tvShown); // Skip intro, Undo a skip: OK takes it
  if (key === "left" || key === "right") v.currentTime = Math.max(0, v.currentTime + (key === "left" ? -10 : 10));
  else if (key === "enter") skip ? skip.click() : v.paused ? tvPlay(v) : v.pause();
  else if (key === "down") return tvOptions(true), true;
  else if (key !== "up") return false; // Back leaves the film
  tvOsd();
  return true;
}

/** a TV decodes film without its graphics chip's help: when it drops frames, ask Jellyfin for a lighter stream, and
    start the next film at what this TV kept up with (its own choice in the options counts the same) */
setInterval(() => {
  const v = $("#jfVideo"), q = $("#jfQuality"), now = v?.getVideoPlaybackQuality?.();
  if (!onTv() || !now || v.paused || v.ended || v.seeking || !q || q.disabled) return void (tvDrops = null);
  const was = tvDrops?.v === v ? tvDrops : null, lighter = (to) => { q.value = to; q.dispatchEvent(new Event("change", { bubbles: true })); tvDrops = null; };
  if (!was && pref("tvQuality") && !q.value && [...q.options].some((o) => o.value === pref("tvQuality"))) return lighter(pref("tvQuality"));
  const frames = now.totalVideoFrames - (was?.total ?? now.totalVideoFrames), dropped = now.droppedVideoFrames - (was?.dropped ?? now.droppedVideoFrames);
  tvDrops = { v, total: now.totalVideoFrames, dropped: now.droppedVideoFrames, bad: !was ? 0 : frames < 40 || dropped / frames > 0.15 ? was.bad + 1 : 0 }; // under 8 frames a second is not keeping up either
  if (tvDrops.bad < 2 || q.selectedIndex >= q.options.length - 1) return; // two bad stretches running, and something lighter to ask for
  lighter(q.options[Math.max(q.selectedIndex + 1, 2)].value); // 8 Mbps at first: 1080p, which this TV keeps up with
  toast(`This TV was dropping frames: now playing at ${q.options[q.selectedIndex].text}`);
}, 5000);
document.addEventListener("change", (e) => { if (e.target.id === "jfQuality" && onTv()) setPref("tvQuality", e.target.value); });
let tvDrops = null;

/* ---------- search on a TV: a keyboard on the screen (a phone's typing lands here too) ---------- */

const TV_DEL = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 6h11a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5h-11L3 12zM11.5 9.5l5 5m0-5-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const TV_ABC = "abcdefghijklmnopqrstuvwxyz1234567890";
const TV_KEYS = { search: [...TV_ABC], abc: [...TV_ABC, ..."-.'@"], ABC: [...TV_ABC.toUpperCase(), ..."_,&!"], "#+=": [...`.,-_@:;/\\!?'"&+*=#%()[]{}<>|~^$€£§°\`•…¿¡`], 123: [..."1234567890"] };
const tvKeyRow = (layer) => TV_KEYS[layer].map((k) => `<button data-k="${esc(k)}">${esc(k)}</button>`).join("");
const TV_KINDS = [["Movie", "Films"], ["Series", "Shows"], ["Episode", "Episodes"], ["MusicAlbum", "Albums"], ["MusicArtist", "Artists"]];
let tvSearchTimer = 0;
async function showTvSearch(t, [q = ""]) {
  if (!onTv()) return go(`#/search/${encodeURIComponent(q)}`);
  paint(t, `<div class="tvsearch" id="tvSearch"><div class="tvkeys" data-column>
      <p class="tvq" id="tvq" aria-live="polite"></p>
      <div class="tvkeygrid">${tvKeyRow("search")}
        <button data-k=" " class="wide">space</button><button data-k="del" class="wide" aria-label="Delete">${TV_DEL}</button><button data-k="clear" class="wide">clear</button></div>
      <a class="ghost" id="tvSearchAll" href="#/search/">Search everything else</a></div>
    <div class="tvfound" id="tvFound" data-column></div></div>`);
  const find = async () => {
    const word = q.trim(), box = $("#tvFound");
    let found = null, failed = null;
    if (word && libraryOpen()) {
      box.setAttribute("aria-busy", "true");
      try { found = await api(`/api/jf/items?search=${encodeURIComponent(word)}&types=${TV_KINDS.map(([k]) => k)}&limit=60`); } catch (err) { failed = err; }
    }
    if (t !== ticket || !box.isConnected || q.trim() !== word) return; // typed on since
    box.removeAttribute("aria-busy");
    const items = found?.items || found || [], shape = { Episode: "wide", MusicAlbum: "squares", MusicArtist: "squares" };
    const rows = TV_KINDS.map(([kind, name]) => [kind, name, items.filter((x) => x.type === kind)]).filter(([, , of]) => of.length);
    if (failed) box.innerHTML = errorBox(failed);
    else if (rows.length) box.innerHTML = rows.map(([kind, name, of]) => `<div class="shelf-head"><h2>${name}</h2></div><div class="jstrip ${shape[kind] || ""}">${of.map((x) => jcard(x, { wide: kind === "Episode" })).join("")}</div>`).join("");
    else if (word) box.innerHTML = stateBox({ icon: ICON.find, title: libraryOpen() ? "Not in the library" : "Search everything else", text: esc(libraryOpen() ? `Nothing here is called “${word}”. YouTube, music and what you can request are one line down, under the keys.` : "YouTube, music and what you can request are under the keys.") });
    else box.innerHTML = tvLately();
  };
  const set = (text, wait = 350) => {
    q = text.slice(0, 80);
    $("#tvq").textContent = q;
    $("#tvq").classList.toggle("empty", !q);
    $("#tvSearchAll").href = `#/search/${encodeURIComponent(q.trim())}`;
    $("#tvSearchAll").hidden = !q.trim();
    history.replaceState(history.state, "", `#/tvsearch${q ? `/${encodeURIComponent(q)}` : ""}`); // Back from a title finds the word again, and the title
    here = location.hash;
    clearTimeout(tvSearchTimer);
    tvSearchTimer = setTimeout(find, wait);
  };
  $("#tvSearch").addEventListener("click", (e) => {
    const k = e.target.closest("[data-k]")?.dataset.k;
    if (k) set(k === "del" ? q.slice(0, -1) : k === "clear" ? "" : q + k);
  });
  showTvSearch.set = set;
  showTvSearch.add = (k) => set(q + k);
  set(q, 0);
  $("#tvSearch [data-k]").focus({ preventScroll: true });
}
/** nothing typed yet: what came lately, from this TV's last Home */
function tvLately() {
  let data = TVH.rows;
  if (!data.length) try { data = tvhRows(JSON.parse(localStorage.getItem(`parlor:last:${ME?.id}:tvhome`)) || {}); } catch { data = []; }
  const rows = data.filter((r) => /^(new:|mine)/.test(r.key)).slice(0, 2);
  return `<p class="dim">Type with the arrows and OK, or on your phone's remote.</p>` + rows.map((r) => `<div class="shelf-head"><h2>${esc(r.title)}</h2></div><div class="jstrip${r.shape === "square" ? " squares" : ""}">${r.items.map((x) => card({ href: x.href, art: x.img, title: x.title, sub: x.meta?.[0] || "", shape: r.shape })).join("")}</div>`).join("");
}
page("tvsearch", showTvSearch, "home");

/* a keyboard on the screen for every box on a page: OK on a box opens it, a phone's typing and a real keyboard write in it too */
let tvTyping = null; // the open one: {field, press(key), set(text)}
function tvKeyboard(field) {
  const number = field.type === "number" || /numeric|tel/.test(field.dataset.keys || field.getAttribute("inputmode") || "") || field.type === "tel", secret = field.type === "password";
  let layer = number ? "123" : "abc", text = field.value;
  const name = field.getAttribute("aria-label") || field.labels?.[0]?.querySelector("span")?.textContent || field.labels?.[0]?.textContent.trim() || field.placeholder || "Type";
  const d = sheet({ id: "tvKeys", label: name, html: `<div class="tvtype"><p class="tvtype-name">${esc(name)}</p><p class="tvq" aria-live="polite"></p><div class="tvkeygrid"></div></div>` });
  const say = () => { const q = $(".tvq", d); q.textContent = secret ? "•".repeat(Math.max(0, text.length - 1)) + text.slice(-1) : text; q.classList.toggle("empty", !text); q.dataset.hint = field.placeholder || ""; };
  const write = () => { field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); say(); };
  const keys = (at) => {
    $(".tvkeygrid", d).className = `tvkeygrid${number ? " few" : ""}`;
    $(".tvkeygrid", d).innerHTML = tvKeyRow(layer) + (number ? "" : `<button data-k="layer" class="wide">${{ abc: "ABC", ABC: "#+=", "#+=": "abc" }[layer]}</button><button data-k=" " class="space">space</button>`)
      + `<button data-k="del" class="wide" aria-label="Delete">${TV_DEL}</button><button data-k="done" class="wide done">Done</button>`;
    $(`[data-k="${at}"]`, d)?.focus();
  };
  const press = (k) => {
    if (k === "done") return d.close();
    if (k === "layer") { layer = { abc: "ABC", ABC: "#+=", "#+=": "abc" }[layer]; return keys("layer"); }
    text = k === "del" ? text.slice(0, -1) : (text + k).slice(0, field.maxLength > 0 ? field.maxLength : 2000);
    write();
  };
  tvTyping = { field, press, set: (all) => { text = all; write(); } };
  d.addEventListener("click", (e) => { const k = e.target.closest("[data-k]")?.dataset.k; if (k) press(k); });
  d.addEventListener("close", () => { tvTyping = null; field.dispatchEvent(new Event("change", { bubbles: true })); if (field.isConnected) field.focus({ preventScroll: true }); });
  say();
  keys(number ? "5" : TV_KEYS.abc[0]);
}

/** text typed on a phone's remote: into the box the focus is in, else it is a search */
let tvTypeTimer = 0;
function tvType(text, enter) {
  const box = tvTyping?.field || (document.activeElement?.matches?.(TV_TEXT) ? document.activeElement : null);
  clearTimeout(tvTypeTimer);
  if (box) {
    if (tvTyping) tvTyping.set(text);
    else { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); }
    const done = () => box.isConnected && box.dispatchEvent(new Event("change", { bubbles: true })); // a setting is saved when it changes, not letter by letter
    if (!enter) { tvTypeTimer = setTimeout(done, 1200); return; }
    if (tvTyping) $("#tvKeys").close(); else done();
    box.form?.requestSubmit();
  } else if (enter) go(`#/search/${encodeURIComponent(text.trim())}`);
  else if ($("#tvSearch")) showTvSearch.set(text);
  else go(`#/tvsearch/${encodeURIComponent(text)}`);
}

/* ---------- a TV nobody is using: the household's own pictures, slowly, with a clock that moves (an OLED keeps what stands
   still); with no pictures, the dark screen and the clock ---------- */

let tvIdleAfter = 5 * 60e3, tvIdleTimer = 0, tvSlideTimer = 0, tvDimAfter = 2 * 60e3, tvDimTimer = 0;
const tvTime = () => new Date().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
function tvAwake() {
  clearTimeout(tvIdleTimer);
  clearTimeout(tvSlideTimer);
  clearTimeout(tvDimTimer);
  document.body.classList.remove("tvdimmed");
  if (!onTv()) return false;
  tvIdleTimer = setTimeout(tvIdle, tvIdleAfter);
  tvDimTimer = setTimeout(tvDim, tvDimAfter);
  const idle = $("#tvIdle");
  idle?.remove();
  return !!idle; // the key that woke it does nothing else
}
function tvIdle() {
  const v = [...document.querySelectorAll("#view video, #mini video")].find(tvShown); // a film, a video, a saved or private one, or one small in the corner
  if (!onTv() || $("#gate")?.childElementCount || (v && !v.paused)) return tvAwake(); // a film playing is not idle
  if (!$("#tvIdle")) {
    document.body.insertAdjacentHTML("beforeend", `<div class="tvidle bare" id="tvIdle"><div class="tvidle-art"></div><div class="tvidle-card"><small></small><b></b><span></span></div></div>`);
    tvSlide.pics = null;
    tvSlide(0);
  }
  tvIdleCard(true);
  tvIdleTimer = setTimeout(tvIdle, 60e3);
}
/** two quiet minutes: the screen dims, a paused film too, before the pictures come at five; a film that plays never dims */
function tvDim() {
  const v = [...document.querySelectorAll("#view video, #mini video")].find(tvShown);
  if (v && !v.paused) return (tvDimTimer = setTimeout(tvDim, tvDimAfter));
  if (!$("#tvDim")) document.body.insertAdjacentHTML("beforeend", `<div class="tvdim" id="tvDim"></div>`);
  void $("#tvDim").offsetWidth; // so it fades in
  document.body.classList.add("tvdimmed");
}
/* nothing bright holds the same pixels for long: the rail, the clock, the hero, the row names, the page links and a film's
   strip move a few pixels every three minutes, slowly (too slow to see, enough that no edge wears into an OLED) */
const TV_SHIFT = [[0, 0], [3, 2], [-2, 3], [-3, -2], [2, -3], [4, 0], [0, 4], [-4, 0], [0, -4]];
let tvShiftAt = 0;
function tvShift() {
  const [x, y] = TV_SHIFT[++tvShiftAt % TV_SHIFT.length];
  document.documentElement.style.setProperty("--pxy", x || y ? `${x}px ${y}px` : "none");
}
setInterval(() => onTv() && tvShift(), 180e3);
/** the clock, the date (or the song playing) and the picture's name; moved to somewhere else each minute and each picture */
function tvIdleCard(move) {
  const box = $("#tvIdle"), card = $("#tvIdle .tvidle-card"), song = dock.queue.length && !dock.audio.paused ? dock.queue[dock.at] : null, x = tvSlide.now;
  if (!card) return;
  $("small", card).textContent = x && !box.classList.contains("bare") ? [x.title, x.meta?.[0]].filter(Boolean).join(" · ") : "";
  $("b", card).textContent = tvTime();
  $("span", card).textContent = song ? [song.title, song.by].filter(Boolean).join(" · ") : new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
  if (!move) return;
  const r = (n) => Math.round((Math.random() - 0.5) * n);
  card.style.transform = box.classList.contains("bare") ? `translate3d(${r(560)}px,${r(300)}px,0)` // the middle, give or take
    : `translate3d(${r(40) + (Math.random() < 0.5 ? -300 : 300)}px,${r(30) + (Math.random() < 0.5 ? -220 : 220)}px,0)`; // a corner, give or take: never the same pixels for long
}
/** the pictures: the backdrops on this TV's Home (its last answer, kept on the device), shuffled, each decoded before it fades in */
function tvSlidePics() {
  let data = null;
  const seen = new Set();
  try { data = JSON.parse(localStorage.getItem(`parlor:last:${ME?.id}:tvhome`)); } catch { /* nothing kept */ }
  const pics = (data ? tvhRows(data) : []).flatMap((row) => row.items).filter((x) => x.back && x.kind !== "Library" && !seen.has(x.back) && seen.add(x.back));
  for (let i = pics.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pics[i], pics[j]] = [pics[j], pics[i]]; }
  return pics;
}
async function tvSlide(n) {
  const box = $("#tvIdle .tvidle-art"), pics = (tvSlide.pics ||= tvSlidePics());
  if (!box || !pics.length) return;
  const x = pics[n % pics.length], img = new Image();
  img.alt = "";
  img.src = x.back;
  try { await img.decode(); } catch { pics.splice(n % pics.length, 1); return tvSlide(n); } // a picture that won't load is left out
  if (!box.isConnected) return;
  const r = () => `${Math.round((Math.random() - 0.5) * 6)}%`;
  img.style.cssText = `--fx:${r()};--fy:${r()};--tx:${r()};--ty:${r()}`; // each pans its own way
  box.append(img);
  void img.offsetWidth;
  img.classList.add("on");
  setTimeout(() => [...box.children].slice(0, -1).forEach((o) => o.remove()), 2600); // the one under it, once it is covered
  tvSlide.now = x;
  $("#tvIdle").classList.remove("bare");
  tvIdleCard(true);
  tvSlideTimer = setTimeout(() => tvSlide(n + 1), 12e3);
}
if (TV_MODE) tvAwake();
setInterval(() => { const c = $("#tvhClock"), now = tvTime(); if (c && c.textContent !== now) c.textContent = now; }, 15e3);
document.addEventListener("playing", () => { if (onTv()) tvAwake(); }, true); // a cast wakes the screen

/** in the rail, Up and Down walk its links and stop at the ends: the nearest thing under the last one is never what was meant */
function tvRailKey(key) {
  const links = [...document.querySelectorAll("#side a")].filter(tvShown), at = links.indexOf(document.activeElement);
  if (at < 0 || (key !== "up" && key !== "down")) return false;
  links[at + (key === "up" ? -1 : 1)]?.focus({ preventScroll: true });
  return true;
}

/** the song's bar, under the page's last line: Down enters it, Up and Back leave it for where you came from */
let tvDockFrom = null;
function tvDockIn(from) {
  const dockEl = byId("dock"), to = dockEl && !dockEl.hidden && tvShown(dockEl) && [byId("dockPlay"), ...dockEl.querySelectorAll(TV_FOCUSABLE)].find((el) => el && tvShown(el));
  if (!to) return false;
  tvDockFrom = from;
  to.focus({ preventScroll: true });
  return true;
}
function tvDockKey(key) {
  const inside = byId("dock")?.contains(document.activeElement), home = $("#tvh") && TVH.rows.length;
  if (!inside) return key === "down" && home && TVH.r >= TVH.rows.length - 1 && !!document.activeElement.closest("#tvhStack") && tvDockIn(document.activeElement);
  if (key === "enter") return false;
  if (key !== "up" && key !== "back") tvMove(key); // Down has nowhere to go
  else if (tvDockFrom?.isConnected && tvShown(tvDockFrom)) { tvDockFrom.focus({ preventScroll: true }); if (!home) tvShow(tvDockFrom); }
  else { document.activeElement.blur(); tvLand(); }
  return true;
}

/** every key on a TV asks the screens here first (tv.js tvDo): true means the generic arrows stay out of it */
function tvScreenKey(key) {
  if (tvAwake()) return true;
  if (tvSlider && key === "back") return tvGrip(null), true;
  if (!document.dispatchEvent(new CustomEvent("parlor:key", { cancelable: true, detail: key }))) return true; // a page with keys of its own (the reader turns its pages) took it
  if (tvLayer()) return false; // what lies over the page has the keys: the arrows walk it, Back closes it
  return tvPlayerKey(key) || tvDockKey(key) || tvRailKey(key) || tvhKey(key);
}
setInterval(() => { if (onTv() && !$("#tvIdle")) { tvLand(); tvInView(); tvMeasure(); } }, 400); // what changes the page without a key (an answer that came late, a film's end, a phone) loses the focus for a moment, not for good

/* ---------- Who's watching: the people this TV can act as (tv.py); picked, the TV starts again as them ---------- */

/** this TV, also for a page that is the first one opened (the session is still being asked then, tvBoot) */
const tvSelf = async () => (tvMe ||= (await api("/api/tv/me").catch(() => ({}))).tv || null);
async function showWho(t) {
  await tvSelf();
  const p = tvMe && await api(`/api/tv/${tvMe.id}/people`).catch(() => null);
  if (t !== ticket) return;
  if (!p || p.people.length < 2) return location.replace("#/");
  tvPeople = p;
  try { sessionStorage.setItem("parlor:who", "1"); } catch { /* no storage */ } // asked: the restart after a pick doesn't ask again
  const now = p.viewer ?? p.people.find((x) => x.owner)?.id;
  paint(t, `<div class="tvwho" id="tvWho"><h1>Who's watching?</h1>
    <div class="tvwho-people" id="tvWhoPeople">${p.people.map((x) => `<button data-who="${x.id}"${x.id === now ? ' aria-current="true"' : ""}>${avatar(x.name)}<b>${esc(x.name)}</b><small>${x.pin ? `${ICON.lock}PIN` : ""}</small></button>`).join("")}
      <a class="tvwho-add" href="#/tvremote"><span class="avatar">+</span><b>Add someone</b><small>with their phone</small></a></div>
    <div class="tvwho-pin" id="tvWhoPin" hidden><p id="tvWhoFor"></p><div class="tvwho-dots" id="tvWhoDots" aria-live="polite"></div>
      <div class="tvwho-keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => `<button data-d="${d}">${d}</button>`).join("")}<button data-d="del" aria-label="Delete">${TV_DEL}</button><button data-d="0">0</button><button data-d="ok" class="primary">OK</button></div>
      <p class="tvwho-said" id="tvWhoSaid" role="alert"></p></div></div>`);
  let chosen = null, pin = "";
  const dots = () => { $("#tvWhoDots").textContent = "•".repeat(pin.length) || "····"; $("#tvWhoDots").classList.toggle("empty", !pin); };
  const pick = async (id, withPin) => {
    try {
      await post(`/api/tv/${tvMe.id}/viewer`, { user_id: id, ...(withPin ? { pin: withPin } : {}) });
      tvRestart(); // as them, at Home
    } catch (err) {
      pin = "";
      if (err.status === 403 && !withPin) { // they have a PIN: its pad
        chosen = id;
        $("#tvWhoPeople").hidden = true;
        $("#tvWhoPin").hidden = false;
        $("#tvWhoFor").textContent = `${p.people.find((x) => x.id === id).name}'s PIN`;
        $("#tvWhoPin [data-d='5']").focus({ preventScroll: true });
      } else $("#tvWhoSaid").textContent = err.message;
      dots();
    }
  };
  const key = (d) => {
    if (d === "ok") return pin.length >= 4 ? pick(chosen, pin) : ($("#tvWhoSaid").textContent = "A PIN is 4 to 8 digits");
    pin = d === "del" ? pin.slice(0, -1) : (pin + d).slice(0, 8);
    $("#tvWhoSaid").textContent = "";
    dots();
  };
  $("#tvWho").addEventListener("click", (e) => {
    const who = e.target.closest("[data-who]"), d = e.target.closest("[data-d]");
    if (who) pick(+who.dataset.who);
    else if (d) key(d.dataset.d);
  });
  showWho.digit = key; // a remote's number keys (tv.js)
  showWho.people = () => { // Back from a PIN: the people again, on the one it was for
    $("#tvWhoPin").hidden = true;
    $("#tvWhoPeople").hidden = false;
    $("#tvWhoSaid").textContent = pin = "";
    dots();
    $(`#tvWho [data-who="${chosen}"]`)?.focus({ preventScroll: true });
  };
  ($("#tvWho [aria-current]") || $("#tvWho [data-who]")).focus({ preventScroll: true });
}
page("who", showWho, "home");

/* ---------- Add a remote: a code and a square that any account's phone opens, to work this TV and be one of its people ---------- */

let tvRemoteTimer = 0;
async function showTvRemote(t) {
  if (!await tvSelf()) return location.replace("#/tvs");
  clearTimeout(tvRemoteTimer);
  let got = null, error = "";
  try { got = await post("/api/tv/remote-code"); } catch (err) { error = err.message; }
  if (t !== ticket) return;
  const code = got?.code || "";
  paint(t, `<div class="tvlink" id="tvLink">
    <div class="tvlink-text"><p class="tvh-kind">Add a remote</p><h1>Use your phone as the remote</h1>
      <p>Point your phone's camera at the square, or open Parlor on your phone, go to <b>You → TVs</b> and enter this code:</p>
      <div class="tvcode" id="tvLinkCode" role="img" aria-label="Code ${esc(code.split("").join(" "))}">${esc(code.slice(0, 4))}<i></i>${esc(code.slice(4))}</div>
      <p class="dim">${error ? esc(error) : "Any account in Parlor can add itself: it works this TV from its phone and shows in Who's watching. The code works once, for five minutes; a new one shows up by itself."}</p>
      <div class="tvlink-people" id="tvLinkPeople"></div>
      <button class="primary" id="tvLinkNew">New code</button></div>
    ${got?.qr ? `<div class="tvqr tvlink-qr" role="img" aria-label="The same code as a square to scan">${got.qr}</div>` : ""}</div>`);
  showTvRemote.people();
  $("#tvLinkNew").addEventListener("click", () => route());
  tvRemoteTimer = setTimeout(() => location.hash.startsWith("#/tvremote") && route(), Math.max(10, (got?.expires || 10) - 5) * 1000);
}
/** who can work this TV now: a new face shows the moment a phone adds itself (and the used code is replaced) */
showTvRemote.people = () => {
  const box = $("#tvLinkPeople");
  if (!box) return;
  const was = box.dataset.n, now = String(tvPeople?.people.length || 0);
  box.innerHTML = (tvPeople?.people || []).map((x) => `<span>${avatar(x.name)}<b>${esc(x.name)}</b></span>`).join("");
  box.dataset.n = now;
  if (was && was !== now) route(); // that code was used: show a fresh one
};
page("tvremote", showTvRemote, "settings");
