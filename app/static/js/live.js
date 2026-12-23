/* Live: YouTube lives and Twitch in Parlor's own player. livePlayer() plays a live playlist from live.py with hls.js
   (or the browser's own HLS): a LIVE badge that turns into "Go live" when you've gone back, a low-latency switch,
   and a hold card while Twitch runs an ad (Parlor takes the ad out, so the picture waits instead). Watch → Live
   lists what's live from your YouTube subscriptions and your Twitch channels; a Twitch channel's page plays it
   with its chat beside it (read-only); its past broadcasts and clips are under it, and on a page of their own (/about). */

page("live", showLive, "watch");

/** a live (or, with live false, a past broadcast's) playlist in this video element; returns { destroy } */
function livePlayer(box, video, src, live = true) {
  box.querySelector(".livebar")?.remove();
  box.insertAdjacentHTML("beforeend", `<div class="livebar"><button class="livefull" type="button" title="Full screen" aria-label="Full screen">${ICON.full}</button>${live ? `<button class="livebadge" type="button" title="Back to live">LIVE</button>
    <label class="lowlat" title="Closer to live, more pauses on a weak connection"><input type="checkbox"${pref("lowLatency") ? " checked" : ""}> Low latency</label>` : ""}</div>
    <div class="livehold" role="status" hidden><b>Ad break</b><span>Parlor leaves the ad out. The stream is back in a moment.</span></div>`);
  const badge = box.querySelector(".livebadge"), hold = box.querySelector(".livehold"), s = { hls: null, timer: 0, retry: 0, gone: 0, dead: false };
  video.setAttribute("controlslist", "nofullscreen nodownload"); // full screen is the whole player, so the badge and the ad card come along
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : box.requestFullscreen?.().catch(() => {}));
  video.addEventListener("dblclick", full);
  const edge = () => s.hls?.liveSyncPosition ?? (video.seekable.length ? video.seekable.end(video.seekable.length - 1) : video.currentTime);
  const failed = (text, again) => {
    box.querySelector(".overlay")?.remove();
    box.insertAdjacentHTML("beforeend", `<div class="overlay"><strong>${esc(text)}</strong>${again ? "" : `<p><button class="ghost" data-again>Try again</button> <a class="ghost" href="#/live">Live</a></p>`}</div>`);
    box.querySelector("[data-again]")?.addEventListener("click", () => { box.querySelector(".overlay")?.remove(); start(); });
  };
  async function start() {
    s.hls?.destroy();
    s.hls = null;
    if (!window.Hls) await loadScript("vendor/hls.light.min.js").catch(() => {});
    if (s.dead) return; // left while it loaded
    if (window.Hls?.isSupported()) {
      const low = live && pref("lowLatency");
      s.hls = new Hls({ lowLatencyMode: low, liveSyncDurationCount: low ? 2 : 3, backBufferLength: 90, maxBufferLength: live ? 20 : 40 });
      s.hls.on(Hls.Events.LEVEL_UPDATED, (_e, d) => { s.gone = 0; hold.hidden = !d.details.fragments.slice(-3).some((f) => f.gap); });
      s.hls.on(Hls.Events.ERROR, (_e, d) => {
        if (!d.fatal) return;
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR) return s.hls.recoverMediaError();
        const code = d.response?.code;
        // 404: the stream ended, or Parlor restarted and its addresses changed: a fresh playlist, a few times
        const final = code === 409 || (code === 404 && (!live || ++s.gone > 3));
        failed(code === 409 ? "It isn't live right now" : code === 404 ? "This stream isn't there any more" : "The stream stopped: Parlor tries again", !final);
        if (!final) s.retry = setTimeout(() => { box.querySelector(".overlay")?.remove(); start(); }, 5000);
      });
      s.hls.loadSource(src);
      s.hls.attachMedia(video);
    } else { // Safari plays HLS itself
      video.onerror = () => failed("The stream stopped, or it isn't live right now", false);
      video.src = src;
    }
    video.play().catch(() => {});
  }
  box.querySelector(".livefull").addEventListener("click", full);
  if (badge) {
    const toEdge = () => { video.currentTime = edge(); video.play().catch(() => {}); };
    const low = (on) => { setPref("lowLatency", on); box.querySelector(".lowlat input").checked = on; start(); };
    badge.addEventListener("click", toEdge);
    if (onTv()) badge.tabIndex = -1; // it says LIVE there; Back to live is among the options
    box.querySelector(".lowlat input").addEventListener("change", (e) => low(e.target.checked));
    const tools = box.closest(".watch")?.querySelector(".ptools"); // on a TV the badge and the switch are among the options under the picture: no arrow reaches over it
    if (onTv() && tools && !tools.querySelector("[data-golive]")) tools.insertAdjacentHTML("afterbegin", `<button class="ghost" data-golive>${ICON.next}Back to live</button><button class="ghost" data-lowlat></button>`);
    const sw = tools?.querySelector("[data-lowlat]"), said = () => { if (sw) { sw.textContent = `Low latency: ${pref("lowLatency") ? "on" : "off"}`; sw.setAttribute("aria-pressed", String(!!pref("lowLatency"))); } };
    tools?.querySelector("[data-golive]")?.addEventListener("click", toEdge);
    sw?.addEventListener("click", () => { low(!pref("lowLatency")); said(); });
    said();
    s.timer = setInterval(() => {
      const behind = edge() - video.currentTime;
      badge.classList.toggle("behind", behind > 12);
      badge.textContent = behind > 12 ? `−${clock(behind)} · Go live` : "LIVE";
    }, 1000);
  }
  start();
  return { destroy() { s.dead = true; clearInterval(s.timer); clearTimeout(s.retry); s.hls?.destroy(); s.hls = null; } };
}

