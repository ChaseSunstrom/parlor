/* A YouTube video, played here: picture and sound apart, SponsorBlock, chapters, the seek map, comments, what's next. */

/* ---------- the player ---------- */

let autoplayTimer = 0;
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

const laterTile = (v) => act(v.later ? ICON.ok : ICON.clock, v.later ? "Saved" : "Later", { on: v.later, attrs: 'data-yt-later title="Watch later"' });

async function showWatch(t, [id, at]) {
  paint(t, `<div class="watch"><div class="wmain"><div class="player-wrap"><div class="player"><div class="overlay wait">${SPIN}</div></div></div><div class="vinfo"><div class="skel line" style="height:28px"></div><div class="skel line short"></div></div></div><aside class="aside" aria-busy="true"></aside></div>`);
  const [v, segments] = await Promise.all([api(`/api/yt/video/${encodeURIComponent(id)}`), api(`/api/yt/segments/${encodeURIComponent(id)}`).catch(() => [])]);
  if (t !== ticket) return;
  const card = { id: v.id, title: v.title, channel: v.channel, channel_id: v.channel_id, duration: v.duration, views: v.views };
  const published = v.published ? new Date(v.published * 1000).toLocaleDateString(undefined, { dateStyle: "medium" }) : "";
  const full = segments.find((s) => s.action === "full");
  const soon = v.live === "is_live" || v.live === "is_upcoming", ago = v.published ? since(v.published) : "";
  paint(t, `<div class="watch${pref("theater") ? " theater" : ""}" id="watch">
    <div class="wmain">
      <div class="player-wrap"><div class="player" id="player" style="${esc(`--photo:${cssUrl(v.thumbnail)}`)}">
        <video id="video" playsinline poster="${esc(v.thumbnail)}"></video>
        <audio id="audio" preload="auto"></audio>
      </div><div class="seekmap" id="seekmap" aria-label="Where in the video"></div></div>
      <div class="ptools">
        ${popt("quality", "Quality")}${popt("captions", "Captions", `<option value="">Off</option>${v.captions.map((c) => `<option value="${esc(c.lang)}">${esc(c.name)}</option>`).join("")}`, !v.captions.length)}
        ${popt("speed", "Speed", SPEEDS(pref("speed")))}${popt("chapterList", "Chapters", v.chapters.map((c) => `<option value="${c.start}">${esc(clock(c.start))} · ${esc(c.title)}</option>`).join(""), v.chapters.length < 2)}
        <button class="act" id="sbToggle" data-opt aria-pressed="true" title="Skip sponsors and other marked parts (SponsorBlock)"${segments.length ? "" : " hidden"}><span>Skip sponsors</span></button>
        ${segments.some((s) => s.category === "poi_highlight") ? `<button class="act" id="highlight" data-opt><span>Jump to the highlight</span></button>` : ""}
        <span class="tvonly" data-video="${cardData(card)}">${laterTile(v)}</span><span class="tvonly">${subButton(v.channel_id, v.channel, null, v.subscribed)}</span>
        <div class="pnext"></div>
      </div>
      <div class="vinfo">
        <h1>${esc(v.title)}</h1>
        <p class="facts">${[v.views != null ? views(v.views) : "", ago ? `<span title="${esc(published)}">${esc(ago)}</span>` : "", v.likes != null ? `${compact.format(v.likes)} likes` : "", '<span class="stat" id="stat"></span>'].filter(Boolean).map((f) => `<span>${f}</span>`).join("")}</p>
        <div data-video="${cardData(card)}">${tileRow([!soon && act(FICON.tune, "Options", { attrs: 'data-yt-options data-pop aria-haspopup="dialog"' }), tvButton("data-cast-yt", v.id), laterTile(v),
    !soon && (v.downloaded ? act(ICON.ok, "Downloaded", { href: `#/yt/downloads`, on: true, attrs: 'title="Downloaded: on the server"' }) : act(ICON.dl, "Download", { attrs: 'data-vdl data-pop title="Download to the server"' })),
    act(ICON.mini, "Small", { attrs: 'data-mini-ask title="Small, and look around (I)"' }), !soon && act(ICON.note, "Save audio", { attrs: 'data-tomusic title="Save the audio to your music"' }),
    act(ICON.link, "Copy link", { attrs: 'data-copy title="Copy a link to this moment"' }), act(ICON.out, "YouTube", { href: `https://www.youtube.com/watch?v=${esc(v.id)}`, attrs: 'target="_blank" rel="noopener noreferrer" title="Open on YouTube"' })])}</div>
        <div class="chan">
          <a class="who" href="${chanHref(v)}"><b>${esc(v.channel)}${v.verified ? `<span class="tick" title="Verified">${ICON.ok}</span>` : ""}</b>${v.followers != null ? `<span>${compact.format(v.followers)} subscribers</span>` : ""}</a>
          ${subButton(v.channel_id, v.channel, null, v.subscribed)}
        </div>
        ${full ? `<p class="pill pending"><span class="dot"></span>${esc(SB_LABEL[full.category] || full.category)}: marked for the whole video</p>` : ""}
        ${v.music ? `<p><a class="ghost" href="#/music/search/${encodeURIComponent([v.music.artist, v.music.track].filter(Boolean).join(" "))}">${ICON.disc}Find “${esc(v.music.track)}” in Music</a></p>` : ""}
        ${v.description || v.category ? `<div class="desc" id="desc">
          <div class="text">${linkify(v.description || "", true)}</div>
          ${v.description?.length > 300 || v.description?.split("\n").length > 4 ? `<button class="more-txt" data-desc>More</button>` : ""}
        </div>` : ""}
        ${v.chapters.length ? `<h2>Chapters</h2><ol class="chapters" id="chapters">${v.chapters.map((c) => `<li><button data-seek="${c.start}"><span class="at">${clock(c.start)}</span><span>${esc(c.title)}</span></button></li>`).join("")}</ol>` : ""}
        <h2>Comments${v.comments ? ` <span class="dim">${compact.format(v.comments)}</span>` : ""}</h2>
        <div id="comments"><button class="ghost" data-comments>Show comments</button></div>
      </div>
    </div>
    <aside class="aside" id="aside" aria-busy="true"></aside>
  </div>`);
  fitTiles();
  nameOnce();
  setupPlayer(v, card, segments, at);
  fillAside(v);
}

function setupPlayer(v, card, segments, at) {
  stopPlayer();
  const video = $("#video"), audio = $("#audio"), box = $("#player");
  const state = { v, card, segments, video, audio, saved: 0, allowed: new Set(), timers: [], waitingForAudio: false, mode: "stream" };
  player = state;
  const fmtOf = (list, id) => list.find((f) => f.id === id);
  const audioFmt = v.audio.find((f) => playable(audio, f));
  const want = { best: 4320, 2160: 2160, 1440: 1440, 1080: 1080, 720: 720, 480: 480, 360: 360 }[pref("quality")] || 1080;
  const first = pickVideo(video, v.video, want);
  const choices = v.video.filter((f) => playable(video, f) && (!f.hdr || !v.video.some((g) => !g.hdr && g.height === f.height)));
  const seen = new Set();
  const opts = choices.filter((f) => { const k = qualityLabel(f); if (seen.has(k)) return false; seen.add(k); return f === pickVideo(video, v.video.filter((g) => qualityLabel(g) === k), 9999); });
  $("#quality").innerHTML = (v.downloaded ? `<option value="file">Downloaded (${esc(v.downloaded.quality === "best" ? "best" : v.downloaded.quality + "p")})</option>` : "") +
    opts.map((f) => `<option value="${esc(f.id)}">${qualityLabel(f)}</option>`).join("") +
    (v.muxed.length ? `<option value="muxed:${esc(v.muxed[0].id)}">${v.muxed[0].height || 360}p (one stream)</option>` : "");

  function overlay(html) {
    $$(".overlay, .poster-bg", box).forEach((x) => x.remove());
    box.classList.toggle("asks", !!html);
    if (!html) return;
    box.insertAdjacentHTML("beforeend", `<div class="poster-bg"></div><div class="overlay">${html}</div>`);
    if (isTv()) ($(".overlay .primary", box) || $(".overlay button, .overlay a", box))?.focus({ preventScroll: true });
  }
  filmSession(video, { title: v.title, artist: v.channel, image: v.thumbnail, seek: v.live !== "is_live", next: () => upNext(true) });
  const fullscreen = () => fullToggle(box, video);
  if (v.live === "is_upcoming") {
    return overlay(`<strong>This hasn't started yet</strong><p>${v.published ? `It starts ${esc(new Date(v.published * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }))}. ` : ""}Come back then: it plays here.</p>`);
  }
  if (v.live === "is_live") { // through Parlor, in hls.js: go back over its last hour, LIVE takes you to now (live.js)
    for (const el of ["#quality", "#captions", "#speed", "#chapterList"]) poptShow($(el), false); // a live stream has none of these
    for (const el of ["#sbToggle", "#highlight", "#seekmap"]) { const x = $(el); if (x) x.hidden = true; }
    filmControls(box, video, { title: v.title, live: true, fails: null, full: fullscreen });
    state.mode = "live";
    state.live = livePlayer(box, video, `/api/live/yt/${encodeURIComponent(v.id)}.m3u8`);
    return;
  }

  const tools = $("#view .ptools"), ctl = filmControls(box, video, { title: v.title, tools, fails: null, full: fullscreen, mapped: true, len: () => (isFinite(video.duration) && video.duration > 0 ? video.duration : v.duration || 0) });
  $("#view [data-yt-options]")?.addEventListener("click", (e) => filmOptions(tools, e.currentTarget));

  // the server streams video and audio apart; keep the audio element in step with the video
  const sync = () => { if (state.mode === "stream" && Math.abs(audio.currentTime - video.currentTime) > 0.3) audio.currentTime = video.currentTime; };
  const on = (el, ev, fn) => el.addEventListener(ev, fn);
  on(video, "play", () => { if (state.mode === "stream") { sync(); audio.play().catch(() => {}); } });
  on(video, "pause", () => { if (!state.waitingForAudio) audio.pause(); save(); });
  on(video, "seeking", () => { if (state.mode === "stream") audio.currentTime = video.currentTime; });
  on(video, "waiting", () => { if (state.mode === "stream") audio.pause(); });
  on(video, "playing", () => { if (state.mode === "stream") { sync(); if (audio.paused) audio.play().catch(() => {}); } });
  on(video, "ratechange", () => { audio.playbackRate = video.playbackRate; setPref("speed", video.playbackRate); $("#speed").innerHTML = SPEEDS(video.playbackRate); });
  on($("#speed"), "change", (e) => { video.playbackRate = +e.target.value; });
  on($("#chapterList"), "change", (e) => { video.currentTime = +e.target.value; });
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
      overlay(`<strong>The sound won't load</strong><p>YouTube didn't give it. Another quality often has one that works.</p><button class="primary" data-retry-quality>Try another quality</button>`);
    }
  });
  on(video, "ended", () => { audio.pause(); save(true); upNext(); });
  on(video, "timeupdate", () => { sponsorCheck(); chapterMark(); });
  on(video, "error", () => {
    if (!video.error || !video.getAttribute("src")) return;
    const sel = $("#quality"), ours = sel.value === "file", more = sel.selectedIndex < sel.options.length - 1;
    overlay(`<strong>${ours ? "The downloaded copy won't play here" : "This won't play as it is"}</strong><p>${ours ? "This device can't play that file, or it isn't there any more." : "This device can't play the video in this quality, or YouTube stopped sending it."}</p>
      <button class="primary" data-retry-quality>${!more ? "Try again" : ours ? "Play it from YouTube" : "Try another quality"}</button>`);
  });
  state.timers.push(setInterval(() => { if (!video.paused && !video.seeking) sync(); }, 1000));
  state.timers.push(setInterval(() => { if (!video.paused) save(); }, 10000));

  const setVolume = (x) => { video.muted = false; video.volume = Math.min(1, Math.max(0, x)); setPref("volume", video.volume); }; // the control over the picture shows it
  on(video, "volumechange", () => { audio.volume = video.volume; audio.muted = video.muted; }); // the picture carries the choice, the sound stream follows
  audio.volume = video.volume;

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
      if (!f || !audioFmt) return overlay(`<strong>This won't play here as it is</strong><p>Download it: then it plays from this page.</p><button class="primary" data-ask-dl data-pop>Download</button>`);
      state.mode = "stream";
      video.src = `/api/yt/stream/${v.id}/${f.id}`;
      if (!audio.src.endsWith(`/${audioFmt.id}`)) audio.src = `/api/yt/stream/${v.id}/${audioFmt.id}`;
      $("#stat").textContent = qualityLabel(f);
    }
    if (state.mode === "file") $("#stat").textContent = choice === "file" ? "Downloaded copy" : "";
    video.playbackRate = audio.playbackRate = pref("speed");
    video.addEventListener("loadedmetadata", () => {
      ctl.marks(v.chapters.map((c) => [c.start, c.title]));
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
  if (!initial) overlay(`<strong>This won't play here as it is</strong><p>Download it: then it plays from this page.</p><button class="primary" data-ask-dl data-pop>Download</button>`);
  else { $("#quality").value = initial; load(initial); }
  on($("#quality"), "change", (e) => load(e.target.value, true));
  box.addEventListener("click", (e) => { if (e.target.closest("[data-ask-dl]")) askDownload(e.target.closest("[data-ask-dl]"), card); if (e.target.closest("[data-retry-quality]")) { const sel = $("#quality"); if (sel.value === "file" && first) sel.value = first.id; else sel.selectedIndex = Math.min(sel.options.length - 1, sel.selectedIndex + 1); load(sel.value, true); } });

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
    `<span class="hover" hidden></span>`;
  const tip = $(".hover", map);
  const line = seekLine(map, { len: dur, now: () => video.currentTime, to: (s) => { video.currentTime = s; ctl.wake(); }, show: (s) => { // dragged, or pointed at: where it leads
    tip.hidden = s == null;
    if (s == null) return;
    const ch = [...v.chapters].reverse().find((c) => c.start <= s);
    tip.textContent = clock(s) + (ch ? ` · ${ch.title}` : "");
    const half = tip.offsetWidth / 2 + 4, w = map.clientWidth;
    tip.style.left = `${Math.min(w - half, Math.max(half, (s / dur()) * w))}px`;
  } });
  for (const k of ["timeupdate", "seeking", "loadedmetadata"]) on(video, k, line.draw);
  line.draw();

  function chapterMark() {
    const list = $$("#chapters button");
    if (!list.length) return;
    let idx = -1;
    v.chapters.forEach((c, i) => { if (video.currentTime >= c.start) idx = i; });
    list.forEach((b, i) => b.classList.toggle("now", i === idx));
    if (idx >= 0 && document.activeElement !== $("#chapterList")) $("#chapterList").selectedIndex = idx;
  }

  // theater, full screen, keys
  const theater = () => { const on_ = !pref("theater"); setPref("theater", on_); $("#watch").classList.toggle("theater", on_); };
  $(".fctl [data-f=full]", box)?.insertAdjacentHTML("beforebegin", `<button type="button" class="fb fwide" data-theater title="Theater (T)" aria-label="Theater: the picture over the whole width">${ICON.wide}</button>`);
  $("[data-theater]", box)?.addEventListener("click", theater);
  state.keys = (e) => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) || e.metaKey || e.ctrlKey || e.altKey || inMini(video) || document.querySelector("dialog[open]")) return;
    const k = e.key;
    if (k === " " && document.activeElement.matches("button, a, summary")) return; // the space bar presses what has the focus
    const act = {
      " ": () => (video.paused ? video.play() : video.pause()), k: () => (video.paused ? video.play() : video.pause()),
      j: () => (video.currentTime -= 10), l: () => (video.currentTime += 10), ArrowLeft: () => (video.currentTime -= 5), ArrowRight: () => (video.currentTime += 5),
      ArrowUp: () => setVolume(video.volume + 0.05), ArrowDown: () => setVolume(video.volume - 0.05),
      m: () => { video.muted = !video.muted; toast(video.muted ? "Sound off" : "Sound on"); },
      f: fullscreen, t: theater, i: miniSmall,
      c: () => { capSel.selectedIndex = capSel.selectedIndex ? 0 : Math.min(1, capSel.options.length - 1); capSel.dispatchEvent(new Event("change")); },
      ">": () => { video.playbackRate = Math.min(3, video.playbackRate + 0.25); toast(`${video.playbackRate}×`); },
      "<": () => { video.playbackRate = Math.max(0.25, video.playbackRate - 0.25); toast(`${video.playbackRate}×`); },
      N: () => upNext(true),
    }[k] || (/^[0-9]$/.test(k) ? () => (video.currentTime = (dur() * +k) / 10) : null);
    if (act) { e.preventDefault(); act(); ctl.wake(); }
  };
  document.addEventListener("keydown", state.keys);

  function save(ended, say = post) {
    const position = ended ? v.duration || video.currentTime : video.currentTime;
    if (!position || Math.abs(position - state.saved) < (say === post ? 2 : 1)) return;
    state.saved = position;
    say("/api/me/history", { video: card, position }).catch(() => {});
  }
  state.save = save;
  addEventListener("pagehide", state.onHide = () => save(false, lastWord));
  document.addEventListener("visibilitychange", state.onDark = () => { if (document.hidden) save(false, lastWord); });
}

