/* A phone or a computer and the house's TVs: TVs (#/tvs) to add one by its code, a remote for each (a touchpad, what
   plays with a line to drag, volume, a box that types on the TV or searches from here, who is watching), On TV on films,
   episodes, videos, albums and songs, and the TV sets themselves (power, input, volume, their own player) for the
   accounts an admin gave them to. Every command to a TV showing Parlor goes through tvSend. tv.js is the TV's side;
   tv.py, tvhw.py and cast.py are the server's. */

let tvKnown = [], tvSets = []; // this account's paired TVs; the TV sets that play a film in their own player (cast.py)

/** after sign-in, on anything but a TV: which TVs there are, so On TV shows where it can do something */
let tvHeard = 0; // how often the list was read since: a slow first answer never wipes out a TV paired meanwhile
async function remoteBoot() {
  const heard = tvHeard, [tvs, sets] = await Promise.all([api("/api/tv").then((r) => r.tvs, () => []), api("/api/tv/hw").then((r) => r.sets.filter((x) => x.plays), () => [])]);
  if (heard === tvHeard) tvKnown = tvs;
  tvSets = sets;
  document.querySelectorAll(".ontv").forEach((b) => { b.hidden = !(tvKnown.length || tvSets.length); });
  tvBar();
}

page("tvs", showTvs, "settings");

async function showTvs(t, [id, all] = []) {
  if (onTv() && await tvSelf()) return location.replace("#/tvremote"); // a TV is worked, it doesn't work others: here a phone is added to it
  if (id && /^\d+$/.test(id)) return showRemote(t, +id, all === "all");
  const { tvs } = await api("/api/tv");
  if (t !== ticket) return;
  tvKnown = tvs;
  tvHeard++;
  tvBar();
  const now = (x) => (!x.online ? "Off, or not showing Parlor" : x.state?.title ? `${x.state.playing ? "Playing" : "Paused"}: ${x.state.title}` : "On");
  paint(t, `<section class="home"><h1>TVs</h1>${subnav()}</section><div class="wrap tvs-page">
      ${tvs.length ? `<ul class="tvrows">${tvs.map((x) => tvRow({ href: `#/tvs/${x.id}`, on: x.online, name: x.name, now: now(x), menu: `data-tv-menu="${x.id}"` })).join("")}</ul>
        <button class="ghost" id="tvAddOpen">${ICON.plus}Add a TV</button>`
        : stateBox({ icon: ICON.screen, title: "No TVs yet", text: "Play things on a TV and work it from here, like a remote. Someone else's TV shows here once they add you to it.", action: `<button class="primary" id="tvAddOpen">Add a TV</button>` })}
      <section class="panel rhw" id="rHw" hidden></section>
    </div>`);
  $("#tvAddOpen").addEventListener("click", () => tvAdd());
  api("/api/tv/hw").then(({ sets }) => t === ticket && drawHw(0, sets), () => {});  // the sets themselves need no paired screen
  if (id === "pair" && all) tvAdd(all, true); // the TV's square was scanned: only its name is left to type
  if (id === "link" && all) tvLink(all).catch((err) => toast(err.message)); // a TV's Add a remote square, scanned (after signing in, if this phone wasn't): asked first, by name
}

/** one TV in a list: the row is its remote, ⋯ is the rest */
const tvRow = ({ href, on, name, now, menu, icon = ICON.screen }) => `<li><${href ? `a href="${href}"` : `button ${menu}`} class="tvrow"><span class="ic">${icon}<span class="dot${on ? " on" : ""}"></span></span><span class="tw"><b>${esc(name)}</b><small>${esc(now)}</small></span>${href ? "" : `<span class="tm">${ICON.more}</span>`}</${href ? "a" : "button"}>${
  href ? `<button class="icon-btn" ${menu} aria-haspopup="dialog" aria-label="More for ${esc(name)}">${ICON.more}</button>` : ""}</li>`;

/** what else a TV's owner, or a guest of it, can do */
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-tv-menu]"), x = b && tvKnown.find((y) => y.id === +b.dataset.tvMenu);
  if (!x) return;
  const off = (g) => sure(`Take ${g.name} off ${x.name}?`, "They can't work it or be picked on it until they're added again.", "Take off", () => del(`/api/tv/${x.id}/remotes/${g.id}`).then(route, (err) => toast(err.message)));
  sheet({ title: x.name, items: [
    [ICON.tv, "Remote", `#/tvs/${x.id}`],
    ...(x.remotes && ME?.admin ? [[ICON.plus, "Add a person", () => tvAddPerson(x)]] : []),
    ...(x.remotes || []).map((g) => [ICON.user, `Take ${g.name} off`, () => off(g)]),
    x.linked ? [ICON.x, "Take yourself off it", () => sure(`Take yourself off ${x.name}?`, "This account can't work it any more. The code it shows adds you again.", "Take off", () => del(`/api/tv/${x.id}/remotes/${ME.id}`).then(route, (err) => toast(err.message))), true]
      : [ICON.trash, "Unpair", () => tvUnpair(x.id, x.name), true],
  ] });
});
const tvUnpair = (id, name, all = "") => sure(`Unpair ${name}?`, "It signs out and shows a code. Pairing it again takes that code.", "Unpair", () => del(`/api/tv/${id}${all}`).then(route, (err) => toast(err.message)));

/** an admin's own TV: a person added by name, no code read off the TV */
async function tvAddPerson(x) {
  const people = await api(`/api/tv/${x.id}/addable`).then((r) => r.people, () => []);
  if (!people.length) return toast("Everyone here can use it already");
  sheet({ title: `Who else may use ${x.name}?`, items: people.map((p) => [avatar(p.name), p.name, () => sure(`Let ${p.name} use ${x.name}?`, "Their phone works it as a remote, and it can act as them when they're picked in Who's watching.", "Let them",
    () => post(`/api/tv/${x.id}/remotes`, { user_id: p.id }).then(() => { toast(`${p.name} can use it now`); route(); }, (err) => toast(err.message)), { danger: false })]) });
}

/** Add a TV: one code. A TV that is on already takes this account as a remote; a new one is asked its name */
function tvAdd(code = "", fresh = false) {
  const d = sheet({ id: "tvAddSheet", label: "Add a TV", html: `<form id="tvAdd"><h2>Add a TV</h2>
    <ol class="tvadd-ways"><li><b>A new TV:</b> open <b class="addr">${esc((SERVER || location.origin).replace(/^https?:\/\//, ""))}/tv</b> in its browser, or the Android app on it.</li>
      <li><b>Already open on the TV?</b> There, choose <b>You</b>, then <b>Add a remote</b>.</li></ol>
    <label class="field"><span>The code on its screen</span><input id="tvAddCode" maxlength="20" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD EFGH" required value="${esc(code.toUpperCase().slice(0, 9))}"></label>
    <label class="field" id="tvAddNew"${fresh ? "" : " hidden"}><span>A new TV. What is it called?</span><input id="tvAddName" maxlength="60" placeholder="Living room"></label>
    <p class="tvadd-care"><b>Only add a TV you see in front of you${code ? ", with this very code on its screen" : ""}.</b> It signs in as you: your history, your libraries.</p>
    <p class="err" id="tvAddSaid" role="alert"></p>
    <div class="actions"><button type="button" class="ghost" data-no>Cancel</button><button class="primary small">Add</button></div></form>` });
  const said = (text) => { $("#tvAddSaid").textContent = text; };
  $("[data-no]", d).addEventListener("click", () => d.close());
  $(fresh ? "#tvAddName" : "#tvAddCode").focus();
  $("#tvAddCode").addEventListener("input", () => said(""));
  $("#tvAdd").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("#tvAddName").value.trim(), code = $("#tvAddCode").value, asked = !$("#tvAddNew").hidden;
    if (!asked) try {
      return await tvLink(code, () => d.close()); // a TV that is on already, adding this account
    } catch (err) { if (err.status !== 404) return said(err.message); }
    $("#tvAddNew").hidden = false;
    if (!name) { if (asked) said("Give it a name first."); return $("#tvAddName").focus(); }
    try {
      const r = await post("/api/tv/pair", { code, name });
      d.close();
      toast(`${r.name} is yours: it signs in by itself in a moment`);
      remoteBoot(); // known at once: On TV and Play on TV show everywhere
      setTimeout(() => { // the TV has signed in by now, and only then is it in the list: wherever this phone is, it hears of it
        if (/^#\/tvs($|\/pair)/.test(location.hash)) location.hash === "#/tvs" ? route() : location.replace("#/tvs");
        else remoteBoot();
      }, 2500);
    } catch (err) { said(err.message); }
  });
}