let liveNow = null; // the player and chat of the page showing, ended when it's left
function liveStop() {
  liveNow?.player?.destroy();
  liveNow?.chat?.close();
  liveNow = null;
}
addEventListener("hashchange", () => { if (!location.hash.startsWith("#/live/tw/")) liveStop(); });

const twHref = (login, more = "") => `#/live/tw/${esc(login)}${more}`;
const watching = (n) => `${compact.format(n)} watching`;
const twCard = (c) => card({ href: twHref(c.login), shape: "wide", cls: "live", art: c.live.preview || c.avatar, title: c.live.title || c.name, sub: `${c.name} · ${watching(c.live.viewers)}`, more: ["twitch", { login: c.login, name: c.name, on: c.followed !== false }], live: true });
/** a Twitch channel you follow: its face, and whether it's on */
const twFace = (c) => card({ href: twHref(c.login), shape: "round", cls: "live", art: c.avatar, title: c.name, sub: c.live ? "Live" : "Offline", more: ["twitch", { login: c.login, name: c.name, on: true }] });
CARD_MORE.twitch = (x, box) => [
  [ICON.user, `Go to ${x.name}`, twHref(x.login, "/about")],
  [x.on ? ICON.x : ICON.plus, x.on ? "Unfollow" : "Follow", () => twFollow(x, !x.on, box)],
];
async function twFollow(x, on) {
  try {
    await (on ? post("/api/live/tw/follows", { login: x.login }) : del(`/api/live/tw/follows/${x.login}`));
    keepScroll = true;
    route();
    toast(on ? `Following ${x.name || x.login}` : `Unfollowed ${x.name}`, on ? false : ["Undo", () => twFollow(x, true)]);
  } catch (err) { toast(err.message); }
}

async function showLive(t, [kind, login, sub, id]) {
  liveStop();
  if (kind === "tw" && login) return showTwitch(t, login, sub, id);
  if (!keepScroll) paint(t, `<section class="home watchhead">${aurora}<h1>Live</h1>${subnav()}</section><div class="wrap">${skeletons(6)}</div>`);
  const [now, follows] = await Promise.all([api("/api/live/now"), api("/api/live/tw/follows").catch((err) => ({ channels: [], err }))]);
  if (t !== ticket) return;
  const lives = [...now.youtube.map((v) => vcard(v)), ...now.twitch.map(twCard)], yours = follows.channels, add = onTv() ? "" : `<button class="more addto" id="twAdd" type="button">Add</button>`;
  paint(t, `<section class="home watchhead">${aurora}<h1>Live</h1>${subnav()}</section>
    <div class="wrap livepage">
      <div id="liveNow">${lives.length ? `<div class="vgrid">${lives.join("")}</div>` : stateBox({ icon: ICON.tv, title: "Nobody is live right now",
        text: yours.length ? "The channels you follow show here when they start." : onTv() ? "Follow channels on your phone; they show here when they start." : "Follow Twitch channels, or subscribe on YouTube, and they show here when they start.",
        action: yours.length || onTv() ? "" : `<button class="primary small" id="twAddFirst" type="button">Add a Twitch channel</button>` })}</div>
      ${now.upcoming.length ? `<div class="shelf-head"><h2>Starting soon</h2></div>${vstrip(now.upcoming)}` : ""}
      ${follows.err ? `<div class="shelf-head"><h2>Twitch</h2></div><div class="missed"><span>${esc(follows.err.message)}</span><button class="ghost small" type="button" onclick="route()">Try again</button></div>`
        : yours.length ? `<div class="shelf-head"><h2>Your Twitch channels</h2>${add}</div><div class="strip faces">${[...yours].sort((a, b) => !!b.live - !!a.live).map(twFace).join("")}</div>` : ""}
    </div>`);
  for (const b of [$("#twAdd"), $("#twAddFirst")]) b?.addEventListener("click", twAddSheet);
  if (now.errors?.length) toast(now.errors[0]);
  if (now.late) setTimeout(async () => { // channels that hadn't answered yet: once more
    const more = t === ticket && await api("/api/live/now").catch(() => null), box = byId("liveNow");
    if (more && t === ticket && box && more.youtube.length + more.twitch.length > lives.length) swapGrid(box, `<div class="vgrid">${[...more.youtube.map((v) => vcard(v)), ...more.twitch.map(twCard)].join("")}</div>`);
  }, feedAgain);
}

