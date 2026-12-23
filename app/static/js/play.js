/* A film or an episode, played here: Jellyfin's stream, its place kept, its sound and subtitles. */

/* ---------- the video player ---------- */

/* where you got to (or that you finished) with no server to hear it is kept on this device, one per film, and sent when the server answers */
const jfPendKey = (id) => `${offWho()} ${id}`;
function jfPending() { try { return JSON.parse(localStorage.getItem("parlor:jfpending")) || {}; } catch { return {}; } }
function jfSend(body) {
  return post("/api/jf/progress", body).catch((err) => {
    if (!err.offline) return;
    try { localStorage.setItem("parlor:jfpending", JSON.stringify({ ...jfPending(), [jfPendKey(body.id)]: { ...jfPending()[jfPendKey(body.id)], ...body } })); } catch { /* storage full */ }
  });
}
async function jfFlush() {
  if (!ME) return;
  for (const [k, body] of Object.entries(jfPending())) {
    if (!k.startsWith(`${offWho()} `)) continue; // someone else's on this device: theirs to send
    try { await post("/api/jf/progress", body); } catch (err) { if (![404, 422].includes(err.status)) return; } // kept for the next time unless Jellyfin says it can never take it (the film's gone)
    const left = jfPending();
    if (JSON.stringify(left[k]) === JSON.stringify(body)) delete left[k]; // a newer place made meanwhile stays
    try { localStorage.setItem("parlor:jfpending", JSON.stringify(left)); } catch { /* storage full */ }
  }
}

let jfp = null;
let jfStopping = null; // the last conversion being stopped: the next film waits for it, or a graphics card out of memory refuses the new one
/** tell Jellyfin to stop converting for a play that's over (it holds the server's graphics memory until it's told, or a minute passes) */
function jfStop(p) {
  if (p?.method !== "transcode" || !p.play_session) return;
  const mine = (jfStopping = post("/api/jf/stopped", { play_session: p.play_session }).catch(() => {}).finally(() => { if (jfStopping === mine) jfStopping = null; }));
}
function stopJf() {
  if (!jfp) return;
  const s = jfp;
  jfp = null;
  s.save();
  s.timers.forEach(clearInterval);
  clearTimeout(s.countdown);
  document.removeEventListener("keydown", s.keys);
  removeEventListener("pagehide", s.onHide);
  s.hls?.destroy();
  s.video.pause();
  s.video.removeAttribute("src");
  s.video.load(); // stops the download
  jfStop(s.p);
  dockKeys();
}
addEventListener("hashchange", () => { if (!location.hash.startsWith("#/jf/play/") && !inMini(jfp?.video)) stopJf(); }); // small in the corner: it plays on

async function attach(video, url, at, s) {
  s.hls?.destroy();
  s.hls = null;
  [...video.querySelectorAll("track")].forEach((tr) => tr.remove());
  if (/\.m3u8(\?|$)/.test(url) && !video.canPlayType("application/vnd.apple.mpegurl")) {
    await loadScript("vendor/hls.light.min.js");
    if (s !== jfp) return;
    if (window.Hls?.isSupported()) {
      s.hls = new Hls({ startPosition: at || -1, maxBufferLength: 30 });
      s.hls.on(Hls.Events.ERROR, (_, d) => { if (d.fatal) s.fail(d.details || "the stream stopped"); });
      s.hls.loadSource(url);
      s.hls.attachMedia(video);
      return;
    }
  }
  video.src = url + (at && !/\.m3u8/.test(url) ? `#t=${at}` : "");
}

// mpv closed (the desktop app): leave the "Playing in mpv" page for where the person came from, which shows the new place
// mpv never played it (a file it can't open, a server it can't reach): this window's player tries instead
let mpvDone = ""; // where the "Playing in mpv" page leads when mpv closes: the film's or the show's page
if (DESKTOP) parlorDesktop.onClosed(({ id, position }) => {
  if (location.hash.startsWith(`#/jf/play/${id}`) && !location.hash.endsWith("/here") && $(".mpvnote")) location.replace(position == null ? `#/jf/play/${id}/here` : mpvDone);
});

