/* Parlor on a TV (at /tv, or the Android app on Android TV): a 10-foot layout driven by the remote's arrows, OK and
   Back; a pairing code instead of a password; and the event stream that brings casts and presses from the account's
   phones, with what it's playing sent back. Everything that changes the TV goes through tvDo: its own remote's
   keys, media keys, and a phone's commands. The phone's side (TVs, the remote, On TV) is remote.js; tv.py is the server's. */

const TV_MODE = location.pathname.replace(/\/+$/, "") === "/tv"
  || (NATIVE && navigator.maxTouchPoints === 0 && !matchMedia("(any-pointer: coarse)").matches); // the Android app on a TV
let tvMe = null; // this TV's pairing, on a TV
const tvFit = () => document.documentElement.style.setProperty("zoom", String(innerWidth >= 1500 ? innerWidth / 1280 : 1)); // 10-foot: a 1920 screen lays out like 1280
if (TV_MODE) { document.body.classList.add("tv"); document.documentElement.classList.add("tv"); tvFit(); addEventListener("resize", tvFit); }

/* ---------- moving with the arrows: to the nearest thing in that direction ---------- */

const TV_TEXT = "input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=color]), textarea"; // what is written in
let tvWritten = null; // the box a real keyboard wrote in
/** at that end of what is written, an arrow leaves the box (one that doesn't say where its cursor is, a number's, always) */
const tvEdge = (el, dir) => dir === "up" || dir === "down" || el.selectionStart == null || (el.selectionStart === el.selectionEnd && el.selectionStart === (dir === "left" ? 0 : el.value.length));
const TV_FOCUSABLE = 'a[href], button:not([disabled]), input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
const tvShown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden" && !el.closest("[hidden], [inert]") && !tvFolded(el);
/** inside a section that is folded: it has a place on the page, and takes no focus */
const tvFolded = (el) => { const d = (el.tagName === "SUMMARY" ? el.parentElement.parentElement : el)?.closest("details:not([open])"); return !!d; };

/** a card is one stop: its picture's link stands for its title and its buttons, which are in the sheet a held OK opens */
const tvOne = (el) => { const card = el.closest(".vcard, .pcard, .tile, .gcard, .card"); return !card || el === card.querySelector("a[href], button"); };
const tvStops = () => [...(tvScope() || document).querySelectorAll(TV_FOCUSABLE)].filter((el) => tvShown(el) && tvOne(el)); // a question or a player's options up: only those
const tvWaits = () => !!$("#view .note.wait, #view [aria-busy=true], #view .skel"); // the page is on its way: the focus isn't put in the menu meanwhile
const tvHere = () => $$("#side .side-group.on .side-head, #side .side-head[aria-current]").find(tvShown); // the section you are in

/** what lies over the page and keeps the keys to itself: a question, a sheet, a menu, the queue, a PIN's pad, the sign-in screen */
const tvLayer = () => $("#tvAsk") || $$("dialog[open]").pop() || $$("#queueMenu, .popover, [data-overlay], #queuePanel, #tvWhoPin").filter((el) => !el.closest("[hidden]") && tvShown(el)).pop()
  || ($("#gate")?.childElementCount ? $("#gate") : null);

/** on a TV the focus is never on nothing: when a page has just painted, or what held the focus is gone, it lands on what is
    nearest to where it was, or on what the page is for (the rail only when there is nothing else). Something open over the
    page takes it, and gives it back when it closes */
