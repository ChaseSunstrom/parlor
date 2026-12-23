/* A YouTube video, played here: picture and sound apart, SponsorBlock, chapters, the seek map, comments, what's next. */

/* ---------- the player ---------- */

let player = null; // the current watch page's state, torn down on leaving it
const SB_LABEL = { sponsor: "Sponsor", selfpromo: "Self-promotion", interaction: "Subscribe reminder", intro: "Intro", outro: "Outro",
  preview: "Preview/recap", music_offtopic: "Non-music part", filler: "Filler", poi_highlight: "Highlight" };

function playable(el, f) { const r = el.canPlayType(f.mime); return r === "probably" || r === "maybe"; }
function pickVideo(el, list, maxH) {
  const ok = list.filter((f) => playable(el, f));
  const sdr = ok.filter((f) => !f.hdr);
  const pool = sdr.length ? sdr : ok;
  const fit = pool.filter((f) => (f.height || 0) <= maxH);
  const choice = fit.length ? fit : pool.slice(-1);
  if (!choice.length) return null;
  const top = Math.max(...choice.map((f) => f.height || 0));
  const order = top <= 1080 ? ["avc1", "vp09", "vp9", "av01"] : ["vp09", "vp9", "av01", "avc1"];
  const rank = (f) => order.indexOf(f.codec) + 1 || 99;
  return choice.filter((f) => (f.height || 0) === top).sort((a, b) => (b.fps || 0) - (a.fps || 0) || rank(a) - rank(b))[0];
}
const qualityLabel = (f) => `${f.height}p${f.fps > 30 ? Math.round(f.fps) : ""}${f.hdr ? " HDR" : ""}`;

function linkify(text, seekable) {
  const times = (part) => (!seekable ? part : part.replace(/(^|[\s(])((?:\d{1,2}:)?\d{1,2}:\d{2})(?=[\s).,]|$)/gm, (m, pre, ts) => {
    const s = ts.split(":").reduce((n, x) => n * 60 + +x, 0);
    return `${pre}<button class="ts" data-seek="${s}">${ts}</button>`;
  }));
  // links and plain text alternate; timestamps are only looked for in the text
  return esc(text).split(/(https?:\/\/[^\s<]+)/g)
    .map((part, i) => (i % 2 ? `<a href="${part}" target="_blank" rel="noopener noreferrer">${part}</a>` : times(part))).join("");
}

