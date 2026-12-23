/* Downloads: what Sonarr, Radarr and Lidarr fetch, whole collections asked for, videos (Parlor) and music (music-fndr), in one
   panel. On a phone it is a sheet: a tap beside it, a drag down, Back and Esc close it. From 900 px it stands at the right,
   beside a page that can still be used. Every list on it, and qBittorrent's (torrents.js), is made of the same rows. */

$("#queue")?.remove(); // index.html held its place
const queueBox = document.createElement("dialog");
queueBox.id = "queue";
queueBox.className = "queue";
queueBox.setAttribute("aria-label", "Downloads");
queueBox.innerHTML = `<div class="queue-head"><h2>Downloads</h2>
    <button class="icon-btn" id="queueMore" aria-label="More for Downloads" aria-haspopup="menu" data-pop hidden>${ICON.more}</button>
    <button class="icon-btn" id="closeQueue" aria-label="Close downloads">${ICON.x}</button></div>
  <div class="jobs-groups">${[["arr", "Films, shows and albums"], ["set", "Collections"], ["video", "Videos"], ["music", "Music"]].map(([k, title]) =>
    `<section id="${k}Group" hidden><h3>${title}</h3><ul class="jobs" id="${{ video: "videoJobs", music: "jobs" }[k] || `${k}Jobs`}"></ul></section>`).join("")}
    <div id="noJobs">${stateBox({ icon: ICON.dl, title: "Nothing is downloading", text: "What you download or request shows here while it's on its way." })}</div></div>
  <a class="queue-foot" id="torrentsLink" href="#/torrents" hidden>${ICON.dl}<span>All torrents</span>${ICON.chev}</a>`;
document.body.append(queueBox);

const queueOpen = () => queueBox.open;
function setDrawer(open) {
  if (open === queueBox.open) return;
  if (!open) return queueBox.close();
  const phone = innerWidth < 900;
  queueBox.classList.toggle("sheet", phone);
  queueBox.classList.add("open");
  $("#openQueue").setAttribute("aria-expanded", "true");
  if (phone) queueBox.showModal(); else queueBox.show();
  queueBox.scrollTop = 0;
  if (matchMedia("(hover: none)").matches) queueBox.focus(); // a finger opened it: no button lights up as if chosen
  poll();
}
queueBox.tabIndex = -1;
queueBox.addEventListener("close", () => {
  queueBox.classList.remove("open");
  $("#openQueue").setAttribute("aria-expanded", "false");
  if ([document.body, null].includes(document.activeElement)) $("#openQueue").focus({ preventScroll: true });
});
$("#openQueue").addEventListener("click", () => setDrawer(!queueOpen()));
$("#closeQueue").addEventListener("click", () => setDrawer(false));
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && queueOpen() && !queueBox.matches(":modal") && !$("dialog.sheet[open], .popover")) setDrawer(false); }); // a modal one has its own