let tvParkedAt = 0, tvSpot = null, tvBehind = null, tvParked = null; // where it was last; what had it before a layer opened; where it landed by itself, until a key is pressed
function tvLand(all) {
  const scope = tvScope(), held = document.activeElement;
  if (!all && (!onTv() || (held !== document.body && held !== tvParked && tvShown(held) && (!scope || scope.contains(held))))) return;
  const box = tvBox(); // a film: the keys are the player's, not a button's under it
  if (box && !scope) { box.tabIndex = -1; return box.focus({ preventScroll: true }); }
  all ||= tvStops();
  if (scope) {
    if (held !== document.body && !scope.contains(held)) tvBehind = held;
    return (all.find((el) => el.matches("[aria-current=true]") || el.closest(".now")) || all[0])?.focus({ preventScroll: true });
  }
  if (tvBehind) { const back = all.includes(tvBehind) && tvBehind; tvBehind = null; if (back) return back.focus({ preventScroll: true }); }
  if ($("#view > .note.wait")) return; // the page isn't here yet
  if (tvSpot?.x != null && tvSpot.n === history.state?.n && !tvShown(tvSpot.el)) { // it was taken out, hidden or drawn again: the nearest thing to where it was (from the song's bar: where Down left the page)
    const far = (el) => { const r = el.getBoundingClientRect(); return Math.hypot(r.left - tvSpot.x, r.top + scrollY - tvSpot.y); };
    const near = tvSpot.el.closest("#dock") && all.includes(tvDockFrom) ? tvDockFrom : all.filter((el) => el.closest(tvSpot.view ? "#view" : "#view, #pages")).sort((a, b) => far(a) - far(b))[0];
    if (near) { near.focus({ preventScroll: true }); tvPut = { el: near, until: Date.now() + 5000 }; return tvShow(near); }
    if (tvWaits()) return; // still being drawn: it is on its way
  }
  const first = (sel) => all.find((el) => el.matches(sel)); // a page that failed: Try again; one title: what it is for; else the row of pages, or the first thing in the page
  const to = first("#view [data-failed] button") || first("#view .actbar .primary") || first("#pages [aria-current]") || all.find((el) => el.closest("#view")) || (tvWaits() ? null : tvHere() || all[0]);
  if (to !== held) to?.focus({ preventScroll: true });
  tvPut = to && { el: to, until: Date.now() + 5000 };
  tvInView();
  if (tvParked !== to) tvParkedAt = Date.now();
  tvParked = to && Date.now() - tvParkedAt < 15e3 ? to : null; // what the page is for may come later (its answer, or Try again): it still gets the focus
}
/** where the focus was put by itself is never off the screen: looked at again for a few seconds, as the page may still grow, or jump to its top once it is painted. A key or a wheel ends it */
let tvPut = null;
function tvInView() {
  if (!tvPut || tvPut.el !== document.activeElement || Date.now() > tvPut.until) return void (tvPut = null);
  const r = tvPut.el.getBoundingClientRect();
  if (tvPut.el.closest("#view") && (r.top < 0 || r.bottom > innerHeight)) tvShow(tvPut.el);
}
for (const k of ["keydown", "wheel"]) addEventListener(k, () => { tvPut = null; }, { capture: true, passive: true });
document.addEventListener("focusin", (e) => {
  if (!onTv() || e.target === document.body) return;
  if (e.target !== tvSlider) tvGrip(null);
  if (e.target !== tvWritten) tvWritten = null;
  if (e.target.matches(TV_TEXT)) e.target.inputMode = "none"; // the TV's own keyboard would come up at a touch of the arrows: OK opens Parlor's (tvKeyboard)
  tvSpot = { n: history.state?.n, el: e.target, view: !!e.target.closest("#view") };
});

/** where that is on the page, measured in a quiet moment (tvscreens.js): in the press itself it would have the page laid out twice */
function tvMeasure() {
  if (!tvSpot || tvSpot.x != null || !tvSpot.el.isConnected) return;
  const r = tvSpot.el.getBoundingClientRect();
  Object.assign(tvSpot, { x: r.left, y: r.top + scrollY });
}

let tvLeft = null; // what had the focus when Left went to the menu: Right goes back to it
const TV_CHOICES = ".chips, .subnav";
const TV_ROWS = ".jstrip, .pstrip, .strip, .vstrip, .people, .gshelf";
const tvRowOf = (head) => { const row = head?.nextElementSibling; return row?.matches(TV_ROWS) && row.querySelector("a[href], button") ? row : null; }; // the row under a name, once there is something in it
/** An arrow. Left and Right stay on the line: at its start is the menu, at the end of a row of cards its "See all". Up and Down
    go to the next line, to what is most in line with where you are; the song's bar comes after the page's last line */