function stopPlayer() {
  if (!player) return;
  player.live?.destroy();
  player.save?.();
  player.timers.forEach(clearInterval);
  clearTimeout(player.audioTimer);
  document.removeEventListener("keydown", player.keys);
  removeEventListener("pagehide", player.onHide);
  document.removeEventListener("visibilitychange", player.onDark);
  player.video.pause(); player.audio.pause();
  player.video.removeAttribute("src"); player.audio.removeAttribute("src");
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  player = null;
  clearTimeout(autoplayTimer);
  filmGone(); // the song's bar has the media keys again, and goes on if this was short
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
  if (!aside.isConnected) return;
  aside.removeAttribute("aria-busy");
  aside.innerHTML = items.length ? `<h2>${esc(title)}</h2><div class="upnext">${items.map(upRow).join("")}</div>` : "";
  aside.dataset.next = items[0]?.id || "";
  const four = $("#view .pnext"); // a TV's options show the first of them
  if (four && isTv()) four.innerHTML = items.slice(0, 4).map((i) => card({ href: `#/watch/${esc(i.id)}`, shape: "wide", art: artUrl(i.thumb || ytThumb(i.id)), title: i.title, sub: i.channel })).join("");
}
/** one of the videos that come next: a picture at the left, its name, channel and views beside it; what else it can do behind the same ⋯ as on its card */
const upRow = (v) => `<article class="card upcard has-more" data-video="${cardData(v)}"><a class="card-a" href="#/watch/${esc(v.id)}"><span class="jart"><img src="${esc(artUrl(v.thumb || ytThumb(v.id)))}" alt="" loading="lazy">${
  v.live === "is_live" ? '<span class="len live">LIVE</span>' : v.duration ? `<span class="len">${clock(v.duration)}</span>` : ""}${v.position && v.duration ? `<span class="meter"><i style="width:${Math.min(100, (100 * v.position) / v.duration).toFixed(1)}%"></i></span>` : ""}</span>
  <span class="uptxt"><span class="t">${esc(v.title)}</span><span class="s">${esc(v.channel || "")}</span><span class="s">${esc([views(v.views), since(v.published)].filter(Boolean).join(" · "))}</span></span></a>
  ${moreOf(videoMore(v), v.title)}</article>`;