/** add this account to a TV that is on, by the code it shows (Add a remote), then open its remote. A link can come from
    anyone: say whose TV it is and ask, never add in one tap */
async function tvLink(code, found) {
  const { tv } = await post("/api/tv/link", { code, peek: true });
  found?.();
  sure(`Add yourself to ${tv.owner}'s TV “${tv.name}”?`, "This phone works it as a remote, and when you're picked in its Who's watching the TV acts as you: your history, your libraries. Only say yes to a TV in front of you.", "Add me", () =>
    post("/api/tv/link", { code }).then((r) => { toast(`This phone works ${r.tv.name} now`); remoteBoot(); location.replace(`#/tvs/${r.tv.id}`); }, (err) => toast(err.message)), { danger: false });
}

let remote = null;
const R_KEYS = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="6" width="19" height="12.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8.5 14.5h7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const chev = (deg) => ICON.chev.replace("<svg", `<svg style="rotate:${deg}deg"`);
const R_MUTE = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z" fill="currentColor"/><path d="m16 9.5 4.5 5m0-5-4.5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const R_SHAKE = [{ translate: "0" }, { translate: "-6px" }, { translate: "6px" }, { translate: "-3px" }, { translate: "0" }]; // a press that didn't get there
/** a person's round picture: their initial on a colour of their own (from the name, so it is the same on every screen) */
const avatar = (name) => `<span class="avatar" style="--h:${[...String(name)].reduce((n, c) => (n * 31 + c.codePointAt(0)) % 360, 7)}" aria-hidden="true">${esc([...String(name).trim()][0]?.toUpperCase() || "?")}</span>`;
const TV_PLACES = [["#/tvsearch", "Search"], ["#/search", "Search"], ["#/jf", "Library"], ["#/watch", "Watch"], ["#/yt", "Watch"], ["#/live", "Live"], ["#/music", "Music"], ["#/library", "Music"],
  ["#/request", "Request"], ["#/games", "Games"], ["#/who", "Who's watching"], ["#/settings", "Settings"]];
const tvPlace = (hash = "") => TV_PLACES.find(([h]) => hash.startsWith(h))?.[1] || "Home"; // where a TV is, in a word
const tvOwn = (url) => (/^\/(?![/\\])/.test(url || "") ? url : ""); // a picture a TV names: only from Parlor itself (not //host, nor /\host, which a browser reads alike)
/** send only the newest value while an earlier one is still on its way (a slider being dragged, a box being typed in) */
const latest = (send) => {
  let busy = false, next = null;
  const go = async (v) => {
    if (busy) { next = [v]; return; }
    busy = true;
    await send(v);
    busy = false;
    if (next) { const [n] = next; next = null; go(n); }
  };
  return go;
};

/** #/remote (the app's shortcut): the remote of the TV that is on, else of the one used last */
page("remote", async (t) => {
  const { tvs } = await api("/api/tv");
  if (t !== ticket) return;
  const last = pref("tvLast"), x = tvs.find((x) => x.online && x.id === last) || tvs.find((x) => x.online) || tvs.find((x) => x.id === last) || tvs[0];
  location.replace(x ? `#/tvs/${x.id}` : "#/tvs");
}, "settings");