function tvMove(dir) {
  const all = tvStops(), scope = tvScope(), held = document.activeElement;
  const cur = all.includes(held) ? held : null, side = dir === "left" || dir === "right";
  if (cur && cur === tvSlider && side) return tvGrip(cur, dir);
  if (!cur && dir === "left" && tvWaits()) return tvHere()?.focus(); // a page that takes long: the menu can be asked for
  if (!cur) return tvLand(all);
  const within = (el, sel) => !!el.closest(sel), railed = within(cur, "#side"), docked = within(cur, "#dock");
  const to = (el) => { el.focus({ preventScroll: true }); tvShow(el); if (within(el, ".has-more")) tvHint(); };
  if (railed && dir === "right") {
    const back = (tvLeft && all.includes(tvLeft) && tvLeft) || all.find((el) => el.matches("#pages [aria-current]")) || all.find((el) => !within(el, "#side"));
    return back && to(back);
  }
  const a = cur.getBoundingClientRect(), px = ($("#side").getBoundingClientRect().width || 104) / 104; // one px of the 1280 canvas
  const column = cur.closest("[data-column]"); // side by side with another (the keyboard and what it finds): Up and Down stay in it
  let near = [];
  for (const el of all) {
    if (el === cur || cur.contains(el) || el.contains(cur) || within(el, "#side") !== railed) continue; // the menu is entered from the start of a line only
    if (!side && !docked && within(el, "#dock")) continue;
    if (!side && column && !column.contains(el)) continue;
    if (!side && within(el, ".shelf-head") && tvRowOf(el.closest(".shelf-head"))) continue; // at the end of its row, not a stop between two rows
    const b = el.getBoundingClientRect();
    const gap = dir === "left" ? a.left - b.right : dir === "right" ? b.left - a.right : dir === "up" ? a.top - b.bottom : b.top - a.bottom;
    if (gap < -2 * px) continue;
    if (side && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) < 0.3 * Math.min(a.height, b.height)) continue;
    near.push({ el, b, gap, off: side ? Math.abs(b.top + b.bottom - a.top - a.bottom) / 2 : Math.max(0, b.left - a.right, a.left - b.right), mid: Math.abs(b.left + b.right - a.left - a.right) / 2 });
  }
  near.sort((x, y) => x.gap - y.gap || x.off - y.off);
  let best = near[0];
  if (best && !side) {
    const line = near.filter((x) => (dir === "down" ? x.b.top < best.b.top + best.b.height / 2 : x.b.bottom > best.b.bottom - best.b.height / 2)); // the next line, whole
    const under = near.find((x) => !x.off);
    best = under && under.gap - best.gap < 40 * px ? under : line.sort((x, y) => x.off - y.off || x.mid - y.mid)[0];
  }
  if (best && !side && !railed && !docked && !scope) {
    const row = best.el.closest(TV_CHOICES), from = cur.closest(`#pages, ${TV_CHOICES}`);
    if (row && !row.contains(cur)) best = near.find((x) => row.contains(x.el) && x.el.matches("[aria-current], [aria-pressed=true], .on")) || best; // into a row of choices: the one in force
    else if (from && dir === "down" && !from.contains(best.el)) best = near.filter((x) => x.gap - best.gap < 40 * px).sort((x, y) => x.b.left - y.b.left)[0]; // from the pages or the choices into the page: its first thing
  }
  if (best) return to(best.el);
  if (railed || scope) return;
  const over = dir === "left" && tvRowOf(cur.closest(".shelf-head")); // from "See all" back to the end of its row
  if (over) return to(all.filter((el) => over.contains(el)).pop() || cur);
  if (dir === "left") { tvLeft = cur; return tvHere()?.focus({ preventScroll: true }); }
  if (dir === "right") {
    const row = cur.closest(TV_ROWS), more = row && row.previousElementSibling?.matches(".shelf-head") && $("a[href], button", row.previousElementSibling);
    if (more && all.includes(more)) to(more);
  } else if (dir === "down" && !docked) tvDockIn(cur);
}
/** a slider is walked past like a button; OK takes hold of it, then Left and Right move it until OK, Back or another arrow lets go */
let tvSlider = null;
function tvGrip(el, dir) {
  if (!dir) {
    tvSlider?.classList.remove("held");
    tvSlider = el && el !== tvSlider ? el : null;
    return tvSlider?.classList.add("held");
  }
  const step = Math.max(+el.step || 1, (el.max - el.min) / 20);
  el.value = +el.value + (dir === "left" ? -step : step);
  for (const k of ["input", "change"]) el.dispatchEvent(new Event(k, { bubbles: true }));
}
/** the first time a card has more to it, a TV says how it is asked for */
function tvHint() {
  try { if (localStorage.getItem("parlor:tvhold")) return; localStorage.setItem("parlor:tvhold", "1"); } catch { return; }
  toast("Hold OK on a picture for more");
}
/* OK held for half a second on a card opens what a phone has behind its ⋯; let go sooner, it opens the card */
let tvPress = 0;
const tvHeldOk = (card) => {
  clearTimeout(tvPress);
  tvPress = setTimeout(() => { tvPress = 0; $("[data-card-more]", card)?.click(); }, 500);
};
document.addEventListener("keyup", (e) => {
  if (tvKeyName(e) !== "Enter" || !tvPress) return;
  clearTimeout(tvPress);
  tvPress = 0;
  tvDo({ cmd: "key", key: "enter" });
}, true);
/** bring what has the focus into view: a row of cards always stands at the same height with its name over it, as on Home;
    what is on the page's first screen shows the page from its top. (css/tv.css: scroll-margin leaves room for the ring and the song's bar) */
function tvShow(el) {
  if (el.closest("#side, #dock")) return;
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
  if (tvLayer()) return;
  const over = el.closest(".shelf-head"), row = el.closest(TV_ROWS) || tvRowOf(over), head = row && (row.previousElementSibling?.matches(".shelf-head, h2, h3") ? row.previousElementSibling : row);
  const top = (row ? head : el).getBoundingClientRect().bottom + scrollY;
  if (el.closest("#pages, .detail") || top < innerHeight * (row ? 0.3 : 0.75)) scrollTo(0, 0);
  else if (row) head.scrollIntoView({ block: "start" });
}

/** Back closes what lies over the page; else it leaves the page. A film is left for where it was opened from, not for the
    episode that played before it or the film a phone sent before it */
function tvBack() {
  const layer = tvLayer();
  if (layer) { tvClose(layer); return tvLand(); }
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (!location.hash || location.hash === "#/") return;
  const n = history.state?.n || 0;
  if (MINI_FROM.test(location.hash)) for (let k = n - 1; k > 0; k--) if (places.has(k) && !MINI_FROM.test(places.get(k).hash)) return history.go(k - n);
  goBack(); // the page before, or up from one opened by a cast or a link (core.js)
}
function tvClose(layer) {
  const x = layer.matches("[data-close]") ? layer : $("[data-close]", layer);
  if (layer.id === "tvAsk") { tvHeld.clear(); layer.remove(); tvReport(true); }
  else if (layer.id === "gate") { if (!ME && !$("#tvCode")) showGate(); } // from "Sign in on the TV instead" back to the code
  else if (layer.id === "tvWhoPin") showWho.people();
  else if (layer.id === "queuePanel") queueShow(false);
  else if (typeof layer.close === "function") layer.close(true);
  else if (x) x.click();
  else if (layer.matches(".popover")) closeMenus();
  else layer.hidden = true;
}