function upNext(now) {
  const next = $("#aside")?.dataset.next;
  if (now) return next && go(`#/watch/${next}`);
  const box = $("#player");
  if (!box || inMini(box)) return;
  const x = $("#aside .upcard"), auto = next && pref("autoplay");
  let n = 5;
  box.insertAdjacentHTML("beforeend", `<div class="overlay upnow" id="autoplay">${next ? `<img class="nextart" src="${esc($("img", x)?.src || "")}" alt=""><p>Up next</p><strong>${esc($(".t", x)?.textContent || "")}</strong>` : "<strong>The end</strong>"}
    <div class="actions">${next ? `<a class="primary" href="#/watch/${esc(next)}">${ICON.play}Play now${auto ? `<span class="count" id="upCount">${n}</span>` : ""}</a>` : ""}<button class="${next ? "ghost" : "primary"}" data-cancel-next>${auto ? "Stay here" : "Watch again"}</button></div></div>`);
  box.classList.add("asks");
  if (isTv()) $("#autoplay .primary").focus({ preventScroll: true });
  clearTimeout(autoplayTimer);
  const tick = () => { if (!$("#upCount")) return; if (--n <= 0) return onward(`#/watch/${next}`); $("#upCount").textContent = n; autoplayTimer = setTimeout(tick, 1000); };
  if (auto) autoplayTimer = setTimeout(tick, 1000);
  $("[data-cancel-next]").addEventListener("click", () => { clearTimeout(autoplayTimer); $("#autoplay")?.remove(); box.classList.remove("asks"); if (!auto && player) { player.video.currentTime = 0; player.video.play().catch(() => {}); } });
}