const etaText = (s) => (s >= 86400 ? `${Math.round(s / 86400)}d left` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m left` : s >= 60 ? `${Math.round(s / 60)}m left` : `${Math.max(0, Math.round(s))}s left`);

/* ---------- one row for every download ---------- */

/** r: key, image, wide (a video's shape), title, href, state (one line: how far, then what it is), bad, done, pct (null: no bar; true: no telling how far),
    end: [what it does, icon, fn], or more: a menu's [what, note, fn] when it is more than one thing; extra: {what, html}, a list folded under it */
const jobEnds = new WeakMap(); // a row -> what the button at its end does
function jobHtml(r) {
  const name = `<strong title="${esc(r.title)}">${r.href ? `<a href="${esc(r.href)}">${esc(r.title)}</a>` : esc(r.title)}</strong>`;
  const end = r.more?.length ? `<button class="icon-btn" data-job-end aria-haspopup="menu" data-pop aria-label="More for ${esc(r.title)}">${ICON.more}</button>` : r.end ? `<button class="icon-btn" data-job-end aria-label="${esc(`${r.end[0]}: ${r.title}`)}" title="${esc(r.end[0])}">${r.end[1]}</button>` : "";
  return `<li class="job${r.wide ? " wide" : ""}${r.cls ? ` ${r.cls}` : ""}" data-k="${esc(r.key)}">${r.image === undefined ? "" : r.image ? img(r.image) : r.icon ? `<span class="spic">${r.icon}</span>` : noPic(r.title)}
    <div>${name}${r.pct == null ? "" : `<div class="meter${r.pct === true ? " unknown" : ""}"><i></i></div>`}<span class="state${r.bad ? " failed" : r.done ? " done" : ""}"></span></div>
    ${end}${r.extra ? `<details><summary></summary><ol class="songs"></ol></details>` : ""}</li>`;
}
/** the rows into their list. A row that is only further on keeps its place, the focus in it and its open list: numbers change where they stand */
function drawJobs(ul, rows) {
  $$(":scope > :not([data-k])", ul).forEach((li) => li.remove()); // the shapes that stood in for them
  const had = new Map([...ul.children].map((li) => [li.dataset.k, li]));
  rows.forEach((r, i) => {
    const shape = JSON.stringify([r.image, r.title, r.href, r.bad, r.done, r.pct == null ? 0 : r.pct === true ? 1 : 2, r.end?.[0], r.more?.map((m) => m[0]), !!r.extra]);
    let li = had.get(r.key);
    had.delete(r.key);
    if (li?.shape !== shape) {
      const box = document.createElement("ul"), open = $("details", li || box)?.open, focused = li?.contains(document.activeElement);
      box.innerHTML = jobHtml(r);
      const fresh = box.firstElementChild;
      fresh.shape = shape;
      if (open && $("details", fresh)) $("details", fresh).open = true;
      if (li) li.replaceWith(fresh);
      li = fresh;
      if (ul.children[i] !== li) ul.insertBefore(li, ul.children[i] || null);
      if (focused) $("button, a", li)?.focus({ preventScroll: true });
    } else if (ul.children[i] !== li) ul.insertBefore(li, ul.children[i] || null);
    jobEnds.set(li, r);
    const bar = $(".meter i", li), said = $(".state", li), more = $("details", li);
    if (bar && r.pct !== true) bar.style.width = `${(100 * r.pct).toFixed(1)}%`;
    if (said.textContent !== r.state) said.textContent = r.state;
    if (more && more.said !== r.extra.html) { more.said = r.extra.html; $("summary", more).textContent = r.extra.what; $("ol", more).innerHTML = r.extra.html; }
  });
  had.forEach((li) => li.remove());
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-job-end]"), r = b && jobEnds.get(b.closest(".job"));
  if (!r) return;
  if (r.more?.length) return popover(b, r.title, r.more);
  b.disabled = true;
  Promise.resolve(r.end[2]()).finally(() => { b.disabled = false; });
});
/** ask for a change and look at once; what goes wrong is said */
const jobDo = (ask, said, then = poll) => ask.then((r) => { if (said) { const s = typeof said === "function" ? said(r) : said; if (s) toast(s); } return then(); }, (err) => toast(err.message));
const jobRank = { downloading: 0, resolving: 0, processing: 0, running: 0, queued: 1, waiting: 1, failed: 2, stopped: 2 };
const byRank = (list) => list.map((j, i) => [jobRank[j.status] ?? 3, i, j]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);

/* ---------- music (music-fndr) ---------- */

const RUNNING = ["queued", "waiting", "resolving", "downloading"];
const SONG_LABEL = { queued: "Waiting", done: "Saved", skipped: "Already there", duplicate: "Duplicate, skipped", failed: "Couldn't download" };
const FINISHED = ["done", "skipped", "duplicate", "failed"];
let jobs = [], lastJobs = "";
function jobState(j) {
  const where = j.steps > 1 ? `release ${j.step} of ${j.steps}` : "";
  const failed = j.failed ? `, ${j.failed} couldn't download` : "";
  if (j.status === "queued") return "Waiting to start";
  if (j.status === "waiting") return j.error;
  if (j.stop && RUNNING.includes(j.status)) return "Stopping after the songs in progress…";
  if (j.status === "resolving" && !j.steps) return j.kind === "artist" ? "Listing releases…" : "Finding songs…";
  if (j.status === "resolving") return where ? `Finding songs in ${where}` + (j.finished ? `, ${plural(j.finished, "song")} done` : "") : "Finding songs…";
  if (j.status === "downloading") return `${j.finished} of ${plural(j.total, "song")}` + (where ? `, ${where}` : "") + failed;
  if (j.status === "failed") return `Failed: ${j.error}`;
  const count = (s) => j.songs.filter((x) => x.status === s).length;
  return [
    j.status === "stopped" && "Stopped",
    count("done") && `${count("done")} saved`,
    count("skipped") && `${count("skipped")} already in your library`,
    count("duplicate") && `${plural(count("duplicate"), "duplicate")} skipped`,
    j.failed && `${j.failed} couldn't download`,
  ].filter(Boolean).join(", ") || "Done";
}
function jobRow(j) {
  // overall = finished releases + how far the current release's songs have got
  const live = ["resolving", "downloading"].includes(j.status), current = j.status === "downloading" ? j.songs.slice(j.songs.length - j.current) : [];
  const inner = current.length ? current.reduce((n, s) => n + (FINISHED.includes(s.status) ? 100 : s.progress), 0) / current.length / 100 : 0;
  const kind = { track: "Song", album: "Album", playlist: "Playlist", artist: "Everything they made" }[j.kind];
  const bad = j.status === "failed" || (["done", "stopped"].includes(j.status) && j.failed > 0), at = `/music/api/downloads/${j.job}`;
  const drop = () => jobDo(del(at), (r) => (r.stopping ? "Stopping after the songs in progress" : ""));
  return { key: j.job, image: j.image || null, cls: j.kind, title: j.title || "Music", bad, done: j.status === "done" && !bad, state: [jobState(j), kind, j.kind !== "artist" && j.subtitle].filter(Boolean).join(" · "),
    pct: !live ? null : j.steps ? Math.min(1, (j.step - 1 + inner) / j.steps) : j.total ? j.finished / j.total : true,
    end: live ? (j.stop ? null : ["Stop", ICON.x, drop]) : ["Remove", ICON.x, drop],
    more: bad || j.status === "stopped" ? [["Try again", "", () => jobDo(post(`${at}/retry`), "Queued again. Songs already saved are skipped.")], ["Remove from the list", "", drop]] : null,
    extra: j.songs.length > 1 ? { what: plural(j.songs.length, "song"), html: j.songs.map((s) => `<li class="${esc(s.status)}"><span>${esc(s.name)} <span class="sub">${esc(s.artists.join(", "))}</span></span><span class="st" title="${esc(s.error || "")}">${esc(s.status === "downloading" ? s.message || "Downloading" : (s.status === "failed" && s.error) || SONG_LABEL[s.status] || s.status)}</span></li>`).join("") } : null };
}