/* A remote's keys by name. Some TVs give only a number: LG's own (webOS TV, "Remote control"), Samsung's beside them */
const TV_CODES = { 13: "Enter", 37: "ArrowLeft", 38: "ArrowUp", 39: "ArrowRight", 40: "ArrowDown", 461: "GoBack", 10009: "GoBack", 415: "MediaPlay", 19: "MediaPause", 10252: "MediaPlayPause", 179: "MediaPlayPause",
  413: "MediaStop", 178: "MediaStop", 412: "MediaRewind", 417: "MediaFastForward", 424: "MediaTrackPrevious", 177: "MediaTrackPrevious", 10232: "MediaTrackPrevious", 425: "MediaTrackNext", 176: "MediaTrackNext", 10233: "MediaTrackNext",
  33: "ChannelUp", 34: "ChannelDown", 427: "ChannelUp", 428: "ChannelDown", 460: "Subtitle", 10221: "Subtitle", 403: "ColorF0Red", 404: "ColorF1Green", 405: "ColorF2Yellow", 406: "ColorF3Blue" };
const TV_NAMES = { Pause: "MediaPause", PageUp: "ChannelUp", PageDown: "ChannelDown", Escape: "GoBack", BrowserBack: "GoBack", XF86Back: "GoBack", ClosedCaptionToggle: "Subtitle", BrowserHome: "ColorF0Red" };
const tvKeyName = (e) => {
  const n = e.key && e.key !== "Unidentified" ? e.key : TV_CODES[e.keyCode] || (e.keyCode >= 48 && e.keyCode <= 57 ? String(e.keyCode - 48) : e.keyCode >= 96 && e.keyCode <= 105 ? String(e.keyCode - 96) : "");
  return TV_NAMES[n] || n;
};
/** the keys that do the same on every page: what plays, a screen further along a long page, the subtitles, a number */
function tvMediaKey(name) {
  const p = tvPlayer(), film = tvBox(), jump = (by) => tvDo({ cmd: "seek", by });
  if (/^\d$/.test(name)) {
    if ($("#tvWhoPin:not([hidden])")) return showWho.digit(name), true;
    if ($("#tvSearch") && !tvLayer()) return showTvSearch.add(name), true;
    if (film && !tvScope() && isFinite(p.duration)) return tvDo({ cmd: "seek", to: (p.duration * name) / 10 }), true; // 5 is the middle
    return false;
  }
  const press = {
    MediaPlayPause: () => tvDo({ cmd: "toggle" }), MediaPlay: () => tvDo({ cmd: "play" }), MediaPause: () => tvDo({ cmd: "pause" }),
    MediaStop: () => tvDo({ cmd: "stop" }), MediaRewind: () => jump(-30), MediaFastForward: () => jump(30),
    MediaTrackNext: () => tvDo({ cmd: "skip", by: 1 }), MediaTrackPrevious: () => tvDo({ cmd: "skip", by: -1 }),
    ChannelUp: () => tvPage("up"), ChannelDown: () => tvPage("down"), Subtitle: () => film && tvSubtitles(),
  }[name];
  if (!press) return false;
  press();
  return true;
}
const tvPage = (dir) => { if (!document.dispatchEvent(new CustomEvent("parlor:key", { cancelable: true, detail: `page${dir}` }))) return; for (let i = 0; i < 4 && !tvBox(); i++) tvDo({ cmd: "key", key: dir }); }; // Channel up and down: four rows at once
/** Play with nothing playing: what this page is for, or the picture the focus is on */
function tvStart() { ($("#view .actbar .primary") || document.activeElement?.closest?.("#view a[href]"))?.click(); }
function tvNext() { const a = $('#view .ptools a[href*="/play/"], #view .ptools a[href*="/watch/"]'); if (a) a.click(); else if ($("#aside")?.dataset.next) upNext(true); }

const TV_COLOURS = { ColorF0Red: () => tvDo({ cmd: "key", key: "home" }), ColorF1Green: () => go("#/tvsearch"), ColorF2Yellow: () => go("#/jf"), ColorF3Blue: () => tvDo({ cmd: "toggle" }) };
if (TV_MODE) {
  document.addEventListener("keydown", (e) => {
    const name = tvKeyName(e), field = e.target.matches?.(TV_TEXT) ? e.target : null, dir = name.startsWith("Arrow") && name.slice(5).toLowerCase();
    const mine = () => { e.preventDefault(); e.stopPropagation(); }; // a page's own shortcuts (a player's arrows) stay out of it: one path
    const idle = $("#tvIdle");
    if (!idle) tvAwake(); // every key, OK too, lifts the dim and starts the quiet minutes again (a sleeping screen's key is handled below)
    if (idle) { mine(); tvAwake(); } // any key wakes a sleeping screen, and does nothing else
    else if (dir) {
      if (field && !tvEdge(field, dir)) return; // inside what is written there
      mine();
      tvDo({ cmd: "key", key: dir });
    } else if (name === "GoBack" || (name === "Backspace" && !field && !tvTyping)) {
      mine();
      tvDo({ cmd: "key", key: "back" });
    } else if (name === "Enter") {
      if (field && field === tvWritten) return; // a real keyboard wrote in it: its Enter is the form's
      mine();
      if (e.repeat) return;
      if (e.target.closest?.(".has-more")) tvHeldOk(e.target.closest(".has-more"));
      else tvDo({ cmd: "key", key: "enter" });
    } else if (tvTyping && (name.length === 1 || name === "Backspace")) { mine(); tvTyping.press(name === "Backspace" ? "del" : name); } // a real keyboard, with the screen's open
    else if (field && name.length === 1) tvWritten = field;
    else if (TV_COLOURS[name]) { mine(); TV_COLOURS[name](); } // the remote's four colour keys: Home, Search, Library, play or pause
    else if (tvMediaKey(name)) mine();
  }, true);
  addEventListener("hashchange", () => setTimeout(() => { tvLand(); }, 300)); // a new page: the focus lands on it; one that is still on its way lands it itself (core.js route)
}

