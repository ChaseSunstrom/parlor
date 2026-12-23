/* The page's half of Parlor's Android app (android/native is the other). Only the app loads this: scripts/build-android.sh
   puts it into its copy of index.html, before the page starts, and a browser never sees it. It gives the page what a
   WebView lacks (a media session, downloads the page makes) and the app what it can't see (whether Back has somewhere to
   go, the film that plays, what is being saved), by watching the page. What a page may call is at window.parlorAndroid;
   how a new sheet or menu takes part in Back is `data-overlay`, below. docs/devices.md describes the app. */
(() => {
  const app = window.Capacitor?.Plugins;
  if (!window.Capacitor?.isNativePlatform?.() || !app?.Shell) return;
  const { Shell, MediaSession: Media } = app;
  const tell = (what) => what?.catch?.(() => {}); // the app's answer changes nothing here
  tell(Media.setPlaybackState({ playbackState: "none" })); // the page before this one (signed out, reloaded) is gone, and what it played and saved with it
  tell(Shell.saving({ left: 0 }));
  const onTv = () => document.body.classList.contains("tv");
  const seen = (el) => !!el && el.getClientRects().length > 0;
  document.documentElement.classList.add("android-app");

  /* ---------- where it opens: the page Android closed it on, something shared into Parlor, a parlor: link ---------- */

  /** { hash } a page; { text } shared words or a link; { link } parlor://open#/jf; { to } the address of a parlor://connect link, as the app lets it through */
  let fillIn = "";
  function whereTo({ hash = "", text = "", link = "", to = "", server = SERVER }) { // server: as the page starts it hasn't asked for it yet
    fillIn = to || fillIn;
    if (link) try { hash = new URL(link).hash; } catch { return ""; }
    if (text) {
      const url = text.replace(/\p{Cs}/gu, "").match(/https?:\/\/[^\s<>"]+/i)?.[0] || "";
      if (url && server && url.startsWith(`${server}/`) && url.includes("#/")) hash = url.slice(url.indexOf("#/")); // a page of this Parlor
      else return (/^https?:\/\/open\.spotify\.com\//i.test(url) ? "#/music/search/" : "#/search/") + encodeURIComponent(url || [...text.replace(/\p{Cs}/gu, "").trim()].slice(0, 200).join("")); // whole characters: half an emoji is no address
    }
    return hash.startsWith("#/") ? hash : "";
  }
  function open(what) {
    const to = whereTo(what);
    if (fillIn && $("#serverUrl") && !$("#serverUrl").value) $("#serverUrl").value = fillIn;
    if (!to) return;
    $$("dialog[open]").forEach((d) => d.close());
    location.hash = to;
  }
  try { // asked and answered before the page starts, so it draws the right page first
    const ask = new XMLHttpRequest();
    ask.open("GET", "/_parlor/start", false);
    ask.setRequestHeader("X-Parlor-App", "1");
    ask.send();
    const first = JSON.parse(ask.responseText), to = whereTo(first);
    if (to) history.replaceState(null, "", to);
  } catch { /* Home */ }

  /* ---------- the launch picture goes once there is something to look at ---------- */

  const main = $("#view"), gate = $("#gate");
  const started = performance.now();
  let drawn = false;
  function lookDrawn() {
    if (drawn || !(gate?.childElementCount || [...(main?.children || [])].some((el) => !el.querySelector(":scope > .spin")) || performance.now() - started > 8500)) return;
    drawn = true;
    requestAnimationFrame(() => requestAnimationFrame(() => tell(Shell.drawn())));
  }
  setTimeout(lookDrawn, 8600); // a server that never answers: what there is

  /* ---------- Back: what's open closes first, innermost first; then the page before; Home leaves the app ---------- */

  // Anything a person opens over a page and Back should close: a closed one is hidden, or not in the page. A new one needs
  // no line here: give it data-overlay, and a button in it (or itself) data-close.
  const OVER = [
    ["dialog[open]", (el) => { if (el.dispatchEvent(new Event("cancel", { cancelable: true }))) el.close(); }],
    ["#queueMenu", (el) => (el.close ? el.close(true) : el.remove())],
    [".popover, #accountMenu", () => closeMenus()],
    ["[data-overlay]", (el) => (el.matches("[data-close]") ? el : el.querySelector("[data-close]"))?.click()],
    ["#queuePanel", () => queueShow(false)],
    ["#queue.open", () => setDrawer(false)],
  ];
  function over() {
    for (const [sel, close] of OVER) {
      const el = $$(sel).filter(seen).pop();
      if (el) return () => close(el);
    }
    return null;
  }
  /** a TV's Home still has something for Back: it sleeps, asks something, or the focus is on a tile and not yet in the menu */
  const tvBusy = () => onTv() && !!ME && (!!$("#tvIdle, #tvAsk") || (typeof TVH === "object" && TVH.rows.length > 0 && !!$("#tvh") && !$("#side")?.contains(document.activeElement)));
  const home = () => !ME || ["", "#", "#/"].includes(location.hash);
  function back() {
    if (!document.dispatchEvent(new CustomEvent("parlor:back", { cancelable: true }))) return true; // the page took it (preventDefault)
    if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return true; }
    const close = over();
    if (close) { close(); return true; }
    if (home() && !tvBusy()) return false;
    if (onTv()) { // the TV layout has its own Back (tv.js), a player's options and all
      (document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "GoBack", bubbles: true, cancelable: true }));
      return true;
    }
    const was = location.hash;
    if (window.navigation ? navigation.canGoBack : history.length > 1) {
      history.back();
      setTimeout(() => { if (location.hash === was) go("#/"); }, 400); // there was nothing before it: Home, never stuck
    } else go("#/");
    return true;
  }
  let backOn = null;
  function lookBack() {
    const on = onTv() || !!document.fullscreenElement || !!over() || !home(); // known before the gesture: only then can Android show what it does
    if (on !== backOn) tell(Shell.back({ on: (backOn = on) }));
  }

  /* ---------- the first start: Parlors on this network, and what the link that opened the app says ---------- */

  function firstStart() {
    const form = $("#serverForm"), field = $("#serverUrl");
    if (!form || !field || form.dataset.found) return;
    form.dataset.found = "1";
    if (fillIn && !field.value) field.value = fillIn;
    const box = Object.assign(document.createElement("div"), { id: "serverFound", className: "dim", role: "status", textContent: "Looking for Parlor on this network…" });
    box.style.margin = "0 0 14px";
    form.insertBefore(box, form.querySelector("button.primary"));
    fetch("/_parlor/find", { headers: { "X-Parlor-App": "1" } }).then((r) => r.json()).catch(() => ({ found: [] })).then(({ found = [] }) => {
      box.textContent = found.length ? "Found on this network:" : "";
      for (const url of found) {
        const b = Object.assign(document.createElement("button"), { type: "button", className: "ghost", textContent: url.replace("http://", "") });
        b.addEventListener("click", () => { field.value = url; form.requestSubmit(); });
        box.append(" ", b);
      }
    });
  }

  let looking = 0;
  const look = () => { looking ||= setTimeout(() => { looking = 0; lookDrawn(); lookBack(); firstStart(); lookFilm(); }, 60); };
  new MutationObserver(look).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden", "open", "class"] });
  for (const e of ["hashchange", "popstate", "fullscreenchange", "resize"]) addEventListener(e, look, true);

  /* ---------- navigator.mediaSession, over the app's own ---------- */

  let meta = null, state = "none";
  const session = {
    get metadata() { return meta; },
    set metadata(m) {
      meta = m;
      tell(Media.setMetadata({ title: m?.title || "", artist: m?.artist || "", album: m?.album || "", artwork: m?.artwork?.length ? [{ src: m.artwork[0].src }] : [] }));
    },
    get playbackState() { return state; },
    set playbackState(s) { state = s; tell(Media.setPlaybackState({ playbackState: s })); },
    setActionHandler(action, fn) { tell(Media.setActionHandler({ action }, fn)); },
    setPositionState(p) { if (p) tell(Media.setPositionState({ duration: 0, position: 0, playbackRate: 1, ...p })); },
  };
  window.MediaMetadata = class { constructor(m = {}) { Object.assign(this, { title: "", artist: "", album: "", artwork: [] }, m); } };
  Object.defineProperty(navigator, "mediaSession", { value: session, configurable: true });

  /* ---------- the film: a browser says what a video does to the system by itself; here the app is told ---------- */

  let film = null, told = "", saidAt = 0;
  const ours = new WeakSet();
  function lookFilm() {
    const plays = !!film && film.isConnected && !film.paused && !film.ended, r = plays && film.getBoundingClientRect();
    const now = { playing: plays, ...(plays ? { width: film.videoWidth, height: film.videoHeight, x: r.x, y: r.y, w: r.width, h: r.height } : {}) };
    const key = JSON.stringify(now, (k, v) => (typeof v === "number" ? Math.round(v) : v));
    if (key !== told) { told = key; tell(Shell.film(now)); }
  }
  function filmSays() {
    const v = film;
    if (!v) return;
    if (!v.isConnected || !(v.currentSrc && (v.hasAttribute("src") || v.srcObject || v.querySelector("source")))) { // its page is gone
      film = null;
      if (!dock.playing) { session.playbackState = "none"; meta = null; }
    } else {
      session.playbackState = v.paused || v.ended ? "paused" : "playing";
      place();
    }
    lookFilm();
  }
  function place() {
    saidAt = performance.now();
    session.setPositionState({ duration: isFinite(film.duration) ? film.duration : 0, position: film.currentTime, playbackRate: film.playbackRate });
  }
  let metaFor = null; // the metadata a film has had: the next film without its own gets its page's title
  document.addEventListener("play", ({ target: v }) => {
    if (v.tagName !== "VIDEO" || (v.muted && !v.closest(".player")) || v.matches("[data-quiet]")) return; // a moving picture without sound isn't a film
    film = v;
    if (!ours.has(v)) {
      ours.add(v);
      for (const e of ["pause", "ended", "emptied", "seeked", "ratechange", "loadedmetadata"]) v.addEventListener(e, () => { if (film === v) filmSays(); });
      v.addEventListener("timeupdate", () => { if (film === v && performance.now() - saidAt > 5000) place(); });
      if (!meta || meta === metaFor) {
        session.metadata = new MediaMetadata({ title: $("#view h1")?.textContent.trim() || "Parlor" });
        session.setActionHandler("play", () => v.play());
        session.setActionHandler("pause", () => v.pause());
        session.setActionHandler("seekbackward", () => { v.currentTime -= 10; });
        session.setActionHandler("seekforward", () => { v.currentTime += 10; });
        for (const a of ["nexttrack", "previoustrack"]) session.setActionHandler(a, null);
      }
      session.setActionHandler("seekto", (d) => { if (d?.seekTime != null) v.currentTime = d.seekTime; });
    }
    metaFor = meta;
    filmSays();
  }, true);
  /** a call, the headphones pulled out with nobody listening, the small window closed: everything here is quiet */
  function pause() {
    dock.audio.pause();
    $$("video, audio").forEach((v) => v.pause());
  }

  /* ---------- picture in picture: the window is the size of a stamp, so the film is all of it ---------- */

  // everything else is out of sight and holds nothing (a transform or a filter around the film would keep it in its box)
  document.head.append(Object.assign(document.createElement("style"), { textContent: `
    html.android-pip, html.android-pip body { overflow: hidden !important; background: #000 !important; }
    html.android-pip * { visibility: hidden !important; transform: none !important; translate: none !important; scale: none !important; filter: none !important;
      backdrop-filter: none !important; animation: none !important; transition: none !important; contain: none !important; will-change: auto !important; container-type: normal !important; }
    html.android-pip .android-small { visibility: visible !important; position: fixed !important; inset: 0 !important; z-index: 2147483647 !important; width: 100vw !important; height: 100vh !important;
      max-width: none !important; max-height: none !important; margin: 0 !important; padding: 0 !important; border: 0 !important; border-radius: 0 !important; object-fit: contain !important; background: #000 !important; }
    @media (max-width: 760px) { html.android-keys nav.nav, html.android-keys #dock { display: none !important; } }` })); // the keyboard is up: the room is the field's
  let small = null;
  function goSmall(on, closed) {
    if (small) {
      small.v.classList.remove("android-small");
      small.v.controls = small.controls;
      small = null;
    }
    const alone = on && film && !document.fullscreenElement; // in full screen it is alone already
    document.documentElement.classList.toggle("android-pip", !!alone);
    if (alone) {
      small = { v: film, controls: film.controls };
      film.controls = false;
      film.classList.add("android-small");
    }
    if (closed) pause();
  }

  /* ---------- saving for offline carries on with the screen off ---------- */

  let savedAt = 0, savedLeft = 0;
  const saving = (left, title = "", percent = -1) => tell(Shell.saving({ left, title, percent: Math.round(percent) }));
  if (typeof window.offKeep === "function") {
    const keep = window.offKeep;
    window.offKeep = (all) => {
      keep(all);
      const todo = Object.values(all).filter((e) => e.who === offWho() && !offSmall(e) && !e.done && !e.error);
      if (todo.length === savedLeft && performance.now() - savedAt < 1500) return;
      savedAt = performance.now();
      savedLeft = todo.length;
      saving(todo.length, todo[0]?.title, todo[0]?.size ? (100 * todo[0].have) / todo[0].size : -1);
    };
  }

  /* ---------- a file the page makes (a key, an export): a WebView drops it, the app asks where it goes ---------- */

  async function keepFile(a) {
    const name = a.download || "parlor";
    try {
      const b = await (await fetch(a.href)).blob();
      await Shell.keep({ name, type: b.type.split(";")[0] || "application/octet-stream", text: await b.text() });
      toast(`Saved ${name}`);
    } catch (err) { toast(err.message || "Not saved"); }
  }
  const made = (a) => a?.hasAttribute("download") && /^(blob|data):/.test(a.href);
  const press = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function click() { return made(this) ? void keepFile(this) : press.call(this); }; // one that was never in the page
  document.addEventListener("click", (e) => { const a = e.target.closest?.("a[download]"); if (made(a)) { e.preventDefault(); keepFile(a); } }, true);

  /* ---------- back in front: is the server there again? ---------- */

  document.addEventListener("visibilitychange", () => { if (!document.hidden && document.body.classList.contains("offline")) pwaCheck(); });

  window.parlorAndroid = { back, open, pause, saving, small: goSmall, keys: (on) => document.documentElement.classList.toggle("android-keys", on), share: (text, title = "") => Shell.share({ text, title }) };
  look();
})();
