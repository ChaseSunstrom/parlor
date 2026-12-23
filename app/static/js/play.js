/* A film or an episode, played here: Jellyfin's stream, its place kept, its sound and subtitles. */

/* ---------- the video player ---------- */

/* where you got to (or that you finished) with no server to hear it is kept on this device, one per film, and sent when the server answers */
const jfPendKey = (id) => `${offWho()} ${id}`;
function jfPending() { try { return JSON.parse(localStorage.getItem("parlor:jfpending")) || {}; } catch { return {}; } }
function jfSend(body, say = post) {
  return say("/api/jf/progress", body).catch((err) => {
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
function jfStop(p, say = post) {
  if (p?.method !== "transcode" || !p.play_session) return;
  const mine = (jfStopping = say("/api/jf/stopped", { play_session: p.play_session }).catch(() => {}).finally(() => { if (jfStopping === mine) jfStopping = null; }));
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
  document.removeEventListener("visibilitychange", s.onDark);
  s.hls?.destroy();
  s.video.pause();
  s.video.removeAttribute("src");
  s.video.load(); // stops the download
  jfStop(s.p);
  filmGone(); // the song's bar has the media keys again, and goes on if this was short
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
      s.hls.on(Hls.Events.ERROR, (_, d) => { if (d.fatal) s.fail(d.type === Hls.ErrorTypes.MEDIA_ERROR ? "form" : "busy"); });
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

/** what a failed film says, and what to do about it: never the browser's own words */
const PLAY_WHY = {
  gone: ["The film stopped coming", "The connection dropped, or the server is busy. It goes on from here."],
  form: ["This won't play as it is", "This device can't play the file's own format. Jellyfin can convert it."],
  busy: ["Jellyfin couldn't convert it", "It may be busy with something else. Try again in a moment."],
};

async function showJfPlay(t, [id, from]) {
  stopJf();
  const saved = offFind({ jf: id }); // this device's copy, if it has one: it plays that first
  paint(t, `<div class="jwatch" aria-busy="true"><div class="player-wrap"><div class="player"><div class="overlay wait">${SPIN}</div></div></div><div class="vinfo"><div class="skel line" style="height:26px"></div><div class="skel line short"></div></div></div>`);
  const x = await api(`/api/jf/item/${encodeURIComponent(id)}`).catch((err) => { if (saved?.film) return saved.film; throw err; });
  const season = x.type === "Episode" && x.season_id ? await api(`/api/jf/item/${x.season_id}`).catch(() => null) : null;
  if (t !== ticket) return;
  const eps = season?.episodes || [], ep = x.type === "Episode";
  const after = eps.slice(eps.findIndex((e) => e.id === x.id) + 1), next = eps.length ? after[0] || null : null;
  const title = ep ? `${x.series || ""} · ${epCode(x)}` : x.name, about = `#/jf/item/${esc(ep && x.series_id ? x.series_id : x.id)}`;
  const like = (x.similar || []).filter((y) => y.id !== x.id);
  const below = eps.length ? `<div class="wrap0"><h2>${esc(season.name)}</h2>${episodeRows(eps, x.id)}</div>` : like.length ? `<div class="wrap0">${shelf("More like this", jstrip(like))}</div>` : "";
  // the desktop app: mpv plays the original file with the computer's own decoder. No mpv, or a copy saved here: this player
  if (DESKTOP && from === "here") await parlorDesktop.stop().catch(() => {});
  if (DESKTOP && !saved && from !== "here" && (await parlorDesktop.play({ id: x.id, position: from === "start" ? 0 : x.position || 0, title }).catch(() => ({}))).ok) {
    if (t !== ticket) return;
    mpvDone = `#/jf/item/${ep && x.series_id ? x.series_id : x.id}`;
    return paint(t, `<div class="jwatch">
      <div class="player" id="jfBox" style="${esc(`--photo:${cssUrl(x.backdrop || x.image)}`)}"><div class="overlay"><div class="mpvnote">
        <strong>Playing in mpv</strong><span>Its place is saved as it plays.</span><a class="ghost" href="#/jf/play/${esc(x.id)}/here">Play here instead</a></div></div></div>
      <div class="vinfo"><h1>${esc(title)}</h1>${x.overview ? `<p class="jover">${esc(x.overview)}</p>` : ""}
        <div class="actions">${next ? `<a class="ghost" href="#/jf/play/${esc(next.id)}/start">${ICON.next}Next episode</a>` : ""}<a class="ghost" href="${about}">Details</a></div></div>
      ${below}
    </div>`);
  }
  const goNext = next ? `#/jf/play/${esc(next.id)}/start` : "";
  paint(t, `<div class="jwatch">
    <div class="player-wrap"><div class="player" id="jfBox" style="${esc(`--photo:${cssUrl(x.backdrop || x.image)}`)}">
      <video id="jfVideo" playsinline autoplay preload="auto"${x.backdrop ? ` poster="${esc(x.backdrop)}"` : ""}></video>
      <div class="overlay wait" id="jfOverlay">${SPIN}</div>
      <button class="skip" id="jfSkip" hidden></button></div></div>
    <div class="ptools">
      ${popt("jfAudio", "Sound", "", true)}${popt("jfSubs", "Subtitles", "", true)}
      ${popt("jfQuality", "Quality", `<option value="">Original quality</option><option value="20000000">High · 20 Mbps</option><option value="8000000">Good · 8 Mbps</option><option value="4000000">Medium · 4 Mbps</option><option value="1500000">Low · 1.5 Mbps</option>`)}
      ${popt("jfSpeed", "Speed", SPEEDS())}${popt("jfChapters", "Chapters", "", true)}
      ${next ? `<a class="act" href="${goNext}" data-onward>${ICON.next}<span>Next episode</span></a>` : ""}
      ${after.length || like.length ? `<div class="pnext">${(after.length ? after : like).slice(0, 4).map((y) => card({ href: after.length ? `#/jf/play/${esc(y.id)}/start` : `#/jf/item/${esc(y.id)}`, shape: "wide", art: after.length && pref("spoilers") ? "" : y.backdrop || y.image, title: ep && after.length ? `${epCode(y)} · ${y.name}` : y.name, sub: ep && after.length ? (y.runtime ? runtimeText(y.runtime) : "") : String(y.year || "") })).join("")}</div>` : ""}
    </div>
    <div class="vinfo"><h1>${esc(title)}</h1>
      <p class="facts">${[ep ? `<b>${esc(x.name)}</b>` : "", esc(x.year || ""), x.runtime ? runtimeText(x.runtime) : "", '<span class="stat" id="jfStat"></span>'].filter(Boolean).map((f) => `<span>${f}</span>`).join("")}</p>
      ${tileRow([act(FICON.tune, "Options", { attrs: 'data-jf-options data-pop aria-haspopup="dialog"' }), tvButton("data-cast-jf", x.id),
        act(ICON.mini, "Small", { attrs: 'data-mini-ask title="Small, and look around (I)"' }), next && act(ICON.next, "Next", { href: goNext, attrs: 'data-onward title="Next episode (N)"' }),
        toggles(x), act(ICON.film, ep ? "The show" : "About it", { href: about })])}
      ${x.overview ? `<p class="blurb">${esc(x.overview)}</p><button class="more-txt" data-blurb hidden>More</button>` : ""}</div>
    ${below}
  </div>`);
  fitTiles();
  nameOnce();

  const video = $("#jfVideo"), box = $("#jfBox"), tools = $("#view .ptools");
  const s = (jfp = { id, x, video, hls: null, saved: 0, marked: false, timers: [], p: null, tried: false, want: {} });
  const plays = (type) => !!video.canPlayType(type);
  const can = { hevc: plays('video/mp4; codecs="hvc1.1.6.L93.B0"') };
  if (plays('audio/mp4; codecs="ac-3"')) can.ac3 = true; // Dolby sound as it is: many TVs, Safari
  if (can.hevc && window.MediaSource?.isTypeSupported?.('video/mp4; codecs="hvc1.1.6.L93.B0"')) can.hevc_hls = true; // an MKV only repacked; when that won't play it is converted after all (s.fail)
  /** something over the picture: a question or an error with its buttons (a TV's keys go to the first), or nothing */
  const overlay = (html, cls = "") => {
    $("#jfOverlay")?.remove();
    box.classList.toggle("asks", !!html); // a TV's strip makes room
    if (!html) return;
    if (!cls && isTv()) document.body.classList.remove("tvopts"); // the options go: the message has the keys
    box.insertAdjacentHTML("beforeend", `<div class="overlay ${cls}" id="jfOverlay">${html}</div>`);
    if (isTv()) ($(".primary", $("#jfOverlay")) || $("button, a[href]", $("#jfOverlay")))?.focus({ preventScroll: true });
  };
  const ctl = filmControls(box, video, { title, tools, fails: null, full: () => full(), len: () => (isFinite(video.duration) && video.duration > 0 ? video.duration : s.p?.runtime || 0) });
  filmSession(video, { title, artist: ep ? x.name : x.year ? String(x.year) : "", image: x.image, next: next ? () => onward(`#/jf/play/${next.id}/start`) : null });

  s.fail = (why) => {
    if (s !== jfp) return;
    const at = video.currentTime || s.p?.position || 0;
    if (s.p?.local && !s.failedLocal) { s.failedLocal = true; return load({ start: at }); } // the device's copy won't play: ask Jellyfin
    if (s.p && !s.tried && (s.p.method === "direct" || can.hevc_hls)) { s.tried = true; return load({ start: at }); } // the browser couldn't play the file: let Jellyfin convert it
    const q = $("#jfQuality"), lower = q.options[Math.max(q.selectedIndex + 1, 2)], [what, do_] = PLAY_WHY[why] || PLAY_WHY.gone;
    overlay(`<strong>${what}</strong><p>${do_}</p><div class="actions">${lower && why !== "gone" ? `<button class="primary" data-lower>Take a smaller picture</button>` : ""}
      <button class="${lower && why !== "gone" ? "ghost" : "primary"}" data-again>Try again</button></div>`);
    s.failedAt = at;
  };
  box.addEventListener("click", (e) => {
    if (e.target.closest("[data-lower]")) { const q = $("#jfQuality"); q.selectedIndex = Math.max(q.selectedIndex + 1, 2); q.dispatchEvent(new Event("change", { bubbles: true })); }
    else if (e.target.closest("[data-again]")) load({ start: s.failedAt });
    else if (e.target.closest("[data-over]")) { s.marked = false; load({ start: 0 }); }
    else if (e.target.closest("[data-done]")) goBack();
    else if (e.target.closest("#jfStay")) { clearTimeout(s.countdown); overlay(""); ctl.wake(); }
  });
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
  /** play from `start`, as chosen in the options (s.want: sound track, quality, subtitles drawn into the picture) */
  async function load({ start } = {}) {
    const first = !s.p, w = s.want;
    overlay(SPIN, "wait");
    let p = saved && !s.failedLocal && !w.max_bitrate ? await local(start ?? (from === "start" && first ? 0 : undefined)) : null;
    if (!p) {
      if (s.p) { s.hls?.destroy(); s.hls = null; jfStop(s.p); } // another quality or sound track: end the old conversion before asking for the new one
      await Promise.race([jfStopping, new Promise((r) => setTimeout(r, 3000))]); // a Jellyfin that's slow to answer doesn't hold the next film up
      if (s !== jfp) return;
      const convert = s.tried || w.max_bitrate || w.audio_index != null || w.subtitle_index != null;
      try {
        p = await post(`/api/jf/playback/${encodeURIComponent(id)}`, { ...can, ...w, ...(convert ? { transcode: true } : {}), ...(s.p?.media_source ? { media_source: s.p.media_source } : {}), // of a film in several files, the one that plays
          ...(start !== undefined ? { start } : from === "start" && first ? { start: 0 } : {}) });
      } catch (err) {
        if (s !== jfp) return;
        s.failedAt = start;
        if (s.worked && !err.offline) { // another quality or sound was asked for and can't be had: on with what played
          const back = s.worked;
          s.worked = null;
          s.want = back.want;
          for (const [q, v] of back.lists) if ($(q)) $(q).value = v;
          toast("That can't be played here: it goes on as it was");
          return load({ start });
        }
        return overlay(`<strong>${err.offline ? "Can't reach Parlor" : "Jellyfin can't play this here"}</strong><p>${esc(err.offline ? "Check that this device is online." : errSays(err))}</p>
          <div class="actions">${err.retry === false ? "" : `<button class="primary" data-again>Try again</button>`}<button class="${err.retry === false ? "primary" : "ghost"}" data-done>Back</button></div>`);
      }
    }
    if (s !== jfp) return;
    s.p = p;
    $("#jfQuality").disabled = !!p.local; // the device's copy has one quality; picking another would ask a server that may not be there
    $("#jfStat").textContent = p.local ? "Saved on this device" : p.method === "direct" ? "Original file" : "Converted by Jellyfin";
    const audio = $("#jfAudio"), subs = $("#jfSubs"), ch = $("#jfChapters");
    if (p.audio.length > 1 && !audio.options.length) {
      audio.innerHTML = p.audio.map((a) => `<option value="${a.index}"${a.default ? " selected" : ""}>${esc(a.title || a.language || `Track ${a.index}`)}</option>`).join("");
      poptShow(audio, true);
    }
    const usable = p.subtitles.filter((y) => y.url), drawn = p.local ? [] : p.subtitles.filter((y) => !y.url && y.burn); // the second kind is a picture: Jellyfin draws it into the film
    const name = (y, i) => esc(y.title || y.language || `Subtitles ${i + 1}`);
    subs.innerHTML = `<option value="">Off</option>` + usable.map((y, i) => `<option value="${i}">${name(y, i)}</option>`).join("") + drawn.map((y, i) => `<option value="draw${y.index}">${name(y, usable.length + i)} (converts the film)</option>`).join("");
    poptShow(subs, usable.length + drawn.length > 0);
    if (p.chapters.length > 1 && !ch.options.length) {
      ch.innerHTML = p.chapters.map((c) => `<option value="${c.start}">${esc(clock(c.start))} · ${esc(c.name || "")}</option>`).join("");
      poptShow(ch, true);
    }
    await attach(video, p.url, p.position, s);
    if (s !== jfp) return;
    usable.forEach((y, i) => video.insertAdjacentHTML("beforeend", `<track kind="subtitles" src="${esc(y.url)}" srclang="${esc(y.language || "und")}" label="${esc(y.title || y.language || "")}" data-i="${i}">`));
    const def = pref("subtitles") === false ? -1 : usable.findIndex((y) => y.default);
    subs.value = w.subtitle_index != null ? `draw${w.subtitle_index}` : s.sub ?? (def >= 0 ? String(def) : ""); // what was chosen here stays when the quality changes
    showSubs();
    video.addEventListener("loadedmetadata", () => {
      overlay("");
      s.failedAt = undefined;
      s.worked = { want: { ...s.want }, lists: ["#jfQuality", "#jfAudio", "#jfSubs"].map((q) => [q, $(q)?.value]) };
      ctl.marks(p.chapters.length > 1 ? p.chapters.map((c) => [c.start, c.name || ""]) : []);
      video.playbackRate = +$("#jfSpeed").value;
      if (p.position > 1 && Math.abs(video.currentTime - p.position) > 2 && video.duration > p.position) video.currentTime = p.position;
      video.play().catch(() => {});
    }, { once: true });
  }
  const showSubs = () => [...video.textTracks].forEach((tr, i) => { tr.mode = String(i) === $("#jfSubs").value ? "showing" : "disabled"; });
  $("#jfSubs").addEventListener("change", (e) => {
    const v = e.target.value, draw = v.startsWith("draw") ? +v.slice(4) : undefined, was = s.want.subtitle_index;
    setPref("subtitles", v !== "");
    s.sub = draw == null ? v : "";
    s.want.subtitle_index = draw;
    if (draw !== was) return load({ start: video.currentTime });
    showSubs();
  });
  $("#jfAudio").addEventListener("change", (e) => { s.want.audio_index = +e.target.value; load({ start: video.currentTime }); });
  $("#jfQuality").addEventListener("change", (e) => { s.want.max_bitrate = +e.target.value || undefined; load({ start: s.failedAt ?? video.currentTime }); });
  $("#jfSpeed").addEventListener("change", (e) => { video.playbackRate = +e.target.value; });
  $("#jfChapters").addEventListener("change", (e) => { video.currentTime = +e.target.value; });
  const full = () => fullToggle(box, video);
  $("#view [data-jf-options]").addEventListener("click", (e) => filmOptions(tools, e.currentTarget));
  // Skip intro / Skip credits: only inside a part Jellyfin found (10.10 and later), and not once you've skipped it
  const skip = $("#jfSkip"), ch = $("#jfChapters");
  video.addEventListener("timeupdate", () => {
    const g = segmentAt(s.p?.segments, video.currentTime);
    skip.hidden = !g;
    if (g) { skip.textContent = SKIP_LABEL[g.type]; skip.onclick = () => { video.currentTime = g.end; skip.hidden = true; }; }
    const c = ch.options.length && document.activeElement !== ch ? (s.p?.chapters || []).filter((y) => y.start <= video.currentTime + 0.2).length - 1 : -1; // the list stands on the chapter it is in
    if (c >= 0 && ch.selectedIndex !== c) ch.selectedIndex = c;
  });

  s.save = (done = false, say = post) => {
    if (!s.p) return;
    const at = video.currentTime || 0, len = video.duration && isFinite(video.duration) ? video.duration : s.p.runtime;
    if (!s.marked && (done || (len && at / len > 0.92))) {
      s.marked = true; // watched: Jellyfin moves it out of Continue watching and on to the next episode
      jfSend({ id, played: true }, say);
    } else if (!s.marked && at > 5 && Math.abs(at - s.saved) >= (say === post ? 3 : 1)) {
      s.saved = at;
      jfSend({ id, position: Math.floor(at) }, say);
    }
  };
  s.timers.push(setInterval(() => { if (!video.paused) s.save(); }, 10000));
  video.addEventListener("pause", () => s.save());
  video.addEventListener("seeked", () => { if (video.paused) s.save(); });
  video.addEventListener("error", () => s.fail(video.error?.code === 2 ? "gone" : s.p?.method === "transcode" ? "busy" : "form"));
  video.addEventListener("ended", () => {
    s.save(true);
    if (inMini(video)) return next ? undefined : miniOff(); // small in the corner: up next would take the page away
    if (next) {
      const auto = pref("autoplay");
      let n = 8;
      overlay(`${next.image && !pref("spoilers") ? `<img class="nextart" src="${esc(next.image)}" alt="">` : ""}<p>Up next</p><strong>${esc(epCode(next))} · ${esc(next.name)}</strong>
        <div class="actions"><a class="primary" href="${goNext}" data-onward>${ICON.play}Play now${auto ? `<span class="count" id="jfCount">${n}</span>` : ""}</a><button class="ghost" id="jfStay">Stay here</button></div>`, "upnow");
      if (!auto) return;
      const tick = () => { if (s !== jfp || !$("#jfCount")) return; if (--n <= 0) return onward(`#/jf/play/${next.id}/start`); $("#jfCount").textContent = n; s.countdown = setTimeout(tick, 1000); };
      s.countdown = setTimeout(tick, 1000);
      return;
    }
    const three = like.filter((y) => !y.played).slice(0, 3); // the last one, or a film: what to watch now, or back to where it was picked
    overlay(`<strong>${ep ? "That was the last one here" : "The end"}</strong>${three.length ? `<div class="endrow">${three.map((y) => jcard(y)).join("")}</div>` : ""}
      <div class="actions"><button class="primary" data-done>Done</button><button class="ghost" data-over>${ICON.start}Watch again</button></div>`, "ended");
    if (document.fullscreenElement && phoneWide()) document.exitFullscreen().catch(() => {});
  });
  s.keys = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) || inMini(video) || document.querySelector("dialog[open]")) return;
    if (e.key === " " && document.activeElement.matches("button, a, summary")) return; // the space bar presses what has the focus
    const toggle = () => (video.paused ? video.play() : video.pause());
    const act = { " ": toggle, k: toggle, ArrowLeft: () => (video.currentTime -= 10), ArrowRight: () => (video.currentTime += 10), j: () => (video.currentTime -= 10), l: () => (video.currentTime += 10),
      f: full, i: miniSmall, m: () => { video.muted = !video.muted; }, N: () => next && onward(`#/jf/play/${next.id}/start`) }[e.key];
    if (act) { e.preventDefault(); act(); ctl.wake(); }
  };
  document.addEventListener("keydown", s.keys);
  addEventListener("pagehide", (s.onHide = () => { s.save(false, lastWord); jfStop(s.p, lastWord); }));
  document.addEventListener("visibilitychange", (s.onDark = () => { if (document.hidden) s.save(false, lastWord); })); // a phone may never come back to it
  load();
}