/* ---------- pairing: the TV shows a code, a phone signed in enters it ---------- */

async function showTvPair(error = "") {
  ME = tvMe = null; // no TV any more: it stops saying what it shows (each report was refused, and drew this screen again every ten seconds)
  tvStream?.close();
  tvStream = null;
  let got;
  try { got = await post("/api/tv/code"); } catch (err) { error = err.message; }
  const code = got?.code || "";
  $("#gate").innerHTML = `<div class="gate tvpair">${aurora}<div class="gate-card">
      <div class="brand"><img src="logo.svg" alt=""><span>Parlor</span></div>
      <h1>Pair this TV</h1>
      <p>On your phone or computer, open Parlor, go to <b>You → TVs</b>, press <b>Add a TV</b> and enter this:</p>
      <div class="tvcode" id="tvCode" role="img" aria-label="Pairing code ${esc(code.split("").join(" "))}">${esc(code.slice(0, 4))}<i></i>${esc(code.slice(4))}</div>
      ${got?.qr ? `<div class="tvqr" role="img" aria-label="The same code as a square to scan">${got.qr}</div><p class="dim">Or point your phone's camera at the square: it opens Parlor with the code filled in.</p>` : ""}
      <p class="dim" id="tvCodeNote">${error ? esc(error) : "The code works once, for five minutes. A new one shows up by itself."}</p>
      <button class="ghost" id="tvSignIn">Sign in on the TV instead</button></div></div>`;
  $("#tvSignIn").addEventListener("click", () => { clearTimeout(tvPairTimer); showGate("login", true); });
  $("#tvSignIn").focus();
  clearTimeout(tvPairTimer);
  if (!got) { tvPairTimer = setTimeout(() => showTvPair(), 10000); return; }
  const until = Date.now() + got.expires * 1000;
  const check = async () => {
    if (!$("#tvCode")) return; // left the pairing screen
    if (Date.now() > until) return showTvPair();
    try {
      const r = await post("/api/tv/claim", { claim: got.claim });
      if (r.paired) { $("#gate").innerHTML = ""; return boot(); }
    } catch (err) { if (err.status === 404) return showTvPair(); } // run out: a fresh code; anything else, ask again
    tvPairTimer = setTimeout(check, 2000);
  };
  tvPairTimer = setTimeout(check, 2000);
}
let tvPairTimer = 0;

/* ---------- the TV: hearing casts and presses, saying what it plays ---------- */

/** after sign-in: a TV's session listens; anyone else learns their TVs, for Play on TV (remote.js) */
async function tvBoot() {
  tvMe = (await api("/api/tv/me").catch(() => ({}))).tv || null;
  if (!tvMe && TV_MODE && NATIVE && (tvMe = (await post("/api/tv/adopt", { name: "TV" }).catch(() => ({}))).tv || null)) ME = await api("/api/me"); // now a TV's, so never an admin's // the Android app on a TV, signed in with a password: a TV all the same, so the account's phones can work it (never a browser at /tv: an admin who looks at it keeps their own session)
  if (!tvMe) return remoteBoot();
  if (!TV_MODE) { document.body.classList.add("tv"); document.documentElement.classList.add("tv"); tvFit(); route(); tvAwake(); } // a TV's session opened at another address is still a TV
  else drawNav(); // the menu names what only a TV has (Add a remote)
  tvListen();
  tvPeople = await api(`/api/tv/${tvMe.id}/people`).catch(() => null); // more than one person in the household: ask who is watching, once each time the TV starts
  if ((tvPeople?.people.length || 0) < 2) return;
  if (!$("#side [data-g=who]")) $("#side")?.insertAdjacentHTML("beforeend", tvWhoLink()); // the rail's link to it (later pages draw it themselves)
  let asked = true;
  try { asked = sessionStorage.getItem("parlor:who"); sessionStorage.setItem("parlor:who", "1"); } catch { /* no storage: it never asks by itself */ }
  if (!asked) go("#/who");
}

let tvPeople = null; // {people, viewer}: who this TV can act as (tv.py)
/** someone was added to this TV or taken off: Who's watching and the rail's picture follow, and Add a remote draws again */
async function tvNewPeople() {
  tvPeople = await api(`/api/tv/${tvMe.id}/people`).catch(() => tvPeople);
  if ((tvPeople?.people.length || 0) > 1 && !$("#side [data-g=who]")) $("#side")?.insertAdjacentHTML("beforeend", tvWhoLink());
  if (location.hash.startsWith("#/tvremote")) showTvRemote.people();
  else if (location.hash.startsWith("#/who")) route();
}
/** start again at Home: the TV acts as someone else now */
function tvRestart() {
  history.replaceState(null, "", `${location.pathname}#/`);
  location.reload();
}