async function showRemote(t, id, everyone) {
  remote?.end();
  setPref("tvLast", id);
  paint(t, `<div class="wrap remote" id="remote" data-tv="${id}">
    <header class="rhead"><h1 id="rName">${esc(tvKnown.find((x) => x.id === id)?.name || "TV")}</h1>
      <span class="dot" id="rDot"></span><span class="rsaid"><span id="rStatus">Connecting…</span><span class="dim" id="rAs"></span></span>
      <span class="rothers" id="rOthers" title="Another TV" hidden>${ICON.screen}<select id="rTvs" aria-label="Another TV"></select></span><button class="who" id="rWho" hidden></button>
      <button class="icon-btn" id="rMoreOpen" aria-haspopup="dialog" aria-label="More for this TV">${ICON.more}</button></header>
    <div class="rnow" id="rNow" aria-live="polite"><img id="rArt" alt="" hidden>
      <div class="rtitle"><small class="dim" id="rWhere"></small><b id="rTitle">Nothing playing</b><span class="dim" id="rBy"></span></div>
      <div class="rline" id="rLine"><span id="rAt">0:00</span><input type="range" id="rSeek" min="0" max="0" value="0" step="1" disabled aria-label="Where it is: drag to jump"><span id="rLen">0:00</span></div></div>
    <p class="rwarn" id="rWarn" role="alert" hidden></p>
    <div class="pad" id="rPad" tabindex="0" role="group" aria-label="Touchpad: swipe for the arrows and rest to keep going, tap for OK, tap an edge for one step that way. Arrow keys and Enter work too.">
      <span class="edge up">${chev(-90)}</span><span class="edge right">${chev(0)}</span><span class="edge down">${chev(90)}</span><span class="edge left">${chev(180)}</span>
      <span class="padok" aria-hidden="true">OK</span><i class="padtouch" aria-hidden="true"></i>
      <span class="vh">${[["up", "Up"], ["left", "Left"], ["enter", "OK"], ["right", "Right"], ["down", "Down"]].map(([k, l]) => `<button tabindex="-1" data-r="key:${k}">${l}</button>`).join("")}</span>
    </div>
    <div class="rkeys"><button class="act" data-r="key:back">${chev(180)}<span>Back</span></button><button class="act" data-r="key:home">${ICON.home}<span>Home</span></button>
      <button class="act" id="rFindOpen" aria-haspopup="dialog">${ICON.find}<span>Search</span></button></div>
    <div class="rplay">
      <button class="icon-btn" data-r="skip:-1" aria-label="Previous, or from the start">${ICON.prev}</button>
      <button class="icon-btn" data-r="seek:-10" aria-label="Back 10 seconds">−10</button>
      <button class="icon-btn big" data-r="toggle" id="rToggle" aria-label="Play or pause">${ICON.play}</button>
      <button class="icon-btn" data-r="seek:10" aria-label="Forward 10 seconds">+10</button>
      <button class="icon-btn" data-r="skip:1" aria-label="Next">${ICON.next}</button>
    </div>
    <div class="rvol"><button class="icon-btn" data-r="mute" id="rMute" aria-label="Mute" aria-pressed="false">${R_MUTE}</button>
      <button class="icon-btn" data-r="volume:-0.1" aria-label="Quieter">−</button>
      <input type="range" id="rVolume" min="0" max="100" value="100" aria-label="Volume">
      <button class="icon-btn" data-r="volume:0.1" aria-label="Louder">+</button><span class="vh" id="rVol">100%</span></div>
    <dialog class="sheet rfind" id="rFind" aria-label="Search, or type on the TV">
      <form id="rType"><input class="input" id="rText" maxlength="200" placeholder="A film or a show" aria-label="Search, or type on the TV" autocomplete="off" enterkeyhint="send"><button class="primary small">Send</button></form>
      <p class="dim" id="rFindSay"></p><ul class="rfound" id="rFound" hidden></ul></dialog>
    <dialog class="sheet" id="rMore" aria-label="More for this TV">
      <div class="sheet-head"><strong id="rMoreName"></strong></div>
      <div class="sheet-list"><button type="button" id="rHold" aria-pressed="false" hidden>${ICON.lock}<span>Only I control it for now</span></button>
        <a id="rHere" hidden>${ICON.play}<span>Continue on this phone</span></a><button type="button" data-r="stop">${ICON.x}<span>Stop playing</span></button><a href="#/tvs">${ICON.screen}<span>All TVs</span></a></div>
      <div class="rfields"><div id="rLists"></div>
        <label class="field"><span>Sleep timer</span><select id="rSleep"><option value="0">Off</option><option value="-1">When this ends</option>${[15, 30, 45, 60, 90, 120].map((m) => `<option value="${m}">In ${m} minutes</option>`).join("")}</select>
          <small id="rSleepAt"></small></label></div>
      <div class="rhw" id="rHw" hidden></div><p class="dim rlag" id="rLag"></p></dialog>
  </div>`);
  const fill = (el) => el.style.setProperty("--at", `${el.max > 0 ? (100 * el.value) / el.max : 0}%`); // how much of a line is coloured
  const all = everyone ? "?everyone=true" : ""; // an admin's remote from Settings → TVs
  const gone = new AbortController();
  const r = (remote = { id, all, stream: new EventSource(`/api/tv/events${all}`), tv: null, heardAt: Date.now() });
  r.end = () => { r.stream.close(); clearInterval(r.timer); gone.abort(); };
  /** where it is now: what the TV last said, and the seconds since while it plays */
  r.now = () => {
    const s = r.tv?.state || {};
    return Math.min(s.length || Infinity, (s.at || 0) + (s.playing && !s.waiting ? (Date.now() - r.heardAt) / 1000 : 0));
  };
  const tick = () => {
    if (r.seeking) return;
    const seek = $("#rSeek"), length = r.tv?.state?.length || 0, at = r.now();
    seek.max = length;
    seek.disabled = !length;
    seek.value = at;
    fill(seek);
    $("#rAt").textContent = clock(at);
    $("#rLen").textContent = clock(length);
  };
  r.timer = setInterval(() => (t === ticket && $("#remote") ? tick() : r.end()), 500);
  const draw = (r.draw = () => {
    if (t !== ticket || !$("#remote")) return;
    const x = r.tv, s = x?.state || {}, on = !!x?.online, f = (!s.title && s.focus) || null, at = String(s.page || ""); // nothing playing: what the TV's focus is on
    if (r.heard && $("#rName").textContent !== (x?.name || "TV")) { $("#rName").textContent = x?.name || "TV"; barTitle(); } // the bar says which TV this is
    $("#rMoreName").textContent = x?.name || "TV";
    $("#rDot").className = `dot${on ? " on" : ""}`;
    $("#remote").classList.toggle("off", !on);
    $("#remote").classList.toggle("idle", !s.title);
    if (s.lag != null) { r.lag = s.lag; r.ack = s.ack; } // the last press the TV answered: its number, and the time from the server to the TV's frame and back
    $("#rStatus").textContent = !navigator.onLine ? "This device is offline" : r.lost ? "Can't reach Parlor: trying again…" : !x ? (r.heard ? "Not paired any more" : "Connecting…")
      : !on ? "Off" : !s.page ? "On, starting" : r.lag > 400 ? "On, slow to answer" : "On";
    $("#rAs").textContent = on && !r.lost && r.as ? ` · ${r.as} is watching` : "";
    $("#rLag").textContent = r.lag == null ? "" : `It answers in ${r.lag < 1000 ? `${r.lag} ms` : `${(r.lag / 1000).toFixed(1)} s`}.`;
    $("#rWhere").textContent = !on ? "" : s.title ? (s.waiting ? "Loading…" : s.playing ? "Playing" : "Paused") : `On its screen${f?.title === tvPlace(at) ? "" : `: ${tvPlace(at)}`}`;
    $("#rTitle").textContent = on || s.title ? s.title || f?.title || "Nothing playing" : "";
    $("#rBy").textContent = !on && x ? "It is off, or not showing Parlor. It comes back here by itself." : s.by || (f && f.kind) || "";
    $("#rLine").hidden = !s.title;
    const art = tvOwn(s.title ? s.image : f?.image), img = $("#rArt");
    if (img.dataset.src !== art) { img.dataset.src = art; img.hidden = !art; if (art) img.src = art; }
    $("#rWarn").hidden = !(s.blocked || s.muted || s.silent);
    $("#rWarn").textContent = s.blocked ? "The TV's browser is holding this back until a key is pressed on the TV itself. A browser left running as a TV needs --autoplay-policy=no-user-gesture-required."
      : s.muted ? "The sound is muted on the TV's page: press + to turn it on."
      : s.silent ? "The TV plays this without sound: its browser can't play this sound track, or it has none. A film's other sound track, or Parlor's Quality menu (it converts), may play." : "";
    $("#remote").classList.toggle("warns", !$("#rWarn").hidden);
    $("#rToggle").innerHTML = s.playing ? ICON.pause : ICON.play;
    $("#rToggle").setAttribute("aria-label", s.playing ? "Pause" : "Play");
    const volume = Math.round((s.volume ?? 1) * 100);
    if (!r.sliding) { $("#rVolume").value = volume; fill($("#rVolume")); }
    $("#rVol").textContent = s.muted ? "Muted" : `${volume}%`;
    $("#rMute").setAttribute("aria-pressed", String(!!s.muted));
    const offered = (Array.isArray(s.lists) ? s.lists : []).filter((l) => Array.isArray(l?.all) && l.all.every(Array.isArray));
    const lists = JSON.stringify(offered); // the player's own choices: sound, subtitles, quality
    if (lists !== r.lists && !$("#rLists select:focus")) {
      r.lists = lists;
      $("#rLists").innerHTML = offered.map((l, i) => `<label class="field"><span>${esc(l.name)}</span><select data-opt="${i}">${l.all.map(([v, n]) => `<option value="${esc(v)}"${v === l.value ? " selected" : ""}>${esc(n)}</option>`).join("")}</select></label>`).join("");
    }
    if (document.activeElement !== $("#rSleep") && (!s.sleep || s.sleepEnd)) $("#rSleep").value = s.sleepEnd ? "-1" : "0";
    $("#rSleep option[value='-1']").disabled = !s.length; // nothing with an end is playing
    const sleepAt = s.sleep && new Date(s.sleep * 1000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    $("#rSleepAt").textContent = s.sleepEnd ? `The TV goes dark when this ends, about ${sleepAt}.` : s.sleep ? `The TV pauses and goes dark at ${sleepAt}.` : "";
    const typing = !!s.input; // the TV has a box open: what is typed here shows there
    $("#rFindOpen").classList.toggle("on", typing);
    if ($("#rFindOpen").dataset.typing !== String(typing)) { $("#rFindOpen").dataset.typing = typing; $("#rFindOpen").innerHTML = `${typing ? R_KEYS : ICON.find}<span>${typing ? "Type" : "Search"}</span>`; }
    $("#rFindSay").textContent = typing ? "It shows on the TV as you type." : `Tap a title and it plays on ${x?.name || "the TV"}. Send looks for the words on the TV itself.`;
    $("#rText").placeholder = typing ? "Type on the TV" : "A film or a show";
    const here = on && s.kind === "video" && /^#\/(jf\/play\/[0-9a-f]{32}|watch\/[\w-]{11})/.exec(at); // a film or a video: this phone can carry on with it
    const h = x?.hold, mine = !!h && !!ME && h.id === ME.id, outranks = everyone || x?.user_id === ME?.id; // one person keeps the remote; the owner outranks
    $("#rHold span").textContent = mine ? "You have the remote · let go" : h ? `${h.name} has the remote${outranks ? " · take it" : ""}` : "Only I control it for now";
    if (on && h) $("#rAs").textContent = mine ? " · only you have the remote" : ` · ${h.name} has the remote`;
    $("#rHold").setAttribute("aria-pressed", String(mine));
    $("#rHold").disabled = !!h && !mine && !outranks;
    $("#remote").classList.toggle("held", !!h && !mine && !outranks);
    $("#rHere").hidden = !here;
    if (here) $("#rHere").href = `${here[0]}/${Math.max(0, Math.floor(r.now()) - 3)}`;
    tvLock(`tv${id}`, tvNow(x), tvActs(id, all));
    tick();
  });
  /** who the TV is acting as, when its household has more than one person */
  const who = async () => {
    const p = await api(`/api/tv/${id}/people${all}`).catch(() => null);
    if (t !== ticket || !$("#rWho") || !p) return;
    $("#rHold").hidden = p.people.length < 2; // keeping the remote matters once someone else can work it
    if (p.people.length < 2) return;
    const now = p.people.find((x) => x.id === p.viewer) || p.people.find((x) => x.owner) || p.people[0];
    r.as = now.name;
    draw();
    $("#rWho").hidden = false;
    $("#rWho").innerHTML = `${avatar(now.name)}<span class="vh">Watching as ${esc(now.name)}: change who</span>`;
    $("#rWho").title = `Watching as ${now.name}`;
    $("#rWho").onclick = () => whoAsk(id, p.people, now.id, all);
  };
  r.stream.onmessage = (e) => {
    if (t !== ticket || !$("#remote")) return r.end(); // it answered after the page was left
    const m = JSON.parse(e.data);
    Object.assign(r, { lost: false, heard: true });
    if (m.type === "tvs") {
      r.tv = m.tvs.find((x) => x.id === id) || null;
      r.heardAt = Date.now();
      const tvs = $("#rTvs"); // more than one TV: the others are one press away
      $("#rOthers").hidden = m.tvs.length < 2;
      tvs.innerHTML = m.tvs.map((x) => `<option value="${x.id}"${x.id === id ? " selected" : ""}>${esc(x.name)}${x.online ? "" : " (off)"}</option>`).join("");
    } else if (m.tv !== id || !r.tv) return;
    else if (m.type === "online") r.tv.online = true;
    else if (m.type === "offline") r.tv.online = false;
    else if (m.type === "state") { r.tv.state = m.state; r.heardAt = Date.now(); } // on or off is the server's word alone: a TV whose stream dropped still says what it shows
    else if (m.type === "viewer" || m.type === "people") who(); // someone switched who's watching, or was added or taken off
    else if (m.type === "hold") r.tv.hold = m.hold;
    else if (m.type === "gone") r.tv = null;
    draw();
  };
  r.stream.onerror = () => {
    if (t !== ticket) return;
    r.lost = true;
    draw();
    if (r.stream.readyState === EventSource.CLOSED) setTimeout(() => t === ticket && route(), 5000); // refused: start again
  };
  r.stream.onopen = () => { r.lost = false; draw(); };
  addEventListener("hashchange", r.end, { once: true });
  for (const k of ["online", "offline"]) addEventListener(k, draw, { signal: gone.signal });
  const send = (body) => tvSend(id, body, all);
  touchpad(byId("rPad"), (key) => send({ cmd: "key", key }));
  for (const [open, sel] of [["#rMoreOpen", "#rMore"], ["#rFindOpen", "#rFind"]]) $(open).addEventListener("click", () => { $(sel).showModal(); if (sel === "#rFind") $("#rText").focus(); else if (matchMedia("(hover: none)").matches) $(sel).focus(); });
  const found = (says) => { $("#rText").value = ""; $("#rFound").hidden = true; $("#rFind").close(); toast(says); };
  $("#rHold").addEventListener("click", () => post(`/api/tv/${id}/hold${all}`, { on: !(r.tv?.hold && ME && r.tv.hold.id === ME.id) })
    .then((got) => { if (r.tv) r.tv.hold = got.hold; draw(); }, (err) => toast(err.message)));
  who();
  api("/api/tv/hw").then(({ sets }) => t === ticket && drawHw(id, sets), () => {});
  $("#rTvs").addEventListener("change", (e) => go(`#/tvs/${e.target.value}${everyone ? "/all" : ""}`));
  // where it is: dragged, the time under the thumb shows; let go, the TV jumps there
  $("#rSeek").addEventListener("input", (e) => { r.seeking = true; fill(e.target); $("#rAt").textContent = clock(+e.target.value); });
  $("#rSeek").addEventListener("change", (e) => {
    const s = r.tv?.state;
    if (s) { s.at = +e.target.value; r.heardAt = Date.now(); }
    r.seeking = false;
    send({ cmd: "seek", to: +e.target.value });
  });
  const volume = latest((v) => send({ cmd: "volume", to: v / 100 }));
  $("#rVolume").addEventListener("input", (e) => { r.sliding = true; $("#rVol").textContent = `${e.target.value}%`; fill(e.target); volume(+e.target.value); });
  $("#rVolume").addEventListener("change", () => { r.sliding = false; });
  // the text box: the TV's keyboard while the TV has a box of its own open; otherwise a search here, whose answers play there
  const typed = latest((text) => tvSend(id, { cmd: "type", text }, all, true)); // letter by letter: no notice for each
  let finding = 0;
  $("#rText").addEventListener("input", (e) => {
    const q = e.target.value;
    clearTimeout(finding);
    if (r.tv?.state?.input) { $("#rFound").hidden = true; return typed(q); }
    finding = setTimeout(() => remoteFind(t, q.trim()), 250);
  });
  $("#rType").addEventListener("submit", (e) => {
    e.preventDefault();
    clearTimeout(finding);
    send({ cmd: "type", text: $("#rText").value, key: "enter" }).then((ok) => { if (ok) found("Sent to the TV"); });
  });
  $("#rFound").addEventListener("click", (e) => {
    const show = e.target.closest("[data-rshow], [data-season]");
    if (show) return remoteShow(show.dataset.rshow || show.dataset.of, show.dataset.season);
    const b = e.target.closest("[data-found]");
    if (!b) return;
    const [kind, item] = b.dataset.found.split(":");
    send({ cmd: "cast", cast: { kind, id: item } }).then((ok) => { if (ok) found(kind === "item" ? "Opened on the TV" : "Playing on the TV"); });
  });
  $("#rMore").addEventListener("change", (e) => {
    if (e.target.dataset.opt) send({ cmd: "set", opt: +e.target.dataset.opt, value: e.target.value });
    else if (e.target.id === "rSleep") send({ cmd: "sleep", by: +e.target.value }).then((ok) => ok && +e.target.value && toast(+e.target.value < 0 ? "The TV sleeps when this ends" : `The TV sleeps in ${e.target.value} minutes`));
  });
  $("#rHere").addEventListener("click", () => send({ cmd: "pause" })); // the link opens it here, from where the TV was
}

/** the remote's quick search: titles in the library; a film or an episode plays on the TV, a show opens there */
async function remoteFind(t, q) {
  const found = q && libraryOpen() ? await api(`/api/jf/items?search=${encodeURIComponent(q)}&types=Movie,Series,Episode&limit=8`).catch(() => null) : null;
  const box = byId("rFound");
  if (t !== ticket || !box || byId("rText").value.trim() !== q) return; // typed on since
  const items = found?.items || found || [];
  box.hidden = !q || !libraryOpen();
  box.innerHTML = items.length ? items.map((x) => `<li><button type="button" ${x.type === "Series" ? `data-rshow="${esc(x.id)}"` : `data-found="jf:${esc(x.id)}"`}>${x.image ? `<img src="${esc(x.image)}" alt="" loading="lazy">` : `<i>${esc((x.series || x.name)[0])}</i>`}
      <span><b>${esc(x.type === "Episode" ? x.series || x.name : x.name)}</b><small class="dim">${esc([TVH_KIND[x.type], x.type === "Episode" ? [epCode(x), x.name].filter(Boolean).join(" · ") : x.year].filter(Boolean).join(" · "))}</small></span>
      ${x.type === "Series" ? chev(0) : ICON.play}</button></li>`).join("")
    : `<li class="dim">Nothing in the library for “${esc(q)}”. Send searches everything, on the TV.</li>`;
}

/** a show found by the quick search: its seasons and their episodes on the phone, on the season of its next episode;
    the episode picked plays on the TV, and Open on the TV opens the show's page there */
async function remoteShow(id, season) {
  const show = await api(`/api/jf/item/${encodeURIComponent(id)}`).catch(() => null);
  const seasons = show?.seasons || [], s = seasons.find((x) => x.id === (season || show?.next_up?.season_id)) || seasons[0];
  const eps = s ? (await api(`/api/jf/item/${encodeURIComponent(s.id)}`).catch(() => null))?.episodes || [] : [];
  const box = byId("rFound");
  if (!box || !show) return show || toast("Couldn't open that show");
  box.innerHTML = `<li class="rshow"><b>${esc(show.name)}</b>${s ? `<div class="chips">${seasons.map((x) =>
      `<button type="button" data-season="${esc(x.id)}" data-of="${esc(id)}" aria-pressed="${x === s}">${esc(x.name)}</button>`).join("")}</div>` : ""}</li>
    ${eps.map((e) => `<li><button type="button" data-found="jf:${esc(e.id)}">${e.image ? `<img src="${esc(e.image)}" alt="" loading="lazy">` : `<i>${esc(e.index || "")}</i>`}
      <span><b>${esc(e.name)}</b><small class="dim">${esc([epCode(e), e.played ? "Watched" : ""].filter(Boolean).join(" · "))}</small></span>${ICON.play}</button></li>`).join("")}
    <li><button type="button" data-found="item:${esc(id)}"><i>${ICON.screen}</i><span><b>Open on the TV</b><small class="dim">The show's own page, to choose there</small></span>${chev(0)}</button></li>`;
}

/** Who's watching, from a phone: the people a TV can act as. Someone with a PIN is asked for it (not for their own, on
    their own phone); the TV starts again as the person picked. */
function whoAsk(tid, people, viewer, all = "") {
  const d = sheet({ id: "whoAsk", label: "Who's watching?", html: `<form method="dialog"><h2>Who's watching?</h2>
    <p class="dim">The TV shows their rows and carries on where they left off.</p>
    <div class="whos">${people.map((p) => `<button type="button" data-who="${p.id}"${p.id === viewer ? ' aria-current="true"' : ""}>${avatar(p.name)}<b>${esc(p.name)}</b>${p.pin ? `<small class="dim">${ICON.lock}PIN</small>` : ""}</button>`).join("")}</div>
    <label class="field" id="whoPinField" hidden><span id="whoPinFor"></span><input id="whoPin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" autocomplete="off"></label>
    <p class="err" id="whoSaid" role="alert" hidden></p>
    <div class="actions" hidden id="whoActs"><button type="button" class="primary small" id="whoGo">Switch</button></div></form>` });
  let chosen = null;
  const pick = async (pid, pin) => {
    const name = people.find((p) => p.id === pid).name;
    try {
      await post(`/api/tv/${tid}/viewer${all}`, { user_id: pid, ...(pin ? { pin } : {}) });
      d.close();
      toast(`The TV is ${name}'s now`);
    } catch (err) {
      const ask = err.status === 403 && !pin; // they have a PIN: ask for it
      if (ask) { chosen = pid; byId("whoPinField").hidden = byId("whoActs").hidden = false; byId("whoPinFor").textContent = `${name}'s PIN`; byId("whoPin").value = ""; byId("whoPin").focus(); }
      byId("whoSaid").hidden = ask;
      byId("whoSaid").textContent = err.message;
    }
  };
  d.addEventListener("click", (e) => {
    const b = e.target.closest("[data-who]");
    if (b) pick(+b.dataset.who);
    else if (e.target.id === "whoGo" && chosen != null) pick(chosen, byId("whoPin").value);
  });
  byId("whoPin").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); byId("whoGo").click(); } });
}