document.addEventListener("click", (e) => {
  const seek = e.target.closest("[data-seek]");
  if (seek && player) { player.video.currentTime = +seek.dataset.seek; player.video.play().catch(() => {}); if (!phoneWide() || innerWidth > innerHeight) scrollTo({ top: 0, behavior: "smooth" }); } // held upright the picture is in sight already
  if (e.target.closest("[data-desc]")) { const d = $("#desc"); d.classList.toggle("open"); e.target.textContent = d.classList.contains("open") ? "Less" : "More"; }
  const tomusic = e.target.closest("[data-tomusic]");
  if (tomusic && player) queueVideo(player.card, "best", "music");
  if (e.target.closest("[data-copy]") && player) {
    const at = Math.floor(player.video.currentTime);
    navigator.clipboard?.writeText(`https://youtu.be/${player.v.id}${at > 5 ? `?t=${at}` : ""}`).then(() => toast(at > 5 ? `Copied a link at ${clock(at)}` : "Copied the link"));
  }
  if (e.target.closest("[data-yt-later]") && player) {
    const { card, v } = player;
    (v.later ? del(`/api/me/later/${card.id}`) : post("/api/me/later", card)).then(() => {
      v.later = !v.later;
      $$("[data-yt-later]").forEach((b) => { b.outerHTML = laterTile(v); });
      fitTiles();
      toast(v.later ? "Saved to Watch later" : "Removed from Watch later");
    }, (err) => toast(err.message));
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