/* ---------- videos ---------- */

const V_RUNNING = ["queued", "waiting", "downloading", "processing"];
const STEP = { Merger: "Joining video and audio", FFmpegMerger: "Joining video and audio", EmbedThumbnail: "Adding the thumbnail",
  FFmpegMetadata: "Adding chapters and details", FFmpegEmbedSubtitle: "Adding subtitles", FFmpegExtractAudio: "Converting the audio",
  ModifyChapters: "Cutting out sponsors", SponsorBlock: "Finding sponsor segments", ThumbnailsConvertor: "Preparing the thumbnail",
  FFmpegThumbnailsConvertor: "Preparing the thumbnail", MoveFiles: "Saving", MetadataParser: "Tagging" };
let videoJobs = [];

function videoState(j) {
  if (j.status === "queued") return "Waiting to start";
  if (j.status === "waiting") return j.error || "Waiting";
  if (j.stop) return "Stopping…";
  if (j.status === "downloading") {
    const parts = [j.progress != null ? `${Math.floor(j.progress)}%` : "Starting", j.eta != null && etaText(j.eta), j.speed && `${bytes(j.speed)}/s`, j.size && bytes(j.size)];
    return parts.filter(Boolean).join(" · ");
  }
  if (j.status === "processing") return `${STEP[j.step] || "Finishing up"}…`;
  if (j.status === "failed") return `Failed: ${j.error}`;
  if (j.status === "stopped") return "Stopped";
  return j.kind === "music" ? "Saved to your music library" : `Saved${j.size ? `, ${bytes(j.size)}` : ""}`;
}
function videoRow(j) {
  const live = ["downloading", "processing"].includes(j.status), at = `/api/yt/downloads/${j.job}`;
  const kind = j.kind === "music" ? "audio" : j.quality === "best" ? "best quality" : `${j.quality}p`;
  const drop = () => jobDo(del(at), (r) => (r.stopping ? "Stopping" : ""));
  return { key: j.job, image: ytThumb(j.id), wide: true, title: j.title || "YouTube video", href: j.status === "done" && j.kind === "video" ? `#/watch/${j.id}` : "", state: [videoState(j), kind, j.channel].filter(Boolean).join(" · "),
    bad: j.status === "failed", done: j.status === "done", pct: !live ? null : j.status === "processing" || j.progress == null ? true : j.progress / 100,
    end: live && j.stop ? null : [live ? "Stop" : "Remove", ICON.x, drop],
    more: ["failed", "stopped", "waiting"].includes(j.status) ? [[j.status === "waiting" ? "Try now" : "Try again", "", () => jobDo(post(`${at}/retry`))], ["Remove from the list", "", drop]] : null };
}