async function showWatch(t, [id, at]) {
  paint(t, `<div class="watch"><div><div class="player"><div class="overlay">${SPIN}</div></div><div class="skel line" style="height:28px;margin-top:20px"></div><div class="skel line short"></div></div><aside class="aside">${skeletons(5, "v", "upnext")}</aside></div>`);
  const [v, segments] = await Promise.all([api(`/api/yt/video/${encodeURIComponent(id)}`), api(`/api/yt/segments/${encodeURIComponent(id)}`).catch(() => [])]);
  if (t !== ticket) return;
  const card = { id: v.id, title: v.title, channel: v.channel, channel_id: v.channel_id, duration: v.duration, views: v.views };
  const published = v.published ? new Date(v.published * 1000).toLocaleDateString(undefined, { dateStyle: "medium" }) : "";
  const full = segments.find((s) => s.action === "full");
  paint(t, `<div class="watch${pref("theater") ? " theater" : ""}" id="watch">
    <div>
      <div class="player-wrap"><div class="player" id="player" style="${esc(`--photo:${cssUrl(v.thumbnail)}`)}">
        <video id="video" playsinline controls controlslist="nofullscreen nodownload" poster="${esc(v.thumbnail)}"></video>
        <audio id="audio" preload="auto"></audio>
      </div></div>
      <div class="seekmap" id="seekmap" title="Seek"></div>
      <div class="ptools">
        <select id="quality" aria-label="Quality"></select>
        <select id="captions" aria-label="Captions"><option value="">Captions off</option>${v.captions.map((c) => `<option value="${esc(c.lang)}">${esc(c.name)}</option>`).join("")}</select>
        <label class="ghost vol" style="gap:8px" title="Volume (↑ ↓, M mutes)">${ICON.note}<input id="volume" type="range" min="0" max="1" step="0.05" style="width:90px;accent-color:var(--accent)" aria-label="Volume"></label>
        <button class="ghost${segments.length ? "" : " vh"}" id="sbToggle" aria-pressed="true" title="Skip sponsors and other marked parts (SponsorBlock)">Skip sponsors</button>
        ${segments.some((s) => s.category === "poi_highlight") ? `<button class="ghost" id="highlight">Jump to highlight</button>` : ""}
        <span class="grow"></span>
        <span class="stat" id="stat"></span>
        <button class="ghost icon" data-mini-ask title="Small, in the corner (I)" aria-label="Keep watching small, in the corner">${ICON.mini}</button>
        <button class="ghost icon" id="theater" title="Theater mode (T)" aria-label="Theater mode">${ICON.wide}</button>
        <button class="ghost icon" id="fullscreen" title="Full screen (F)" aria-label="Full screen">${ICON.full}</button>
      </div>
      <div class="vinfo">
        <h1>${esc(v.title)}</h1>
        <div class="chan">
          <div class="who"><a href="${chanHref(v)}">${esc(v.channel)}${v.verified ? " ✓" : ""}</a><span>${v.followers != null ? `${compact.format(v.followers)} subscribers` : ""}</span></div>
          ${subButton(v.channel_id, v.channel, null, v.subscribed)}
          <div class="btns" data-video="${cardData(card)}">
            ${v.live === "is_live" || v.live === "is_upcoming" ? "" : `${v.downloaded ? `<span class="ghost on">${ICON.ok}Downloaded</span>` : `<button class="ghost" data-vdl>${ICON.dl}Download</button>`}
            <button class="ghost" data-tomusic>${ICON.note}Save audio to music</button>`}
            <button class="ghost${v.later ? " on" : ""}" data-later>${v.later ? ICON.ok : ICON.clock}<span>${v.later ? "Saved for later" : "Watch later"}</span></button>
            <button class="ghost" data-copy title="Copy a link at the current time">${ICON.link}Copy link</button>
            ${tvButton("data-cast-yt", v.id)}
            <a class="ghost" href="https://www.youtube.com/watch?v=${esc(v.id)}" target="_blank" rel="noopener noreferrer" title="Open on YouTube">${ICON.out}</a>
          </div>
        </div>
        ${full ? `<p class="pill pending" style="margin-top:14px"><span class="dot"></span>${esc(SB_LABEL[full.category] || full.category)}: marked for the whole video</p>` : ""}
        ${v.music ? `<p style="margin-top:14px"><a class="ghost" href="#/music/search/${encodeURIComponent([v.music.artist, v.music.track].filter(Boolean).join(" "))}">${ICON.disc}Find “${esc(v.music.track)}” in Music</a></p>` : ""}
        <div class="desc" id="desc">
          <div class="stats"><span>${views(v.views)}</span><span>${esc(published)}</span>${v.likes != null ? `<span>${compact.format(v.likes)} likes</span>` : ""}${v.category ? `<span class="dim">${esc(v.category)}</span>` : ""}</div>
          <div class="text">${linkify(v.description, true) || '<span class="dim">No description.</span>'}</div>
          ${v.description.length > 300 || v.description.split("\n").length > 4 ? `<button class="toggle" data-desc>Show more</button>` : ""}
        </div>
        ${v.chapters.length ? `<h2>Chapters</h2><ol class="chapters" id="chapters">${v.chapters.map((c) => `<li><button data-seek="${c.start}"><span class="at">${clock(c.start)}</span><span>${esc(c.title)}</span></button></li>`).join("")}</ol>` : ""}
        <h2>Comments${v.comments ? ` <span class="dim" style="font-weight:500">${compact.format(v.comments)}</span>` : ""}</h2>
        <div id="comments"><button class="ghost" data-comments>Show comments</button></div>
      </div>
    </div>
    <aside class="aside" id="aside"></aside>
  </div>`);
  setupPlayer(v, card, segments, at);
  fillAside(v);
}