async function showJfPlay(t, [id, from]) {
  stopJf();
  const saved = offFind({ jf: id }); // this device's copy, if it has one: it plays that first
  const x = await api(`/api/jf/item/${encodeURIComponent(id)}`).catch((err) => { if (saved?.film) return saved.film; throw err; });
  const season = x.type === "Episode" && x.season_id ? await api(`/api/jf/item/${x.season_id}`).catch(() => null) : null;
  if (t !== ticket) return;
  const eps = season?.episodes || [];
  const next = eps[eps.findIndex((e) => e.id === x.id) + 1] || null;
  const title = x.type === "Episode" ? `${x.series || ""} · ${epCode(x)}` : x.name;
  // the desktop app: mpv plays the original file with the computer's own decoder. No mpv, or a copy saved here: this player
  if (DESKTOP && from === "here") await parlorDesktop.stop().catch(() => {});
  if (DESKTOP && !saved && from !== "here" && (await parlorDesktop.play({ id: x.id, position: from === "start" ? 0 : x.position || 0, title }).catch(() => ({}))).ok) {
    if (t !== ticket) return;
    mpvDone = `#/jf/item/${x.type === "Episode" && x.series_id ? x.series_id : x.id}`;
    return paint(t, `<div class="jwatch">
      <div class="player" id="jfBox" style="${esc(`--photo:${cssUrl(x.backdrop || x.image)}`)}"><div class="overlay"><div class="mpvnote">
        <strong>Playing in mpv</strong><span>Its place is saved as it plays.</span><a class="ghost" href="#/jf/play/${esc(x.id)}/here">Play here instead</a></div></div></div>
      <div class="vinfo"><h1>${esc(title)}</h1>${x.overview ? `<p class="jover">${esc(x.overview)}</p>` : ""}
        <div class="actions">${next ? `<a class="ghost" href="#/jf/play/${esc(next.id)}/start">${ICON.next}Next episode</a>` : ""}<a class="ghost" href="#/jf/item/${esc(x.type === "Episode" && x.series_id ? x.series_id : x.id)}">Details</a></div></div>
      ${eps.length ? `<div class="wrap0"><h2>${esc(season.name)}</h2>${episodeRows(eps, x.id)}</div>` : ""}
    </div>`);
  }
  paint(t, `<div class="jwatch">
    <div class="player" id="jfBox" style="${esc(`--photo:${cssUrl(x.backdrop || x.image)}`)}">
      <video id="jfVideo" playsinline controls autoplay preload="auto"${x.backdrop ? ` poster="${esc(x.backdrop)}"` : ""}></video>
      <div class="overlay" id="jfOverlay">${SPIN}</div>
      <button class="skip" id="jfSkip" hidden></button></div>
    <div class="ptools">
      <select id="jfAudio" aria-label="Audio" hidden></select>
      <select id="jfSubs" aria-label="Subtitles" hidden></select>
      <select id="jfQuality" aria-label="Quality"><option value="">Original quality</option><option value="20000000">20 Mbps</option><option value="8000000">8 Mbps</option><option value="4000000">4 Mbps</option><option value="1500000">1.5 Mbps</option></select>
      <select id="jfChapters" aria-label="Chapters" hidden></select>
      <span class="grow"></span><span class="stat" id="jfStat"></span>
      ${tvButton("data-cast-jf", x.id)}
      ${next ? `<a class="ghost" href="#/jf/play/${esc(next.id)}/start" title="Next episode (N)">${ICON.next}Next episode</a>` : ""}
      <button class="ghost icon" data-mini-ask title="Small, in the corner (I)" aria-label="Keep watching small, in the corner">${ICON.mini}</button>
      <button class="ghost icon" id="jfFull" title="Full screen (F)" aria-label="Full screen">${ICON.full}</button>
    </div>
    <div class="vinfo"><h1>${esc(title)}</h1>
      <p class="dim">${[x.type === "Episode" ? `<a href="#/jf/item/${esc(x.series_id)}">${esc(x.name)}</a>` : "", esc(x.year || ""), x.runtime ? runtimeText(x.runtime) : ""].filter(Boolean).join(" · ")}</p>
      ${x.overview ? `<p class="jover">${esc(x.overview)}</p>` : ""}
      ${actBar("", [toggles(x), act(ICON.film, x.type === "Episode" ? "The show" : "About it", { href: `#/jf/item/${esc(x.type === "Episode" && x.series_id ? x.series_id : x.id)}` })])}</div>
    ${eps.length ? `<div class="wrap0"><h2>${esc(season.name)}</h2>${episodeRows(eps, x.id)}</div>` : ""}
  </div>`);

  const video = $("#jfVideo"), box = $("#jfBox");
  const s = (jfp = { id, x, video, hls: null, saved: 0, marked: false, timers: [], p: null, tried: false });
  const hevc = !!video.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"');
  const overlay = (html) => { $("#jfOverlay")?.remove(); if (html) box.insertAdjacentHTML("beforeend", `<div class="overlay" id="jfOverlay">${html}</div>`); };
  s.fail = (why) => {
    if (s !== jfp) return;
    if (s.p?.local && !s.failedLocal) { s.failedLocal = true; return load({ start: video.currentTime || s.p.position }); } // the device's copy won't play: ask Jellyfin
    if (s.p?.method === "direct" && !s.tried) { s.tried = true; return load({ transcode: true, start: video.currentTime || s.p.position }); } // the browser couldn't play the file: let Jellyfin convert it
    if (s.p?.method === "transcode" && /^(frag|level|manifest)/.test(why)) why = "Jellyfin couldn't convert it just now: it may be busy converting something else. Try again in a moment."; // hls.js's own word (fragLoadError) says nothing to a person
    overlay(`<p><strong>This won't play</strong><br>${esc(why)}</p><button class="ghost" onclick="route()">Try again</button>`);
  };
  /** playback info made from the saved copy: the film, its subtitle files and where it got to (what's kept for Jellyfin, else what Jellyfin last said) */
  async function local(start) {
    const url = await offBlob(saved);
    if (!url) return null; // the browser cleared it
    const subtitles = [];
    for (const m of saved.subs || []) {
      const e = offList()[m.file], u = e?.done && (await offBlob(e));
      if (u) subtitles.push({ ...m, url: u });
    }
    const kept = jfPending()[jfPendKey(id)];
    return { method: "direct", local: true, url, subtitles, audio: [], chapters: [], runtime: saved.runtime, position: start ?? (kept ? kept.position || 0 : x.position || 0) };
  }
  async function load(opts = {}) {
    let p = !opts.transcode && saved && !s.failedLocal ? await local(opts.start ?? (from === "start" && !s.p ? 0 : undefined)) : null;
    if (!p) {
      if (s.p) { s.hls?.destroy(); s.hls = null; jfStop(s.p); } // another quality or sound track: end the old conversion before asking for the new one
      await Promise.race([jfStopping, new Promise((r) => setTimeout(r, 3000))]); // a Jellyfin that's slow to answer doesn't hold the next film up
      if (s !== jfp) return;
      try {
        p = await post(`/api/jf/playback/${encodeURIComponent(id)}`, { hevc, ...opts, ...(opts.start === undefined && from === "start" && !s.p ? { start: 0 } : {}) });
      } catch (err) { return s === jfp && overlay(`<p><strong>Jellyfin can't play this here</strong><br>${esc(err.message)}</p>`); }
    }
    if (s !== jfp) return;
    s.p = p;
    $("#jfQuality").disabled = !!p.local; // the device's copy has one quality; picking another would ask a server that may not be there
    $("#jfStat").textContent = p.local ? "Saved on this device" : p.method === "direct" ? "Original file" : "Converted by Jellyfin for this browser";
    const audio = $("#jfAudio"), subs = $("#jfSubs"), ch = $("#jfChapters");
    if (p.audio.length > 1 && !audio.options.length) {
      audio.innerHTML = p.audio.map((a) => `<option value="${a.index}"${a.default ? " selected" : ""}>${esc(a.title || a.language || `Track ${a.index}`)}</option>`).join("");
      audio.hidden = false;
    }
    const usable = p.subtitles.filter((x) => x.url);
    subs.innerHTML = `<option value="">Subtitles off</option>` + usable.map((x, i) => `<option value="${i}">${esc(x.title || x.language || `Subtitles ${i + 1}`)}</option>`).join("");
    subs.hidden = !usable.length;
    if (p.chapters.length > 1 && !ch.options.length) {
      ch.innerHTML = `<option value="">Chapters</option>` + p.chapters.map((c) => `<option value="${c.start}">${esc(clock(c.start))} · ${esc(c.name || "")}</option>`).join("");
      ch.hidden = false;
    }
    await attach(video, p.url, p.position, s);
    if (s !== jfp) return;
    usable.forEach((x, i) => video.insertAdjacentHTML("beforeend", `<track kind="subtitles" src="${esc(x.url)}" srclang="${esc(x.language || "und")}" label="${esc(x.title || x.language || "")}" data-i="${i}">`));
    const def = pref("subtitles") === false ? -1 : usable.findIndex((x) => x.default);
    subs.value = def >= 0 ? String(def) : "";
    showSubs();
    video.addEventListener("loadedmetadata", () => {
      overlay("");
      if (p.position > 1 && Math.abs(video.currentTime - p.position) > 2 && video.duration > p.position) video.currentTime = p.position;
      video.play().catch(() => {});
    }, { once: true });
  }
  const showSubs = () => [...video.textTracks].forEach((tr, i) => { tr.mode = String(i) === $("#jfSubs").value ? "showing" : "disabled"; });
  $("#jfSubs").addEventListener("change", (e) => { showSubs(); setPref("subtitles", e.target.value !== ""); });
  $("#jfAudio").addEventListener("change", (e) => load({ audio_index: +e.target.value, transcode: true, start: video.currentTime }));
  $("#jfQuality").addEventListener("change", (e) => load({ max_bitrate: +e.target.value || undefined, transcode: !!e.target.value, start: video.currentTime, audio_index: +$("#jfAudio").value || undefined }));
  $("#jfChapters").addEventListener("change", (e) => { if (e.target.value !== "") video.currentTime = +e.target.value; e.target.value = ""; });
  const full = () => fullToggle(box, video);
  $("#jfFull").addEventListener("click", full);
  doubleTap(box, (d) => (video.currentTime += d), full);
  // Skip intro / Skip credits: only inside a part Jellyfin found (10.10 and later), and not once you've skipped it
  const skip = $("#jfSkip");
  video.addEventListener("timeupdate", () => {
    const g = segmentAt(s.p?.segments, video.currentTime);
    skip.hidden = !g;
    if (g) { skip.textContent = SKIP_LABEL[g.type]; skip.onclick = () => { video.currentTime = g.end; skip.hidden = true; }; }
  });

  s.save = (done = false) => {
    if (!s.p) return;
    const at = video.currentTime || 0, len = video.duration && isFinite(video.duration) ? video.duration : s.p.runtime;
    if (!s.marked && (done || (len && at / len > 0.92))) {
      s.marked = true; // watched: Jellyfin moves it out of Continue watching and on to the next episode
      jfSend({ id, played: true });
    } else if (!s.marked && at > 5 && Math.abs(at - s.saved) >= 3) {
      s.saved = at;
      jfSend({ id, position: Math.floor(at) });
    }
  };
  s.timers.push(setInterval(() => { if (!video.paused) s.save(); }, 10000));
  video.addEventListener("pause", () => s.save());
  video.addEventListener("seeked", () => { if (video.paused) s.save(); });
  video.addEventListener("error", () => s.fail(video.error?.message || "the browser can't play this file"));
  video.addEventListener("ended", () => {
    s.save(true);
    if (!next || inMini(video)) return; // small in the corner: up next would take the page away
    let n = 8;
    overlay(`<p>Up next</p><strong>${esc(epCode(next))} · ${esc(next.name)}</strong><p class="count" id="jfCount">in ${n}</p>
      <div class="actions"><a class="primary" href="#/jf/play/${esc(next.id)}/start">${ICON.play}Play now</a><button class="ghost" id="jfStay">Stay here</button></div>`);
    $("#jfStay").addEventListener("click", () => { clearTimeout(s.countdown); overlay(""); });
    const tick = () => { if (s !== jfp) return; if (--n <= 0) return go(`#/jf/play/${next.id}/start`); $("#jfCount").textContent = `in ${n}`; s.countdown = setTimeout(tick, 1000); };
    s.countdown = setTimeout(tick, 1000);
  });
  s.keys = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) || inMini(video)) return;
    const act = { " ": () => (video.paused ? video.play() : video.pause()), k: () => (video.paused ? video.play() : video.pause()),
      ArrowLeft: () => (video.currentTime -= 10), ArrowRight: () => (video.currentTime += 10), j: () => (video.currentTime -= 10), l: () => (video.currentTime += 10),
      f: full, i: miniSmall, m: () => { video.muted = !video.muted; }, N: () => next && go(`#/jf/play/${next.id}/start`) }[e.key];
    if (act && !(e.key === " " && document.activeElement === video)) { e.preventDefault(); act(); }
  };
  document.addEventListener("keydown", s.keys);
  addEventListener("pagehide", (s.onHide = () => { s.save(); jfStop(s.p); }));
  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title, artist: x.type === "Episode" ? x.name : x.year ? String(x.year) : "",
      artwork: x.image ? [{ src: new URL(x.image, location.href).href, sizes: "600x900" }] : [] });
    const ms = navigator.mediaSession;
    ms.setActionHandler("play", () => video.play());
    ms.setActionHandler("pause", () => video.pause());
    ms.setActionHandler("seekbackward", () => (video.currentTime -= 10));
    ms.setActionHandler("seekforward", () => (video.currentTime += 10));
    ms.setActionHandler("nexttrack", next ? () => go(`#/jf/play/${next.id}/start`) : null);
    ms.setActionHandler("previoustrack", null);
  }
  load();
}