/* ---------- films, shows and albums (Sonarr, Radarr, Lidarr) ---------- */

const ARR_KIND = { sonarr: "Episode", radarr: "Film", lidarr: "Album" };
let arrJobs = [], arrErrors = [], arrAt = 0, arrBusy = false;

function arrState(x) {
  if (x.state === "downloading") {
    return [`${Math.floor(100 * x.progress)}%`, x.eta != null && etaText(x.eta), x.left && `${bytes(x.left)} to go`].filter(Boolean).join(" · ");
  }
  return { importing: "Moving into your library…", queued: "Waiting to start", paused: "Paused in qBittorrent",
    stuck: x.why || "Stuck: open its app to see why", failed: `Failed${x.why ? `: ${x.why}` : ""}` }[x.state] || x.state;
}
const arrRow = (x) => ({ key: `${x.app}-${x.id}`, image: x.image || null, title: [x.title, x.app === "sonarr" && x.subtitle].filter(Boolean).join(" · "), href: x.link || "", bad: ["stuck", "failed"].includes(x.state),
  state: [arrState(x), ARR_KIND[x.app], x.app !== "sonarr" && x.subtitle, x.quality].filter(Boolean).join(" · "), pct: x.state === "downloading" ? x.progress : null });

function renderArr() {
  $("#arrGroup").hidden = !arrJobs.length && !arrErrors.length;
  drawJobs($("#arrJobs"), [...arrErrors.map((e, i) => ({ key: `error-${i}`, image: null, icon: ICON.offline, title: String(e).split(":")[0], state: String(e).split(":").slice(1).join(":").trim() || "Didn't answer", bad: true })), ...arrJobs.map(arrRow)]);
}

// the *arrs' queues cost three calls, on their own clock so a slow app never holds up the rest:
// every few seconds with the panel open, every half minute for the badge, never in a hidden tab
async function pollArr() {
  if (arrBusy || onTv() || document.hidden || Date.now() - arrAt < (queueOpen() ? 4000 : 29000)) return;
  arrBusy = true;
  arrAt = Date.now();
  try {
    const r = await api("/api/arr/queue");
    arrJobs = r.items;
    arrErrors = r.errors;
  } catch { /* Parlor itself didn't answer: the other lists say so */ }
  arrBusy = false;
  renderArr();
  drawCount();
}

/* ---------- all of them ---------- */