function setupPlayer(v, card, segments, at) {
  stopPlayer();
  const video = $("#video"), audio = $("#audio"), box = $("#player");
  const state = { v, card, segments, video, audio, saved: 0, allowed: new Set(), timers: [], raf: 0, waitingForAudio: false, mode: "stream" };
  player = state;
  const fmtOf = (list, id) => list.find((f) => f.id === id);
  const audioFmt = v.audio.find((f) => playable(audio, f));
  const want = { best: 4320, 2160: 2160, 1440: 1440, 1080: 1080, 720: 720, 480: 480, 360: 360 }[pref("quality")] || 1080;
  const first = pickVideo(video, v.video, want);
  const choices = v.video.filter((f) => playable(video, f) && (!f.hdr || !v.video.some((g) => !g.hdr && g.height === f.height)));
  const seen = new Set();
  const opts = choices.filter((f) => { const k = qualityLabel(f); if (seen.has(k)) return false; seen.add(k); return f === pickVideo(video, v.video.filter((g) => qualityLabel(g) === k), 9999); });
  $("#quality").innerHTML = (v.downloaded ? `<option value="file">Downloaded copy (${esc(v.downloaded.quality === "best" ? "best" : v.downloaded.quality + "p")})</option>` : "") +
    opts.map((f) => `<option value="${esc(f.id)}">${qualityLabel(f)} · ${f.codec.replace("vp09", "vp9")}</option>`).join("") +
    (v.muxed.length ? `<option value="muxed:${esc(v.muxed[0].id)}">${v.muxed[0].height || 360}p (one stream)</option>` : "");

  function overlay(html) {
    $(".overlay", box)?.remove();
    if (html) box.insertAdjacentHTML("beforeend", `<div class="poster-bg"></div><div class="overlay">${html}</div>`);
  }
  if (v.live === "is_upcoming") {
    return overlay(`<strong>This hasn't started yet</strong><p>${v.published ? `It starts ${esc(new Date(v.published * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }))}. ` : ""}Come back then: it plays here.</p>`);
  }
  if (v.live === "is_live") { // through Parlor, in hls.js: go back over its last hour, LIVE takes you to now (live.js)
    for (const el of ["#quality", "#captions", "#sbToggle", "#highlight", "#seekmap", ".ptools .vol"]) { const x = $(el); if (x) x.hidden = true; } // the player's own controls do these
    $("#theater").addEventListener("click", () => { const on = !pref("theater"); setPref("theater", on); $("#watch").classList.toggle("theater", on); });
    state.mode = "live";
    state.live = livePlayer(box, video, `/api/live/yt/${encodeURIComponent(v.id)}.m3u8`);
    $("#fullscreen").addEventListener("click", () => fullToggle(box, $("#video")));
    return;
  }

  // the server streams video and audio apart; keep the audio element in step with the video
  const sync = () => { if (state.mode === "stream" && Math.abs(audio.currentTime - video.currentTime) > 0.3) audio.currentTime = video.currentTime; };
  const on = (el, ev, fn) => el.addEventListener(ev, fn);
  on(video, "play", () => { if (state.mode === "stream") { sync(); audio.play().catch(() => {}); } });
  on(video, "pause", () => { if (!state.waitingForAudio) audio.pause(); save(); });
  on(video, "seeking", () => { if (state.mode === "stream") audio.currentTime = video.currentTime; });
  on(video, "waiting", () => { if (state.mode === "stream") audio.pause(); });
  on(video, "playing", () => { if (state.mode === "stream") { sync(); if (audio.paused) audio.play().catch(() => {}); } });
  on(video, "ratechange", () => { audio.playbackRate = video.playbackRate; setPref("speed", video.playbackRate); });
  on(audio, "waiting", () => {
    if (state.mode !== "stream" || video.paused) return;
    state.waitingForAudio = true;
    video.pause();
    clearTimeout(state.audioTimer); // slow audio: after 8 s carry on rather than hang
    state.audioTimer = setTimeout(() => {
      if (state.waitingForAudio) { state.waitingForAudio = false; video.play().catch(() => {}); toast("The sound is slow to load"); }
    }, 8000);
  });
  on(audio, "canplay", () => { clearTimeout(state.audioTimer); if (state.waitingForAudio) { state.waitingForAudio = false; video.play().catch(() => {}); } });
  on(video, "play", () => { if (state.waitingForAudio) { state.waitingForAudio = false; clearTimeout(state.audioTimer); } });
  on(audio, "error", () => {
    if (state.mode !== "stream" || !audio.getAttribute("src")) return;
    clearTimeout(state.audioTimer);
    state.waitingForAudio = false;
    const failed = audio.src.split("/").pop();
    (state.badAudio ||= new Set()).add(failed);
    const next = v.audio.find((f) => playable(audio, f) && !state.badAudio.has(f.id));
    if (next) {
      const resumeAt = video.currentTime;
      audio.src = `/api/yt/stream/${v.id}/${next.id}`;
      audio.currentTime = resumeAt;
      if (!video.paused) audio.play().catch(() => {});
      toast("Switched to another sound stream");
    } else {
      video.pause();
      overlay(`<strong>The sound wouldn't load</strong><p>${esc(audio.error?.message || "YouTube refused the audio stream.")}</p><button class="primary" data-retry-quality>Try again</button>`);
    }
  });
  on(video, "ended", () => { audio.pause(); save(true); upNext(); });
  on(video, "timeupdate", () => { sponsorCheck(); chapterMark(); });
  on(video, "error", () => {
    if (state.mode === "file" || !video.currentSrc) return;
    overlay(`<strong>This stream wouldn't play</strong><p>${esc(video.error?.message || "Your browser couldn't play it.")}</p>
      <button class="primary" data-retry-quality>Try another quality</button>`);
  });
  state.timers.push(setInterval(() => { if (!video.paused && !video.seeking) sync(); }, 1000));
  state.timers.push(setInterval(() => { if (!video.paused) save(); }, 10000));

  const volume = $("#volume");
  const setVolume = (x) => {
    x = Math.min(1, Math.max(0, x));
    audio.volume = video.volume = x; volume.value = x; setPref("volume", x);
  };
  setVolume(pref("volume"));
  on(volume, "input", () => { audio.muted = video.muted = false; setVolume(+volume.value); });
  on(video, "volumechange", () => { audio.muted = video.muted; });

  function load(choice, keepTime) {
    const t0 = keepTime ? video.currentTime : startAt();
    const wasPlaying = keepTime && !video.paused;
    overlay("");
    if (choice === "file") {
      state.mode = "file"; audio.removeAttribute("src"); audio.load();
      video.src = `/api/yt/file/${v.id}`;
    } else if (choice?.startsWith("muxed:")) {
      state.mode = "file"; audio.removeAttribute("src"); audio.load();
      video.src = `/api/yt/stream/${v.id}/${choice.slice(6)}`;
    } else {
      const f = fmtOf(v.video, choice);
      if (!f || !audioFmt) return overlay(`<strong>Your browser can't play these streams</strong><p>Download the video instead, and it plays from here.</p>`);
      state.mode = "stream";
      video.src = `/api/yt/stream/${v.id}/${f.id}`;
      if (!audio.src.endsWith(`/${audioFmt.id}`)) audio.src = `/api/yt/stream/${v.id}/${audioFmt.id}`;
      $("#stat").textContent = `${qualityLabel(f)} · ${f.codec.replace("vp09", "vp9")} + ${audioFmt.codec} ${Math.round(audioFmt.abr || 0)}k`;
    }
    if (state.mode === "file") $("#stat").textContent = choice === "file" ? "Playing your downloaded copy" : "One combined stream";
    video.playbackRate = audio.playbackRate = pref("speed");
    video.addEventListener("loadedmetadata", () => {
      if (t0) video.currentTime = t0;
      if (state.mode === "stream") audio.currentTime = video.currentTime;
      if (wasPlaying || !keepTime) video.play().catch(() => {});
    }, { once: true });
  }
  function startAt() {
    if (at) return +at;
    const p = v.position;
    if (p > 15 && (!v.duration || p < v.duration - 30)) {
      toast(`Picking up at ${clock(p)}`);
      return p;
    }
    return 0;
  }
  const initial = v.downloaded ? "file" : first ? first.id : v.muxed[0] ? `muxed:${v.muxed[0].id}` : null;
  if (!initial) overlay(`<strong>Your browser can't play this video's streams</strong><p>Download it instead, and it plays from here.</p>`);
  else { $("#quality").value = initial; load(initial); }
  on($("#quality"), "change", (e) => load(e.target.value, true));
  box.addEventListener("click", (e) => { if (e.target.closest("[data-retry-quality]")) { const sel = $("#quality"); sel.selectedIndex = Math.min(sel.options.length - 1, sel.selectedIndex + 1); load(sel.value, true); } });

  // captions
  const capSel = $("#captions");
  const showCaptions = (lang) => {
    $$("track", video).forEach((tr) => tr.remove());
    if (!lang) return;
    const tr = document.createElement("track");
    Object.assign(tr, { kind: "subtitles", srclang: lang, label: lang, src: `/api/yt/captions/${v.id}/${encodeURIComponent(lang)}`, default: true });
    video.append(tr);
    tr.addEventListener("load", () => { tr.track.mode = "showing"; });
    tr.track.mode = "showing";
  };
  const wantedLang = pref("captions");
  const match = wantedLang && v.captions.find((c) => c.lang === wantedLang || c.lang.startsWith(wantedLang + "-"));
  if (match) { capSel.value = match.lang; showCaptions(match.lang); }
  on(capSel, "change", () => { setPref("captions", capSel.value.replace(/-orig$/, "")); showCaptions(capSel.value); });

  // SponsorBlock: skip what you chose to skip, and offer to undo
  const sbBtn = $("#sbToggle");
  let sbOn = true;
  on(sbBtn, "click", () => { sbOn = !sbOn; sbBtn.setAttribute("aria-pressed", sbOn); sbBtn.classList.toggle("on", sbOn); toast(sbOn ? "Skipping sponsors" : "Not skipping sponsors"); });
  sbBtn.classList.add("on");
  function sponsorCheck() {
    if (!sbOn) return;
    const now = video.currentTime;
    for (const s of segments) {
      if (s.action !== "skip" && s.action !== "mute") continue;
      if (!pref("skip").includes(s.category) || state.allowed.has(s)) continue;
      if (s.action === "mute") {
        const inside = now >= s.start && now < s.end, sound = state.mode === "stream" ? audio : video;
        if (inside && !sound.muted) { sound.muted = true; state.sbMuted = true; }
        else if (!inside && state.sbMuted) { sound.muted = false; state.sbMuted = false; }
        continue;
      }
      if (now >= s.start && now < s.end - 0.4) {
        video.currentTime = s.end;
        skipped(s);
        break;
      }
    }
  }
  function skipped(s) {
    $(".skip-toast", box)?.remove();
    box.insertAdjacentHTML("beforeend", `<div class="skip-toast">Skipped ${esc((SB_LABEL[s.category] || s.category).toLowerCase())}<button data-unskip>Undo</button></div>`);
    const el = $(".skip-toast", box);
    $("[data-unskip]", el).onclick = () => { state.allowed.add(s); video.currentTime = s.start; el.remove(); };
    setTimeout(() => el.remove(), 5000);
  }
  $("#highlight")?.addEventListener("click", () => { const h = segments.find((s) => s.category === "poi_highlight"); if (h) video.currentTime = h.start; });

  // the seek map: "most replayed" heat, chapters, SponsorBlock segments and a live playhead
  const map = $("#seekmap");
  const dur = () => video.duration || v.duration || 1;
  const heat = v.heatmap.length ? (() => {
    const max = Math.max(...v.heatmap.map((h) => h[2])) || 1;
    const pts = v.heatmap.map(([s, e, val]) => `${(((s + e) / 2) / (v.duration || 1)) * 1000},${34 - (val / max) * 28}`);
    return `<svg class="heat" viewBox="0 0 1000 34" preserveAspectRatio="none" aria-hidden="true"><path d="M0,34 L${pts.join(" L")} L1000,34 Z"/></svg>`;
  })() : "";
  const pct = (x) => `${(100 * x) / (v.duration || 1)}%`;
  map.innerHTML = heat + v.chapters.slice(1).map((c) => `<span class="chap" style="left:${pct(c.start)}"></span>`).join("") +
    segments.filter((s) => s.end > s.start).map((s) => `<span class="seg sb-${esc(s.category)}" title="${esc(SB_LABEL[s.category] || s.category)}" style="left:${pct(s.start)};width:${pct(s.end - s.start)}"></span>`).join("") +
    `<span class="done"></span><span class="head"></span><span class="hover" hidden></span>`;
  const head = $(".head", map), done = $(".done", map), tip = $(".hover", map);
  const frame = () => {
    const x = (100 * video.currentTime) / dur();
    head.style.left = `${x}%`; done.style.width = `${x}%`;
    state.raf = requestAnimationFrame(frame);
  };
  state.raf = requestAnimationFrame(frame);
  const timeAt = (e) => { const r = map.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * dur(); };
  on(map, "click", (e) => { video.currentTime = timeAt(e); });
  on(map, "mousemove", (e) => {
    const s = timeAt(e);
    const ch = [...v.chapters].reverse().find((c) => c.start <= s);
    tip.hidden = false; tip.textContent = clock(s) + (ch ? ` · ${ch.title}` : "");
    tip.style.left = `${Math.min(92, Math.max(8, (100 * s) / dur()))}%`;
  });
  on(map, "mouseleave", () => { tip.hidden = true; });

  function chapterMark() {
    const list = $$("#chapters button");
    if (!list.length) return;
    let idx = -1;
    v.chapters.forEach((c, i) => { if (video.currentTime >= c.start) idx = i; });
    list.forEach((b, i) => b.classList.toggle("now", i === idx));
  }

  // theater, full screen, keys
  on($("#theater"), "click", () => { const on_ = !pref("theater"); setPref("theater", on_); $("#watch").classList.toggle("theater", on_); });
  const fullscreen = () => fullToggle(box, video);
  on($("#fullscreen"), "click", fullscreen);
  on(video, "dblclick", fullscreen);
  state.keys = (e) => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) || e.metaKey || e.ctrlKey || e.altKey || inMini(video)) return;
    const k = e.key;
    const act = {
      " ": () => (video.paused ? video.play() : video.pause()), k: () => (video.paused ? video.play() : video.pause()),
      j: () => (video.currentTime -= 10), l: () => (video.currentTime += 10), ArrowLeft: () => (video.currentTime -= 5), ArrowRight: () => (video.currentTime += 5),
      ArrowUp: () => setVolume(video.volume + 0.05), ArrowDown: () => setVolume(video.volume - 0.05),
      m: () => { video.muted = !video.muted; audio.muted = video.muted; toast(video.muted ? "Muted" : "Sound on"); },
      f: fullscreen, t: () => $("#theater").click(), i: miniSmall,
      c: () => { capSel.selectedIndex = capSel.selectedIndex ? 0 : Math.min(1, capSel.options.length - 1); capSel.dispatchEvent(new Event("change")); },
      ">": () => { video.playbackRate = Math.min(3, video.playbackRate + 0.25); toast(`${video.playbackRate}×`); },
      "<": () => { video.playbackRate = Math.max(0.25, video.playbackRate - 0.25); toast(`${video.playbackRate}×`); },
      N: () => upNext(true),
    }[k] || (/^[0-9]$/.test(k) ? () => (video.currentTime = (dur() * +k) / 10) : null);
    if (act) { e.preventDefault(); act(); }
  };
  document.addEventListener("keydown", state.keys);

  // the system's media controls and lock screen
  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: v.title, artist: v.channel, artwork: [{ src: v.thumbnail, sizes: "1280x720" }] });
    const ms = navigator.mediaSession;
    ms.setActionHandler("play", () => video.play());
    ms.setActionHandler("pause", () => video.pause());
    ms.setActionHandler("seekbackward", () => (video.currentTime -= 10));
    ms.setActionHandler("seekforward", () => (video.currentTime += 10));
    ms.setActionHandler("nexttrack", () => upNext(true));
  }

  function save(ended) {
    const position = ended ? v.duration || video.currentTime : video.currentTime;
    if (!position || Math.abs(position - state.saved) < 2) return;
    state.saved = position;
    post("/api/me/history", { video: card, position }).catch(() => {});
  }
  state.save = save;
  addEventListener("pagehide", state.onHide = () => save());
}

