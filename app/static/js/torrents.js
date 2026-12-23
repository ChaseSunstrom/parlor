/* Torrents (admins): qBittorrent's list kept current with its own incremental sync, the everyday
   actions, speed limits and adding a magnet; qBittorrent's full page is one tap away at /qbit/. Its rows are the Downloads panel's (drawer.js). */

const T_STATE = { downloading: "Downloading", forcedDL: "Downloading (forced)", metaDL: "Getting details", stalledDL: "Waiting for peers",
  queuedDL: "Queued", checkingDL: "Checking", checkingUP: "Checking", checkingResumeData: "Checking", pausedDL: "Paused", stoppedDL: "Paused",
  uploading: "Seeding", forcedUP: "Seeding (forced)", stalledUP: "Seeding", queuedUP: "Queued to seed", pausedUP: "Finished", stoppedUP: "Finished",
  error: "Error", missingFiles: "Files missing", moving: "Moving" };
const T_FILTERS = [["all", "All"], ["active", "Downloading"], ["seeding", "Seeding"], ["paused", "Paused"], ["errors", "Problems"]];
const paused = (s) => /^(paused|stopped)/.test(s);
const T_MATCH = { all: () => true, active: (t) => /DL$|^downloading$/.test(t.state) && !paused(t.state),
  seeding: (t) => /UP$|^uploading$/.test(t.state) && !paused(t.state), paused: (t) => paused(t.state), errors: (t) => ["error", "missingFiles"].includes(t.state) };