/** the TV set's own buttons on the remote (tvhw.py): power, input and its volume, for the sets an admin gave this account.
    Which set goes with which paired TV is remembered on this device. */
const HW = { power: "Power", input: "Input", voldown: "Vol −", mute: "Mute", volup: "Vol +", hdmi1: "HDMI 1", hdmi2: "HDMI 2", hdmi3: "HDMI 3", hdmi4: "HDMI 4", parlor: "Open Parlor on it" };
function drawHw(tvId, sets) {
  const box = byId("rHw");
  if (!box || !sets.length) return;
  const set = sets.find((s) => s.id === pref(`hw${tvId}`)) || sets[0];
  const row = (keys) => keys.some((k) => set.keys.includes(k)) ? `<div class="rset">${keys.filter((k) => set.keys.includes(k)).map((k) => `<button class="act" data-hw="${k}">${HW[k]}</button>`).join("")}</div>` : "";
  box.hidden = false;
  box.dataset.set = set.id;
  box.innerHTML = `<div class="rhwhead"><h3>The TV set</h3>${sets.length > 1 ? `<span class="pick"><select id="rHwSet" aria-label="Which TV set">${sets.map((s) => `<option value="${s.id}"${s === set ? " selected" : ""}>${esc(s.name)}</option>`).join("")}</select></span>` : `<span class="dim">${esc(set.name)}</span>`}</div>
    ${set.plays ? `<div class="rnow" id="hwNow" hidden aria-live="polite"><div class="rtitle"><b id="hwTitle"></b><span class="dim" id="hwState"></span></div>
      <div class="rline"><span id="hwAt">0:00</span><i id="hwLine" title="Press along the line to jump there"><b id="hwBar"></b></i><span id="hwLen">0:00</span></div>
      <div class="rplay"><button class="icon-btn" data-hwp="seek:-10" aria-label="Back 10 seconds">−10</button>
        <button class="icon-btn big" data-hwp="pause" id="hwToggle" aria-label="Pause">${ICON.pause}</button>
        <button class="icon-btn" data-hwp="seek:10" aria-label="Forward 10 seconds">+10</button><button class="ghost" data-hwp="stop">Stop</button></div></div>
      <p class="dim rnone" id="hwIdle" hidden>Press <b>On TV</b> at a film, an episode or a video to play it here.</p>` : ""}
    ${row(["power", "input"])}${row(["voldown", "mute", "volup"])}${row(["hdmi1", "hdmi2", "hdmi3", "hdmi4"])}${row(["parlor"])}`;
  byId("rHwSet")?.addEventListener("change", (e) => { setPref(`hw${tvId}`, +e.target.value); drawHw(tvId, sets); });
  hwShown = set.plays ? set.id : 0;
  if (hwShown) hwNow(hwShown);
  clearInterval(hwTimer);
  hwTimer = setInterval(hwTick, 3000);
}