function stopPlayer() {
  if (!player) return;
  player.live?.destroy();
  player.save?.();
  player.timers.forEach(clearInterval);
  clearTimeout(player.audioTimer);
  cancelAnimationFrame(player.raf);
  document.removeEventListener("keydown", player.keys);
  removeEventListener("pagehide", player.onHide);
  player.video.pause(); player.audio.pause();
  player.video.removeAttribute("src"); player.audio.removeAttribute("src");
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  player = null;
}
addEventListener("hashchange", () => { if (!location.hash.startsWith("#/watch/") && !inMini(player?.video)) stopPlayer(); }); // small in the corner: it plays on

async function fillAside(v) {
  const aside = $("#aside");
  if (!aside) return;
  let title, items;
  const at = playQueue?.items.findIndex((i) => i.id === v.id) ?? -1;
  if (at >= 0) {
    title = `Up next in ${playQueue.title}`;
    items = playQueue.items.slice(at + 1).concat(playQueue.items.slice(0, at)).slice(0, 30);
  } else {
    playQueue = null;
    title = "Up next";
    items = (await api(`/api/yt/related/${v.id}`).catch(() => ({ items: [] }))).items.filter((i) => i.id !== v.id).slice(0, 24);
    if (!items.length && v.channel_id) { // YouTube's list couldn't be read: the channel's other videos instead
      title = `More from ${v.channel}`;
      items = (await api(`/api/yt/channel/${v.channel_id}`).catch(() => ({ items: [] }))).items.filter((i) => i.type === "video" && i.id !== v.id).slice(0, 20);
    }
  }
  if (!$("#aside")) return;
  aside.innerHTML = items.length ? `<h2>${esc(title)}</h2><div class="upnext"${playQueue ? ` data-queue="${esc(playQueue.title)}"` : ""}>${items.map((i) => vcard(i)).join("")}</div>` : "";
  aside.dataset.next = items[0]?.id || "";
}