/** find a Twitch channel and follow it, or many at once from a list of names */
function twAddSheet() {
  const d = sheet({ label: "Add a Twitch channel", id: "twSheet", html: `<form id="twAddForm"><h2>Add a Twitch channel</h2>
    <div class="addline"><input class="input" id="twName" maxlength="20000" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Name or link" aria-label="A Twitch channel"><button class="primary small">Follow</button></div>
    <p class="dim">Several at once: paste their names with spaces between them.</p><ul class="crows" id="twResults"></ul></form>` });
  const box = $("#twName", d), found = $("#twResults", d);
  let typing;
  box.addEventListener("input", () => {
    clearTimeout(typing);
    const q = box.value.trim();
    if (q.length < 2 || /twitch\.tv|[\s,]/.test(q)) return (found.innerHTML = "");
    typing = setTimeout(async () => {
      const r = await api(`/api/live/tw/search?q=${encodeURIComponent(q)}`).catch((err) => ({ channels: [], err }));
      if (!d.isConnected || box.value.trim() !== q) return;
      found.innerHTML = r.channels.slice(0, 5).map((c) => `<li class="crow"><a href="${twHref(c.login, "/about")}">${faceOf(c.name, c.avatar)}<span><b>${esc(c.name)}</b><small>${c.live ? watching(c.live.viewers) : "Offline"}</small></span></a>
        <button class="sub-btn" type="button" data-follow="${esc(c.login)}">Follow</button></li>`).join("") || `<li class="missed">${esc(r.err?.message || `Nobody on Twitch is called “${q}”`)}</li>`;
    }, 300);
  });
  const done = (said) => { d.close(); keepScroll = true; route(); toast(said); };
  const one = (login) => post("/api/live/tw/follows", { login }).then(() => done(`Following ${login}`), (err) => toast(err.message));
  found.addEventListener("click", (e) => { const f = e.target.closest("[data-follow]"); if (f) one(f.dataset.follow); });
  $("form", d).addEventListener("submit", (e) => {
    e.preventDefault();
    const q = box.value.trim();
    if (!q) return box.focus();
    if (!/[\s,]/.test(q)) return one(q);
    post("/api/live/tw/follows/import", { logins: q }).then((r) => done(`Following ${plural(r.added.length, "channel")}${r.unknown.length ? `; not on Twitch: ${r.unknown.slice(0, 5).join(", ")}` : ""}`), (err) => toast(err.message));
  });
}