/** what Parlor is playing in a TV set's own player (cast.py), asked every few seconds: the set on the remote's page, and
    the set on the lock screen (on other pages and with the screen off too, every 12 s then) */
let hwTimer = 0, hwLength = 0, hwShown = 0, hwTicks = 0;
function hwTick() {
  const held = Number(/^hw(\d+)$/.exec(tvLockKey)?.[1] || 0), page = byId("hwNow") && !document.hidden ? hwShown : 0;
  if (!byId("hwNow") && !held) return clearInterval(hwTimer);
  if (page) hwNow(page);
  if (held && held !== page && (!document.hidden || ++hwTicks % 4 === 0)) hwNow(held);
}
async function hwNow(sid) {
  const r = await api(`/api/tv/hw/${sid}/playing`).catch(() => null), p = r?.playing;
  if (r) tvLock(`hw${sid}`, p && { title: p.title, by: "", playing: p.state !== "paused", at: p.at || 0, length: p.length || 0 }, hwActs(sid));
  const box = byId("hwNow");
  if (!box || +box.closest("[data-set]").dataset.set !== sid) return; // another set's page, or none
  if (r?.said) toast(r.said);
  const shown = !box.hidden;
  box.hidden = !p;
  byId("hwIdle").hidden = !!p || !r;
  if (!p) return;
  if (!shown) box.scrollIntoView({ block: "center" });  // it sits under the pairing form: the remote is why they're here
  hwLength = p.length;
  byId("hwTitle").textContent = p.title;
  byId("hwState").textContent = { playing: "", paused: "Paused", starting: "Starting…", stopped: "Starting…" }[p.state] ?? "";
  byId("hwAt").textContent = clock(p.at);
  byId("hwLen").textContent = clock(p.length);
  byId("hwBar").style.width = p.length ? `${Math.min(100, (100 * p.at) / p.length)}%` : "0";
  const t = byId("hwToggle"), paused = p.state === "paused";
  t.dataset.hwp = paused ? "play" : "pause";
  t.innerHTML = paused ? ICON.play : ICON.pause;
  t.setAttribute("aria-label", paused ? "Play" : "Pause");
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-hwp]"), line = e.target.closest("#hwLine");
  if (!b && !(line && hwLength)) return;
  const sid = +(b || line).closest("[data-set]").dataset.set, [what, by] = b ? b.dataset.hwp.split(":") : [];
  const r = line?.getBoundingClientRect();
  const body = line ? { do: "seek", to: Math.round(hwLength * Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))) } : by ? { do: what, by: +by } : { do: what };
  post(`/api/tv/hw/${sid}/playing`, body).then(() => hwNow(sid), (err) => toast(err.message));
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-hw]");
  if (b) post(`/api/tv/hw/${b.closest("[data-set]").dataset.set}/press`, { key: b.dataset.hw }).then(() => b.dataset.hw === "parlor" // an LG's browser asks LG before it opens anything (a real C6)
    && toast("Opening Parlor. If the TV says to check its network, use On TV → (its own player)"), (err) => toast(err.message));
});