let autoplayTimer;
function upNext(now) {
  const next = $("#aside")?.dataset.next;
  if (!next || (!now && (!pref("autoplay") || inMini($("#player"))))) return;
  if (now) return go(`#/watch/${next}`);
  const box = $("#player");
  box?.insertAdjacentHTML("beforeend", `<div class="overlay" id="autoplay"><strong>Up next in 5 seconds</strong><div class="actions" style="justify-content:center">
    <a class="primary" href="#/watch/${esc(next)}">${ICON.play}Play now</a><button class="ghost" style="color:#fff" data-cancel-next>Cancel</button></div></div>`);
  clearTimeout(autoplayTimer);
  autoplayTimer = setTimeout(() => { if ($("#autoplay")) go(`#/watch/${next}`); }, 5000);
  $("[data-cancel-next]")?.addEventListener("click", () => { clearTimeout(autoplayTimer); $("#autoplay")?.remove(); });
}

document.addEventListener("click", (e) => {
  const seek = e.target.closest("[data-seek]");
  if (seek && player) { player.video.currentTime = +seek.dataset.seek; player.video.play().catch(() => {}); scrollTo({ top: 0, behavior: "smooth" }); }
  if (e.target.closest("[data-desc]")) { const d = $("#desc"); d.classList.toggle("open"); e.target.textContent = d.classList.contains("open") ? "Show less" : "Show more"; }
  const tomusic = e.target.closest("[data-tomusic]");
  if (tomusic && player) queueVideo(player.card, "best", "music", tomusic);
  if (e.target.closest("[data-copy]") && player) {
    const at = Math.floor(player.video.currentTime);
    navigator.clipboard?.writeText(`https://youtu.be/${player.v.id}${at > 5 ? `?t=${at}` : ""}`).then(() => toast(at > 5 ? `Copied a link at ${clock(at)}` : "Copied the link"));
  }
  const more = e.target.closest("[data-comments]");
  if (more && player) loadComments(player.v.id, more);
});