let tvStream = null;
function tvListen() {
  tvStream?.close();
  const s = (tvStream = new EventSource("/api/tv/events")); // reconnects by itself when it drops
  s.onerror = () => { // refused, it stops for good. Unpaired or signed out: pair again. Anything else (Parlor restarting, a proxy's 502 in its place): try again
    if (s.readyState !== EventSource.CLOSED || tvStream !== s) return;
    api("/api/tv/me").then((r) => (r.tv ? setTimeout(tvListen, 5000) : showGate()), (err) => (err.offline || err.status) && setTimeout(tvListen, 5000)); // an answer with a status is an error page; signed out or locked has its own screen (core.js)
  };
  tvStream.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === "do") tvDo(m);
    else if (m.type === "viewer" && m.tv === tvMe?.id) tvRestart(); // someone else is watching now: their rows, their place, their limits
    else if (m.type === "people" && m.tv === tvMe?.id) tvNewPeople(); // a phone added itself, or someone was taken off
  };
  tvStream.onopen = () => { tvReport(true); tvFresh(); }; // it opens again after Parlor restarts: an update, perhaps
}

/** a TV is left on for weeks and nobody presses Reload on it: when a newer Parlor answers, it reloads itself as soon
    as nothing is playing */
let tvVersion = null, tvStale = false;
async function tvFresh() {
  const v = (await api("/api/tv/me").catch(() => ({}))).version;
  if (v && tvVersion && v !== tvVersion) tvStale = true;
  tvVersion ??= v || null;
  if (tvStale && !tvBusy()) location.reload();
}

/** what's playing on this TV, if anything: a video on the page, else the dock */
function tvPlayer() {
  const v = [...document.querySelectorAll("#view video, #mini video")].find(tvShown); // a film, a video, a saved or private one, or one small in the corner
  return v || (dock.queue.length ? dock.audio : null);
}
/** not to be reloaded now: a song playing, or a film or video open, paused or not (it keeps its place until it is left) */
const tvBusy = (p = tvPlayer()) => !!p && (p.tagName === "VIDEO" || !p.paused);

/** OK: press what the focus is on. A list opens as a sheet with all its choices, a box opens the keyboard, a slider is taken
    hold of: a browser's own menus want a mouse, and a phone's press can't open them */
function tvOk(el) {
  if (el?.tagName === "SELECT") tvPick(el);
  else if (el?.type === "range") tvGrip(el);
  else if (el?.matches(TV_TEXT)) tvKeyboard(el);
  else el?.click();
}

/** the one way anything changes this TV: a key (its own remote's, or a phone's), play and pause, seeking, volume,
    typing, a cast */
function tvDo(m) {
  const p = tvPlayer(), t0 = performance.now();
  tvParked = null;
  switch (m.cmd) {
    case "key":
      if (m.key !== "home" && tvScreenKey(m.key)) break; // a screen with its own keys: Home's rows, the player (tvhome.js)
      if (m.key === "back") tvBack();
      else if (m.key === "home") go("#/");
      else if (m.key === "enter") { tvMeasure(); tvOk(document.activeElement); }
      else tvMove(m.key);
      break;
    case "toggle": if (!p) tvStart(); else p.paused ? tvPlay(p) : p.pause(); break;
    case "play": p ? tvPlay(p) : tvStart(); break;
    case "pause": p?.pause(); break;
    case "seek": if (p) p.currentTime = Math.max(0, m.to ?? p.currentTime + (m.by || 0)); break;
    case "skip": if (!tvBox()) (m.by || 1) > 0 ? dockSkip() : dockBack(); else if ((m.by || 1) > 0) tvNext(); else p.currentTime = 0; break; // a film: the next episode, or its start
    case "volume": {
      const v = Math.min(1, Math.max(0, m.to ?? (p?.volume ?? dock.audio.volume) + (m.by || 0)));
      for (const el of new Set([p, dock.audio, dock.spare].filter(Boolean))) { el.volume = v; if (v > 0 && (m.by || 0) >= 0) el.muted = false; } // the dock's two players keep the same level; turning it up takes a mute off
      break;
    }
    case "mute": { const on = !(p || dock.audio).muted; for (const el of new Set([p, dock.audio, dock.spare].filter(Boolean))) el.muted = on; break; }
    case "set": { // one of the player's lists, by the number tvReport gave it
      const el = tvLists()[m.opt];
      if (el && [...el.options].some((o) => o.value === m.value)) { el.value = m.value; el.dispatchEvent(new Event("change", { bubbles: true })); }
      break;
    }
    case "sleep": tvSleepEnd = m.by < 0; tvSleep = m.by > 0 ? Date.now() + m.by * 60e3 : 0; if (tvSleepEnd) tvDoze(tvPlayer()); break; // in so many minutes; under 0: when what plays ends
    case "type": tvAwake(); tvType(m.text || "", m.key === "enter"); break;
    case "cast": tvCast(m.cast || {}); break;
    case "stop": p?.pause(); dockStop(); if (tvBox()) tvBack(); break; // a film is left, its place kept
  }
  if (m.key === "enter") setTimeout(tvLand, 80); // what was pressed is gone (Stay here, a closed question): the focus goes on to what is there
  tvActed(m, t0);
}