let wasActive = 0, lastVideos = "";
function renderJobs() {
  const musicActive = jobs.filter((j) => RUNNING.includes(j.status)).length;
  if (musicActive < wasActive) loadLibrary().catch(() => {});
  wasActive = musicActive;
  $("#torrentsLink").hidden = !ME?.admin;
  $("#eq").hidden = !videoJobs.some((j) => j.status === "downloading") && !jobs.some((j) => j.status === "downloading");
  $("#musicGroup").hidden = !jobs.length;
  $("#videoGroup").hidden = !videoJobs.length;
  drawJobs($("#jobs"), byRank(jobs).map(jobRow));
  drawJobs($("#videoJobs"), byRank(videoJobs).map(videoRow));
  drawCount();
}
/** the badge counts everything running; Parlor's own downloads also make the page poll quickly. The lists with something running come first */
function drawCount() {
  const sets = typeof setJobs === "undefined" ? [] : setJobs, on = { music: jobs.filter((j) => RUNNING.includes(j.status)).length, video: videoJobs.filter((j) => V_RUNNING.includes(j.status)).length,
    arr: arrJobs.filter((x) => ["downloading", "importing"].includes(x.state)).length, set: sets.filter((j) => SET_ACTIVE.includes(j.status)).length };
  const all = on.music + on.video + on.arr + on.set;
  $("#count").hidden = !all;
  $("#count").textContent = all;
  document.body.classList.toggle("busy", on.music + on.video > 0);
  for (const k in on) $(`#${k}Group`).style.order = on[k] ? 0 : 1;
  $("#noJobs").hidden = !!(jobs.length || videoJobs.length || arrJobs.length || arrErrors.length || sets.length);
  $("#queueMore").hidden = !failedJobs().length && !doneJobs().length;
}

const failedJobs = () => [...jobs.filter((j) => ["failed", "stopped"].includes(j.status)).map((j) => `/music/api/downloads/${j.job}`), ...videoJobs.filter((j) => ["failed", "stopped"].includes(j.status)).map((j) => `/api/yt/downloads/${j.job}`)];
const doneJobs = () => [...jobs.filter((j) => !RUNNING.includes(j.status)).map((j) => `/music/api/downloads/${j.job}`), ...videoJobs.filter((j) => !V_RUNNING.includes(j.status)).map((j) => `/api/yt/downloads/${j.job}`),
  ...(typeof setJobs === "undefined" ? [] : setJobs.filter((j) => j.status === "done").map((j) => `/api/seerr/sets/jobs/${j.id}`))];
$("#queueMore").addEventListener("click", (e) => {
  const failed = failedJobs(), done = doneJobs(), all = (list, ask) => Promise.all(list.map((at) => ask(at).catch(() => {}))).then(() => { pollSets(true); return poll(); });
  popover(e.currentTarget, "Downloads", [
    failed.length && [`Try ${failed.length === 1 ? "the failed one" : `all ${failed.length} failed`} again`, "", () => all(failed, (at) => post(`${at}/retry`)).then(() => toast("Queued again. What's already saved is skipped."))],
    done.length && ["Clear what's finished", String(done.length), () => all(done, del)],
  ].filter(Boolean));
});

let pollTimer = 0;
async function poll() {
  if (onTv()) return; // a TV has no Downloads to look at
  clearTimeout(pollTimer);
  pollArr();
  const [m, v] = await Promise.allSettled([api("/music/api/downloads"), api("/api/yt/downloads")]);
  let changed = false;
  if (m.status === "fulfilled") { const s = JSON.stringify(m.value); if (s !== lastJobs) { lastJobs = s; jobs = m.value; changed = true; } }
  if (v.status === "fulfilled") { const s = JSON.stringify(v.value); if (s !== lastVideos) { lastVideos = s; videoJobs = v.value; changed = true; } }
  if (changed || !lastVideos) { renderJobs(); onDownloadsChanged(); }
  pollLater();
}
// quick while something of Parlor's own runs or the panel is open; every half minute when nothing does; never on a TV or in a tab nobody sees
function pollLater() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(() => (ME && !document.hidden && !onTv() ? poll().catch(pollLater) : pollLater()), !ME ? 1000 : document.body.classList.contains("busy") || queueOpen() ? 1500 : 30000);
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && ME) poll().catch(pollLater); });
let downloadsHooks = [];
function onDownloadsChanged() { downloadsHooks.forEach((fn) => fn()); }
document.addEventListener("click", (e) => {
  if (e.target.closest("#queue a[href^='#/']")) setDrawer(false); // a title or the torrents: show the page, not the panel over it
});
pollLater();