/** the remote's touchpad. A swipe is an arrow: one step after the first 22 px and one more for every 44 px, so a long
    swipe walks along a row; resting at the end of a swipe keeps going, quicker and quicker. A tap is OK; a tap on an
    edge is one step that way, and held there it keeps going. Presses reach the TV in the order they were made, and a
    network that has stopped answering never has a pile of them waiting behind it. `send(key)` answers whether it got there. */
function touchpad(el, send) {
  const dot = el.querySelector(".padtouch");
  let s = null, chain = Promise.resolve(), waiting = 0; // the touch under way; the presses on their way
  const step = (key) => {
    navigator.vibrate?.(key === "enter" ? 18 : 8);
    el.querySelector(key === "enter" ? ".padok" : `.edge.${key}`).animate([{ scale: 1.6, opacity: 1 }, { scale: 1 }], { duration: 240, easing: "ease-out" });
    if (s) s.steps++;
    if (waiting > 3) return chain;
    waiting++;
    return (chain = chain.then(() => send(key)).then((ok) => { waiting--; if (!ok) el.animate(R_SHAKE, { duration: 300 }); }));
  };
  const hold = (dir, wait) => { // the next step waits for the last one to be sent
    const held = s;
    held.timer = setTimeout(async () => {
      if (s !== held || s.dir !== dir) return;
      await step(dir);
      if (s === held && s.dir === dir) hold(dir, Math.max(110, wait * 0.72));
    }, wait);
  };
  const edge = (e) => { // the outer fifth of each side, corners left out
    const b = el.getBoundingClientRect(), x = (e.clientX - b.left) / b.width, y = (e.clientY - b.top) / b.height, mid = (v) => v > 0.2 && v < 0.8;
    return mid(x) ? (y < 0.2 ? "up" : y > 0.8 ? "down" : null) : mid(y) ? (x < 0.2 ? "left" : x > 0.8 ? "right" : null) : null;
  };
  const place = (e) => { const b = el.getBoundingClientRect(); dot.style.transform = `translate3d(${e.clientX - b.left}px,${e.clientY - b.top}px,0)`; };
  el.addEventListener("pointerdown", (e) => {
    if (e.button > 0 || e.target.closest(".vh")) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    el.focus({ preventScroll: true });
    const dir = edge(e);
    s = { x: e.clientX, y: e.clientY, t: Date.now(), steps: 0, dir, edge: dir, swiped: false, moved: false, timer: 0 };
    el.classList.add("held");
    place(e);
    if (dir) hold(dir, 450);
  });
  el.addEventListener("pointermove", (e) => {
    if (!s) return;
    place(e);
    const dx = e.clientX - s.x, dy = e.clientY - s.y, far = Math.max(Math.abs(dx), Math.abs(dy));
    if (far > 12 && !s.moved) { s.moved = true; if (s.edge) { clearTimeout(s.timer); s.dir = s.edge = null; } } // a swipe that began on an edge isn't a press on it
    if (far < (s.swiped ? 44 : 22)) return;
    const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
    clearTimeout(s.timer);
    Object.assign(s, { x: e.clientX, y: e.clientY, dir, swiped: true });
    step(dir);
    hold(dir, 420);
  });
  const end = () => {
    if (!s) return;
    clearTimeout(s.timer);
    const tap = !s.steps && !s.moved && Date.now() - s.t < 700 ? s.edge || "enter" : null;
    s = null;
    el.classList.remove("held");
    if (tap) step(tap);
  };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
  el.addEventListener("lostpointercapture", end);
}

/** the one way a phone's command goes to a TV; it says when the TV isn't there (once, not for every press of a run;
    `quiet`: not at all), and answers whether it was sent */
let tvSaidWhy = ["", 0];
function tvSend(id, body, all = "", quiet = false) {
  return post(`/api/tv/${id}/do${all}`, body).then(() => true, (err) => {
    if (!quiet && (err.message !== tvSaidWhy[0] || Date.now() - tvSaidWhy[1] > 4000)) toast(err.message);
    tvSaidWhy = [err.message, Date.now()];
    return false;
  });
}

/* ---------- the phone's lock screen: what a TV plays, with play, pause, the jumps and the seek line ---------- */

/** In the Android app, its media notification and lock screen (player.js's session: the app's own, which needs no sound
    from the phone; a browser shows one only while it plays sound itself, and a silent track would stop the phone's own
    music). One TV holds it until what it plays stops; music this phone has loaded keeps it. `key` names the TV, `now`
    says what it plays (null: nothing), `acts` are the session's actions for it. */
let tvLockKey = "", tvLockShown = "";
function tvLock(key, now, acts) {
  if (!NATIVE || dock.playing) return void (tvLockKey = tvLockShown = ""); // the music's own song and buttons are on it
  if (tvLockKey && tvLockKey !== key) return;
  if (!now) {
    if (tvLockKey) { tvLockKey = tvLockShown = ""; session.state(null); }
    return;
  }
  if (!tvLockKey) {
    tvLockKey = key;
    for (const a of ["play", "pause", "seekbackward", "seekforward", "seekto", "nexttrack", "previoustrack"]) session.action(a, acts[a] || null);
  }
  const shown = JSON.stringify([now.title, now.by, now.album, now.image]);
  if (shown !== tvLockShown) { tvLockShown = shown; session.meta(now); } // the app fetches the picture each time it's told
  session.state(now.playing);
  session.position(now.length, Math.min(now.at, now.length), 1); // no length (live): no line, not the last film's
}
/** what a paired TV (one of tvKnown's) plays, for the lock screen */
const tvNow = (x) => {
  const s = x?.online && x.state;
  return s?.title ? { title: s.title, by: s.by || "", album: x.name ? `On ${x.name}` : "", image: tvOwn(s.image), playing: !!s.playing, at: s.at || 0, length: s.length || 0 } : null;
};
const tvActs = (id, all = "") => {
  const go = (body) => () => tvSend(id, body, all, true);
  return { play: go({ cmd: "play" }), pause: go({ cmd: "pause" }), seekbackward: go({ cmd: "seek", by: -10 }), seekforward: go({ cmd: "seek", by: 10 }),
    seekto: (d) => d?.seekTime != null && tvSend(id, { cmd: "seek", to: Math.round(d.seekTime) }, all, true) };
};
/** the same for a TV set playing in its own player (cast.py) */
const hwActs = (sid) => {
  const go = (body) => post(`/api/tv/hw/${sid}/playing`, body).catch(() => {});
  return { play: () => go({ do: "play" }), pause: () => go({ do: "pause" }), seekbackward: () => go({ do: "seek", by: -10 }),
    seekforward: () => go({ do: "seek", by: 10 }), seekto: (d) => d?.seekTime != null && go({ do: "seek", to: Math.round(d.seekTime) }) };
};