/** after the frame that shows what a command changed, say so: with the command's number (the server times the way
    there and back), how long acting on it took, and how long until that frame and the one after it */
let tvAck = null;
function tvActed({ n, cmd }, t0) {
  const took = performance.now() - t0;
  let said = false;
  if (!n) return tvReport(); // the TV's own remote: no phone waits for an answer (what the focus is on now goes out at the usual pace)
  const say = (t1, t2) => {
    if (said) return;
    said = true;
    tvAck = { ack: n, took: Math.round(took), ...(t2 ? { paint: Math.round(t2 - t0), frame: Math.round(t2 - t1) } : {}) };
    tvReport(true);
  };
  requestAnimationFrame((t1) => requestAnimationFrame((t2) => say(t1, t2)));
  setTimeout(say, 1000); // a page nobody sees draws no frames
}

/** play, or on a TV that blocks playing without a press, ask for one OK */
function tvPlay(p) {
  p.play().catch(() => tvRefused(p));
}

/** The browser won't start sound that nobody pressed a key for. A TV's own remote can press one; a press that comes
    from a phone doesn't count, so the remotes are told too (a kiosk's browser needs
    --autoplay-policy=no-user-gesture-required). Anything on this page that tries to play comes through here, and every
    player held back is kept (a Watch video is a picture and its sound): the first key pressed on the TV, whichever it is,
    starts them all, and from then on the browser lets the phone's presses play with sound until the page reloads. */