async function loadComments(id, button) {
  button.disabled = true;
  button.innerHTML = `${SPIN.replace('class="spin"', 'class="spin" style="width:20px;height:20px"')} Loading comments…`;
  try {
    const r = await api(`/api/yt/comments/${id}`);
    const one = (c) => `<li>${img(c.avatar)}<div>
      <div class="by"><span class="${c.creator ? "creator" : ""}">${esc(c.author)}</span>${c.pinned ? "<small>Pinned</small>" : ""}<small>${since(c.published)}</small></div>
      <div class="text">${linkify(c.text, true)}</div>
      <div class="likes">${c.likes ? `<span>♥ ${compact.format(c.likes)}</span>` : ""}${c.hearted ? "<span>❤ by the creator</span>" : ""}</div>
      ${c.replies.length ? `<details><summary class="dim">${plural(c.replies.length, "reply")}</summary><ul>${c.replies.map(one).join("")}</ul></details>` : ""}
    </div></li>`;
    $("#comments").innerHTML = r.items.length ? `<ul class="comments">${r.items.map(one).join("")}</ul>` : `<p class="dim">No comments.</p>`;
  } catch (e) {
    button.disabled = false;
    button.textContent = "Try loading comments again";
    toast(e.message);
  }
}

page("watch", showWatch, "watch");