/** a button of the remote: it acts the moment it is touched (not when the finger lifts), dips so the thumb knows, and
    shakes when the press didn't get to the TV */
function remotePress(b) {
  if (!remote) return;
  const [cmd, arg] = b.dataset.r.split(":"), s = remote.tv?.state;
  navigator.vibrate?.(8);
  b.animate([{ scale: 0.88 }, { scale: 1 }], { duration: 180, easing: "ease-out" });
  if (cmd === "toggle" && s?.kind && remote.tv.online) { s.at = remote.now(); s.playing = !s.playing; remote.heardAt = Date.now(); remote.draw(); } // shown at once; the TV's own word follows
  tvSend(remote.id, cmd === "key" ? { cmd, key: arg } : arg != null ? { cmd, by: +arg } : { cmd }, remote.all).then((ok) => ok || b.animate(R_SHAKE, { duration: 300 }));
}
let remoteDown = null; // the button a pointer is on: its click, when the finger lifts, is not a second press
document.addEventListener("pointerdown", (e) => {
  const b = e.target.closest?.("[data-r]");
  if (!b || e.button > 0) return;
  remoteDown = b;
  remotePress(b);
});
for (const k of ["pointerup", "pointercancel"]) document.addEventListener(k, () => setTimeout(() => { remoteDown = null; }, 0));
document.addEventListener("click", (e) => { // a keyboard's Enter, a screen reader's press
  const b = e.target.closest("[data-r]");
  if (b && remoteDown !== b) remotePress(b);
});
document.addEventListener("keydown", (e) => { // a computer's keyboard works the remote too
  if (!remote || !$("#remote") || e.target.matches("input, textarea, select") || TV_MODE || $("dialog[open]")) return;
  if ((e.key === "Enter" || e.key === " ") && e.target.closest("button, a, summary")) return; // the button itself acts
  const key = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Enter: "enter", Escape: "back", Backspace: "back" }[e.key];
  if (key) { e.preventDefault(); tvSend(remote.id, { cmd: "key", key }, remote.all); }
  else if (e.key === " ") { e.preventDefault(); tvSend(remote.id, { cmd: "toggle" }, remote.all); }
});

/* ---------- On TV: a bar on this device's other pages while one of its TVs plays ---------- */

/** one stream while the page is in front and this account has a TV (the remote's page has its own): it keeps tvKnown
    current, and shows what plays with a way to pause it and a way to the remote */
let tvBarFeed = null;
function tvBar() {
  const want = !tvMe && tvKnown.length && (!document.hidden || tvLockKey) && !/^#\/tvs\/\d/.test(location.hash); // the lock screen's TV: kept up to date with the screen off
  if (!want) {
    tvBarFeed?.close();
    tvBarFeed = null;
    if (byId("tvBar")) byId("tvBar").hidden = true;
    return;
  }
  if (tvBarFeed) return;
  let tvs = [];
  tvBarFeed = new EventSource("/api/tv/events");
  tvBarFeed.onmessage = (e) => {
    const m = JSON.parse(e.data), x = tvs.find((x) => x.id === m.tv);
    if (m.type === "tvs") tvs = m.tvs;
    else if (!x) return;
    else if (m.type === "state") x.state = m.state;
    else if (m.type === "online" || m.type === "offline") x.online = m.type === "online";
    else if (m.type === "gone") { tvs = tvs.filter((y) => y !== x); tvLock(`tv${x.id}`, null); }
    else return;
    tvKnown = tvs;
    tvHeard++;
    for (const y of tvs) tvLock(`tv${y.id}`, tvNow(y), tvActs(y.id));
    const on = tvs.find((x) => x.online && x.state?.title);
    if (!byId("tvBar")) document.body.insertAdjacentHTML("beforeend", `<div class="tvbar" id="tvBar" hidden><i class="tvbar-at"></i><a><span class="tvbar-art">${ICON.screen}<img alt="" hidden></span><span><b></b><small></small></span></a><button class="icon-btn"></button></div>`);
    const bar = byId("tvBar");
    bar.hidden = !on;
    if (!on) return;
    bar.dataset.tv = on.id;
    $("a", bar).href = `#/tvs/${on.id}`;
    $("b", bar).textContent = on.state.title;
    $("small", bar).textContent = `${on.state.playing ? "Playing" : "Paused"} on ${on.name}`;
    $(".tvbar-at", bar).style.width = on.state.length ? `${Math.min(100, (100 * on.state.at) / on.state.length)}%` : "0";
    const art = tvOwn(on.state.image), img = $("img", bar);
    if (img.dataset.src !== art) { img.dataset.src = art; img.hidden = !art; if (art) img.src = art; }
    $("button", bar).innerHTML = on.state.playing ? ICON.pause : ICON.play;
    $("button", bar).setAttribute("aria-label", `${on.state.playing ? "Pause" : "Play"} on ${on.name}`);
  };
  tvBarFeed.onerror = () => { if (tvBarFeed?.readyState === EventSource.CLOSED) tvBarFeed = null; }; // refused: the next page tries again
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("#tvBar button");
  if (b) tvSend(+b.parentElement.dataset.tv, { cmd: "toggle" });
});
document.addEventListener("visibilitychange", tvBar);
addEventListener("hashchange", () => setTimeout(tvBar, 0)); // after the page it led to has drawn

/** Play on TV: straight to the one TV that's on, or a menu of them. A film or a Watch video (`own`: {kind, id, start?})
    can also go to a TV set that plays it in its own player, with no Parlor on its screen: then this device is its
    remote (You → TVs). */
async function tvChoose(anchor, cast, own = null) {
  [tvKnown, tvSets] = await Promise.all([api("/api/tv").then((r) => r.tvs, () => tvKnown),  // afresh: a set added again has a new id
    own ? api("/api/tv/hw").then((r) => r.sets.filter((x) => x.plays), () => tvSets) : tvSets]);
  const on = [...tvKnown.filter((x) => x.online), ...(own ? tvSets.map((x) => ({ ...x, set: true })) : [])];
  if (!on.length) return toast(tvKnown.length ? "None of your TVs is showing Parlor right now" : "Pair a TV first: You → TVs");
  const send = async (x) => {
    if (x.set) {
      toast(`Sending it to ${x.name}…`);
      return post(`/api/tv/hw/${x.id}/play`, own).then((r) => { toast(`Playing ${r.title} on ${x.name}${r.note ? `. ${r.note}` : ""}`); setPref("hw0", x.id); go("#/tvs"); }, (err) => toast(err.message));
    }
    if (await tvSend(x.id, { cmd: "cast", cast: await cast() })) toast(`Playing on ${x.name}`);
  };
  if (on.length === 1) return send(on[0]);
  sheet({ title: "Play on", items: on.map((x) => [ICON.screen, x.name, () => send(x), false, x.set ? "its own player" : x.state?.title ? "playing now" : ""]) });
}

/* Play on TV buttons: films and episodes, YouTube videos (from a player, from where you are, and this one pauses;
   pausing saves a film's place, which a TV showing Parlor resumes from) */
document.addEventListener("click", (e) => {
  const jf = e.target.closest("[data-cast-jf]"), yt = e.target.closest("[data-cast-yt]");
  if (!jf && !yt) return;
  e.preventDefault();
  const v = byId(jf ? "jfVideo" : "video");
  const at = v?.readyState ? v.currentTime : null; // a player still loading isn't at 0 yet: then where it was left
  if (v) v.pause();
  tvChoose(jf || yt, async () => (jf ? { kind: "jf", id: jf.dataset.castJf } : { kind: "yt", id: yt.dataset.castYt, at: at || 0 }),
    { kind: jf ? "jf" : "yt", id: jf ? jf.dataset.castJf : yt.dataset.castYt, ...(at != null ? { start: at } : {}) });  // from where this player is; with none on the page, where it was left
});
// drawn hidden until this account's TVs are known (tvBoot runs alongside the first page)
const tvButton = (attr, id) => (tvMe ? "" : `<button class="act ontv" ${attr}="${esc(id)}"${tvKnown.length || tvSets.length ? "" : " hidden"}>${ICON.screen}<span>On TV</span></button>`);