const tor = { rid: 0, list: {}, server: {}, cats: [], filter: "all", find: "" };
const rate = (n) => (n ? `${bytes(n)}/s` : "idle");
const etaText = (s) => (s >= 86400 ? `${Math.round(s / 86400)} d left` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m left` : s >= 60 ? `${Math.round(s / 60)}m left` : `${Math.round(s)}s left`);
const torDo = (action, hashes, extra = {}, said = "") => post(`/api/qbit/torrents/${action}`, { hashes, ...extra }).then(() => { tor.rid = 0; if (said) toast(said); }, (err) => toast(err.message));

function torrentRow([hash, t]) {
  const pct = Math.floor((t.progress || 0) * 1000) / 10, off = paused(t.state), bad = ["error", "missingFiles"].includes(t.state), one = [hash];
  const live = [t.progress < 1 && t.dlspeed && `↓ ${bytes(t.dlspeed)}/s`, t.upspeed && `↑ ${bytes(t.upspeed)}/s`, t.eta > 0 && t.eta < 8640000 && t.progress < 1 && !off && !bad && etaText(t.eta)];
  return { key: hash, cls: "torrent", title: t.name, bad, done: t.progress >= 1, pct: t.progress < 1 ? t.progress : null,
    state: [`${T_STATE[t.state] || t.state}${t.progress < 1 ? ` ${pct}%` : ""}`, ...live, bytes(t.size || 0), t.category, t.progress >= 1 && t.ratio != null && `ratio ${(+t.ratio).toFixed(1)}`].filter(Boolean).join(" · "),
    more: [
      [off ? "Resume" : "Pause", "", () => torDo(off ? "resume" : "pause", one)],
      ["Category…", t.category || "none", () => sheet({ title: "Category", items: ["", ...new Set([...tor.cats, t.category || ""].filter(Boolean))].map((c) => [c === (t.category || "") ? ICON.ok : ICON.shelf, c || "None", () => torDo("category", one, { category: c }, "Category changed")]) })],
      ["Check the files again", "", () => torDo("recheck", one, {}, "Checking")],
      ["Ask for more peers", "", () => torDo("reannounce", one, {}, "Asked")],
      ["Remove, keep the files", "", () => torDo("delete", one, {}, "Removed: its files stay")],
      ["Remove and delete the files…", "", () => sure("Delete its files too?", `“${t.name}” goes from qBittorrent and from the disk. If Sonarr, Radarr or Lidarr hasn't taken it in yet, it's gone.`, "Delete the files", () => torDo("delete", one, { delete_files: true }, "Deleted"))],
    ] };
}

function drawTorrents(t) {
  const box = $("#torList");
  if (!box || t !== ticket) return;
  const words = tor.find.toLowerCase(), s = tor.server, all = Object.entries(tor.list);
  const rows = all.filter(([, x]) => T_MATCH[tor.filter](x) && (!words || x.name.toLowerCase().includes(words)))
    .sort(([, a], [, b]) => (T_MATCH.active(b) - T_MATCH.active(a)) || (b.added_on || 0) - (a.added_on || 0));
  $("#torSpeeds").textContent = [`↓ ${rate(s.dl_info_speed)}`, `↑ ${rate(s.up_info_speed)}`, s.free_space_on_disk != null && `${bytes(s.free_space_on_disk)} free`,
    s.use_alt_speed_limits && "slow mode", s.connection_status && s.connection_status !== "connected" && s.connection_status].filter(Boolean).join(" · ");
  $("#torFindBox").hidden = all.length < 8 && !tor.find; // a short list is read, not searched
  drawJobs(box, rows.map(torrentRow));
  const none = $("#torNone"), why = rows.length ? "" : all.length ? "filter" : "none";
  if (none.dataset.why === why) return;
  none.dataset.why = why;
  none.innerHTML = !why ? "" : why === "none" ? stateBox({ icon: ICON.dl, title: "No torrents", text: "What you request shows here while it downloads." }) : stateBox({ icon: ICON.filter, title: "None here", text: "No torrent fits what you chose." });
}

async function pollTorrents(t) {
  if (t !== ticket || !$("#torList")) return;
  try {
    const d = await api(`/api/qbit/torrents?rid=${tor.rid}`);
    if (d.full_update) tor.list = {};
    for (const [h, x] of Object.entries(d.torrents)) tor.list[h] = { ...tor.list[h], ...x };
    d.torrents_removed.forEach((h) => delete tor.list[h]);
    Object.assign(tor.server, d.server_state);
    if (d.full_update) tor.cats = d.categories || [];
    else if (d.categories) tor.cats = [...new Set([...tor.cats, ...d.categories])];
    tor.cats = tor.cats.filter((c) => !d.categories_removed.includes(c));
    tor.rid = d.rid;
    if (t !== ticket || !$("#torError")) return;
    $("#torError").hidden = true;
    drawTorrents(t);
  } catch (err) {
    if (t !== ticket || !$("#torError")) return;
    $("#torError").hidden = false;
    $("span", $("#torError")).textContent = err.message;
    if (!Object.keys(tor.list).length) { $("#torList").innerHTML = ""; $("#torNone").innerHTML = ""; $("#torNone").dataset.why = "failed"; }
  }
  setTimeout(() => pollTorrents(t), document.hidden ? 10000 : 2000);
}

/** a magnet, or a link to a .torrent */
function addTorrent() {
  const d = sheet({ label: "Add a torrent", html: `<form id="torAdd"><h2>Add a torrent</h2><p class="dim">What you request is added by itself. This is for anything else.</p>
    <label class="field"><span>Magnet or link to a .torrent</span><input id="torMagnet" placeholder="magnet:?xt=…" autocomplete="off" required></label>
    <div class="actions"><button class="primary">Add</button></div></form>` });
  $("form", d).addEventListener("submit", (e) => {
    e.preventDefault();
    const b = $("button", e.target);
    b.disabled = true;
    post("/api/qbit/add", { magnet: $("#torMagnet").value }).then(() => { d.close(); toast("Added"); tor.rid = 0; }, (err) => { b.disabled = false; toast(err.message); });
  });
}
function torrentSpeed() {
  const s = tor.server, mbs = (n) => (n ? String(Math.round((n / 1048576) * 10) / 10) : ""), mb = (v) => (v === "" ? 0 : Math.round(+v * 1048576));
  const d = sheet({ label: "Speed", html: `<form id="torLimits"><h2>Speed</h2>
    <label class="field"><span>Down, MB/s</span><input id="torDown" type="number" inputmode="decimal" min="0" step="any" placeholder="No limit" value="${mbs(s.dl_rate_limit)}"></label>
    <label class="field"><span>Up, MB/s</span><input id="torUp" type="number" inputmode="decimal" min="0" step="any" placeholder="No limit" value="${mbs(s.up_rate_limit)}"></label>
    <label class="check"><input type="checkbox" id="torAlt"${s.use_alt_speed_limits ? " checked" : ""}><span>Slow mode<small class="dim">qBittorrent's other limits, for when the house needs the line</small></span></label>
    <div class="actions"><button class="primary">Save</button></div></form>` });
  $("#torAlt", d).addEventListener("change", (e) => put("/api/qbit/limits", { alt: e.target.checked }).then(() => { tor.server.use_alt_speed_limits = e.target.checked; toast(e.target.checked ? "Slow mode on" : "Slow mode off"); }, (err) => { e.target.checked = !e.target.checked; toast(err.message); }));
  $("form", d).addEventListener("submit", (e) => {
    e.preventDefault();
    const down = mb($("#torDown", d).value), up = mb($("#torUp", d).value);
    put("/api/qbit/limits", { down, up }).then(() => { d.close(); Object.assign(tor.server, { dl_rate_limit: down, up_rate_limit: up }); toast("Limits saved"); }, (err) => toast(err.message));
  });
}

async function showTorrents(t) {
  Object.assign(tor, { rid: 0, list: {}, server: {} });
  paint(t, `<section class="home"><h1>Torrents</h1>
      <div class="picks tor-top"><span class="n" id="torSpeeds"></span><label class="pick">${ICON.filter}<span class="vh">Show</span><select id="torFilter" aria-label="Show">${T_FILTERS.map(([k, l]) => `<option value="${k}"${k === tor.filter ? " selected" : ""}>${l}</option>`).join("")}</select></label>
        <button class="ghost-round" id="torAddOpen" aria-label="Add a torrent" title="Add a torrent" aria-haspopup="dialog">${ICON.plus}</button><button class="ghost-round" id="torMore" aria-label="More for torrents" aria-haspopup="menu" data-pop>${ICON.more}</button></div></section>
    <div class="wrap"><p class="askmiss" id="torError" hidden>${ICON.offline}<span></span></p>
      <label id="torFindBox" hidden><span class="vh">Find a torrent</span><input class="input" id="torFind" type="search" placeholder="Find a torrent" value="${esc(tor.find)}"></label>
      <ul class="jobs" id="torList">${`<li class="job"><div><span class="skel line"></span><span class="skel line short"></span></div></li>`.repeat(4)}</ul><div id="torNone"></div></div>`);
  if (t !== ticket) return;
  $("#torFilter").addEventListener("change", (e) => { tor.filter = e.target.value; drawTorrents(t); });
  $("#torFind").addEventListener("input", (e) => { tor.find = e.target.value; drawTorrents(t); });
  $("#torAddOpen").addEventListener("click", addTorrent);
  $("#torMore").addEventListener("click", (e) => popover(e.currentTarget, "Torrents", [
    ["Pause all", "", () => torDo("pause", "all", {}, "All paused")], ["Resume all", "", () => torDo("resume", "all", {}, "All going again")], ["Speed…", "", torrentSpeed],
    ["Open qBittorrent", "its own page", () => window.open(`${SERVER || ""}/qbit/`, "_blank", "noopener")]]));
  pollTorrents(t);
}
page("torrents", showTorrents, "media");