const tvHeld = new Set(); // every player held back (its remotes are told)
function tvRefused(p) {
  if (!p.paused) return;
  tvHeld.add(p);
  tvReport(true);
  if ($("#tvAsk")) return;
  document.body.insertAdjacentHTML("beforeend", `<div class="tvask" id="tvAsk"><button class="primary" id="tvAskGo">${ICON.play}Press OK to play</button></div>`);
  $("#tvAskGo").addEventListener("click", tvResume);
  $("#tvAskGo").focus();
}
/** a key pressed on the TV: everything held back plays, with sound */
function tvResume() {
  const held = [...tvHeld];
  tvHeld.clear();
  $("#tvAsk")?.remove();
  for (const p of held) if (p.paused) { p.muted = false; p.play().catch(() => {}); } // one with nothing to play just says so
  tvReport(true);
}
{
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { // every player on the page: a film, a video, the music dock
    const r = play.call(this);
    r?.catch((err) => { if (err.name === "NotAllowedError" && tvMe) tvRefused(this); }); // only on a TV (at /tv, or its session at any address)
    return r;
  };
  document.addEventListener("playing", (e) => { tvHeld.delete(e.target); if (!tvHeld.size) $("#tvAsk")?.remove(); }, true);
  addEventListener("keydown", (e) => { // first, before the TV's own keys: this key starts the sound instead (Back still just closes the question)
    if (!tvHeld.size || !e.isTrusted || ["GoBack", "Backspace"].includes(tvKeyName(e))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    tvResume();
  }, true);
}

const tvHex = (s) => /^[0-9a-f]{32}$/.test(s || "");
/** only what a dock item needs, from addresses Parlor serves */
const tvItem = (x) => (x && (tvHex(x.jf) || /^\/api\/jf\/music\//.test(x.src || "")) ? {
  ...(tvHex(x.jf) ? { jf: x.jf } : { src: x.src }), title: String(x.title || "").slice(0, 200), by: String(x.by || "").slice(0, 200),
  album: String(x.album || "").slice(0, 200), runtime: +x.runtime || 0, image: /^\/(?!\/)/.test(x.image || "") ? x.image : null,
  keep: !!x.keep, href: /^#\//.test(x.href || "") ? x.href : "#/" } : null);

function tvCast(c) {
  const at = Math.floor(+c.at || 0);
  if (c.kind === "jf" && tvHex(c.id)) return go(`#/jf/play/${c.id}${at ? `/${at}` : ""}`);
  if (c.kind === "yt" && /^[\w-]{11}$/.test(c.id || "")) return go(`#/watch/${c.id}${at ? `/${at}` : ""}`);
  if (c.kind === "item" && tvHex(c.id)) return go(`#/jf/item/${c.id}`); // a show's page: the episode is picked there
  if (c.kind === "queue") {
    const items = (c.items || []).map(tvItem).filter(Boolean);
    if (items.length) dockPlay(items, Math.max(0, Math.min(+c.id || 0, items.length - 1)), false);
  }
}

/** the lists a player offers (sound, subtitles, quality), in the order a remote numbers them */
const tvLists = () => [...document.querySelectorAll("#view .ptools select")].filter((el) => !el.hidden && !el.disabled && el.options.length > 1);
const tvCut = (s, n = 60) => String(s || "").trim().replace(/\s+/g, " ").slice(0, n);
/** what the focus is on, for a phone that mirrors this screen: Home's tile with its picture, else the name of the button or link */
function tvFocused() {
  const x = $("#tvhStack") && TVH.rows[TVH.r]?.items[TVH.at[TVH.key]], el = document.activeElement;
  if (x && el?.closest("#tvhStack")) return { title: tvCut(x.title), image: x.img || "", kind: x.kind };
  const title = el && el !== document.body ? tvCut(el.getAttribute("aria-label") || el.title || el.textContent) : "";
  return title ? { title } : null;
}
let tvSleep = 0, tvSleepVolume = null, tvSleepEnd = false; // when this TV pauses and goes dark by itself (a remote's sleep timer); the volume it had before the fade; whether that moment is the end of what plays

/** playing a while with no sound decoded: a sound track this browser can't play (Chromium counts what it decoded; a
    Watch video's sound is its own player) */
function tvSilent(p) {
  const snd = p?.id === "video" && $("#audio")?.getAttribute("src") ? $("#audio") : p;
  return !!p && !p.paused && p.currentTime > 4 && !snd.muted && snd.volume > 0 && snd.webkitAudioDecodedByteCount === 0;
}
/** what this TV is doing, for its remotes: at most twice a second, and on every change */
let tvSaid = 0, tvSayTimer = 0;
function tvReport(now = false) {
  if (!tvMe) return;
  clearTimeout(tvSayTimer);
  if (!now && Date.now() - tvSaid < 500) { tvSayTimer = setTimeout(() => tvReport(true), 500); return; }
  tvSaid = Date.now();
  for (const h of tvHeld) if (!h.paused || (h.isConnected === false && h !== dock.audio && h !== dock.spare)) tvHeld.delete(h); // playing (the music dock's player isn't on the page: its "playing" isn't heard there), or its page was left
  if (!tvHeld.size) $("#tvAsk")?.remove();
  const p = tvPlayer(), x = p === dock.audio ? dock.queue[dock.at] : null;
  const state = {
    page: location.hash || "#/", title: x?.title || (p ? (p.closest("#mini") || document).querySelector(".vinfo h1, .jplay h1, .offline-video h1, .hero h1")?.textContent || "" : ""),
    by: x?.by || "", kind: p ? (p === dock.audio ? "audio" : "video") : null, playing: !!p && !p.paused, at: p ? Math.floor(p.currentTime || 0) : 0,
    length: p && isFinite(p.duration) ? Math.floor(p.duration) : 0, volume: p ? Math.round(p.volume * 100) / 100 : 1,
    ...(p?.muted ? { muted: true } : {}), ...(tvHeld.size ? { blocked: true } : {}), ...(tvSilent(p) ? { silent: true } : {}), ...tvAck,
    image: x?.image || (p && p !== dock.audio ? p.getAttribute("poster") : "") || "", // its picture, and below: is it still loading, does the screen want text, when it sleeps
    ...(p && !p.paused && p.readyState < 3 ? { waiting: true } : {}), ...(tvTyping || document.activeElement?.matches?.(TV_TEXT) || $("#tvSearch") ? { input: true } : {}),
    ...(tvSleep ? { sleep: Math.round(tvSleep / 1000) } : {}), ...(tvSleepEnd ? { sleepEnd: true } : {}),
  };
  const focus = p && !p.paused ? null : tvFocused(); // while something plays, that is what the screen shows
  if (focus) state.focus = focus;
  const lists = p && p !== dock.audio ? tvLists().map((el) => ({ name: tvCut(el.getAttribute("aria-label"), 30), value: el.value, all: [...el.options].slice(0, 30).map((o) => [o.value, tvCut(o.textContent, 40)]) })) : [];
  if (lists.length && JSON.stringify(lists).length < 2600) state.lists = lists; // the server takes 4000 characters in all
  tvAck = null;
  post("/api/tv/state", { state }).catch(() => {});
}
for (const k of ["play", "pause", "seeked", "volumechange", "loadedmetadata", "waiting", "playing"]) document.addEventListener(k, () => tvReport(), true);
addEventListener("hashchange", () => tvReport());
setInterval(() => { // idle, every 10 s: still on
  if (!tvMe) return;
  const playing = tvPlayer() && !tvPlayer().paused;
  if (tvStale && !tvBusy()) return location.reload();
  if (tvSleep || tvSleepEnd) tvDoze(tvPlayer());
  if (playing || Date.now() - tvSaid > 10000) tvReport();
}, 2000);

/** a remote's sleep timer: the sound fades over the last half minute, then whatever plays pauses (its place is kept)
    and the screen goes dark */
function tvDoze(p) {
  if (tvSleepEnd) { // the end of what plays: that moment moves with every pause and jump
    if (!p || !isFinite(p.duration)) { tvSleepEnd = false; tvSleep = 0; return tvReport(); } // nothing with an end is playing: there is nothing to wait for
    tvSleep = Date.now() + Math.max(0, (p.duration - p.currentTime) / (p.playbackRate || 1) - 2.5) * 1000; // a look early (they come every 2 s): before the next episode starts itself
    if (p.paused) return;
  }
  const left = tvSleep - Date.now();
  if (left > 30e3) return;
  if (left > 0) { if (p) { tvSleepVolume ??= p.volume; p.volume = tvSleepVolume * (left / 30e3); } return; }
  tvSleep = 0;
  tvSleepEnd = false;
  if (p) { p.pause(); if (tvSleepVolume != null) p.volume = tvSleepVolume; }
  tvSleepVolume = null;
  tvIdle();
  tvReport(true);
}