/** Settings → TVs (admins): every account's TVs, a remote for each, and unpairing; then the TV sets themselves (tvhw.py) */
let hwPanel = { sets: [], kinds: {}, members: [] };
async function drawTvPanel() {
  const box = $("#tvPanel");
  if (!box) return;
  const [{ tvs }, hw, users] = await Promise.all([api("/api/tv?everyone=true"), api("/api/tv/sets"), api("/api/users")]).catch((err) => { box.innerHTML = errorBox(err); return [{}]; });
  if (!tvs) return;
  hwPanel = { ...hw, members: users.filter((u) => !u.admin), tvs };
  const about = (x) => [hw.kinds[x.kind], x.host, x.pairs ? (x.paired ? "paired" : "not paired yet") : ""].filter(Boolean).join(" · ");
  box.innerHTML = `<section class="panel"><h3>Paired TVs</h3>
      ${tvs.length ? `<ul class="tvrows">${tvs.map((x) => tvRow({ href: `#/tvs/${x.id}/all`, on: x.online, name: x.name, now: `${x.owner}${x.online ? " · on" : ""}`, menu: `data-tv-all="${x.id}"` })).join("")}</ul>` : `<p>None yet: You, then TVs, adds one.</p>`}</section>
    <section class="panel" id="hwPanel"><h3>TV sets</h3><p>Power, input and volume of the TV itself, on its remote here. At addresses in your home only.</p>
      ${hw.sets.length ? `<ul class="tvrows">${hw.sets.map((x) => tvRow({ on: x.paired || !x.pairs, name: x.name, now: about(x), menu: `data-hw-set="${x.id}" aria-haspopup="dialog"`, icon: ICON.tv })).join("")}</ul>` : ""}
      <button class="ghost" id="hwAddOpen">${ICON.plus}Add a TV set</button>
      <form class="hwaddr" id="hwAddr"><label class="field"><span>The address TVs reach Parlor at</span><input id="hwAddrText" maxlength="300" value="${esc(hw.address || "")}" placeholder="http://192.168.1.20:8800" autocomplete="off" spellcheck="false">
        <small>Only when you open Parlor by a name or an https address that a TV can't use. Empty: the address you're using.</small></label><button class="ghost">Save</button></form></section>`;
  $("#hwAddOpen").addEventListener("click", () => hwForm());
  $("#hwAddr").addEventListener("submit", (e) => {
    e.preventDefault();
    put("/api/tv/address", { address: byId("hwAddrText").value }).then((r) => { byId("hwAddrText").value = r.address; toast(r.address ? "Saved" : "Saved: TVs get the address you're using"); }, (err) => toast(err.message));
  });
}
/** a TV set added, or (`x`) its name, address and MAC changed where it is: its pairing stays */
function hwForm(x = null) {
  const kinds = hwPanel.kinds, mac = (x?.mac || "").replace(/(..)(?!$)/g, "$1:");
  const d = sheet({ id: "hwSheet", label: x ? x.name : "Add a TV set", html: `<form id="${x ? "hwEdit" : "hwAdd"}"><h2>${x ? esc(x.name) : "Add a TV set"}</h2>
    ${x ? "" : `<label class="field"><span>What it is</span><select id="hwKind">${Object.entries(kinds).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select></label>`}
    <label class="field"><span>Its name</span><input id="hwName" name="name" maxlength="40" placeholder="Living room TV" value="${esc(x?.name || "")}" required></label>
    <label class="field" id="hwHostField"><span>Its address</span><input id="hwHost" name="host" maxlength="253" placeholder="192.168.1.40" value="${esc(x?.host || "")}" autocomplete="off" spellcheck="false"></label>
    <label class="field" id="hwMacField"><span>Its MAC, to switch it on (optional)</span><input id="hwMac" name="mac" maxlength="17" placeholder="a0:b1:c2:d3:e4:f5" value="${esc(mac)}" autocomplete="off" spellcheck="false"></label>
    <p class="err" id="hwSaid" role="alert"></p>
    <div class="actions"><button type="button" class="ghost" data-no>Cancel</button><button class="primary small">${x ? "Save" : "Add"}</button></div></form>` });
  const kind = () => x?.kind || byId("hwKind").value, wakes = () => ["webos", "tizen"].includes(kind());
  const fields = () => { byId("hwHostField").hidden = kind() === "cec"; byId("hwMacField").hidden = !wakes(); };
  byId("hwKind")?.addEventListener("change", fields);
  fields();
  $("[data-no]", d).addEventListener("click", () => d.close());
  $("form", d).addEventListener("submit", (e) => {
    e.preventDefault();
    const body = { name: byId("hwName").value.trim(), host: kind() === "cec" ? "" : byId("hwHost").value.trim(), mac: wakes() ? byId("hwMac").value.trim() : "" };
    (x ? put(`/api/tv/sets/${x.id}`, body) : post("/api/tv/sets", { kind: kind(), ...body })).then(() => { d.close(); toast(x ? "Saved: its pairing is kept" : "Added. Press it to pair or test it"); drawTvPanel(); },
      (err) => { byId("hwSaid").textContent = err.status === 422 ? "Check the name, and the MAC (six pairs like a0:b1:c2:d3:e4:f5)." : err.message; });
  });
}
/** who may use a set: admins always can */
function hwWho(x) {
  const { members } = hwPanel;
  const d = sheet({ id: "hwWho", label: `Who may use ${x.name}?`, html: `<div class="sheet-in"><h2>Who may use ${esc(x.name)}?</h2><p class="dim">${members.length ? "Admins always can." : "Only admins: there are no other accounts yet."}</p>
    ${members.map((u) => `<label class="check"><input type="checkbox" value="${u.id}"${x.users.includes(u.id) ? " checked" : ""}>${esc(u.name)}</label>`).join("")}</div>` });
  d.addEventListener("change", () => {
    const users = $$("input:checked", d).map((i) => +i.value);
    put(`/api/tv/sets/${x.id}/users`, { users }).then(() => { x.users = users; toast("Saved"); }, (err) => { toast(err.message); d.close(); drawTvPanel(); });
  });
}
document.addEventListener("click", (e) => {
  const all = e.target.closest("[data-tv-all]"), b = e.target.closest("#hwPanel [data-hw-set]");
  const tv = all && hwPanel.tvs?.find((y) => y.id === +all.dataset.tvAll), x = b && hwPanel.sets.find((y) => y.id === +b.dataset.hwSet);
  if (tv) sheet({ title: `${tv.name} · ${tv.owner}`, items: [[ICON.tv, "Remote", `#/tvs/${tv.id}/all`], [ICON.trash, "Unpair", () => tvUnpair(tv.id, tv.name, "?everyone=true"), true]] });
  if (!x) return;
  const pair = x.pairs && !x.paired;
  sheet({ title: x.name, items: [
    [ICON.link, pair ? "Pair" : "Test", () => { toast(pair ? "Look at the TV: accept Parlor there" : `Asking ${x.name}…`); post(`/api/tv/sets/${x.id}/test`).then((r) => toast(r.said), (err) => toast(err.message)).then(drawTvPanel); }],
    [ICON.user, "Who may use it", () => hwWho(x)],
    [ICON.gear, "Name and address", () => hwForm(x)],
    [ICON.trash, "Remove", () => sure(`Remove ${x.name}?`, "Its pairing goes with it.", "Remove", () => del(`/api/tv/sets/${x.id}`).then(drawTvPanel, (err) => toast(err.message))), true],
  ] });
});