/** a channel's page: its stream with the chat beside it, one of its broadcasts or clips, or (about, or while it is off) its face and what there is to watch */
async function showTwitch(t, login, sub, id) {
  const c = await api(`/api/live/tw/channel/${encodeURIComponent(login)}`);
  if (t !== ticket) return;
  const what = sub === "vod" ? c.videos.find((v) => v.id === id) || { id, title: "Past broadcast" } : sub === "clip" ? c.clips.find((x) => x.slug === id) || { slug: id, title: "Clip" } : null;
  const showing = what || (c.live && sub !== "about" ? { title: c.live.title } : null);
  const past = (list, kind) => `<div class="vgrid">${list.map((v) => card({ href: twHref(c.login, `/${kind}/${esc(v.id || v.slug)}`), shape: "wide", cls: "past", art: v.thumb, title: v.title || "Untitled",
    sub: [v.at && since(Date.parse(v.at) / 1000), views(v.views)].filter(Boolean).join(" · "), len: clock(v.seconds) })).join("")}</div>`;
  const lists = shelf("Past broadcasts", c.videos.length ? past(c.videos, "vod") : "") + shelf("Clips", c.clips.length ? past(c.clips, "clip") : "");
  const follow = (cls) => `<button class="${cls} ${c.followed ? "ghost on" : "primary"}" data-tw-follow>${c.followed ? `${ICON.ok}Following` : "Follow"}</button>`;
  if (!showing) {
    paint(t, hero({ kind: c.live ? "Live on Twitch" : "Twitch", title: c.name, image: c.avatar, round: true, tintColor: "#5a2a35", blurb: c.about, meta: c.live ? `<span>${esc(watching(c.live.viewers))}</span>${c.live.game ? `<span>${esc(c.live.game)}</span>` : ""}` : `<span>Offline right now</span>`,
      action: c.live ? actBar(`<a class="primary" href="${twHref(c.login)}">${ICON.play}<span>Watch live</span></a>`, [act(c.followed ? ICON.ok : ICON.plus, c.followed ? "Following" : "Follow", { attrs: "data-tw-follow", on: c.followed })]) : follow("") })
      + `<div class="wrap">${lists || `<p class="missed">No past broadcasts or clips.</p>`}</div>`);
  } else {
    paint(t, `<div class="watch twatch${what ? "" : " withchat"}">
      <div class="tplayer"><div class="player-wrap"><div class="player" id="player"><video id="video" playsinline controls poster="${esc(c.live?.preview || what?.thumb || "")}"></video></div></div>
        <div class="ptools tvtools">${what ? "" : `<button class="ghost" data-golive>${ICON.next}Back to live</button><button class="ghost" data-lowlat aria-pressed="${!!pref("lowLatency")}">Low latency: ${pref("lowLatency") ? "on" : "off"}</button>`}${follow("tw-in")}<a class="ghost" href="${twHref(c.login, "/about")}">${ICON.user}Broadcasts and clips</a></div></div>
      <div class="tinfo"><div class="vinfo"><h1>${esc(showing.title || c.name)}</h1>
        <div class="crow twho"><a href="${twHref(c.login, "/about")}">${faceOf(c.name, c.avatar)}<span><b>${esc(c.name)}</b><small>${esc(what ? "Twitch" : [watching(c.live.viewers), c.live.game].filter(Boolean).join(" · "))}</small></span></a>${what && c.live ? `<a class="ghost small" href="${twHref(c.login)}">Watch live</a>` : follow("small")}</div>
</div></div>
      ${what ? "" : `<aside class="tchat" aria-label="Chat"><h3>Chat <small class="dim">read-only</small></h3><ol id="chat" aria-live="off"><li class="dim" data-quiet>Quiet so far.</li></ol></aside>`}
      <div class="tmore">${lists}</div>
    </div>`);
  }
  const buttons = $$("[data-tw-follow]", stage);
  buttons.forEach((b) => b.addEventListener("click", async () => { // only the buttons change: the stream plays on
    try {
      c.followed ? await del(`/api/live/tw/follows/${c.login}`) : await post("/api/live/tw/follows", { login: c.login });
      c.followed = !c.followed;
      for (const x of buttons) {
        x.classList.toggle("on", c.followed);
        if (x.matches(".act")) { x.innerHTML = `${c.followed ? ICON.ok : ICON.plus}<span>${c.followed ? "Following" : "Follow"}</span>`; continue; }
        x.classList.toggle("ghost", c.followed); x.classList.toggle("primary", !c.followed);
        x.innerHTML = c.followed ? `${ICON.ok}Following` : "Follow";
      }
    } catch (err) { toast(err.message); }
  }));
  if (!showing) return;
  const video = $("#video"), box = $("#player");
  liveNow = {};
  filmControls(box, video, { title: showing.title || c.name, live: !what, ...(sub === "clip" ? {} : { fails: null }) }); // Parlor's own controls (player.js), as on every other player
  if (sub === "clip") {
    const clip = await api(`/api/live/tw/clip/${encodeURIComponent(id)}`).catch((err) => ({ error: err.message }));
    if (t !== ticket) return;
    if (clip.error) return box.insertAdjacentHTML("beforeend", `<div class="overlay"><strong>${esc(clip.error)}</strong></div>`);
    video.src = clip.src;
    video.play().catch(() => {});
    return;
  }
  liveNow.player = livePlayer(box, video, sub === "vod" ? `/api/live/tw/vod/${encodeURIComponent(id)}.m3u8` : `/api/live/tw/${encodeURIComponent(c.login)}.m3u8`, sub !== "vod");
  if (sub === "vod") return;
  const list = $("#chat");
  const chat = (liveNow.chat = new EventSource(`/api/live/tw/${encodeURIComponent(c.login)}/chat`));
  chat.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (!m.name && !m.error) return;
    $("[data-quiet]", list)?.remove();
    const stuck = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    list.insertAdjacentHTML("beforeend", m.error ? `<li class="dim">${esc(m.error)}</li>`
      : `<li><b style="${/^#[0-9a-f]{6}$/i.test(m.color || "") ? `color:color-mix(in oklab, ${m.color} 55%, var(--text))` : ""}">${esc(m.name)}</b> ${esc(m.text)}</li>`);
    while (list.children.length > 200) list.firstElementChild.remove();
    if (stuck) list.scrollTop = list.scrollHeight;
  };
}
