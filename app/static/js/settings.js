/* Settings. On a phone a list of its sections, each a page of its own (#/settings/people); from 900 px all of them on one page
   with a bar that jumps; on a TV only what the TV itself needs, as lines OK steps through. People open one by one (#/settings/people/3). */

/** the server's own address: in the app the page's is the app's (BRIDGE.md) */
const homeUrl = () => SERVER || location.origin;
const homeHost = () => new URL(homeUrl()).hostname;
/** a part that didn't load says so where it stands, with the way to ask again */
function setFailed(box, t, err, name, again) {
  if (!box || t !== ticket) return;
  box.innerHTML = `<section class="panel"><h3>${esc(name)}</h3><div class="missed"><span>${esc(err.offline ? "Can't reach Parlor just now." : err.message)}</span><button class="ghost small" type="button">Try again</button></div></section>`;
  $("button", box).addEventListener("click", () => { box.innerHTML = PANEL_WAIT; again(); });
}
function setLine(box, t, err, again) {
  if (!box || t !== ticket) return;
  box.innerHTML = `<div class="missed"><span>${esc(err.offline ? "Can't reach Parlor just now." : err.message)}</span><button class="ghost small" type="button">Try again</button></div>`;
  $("button", box).addEventListener("click", () => { box.innerHTML = LINE_WAIT; again(); });
}
const LINE_WAIT = `<div class="skel line"></div><div class="skel line short"></div>`;
const PANEL_WAIT = `<section class="panel waiting" aria-busy="true">${LINE_WAIT}<div class="skel line"></div></section>`;
/** what a form's server said, beside the field it is about; the rest as a notice */
const formSaid = (form) => (err) => {
  $$(".why", form).forEach((x) => x.remove());
  const left = (err.fields || []).filter(({ field, why }) => {
    const el = form.elements[field];
    if (el) el.closest(".field, .addline")?.insertAdjacentHTML("beforeend", `<small class="why">${esc(why)}</small>`);
    return !el;
  });
  if (!err.fields?.length || left.length) toast(err.message);
  $(".why", form)?.closest(".field, .addline").querySelector("input, select")?.focus();
};
/** a switch at the end of its line */
const switchLine = (id, label, on, note = "", attrs = "") => `<label class="check"><span>${esc(label)}${note ? `<small>${esc(note)}</small>` : ""}</span><input type="checkbox" id="${id}"${on ? " checked" : ""} ${attrs}></label>`;

/* Settings → Services: the apps Parlor's compose runs, and the setup that wires them together */
const SETUP_STEP = { ok: ["available", "Already set"], done: ["done", "Set up"], skipped: ["pending", "Waiting"], failed: ["failed", "Failed"] };
async function drawServices(t) {
  const box = $("#services");
  const s = await api("/api/stack").catch((err) => (setFailed(box, t, err, "Services", () => drawServices(t)), null));
  if (!box || t !== ticket || !s) return;
  if (!s.on) return void (box.innerHTML = "");
  const steps = (app) => s.run.results.filter((r) => r.app === app);
  // Checkrr: its last scan, its own page (the list of broken files), and whether it replaces what it finds
  const checkrr = (a) => {
    const page = /\/\/checkrr:8585$/.test(a.url) ? `http://${homeHost()}:8585/` : a.url;
    const scan = !a.up ? "" : a.scan ? ` · last scan ${since(Date.parse(a.scan.when) / 1000)}: ${plural(a.scan.checked, "file")}, ${a.scan.broken} broken, ${a.scan.replaced} replaced`
      : " · no scan yet (every night at 04:00)";
    return { note: `${scan} · <a href="${esc(page)}" target="_blank" rel="noopener noreferrer">broken files</a>${a.yours ? " · your own config" : ""}`,
             ask: a.yours ? "" : `<label class="check svc-ask"><span>Replace broken files<small>What can't be read is deleted and searched for again; off, it's only listed.</small></span><input type="checkbox" id="checkrrReplace"${a.replaces ? " checked" : ""}></label>` };
  };
  // Questarr: its own page, and the login Parlor made for it (nobody typed one)
  const questarr = (a) => ` · <a href="${esc(/\/\/questarr:5000$/.test(a.url) ? `http://${homeHost()}:5000/` : a.url)}" target="_blank" rel="noopener noreferrer">its own page</a>${a.login ? `
    · <button type="button" class="linkish" id="questLogin">show its login</button>` : ""}`;
  const row = (a) => {
    const ck = a.app === "checkrr" ? checkrr(a) : null;
    const mine = steps(a.app), worst = ["failed", "skipped", "done", "ok"].find((st) => mine.some((r) => r.status === st));
    return `<li class="svc"><span class="state ${a.up ? "up" : "down"}" title="${a.up ? "Answering" : "Not answering"}"></span>
      <div><strong>${esc(a.label)}</strong><small class="dim">${esc(a.url)}${a.key === false ? " · no API key yet" : ""}${a.app === "qbittorrent" ? ` · <a href="#/torrents">manage torrents</a>` : ""}${ck ? ck.note : ""}${a.app === "questarr" ? questarr(a) : ""}</small>
        ${mine.length ? `<ul class="svc-steps">${mine.map((r) => `<li class="${r.status}"><b>${esc(r.step)}</b> ${esc(r.detail)}</li>`).join("")}</ul>` : ""}
        ${ck ? ck.ask : ""}</div>
      ${worst ? pill(...SETUP_STEP[worst]) : ""}</li>`;
  };
  const when = s.run.running ? "Setting up now: each step shows below as it's done." : s.run.finished ? `Last set up ${since(s.run.finished)}.` : "Not set up yet.";
  box.innerHTML = `<section class="panel"><div class="head"><h3>Services</h3>${s.run.running ? `<span class="spin-sm" aria-label="Running"></span>` : ""}</div>
      <p>${when} Setup connects the apps to each other, and only adds what's missing.</p>
    <ul class="svc-list">${s.apps.map(row).join("")}</ul>
    ${s.indexers ? `<p class="dim">Indexers refreshed ${since(s.indexers.at)}${s.indexers.note ? `: ${esc(s.indexers.note)}` : ""}${[["added", s.indexers.added], ["switched off", s.indexers.off], ["back on", s.indexers.on]]
      .filter(([, l]) => l.length).map(([w, l]) => `; ${w} ${esc(l.join(", "))}`).join("")}.</p>` : ""}
    <label class="field"><span>Download quality</span><select id="stackQuality">
      <option value="best"${s.quality === "best" ? " selected" : ""}>Best available, and better copies as they appear</option>
      <option value="default"${s.quality === "default" ? " selected" : ""}>Each app's own profile</option></select>
      <small>Best can mean 4K files of 40 GB or more.</small></label>
    <form id="stackForm" class="actions"><label class="field grow"><span>Your password</span>
      <input type="password" id="stackPw" autocomplete="current-password" placeholder="Only needed the first time"><small>It becomes your login in Jellyfin, Seerr and the other apps.</small></label>
      <button class="ghost"${s.run.running ? " disabled" : ""}>${s.run.finished ? "Set up again" : "Set up everything"}</button></form>
  </section>`;
  $("#stackQuality").addEventListener("change", (e) => put("/api/stack/quality", { best: e.target.value === "best" })
    .then((r) => toast(r.detail.charAt(0).toUpperCase() + r.detail.slice(1)), (err) => toast(err.message)));
  $("#checkrrReplace")?.addEventListener("change", (e) => post("/api/stack/checkrr", { replace: e.target.checked })
    .then((r) => toast(r.replaces ? "Checkrr replaces broken files" : "Checkrr only lists broken files"), (err) => { e.target.checked = !e.target.checked; toast(err.message); }));
  $("#questLogin")?.addEventListener("click", (e) => api("/api/stack/questarr/login")
    .then((l) => { e.target.outerHTML = `<span id="questLogin">name <code>${esc(l.name)}</code>, password <code>${esc(l.password)}</code></span>`; }, (err) => toast(err.message)));
  $("#stackForm").addEventListener("submit", (e) => {
    e.preventDefault();
    post("/api/stack/setup", { password: $("#stackPw").value || null }).then(() => { toast("Setting up your apps…"); drawServices(t); }, (err) => toast(err.message));
  });
  const again = () => t === ticket && drawServices(t);
  if (s.run.running) setTimeout(again, 2500);
}

/* Settings → Services → VPN: qBittorrent's tunnel, set any time after the stack is running */
const VPN_PILL = { connected: ["available", "Connected"], off: ["failed", "Off"], waiting: ["pending", "Blocked"], starting: ["pending", "Starting"],
  connecting: ["pending", "Reconnecting"], restarting: ["pending", "Restarting"], stopped: ["failed", "Not running"] };
async function drawVpn(t) {
  const box = $("#vpn");
  const v = await api("/api/stack/vpn").catch((err) => (setFailed(box, t, err, "VPN", () => drawVpn(t)), null));
  if (!box || t !== ticket || !v?.available) return;
  box.innerHTML = `<section class="panel"><div class="head"><h3>VPN</h3>${pill(...(VPN_PILL[v.state] || ["failed", v.state.startsWith("broken") ? "Broken" : "Unknown"]))}</div>
      <p>${esc(v.words)}.${v.endpoint ? ` Server: ${esc(v.endpoint)}.` : ""}</p>
    <div class="actions">
      <label class="ghost pickfile" tabindex="0" role="button" id="wgPick">${v.file ? "Replace the WireGuard file" : "Upload a WireGuard file"}<input type="file" id="wgFile" accept=".conf,text/plain" hidden></label>
      ${v.file ? `<button class="ghost danger" id="wgRemove">Remove it</button>` : ""}
      ${v.off ? `<button class="ghost" id="vpnOn">Turn the VPN back on</button>` : `<button class="ghost danger" id="vpnOff">Run without a VPN…</button>`}
    </div></section>`;
  const redraw = (msg) => () => { toast(msg); drawVpn(t); };
  const fail = (err) => toast(err.message);
  $("#wgFile").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";  // the same file can be picked again after fixing it
    if (f) put("/api/stack/vpn", { conf: await f.text() }).then(redraw("Saved: the VPN restarts with it"), fail);
  });
  $("#wgRemove")?.addEventListener("click", () => sure("Remove the WireGuard file?", "qBittorrent goes offline until there's a new one.", "Remove it",
    () => del("/api/stack/vpn").then(redraw("Removed: qBittorrent is offline"), fail)));
  $("#vpnOn")?.addEventListener("click", () => put("/api/stack/vpn/off", { off: false }).then(redraw("VPN back on"), fail));
  $("#vpnOff")?.addEventListener("click", () => sure("Run qBittorrent without a VPN?", "Its traffic, and your home's IP address, will be visible to everyone you download from and to your internet provider.", "Run without it",
    () => put("/api/stack/vpn/off", { off: true, confirm: true }).then(redraw("VPN off: qBittorrent connects directly"), fail)));
  if (["starting", "connecting", "restarting"].includes(v.state)) setTimeout(() => t === ticket && drawVpn(t), 3000);
}

/* Settings → Music apps: app passwords for Subsonic clients; a new one is shown once */
async function drawAppKeys(t, fresh) {
  const box = $("#appKeyList");
  const keys = await api("/api/me/app-passwords").catch((err) => (setLine(box, t, err, () => drawAppKeys(t)), null));
  if (!box || t !== ticket || !keys) return;
  box.innerHTML = (fresh ? `<div class="notice"><p>The app password for <strong>${esc(fresh.name)}</strong>. Copy it now: it isn't shown again.</p>
      <div class="actions"><code class="secret" id="freshKey">${esc(fresh.secret)}</code><button class="ghost small" id="copyKey">Copy</button></div></div>` : "")
    + (keys.length ? `<ul class="svc-list">${keys.map((k) => `<li class="svc two"><div><strong>${esc(k.name)}</strong>
        <small class="dim">made ${since(k.created)}${k.used ? `, last used ${since(k.used)}` : ", not used yet"}</small></div>
        <button class="ghost small danger" data-drop-key="${k.id}">Delete</button></li>`).join("")}</ul>` : "");
  $("#copyKey")?.addEventListener("click", () => navigator.clipboard.writeText(fresh.secret).then(() => toast("Copied"), () => toast("Select it and copy")));
  box.querySelectorAll("[data-drop-key]").forEach((b) => b.addEventListener("click", () =>
    sure("Delete this app password?", "The app using it stops working until you give it a new one.", "Delete it",
      () => del(`/api/me/app-passwords/${b.dataset.dropKey}`).then(() => drawAppKeys(t), (err) => toast(err.message)))));
}

async function drawApiKeys(t, fresh) {
  const box = $("#apiKeyList");
  const keys = await api("/api/me/api-keys").catch((err) => (setLine(box, t, err, () => drawApiKeys(t)), null));
  if (!box || t !== ticket || !keys) return;
  box.innerHTML = (fresh ? `<div class="notice"><p>The key for <strong>${esc(fresh.name)}</strong>. Copy it now: it isn't shown again.</p>
      <div class="actions"><code class="secret" id="freshApiKey">${esc(fresh.key)}</code><button class="ghost small" id="copyApiKey">Copy</button></div></div>` : "")
    + (keys.length ? `<ul class="svc-list">${keys.map((k) => `<li class="svc two"><div><strong>${esc(k.name)}</strong> <code>${esc(k.hint)}</code>
        <small class="dim">${k.scope === "search" ? "search and read only" : "search, download and request"} · made ${since(k.created)}${k.used ? `, last used ${since(k.used)}` : ", not used yet"}</small></div>
        <button class="ghost small danger" data-drop-api="${k.id}">Delete</button></li>`).join("")}</ul>` : "");
  $("#copyApiKey")?.addEventListener("click", () => navigator.clipboard.writeText(fresh.key).then(() => toast("Copied"), () => toast("Select it and copy")));
  box.querySelectorAll("[data-drop-api]").forEach((b) => b.addEventListener("click", () =>
    sure("Delete this key?", "Whatever uses it stops working at once.", "Delete it", () => del(`/api/me/api-keys/${b.dataset.dropApi}`).then(() => drawApiKeys(t), (err) => toast(err.message)))));
}

/* Your account → Signed-in devices: your sessions, each one can be signed out */
/** "Chrome on Android, Pixel 8", from what a browser calls itself */
function deviceName(agent) {
  const a = String(agent || ""), has = (re) => re.test(a);
  const model = /Android [\d.]+; ([^;)]+?)(?: Build\/[^;)]*)?[;)]/.exec(a)?.[1];
  const what = has(/iPhone/) ? "iPhone" : has(/iPad/) ? "iPad" : has(/web0s|webos/i) ? "LG TV" : has(/tizen/i) ? "Samsung TV" : has(/Android/) ? "Android" : has(/CrOS/) ? "a Chromebook" : has(/Windows/) ? "Windows" : has(/Mac OS X|Macintosh/) ? "a Mac" : has(/Linux/) ? "Linux" : "";
  const app = has(/Electron|ParlorDesktop/i) ? "Parlor's desktop app" : has(/; wv\)|ParlorApp|Capacitor/i) ? "Parlor's app" : has(/Edg\//) ? "Edge" : has(/OPR\//) ? "Opera" : has(/SamsungBrowser/) ? "Samsung Internet" : has(/Firefox|FxiOS/) ? "Firefox" : has(/Chrom|CriOS/) ? "Chrome" : has(/Safari/) ? "Safari" : "";
  const name = app && what ? `${app} on ${what}` : app || what || a.split(/[\s/]/)[0].slice(0, 40) || "Unknown device";
  return name + (model && !/^(K|wv|Mobile|Tablet)$/.test(model) ? `, ${model}` : "");
}
async function drawDevices(t) {
  const box = $("#deviceList");
  const list = await api("/api/me/sessions").catch((err) => (setLine(box, t, err, () => drawDevices(t)), null));
  if (!box || t !== ticket || !list) return;
  box.innerHTML = `<ul class="svc-list">${list.map((d) => `<li class="svc two"><div><strong>${esc(d.tv ? "A paired TV" : deviceName(d.agent))}</strong>
      <small>${d.current ? "This one" : `Last used ${since(d.seen)}`} · signed in ${since(d.created)}</small></div>
      <button class="ghost small danger" data-drop-device="${esc(d.id)}"${d.current ? " data-here" : ""}>Sign out</button></li>`).join("")}</ul>`;
  box.querySelectorAll("[data-drop-device]").forEach((b) => b.addEventListener("click", () =>
    sure("Sign this device out?", "It has to sign in again.", "Sign out", () => del(`/api/me/sessions/${b.dataset.dropDevice}`).then(
      () => (b.hasAttribute("data-here") ? location.reload() : drawDevices(t)), (err) => toast(err.message)))));
}

/* ---------- the sections ---------- */

const SB_CHOICES = [["sponsor", "Sponsors"], ["selfpromo", "Self-promotion"], ["interaction", "Like and subscribe reminders"], ["intro", "Intros"], ["outro", "End cards and credits"],
  ["preview", "Previews and recaps"], ["filler", "Tangents and filler"], ["music_offtopic", "Non-music parts of music videos"]];
const QUALITIES = [["best", "Best"], ["2160", "2160p (4K)"], ["1440", "1440p"], ["1080", "1080p"], ["720", "720p"], ["480", "480p"], ["360", "360p"]];
const CAPTIONS = ["en", "es", "fr", "de", "it", "pt", "nl", "pl", "sv", "da", "no", "fi", "cs", "hu", "ro", "el", "tr", "ru", "uk", "ar", "he", "hi", "id", "vi", "th", "ja", "ko", "zh"];
/** the languages captions can start in, by name; one set earlier by its code stays */
function captionChoices() {
  let names;
  try { names = new Intl.DisplayNames(undefined, { type: "language" }); } catch { /* an old TV: their codes */ }
  const now = pref("captions"), name = (c) => { try { return capital(names.of(c)); } catch { return c; } };
  return [["", "Off"], ...(!now || CAPTIONS.includes(now) ? CAPTIONS : [now, ...CAPTIONS]).map((c) => [c, name(c)])];
}
const options = (list, now) => list.map(([v, l]) => `<option value="${esc(v)}"${v === now ? " selected" : ""}>${esc(l)}</option>`).join("");
const PLAY_SWITCHES = [["pAutoplay", "autoplay", "Play the next video automatically", ""], ["pShorts", "hideShorts", "Hide Shorts", ""], ["pSpoilers", "spoilers", "Hide spoilers", "Episodes you haven't watched show no picture or summary."],
  ["pCut", "cutSponsors", "Cut sponsors out of downloads", ""]];

function playingHtml() {
  return `<section class="panel"><h3>Playing videos</h3>
      <label class="field"><span>Quality</span><select id="pQuality">${options(QUALITIES, pref("quality"))}</select></label>
      <label class="field"><span>Captions</span><select id="pCaptions">${options(captionChoices(), pref("captions") || "")}</select></label>
      ${PLAY_SWITCHES.map(([id, key, label, note]) => switchLine(id, label, pref(key), note)).join("")}</section>
    <section class="panel"><h3>Skip automatically</h3><p>Parts viewers have marked. A skip can always be undone.</p>
      ${SB_CHOICES.map(([k, l]) => switchLine(`sb-${k}`, l, pref("skip").includes(k))).join("")}</section>`;
}
function playingWire() {
  const keep = (id, key, read) => $(id).addEventListener("change", (e) => setPref(key, read(e.target)));
  keep("#pQuality", "quality", (el) => el.value);
  keep("#pCaptions", "captions", (el) => el.value);
  PLAY_SWITCHES.forEach(([id, key]) => keep(`#${id}`, key, (el) => el.checked));
  SB_CHOICES.forEach(([k]) => $(`#sb-${k}`).addEventListener("change", () => setPref("skip", SB_CHOICES.map(([c]) => c).filter((c) => $(`#sb-${c}`).checked))));
}

function accountHtml() {
  const me = ME;
  return `<section class="panel" id="account"><h3>${esc(me.name)}</h3><p>${me.admin ? "Admin" : "Member"}${me.local ? "" : " · you sign in with your Jellyfin account, so your password is changed there"}</p>
      ${me.local ? `<form id="pwForm"><label class="field"><span>Current password</span><input type="password" id="pwOld" name="old" autocomplete="current-password" required></label>
        <label class="field"><span>New password</span><input type="password" id="pwNew" name="new" autocomplete="new-password" minlength="8" required></label>
        <div class="actions"><button class="ghost">Change password</button></div></form>` : ""}</section>
    ${me.household ? `<section class="panel" id="pinPanel"><h3>Your PIN for TVs</h3>
      <p>${me.has_pin ? "TVs in the house ask for it before they switch to you." : "Without one, anyone at the TV can pick you."}</p>
      <form id="pinForm"><label class="field"><span>${me.has_pin ? "New PIN" : "PIN"} (4 to 8 digits)</span><input type="password" id="pinNew" name="pin" inputmode="numeric" pattern="[0-9]{4,8}" maxlength="8" autocomplete="off" required></label>
        <label class="field"><span>Your password</span><input type="password" id="pinPw" name="password" autocomplete="current-password" required></label>
        <div class="actions"><button class="ghost">${me.has_pin ? "Change PIN" : "Set PIN"}</button>${me.has_pin ? `<button type="button" class="ghost" id="pinDrop">Remove PIN</button>` : ""}</div></form></section>` : ""}
    <section class="panel" id="devices"><h3>Signed-in devices</h3><div id="deviceList">${LINE_WAIT}</div>
      <div class="actions"><button class="ghost" id="everywhere">${ICON.door}Sign out everywhere</button></div></section>
    <section class="panel" id="privatePanel">${LINE_WAIT}</section>`;
}
function accountWire(t) {
  drawDevices(t);
  drawPrivatePanel();
  $("#pwForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const form = e.target;
    post("/api/me/password", { old: $("#pwOld").value, new: $("#pwNew").value }).then(() => { toast("Password changed. Other devices have to sign in again."); form.reset(); $$(".why", form).forEach((x) => x.remove()); }, formSaid(form));
  });
  const setPin = (pin) => put("/api/me/pin", { pin, password: $("#pinPw").value }).then(async () => { toast(pin ? "PIN set: TVs ask for it before they switch to you" : "PIN removed"); ME = await api("/api/me"); keepScroll = true; route(); }, formSaid($("#pinForm")));
  $("#pinForm")?.addEventListener("submit", (e) => { e.preventDefault(); setPin($("#pinNew").value); });
  $("#pinDrop")?.addEventListener("click", () => ($("#pinPw").value ? setPin(null) : (toast("Enter your password to remove the PIN"), $("#pinPw").focus())));
  $("#everywhere").addEventListener("click", () => sure("Sign out on every device?", "This one too.", "Sign out everywhere", () => deviceForget().then(() => post("/api/auth/logout-everywhere")).finally(() => location.reload())));
}

function appsHtml() {
  const me = ME;
  return `<section class="panel" id="cookies"><h3>Your YouTube account</h3>
      <p>${me.youtube_cookies ? "<strong>Connected.</strong> YouTube's own feed and watch later show in Watch." : "Optional: adds YouTube's own feed and watch later, and videos that need a sign-in."}</p>
      <details><summary>${me.youtube_cookies ? "Replace the cookies" : "How to connect it"}</summary>
        <p>Signed in to youtube.com, save your cookies with a "cookies.txt" browser extension, and open that file here. Only this server sees them. YouTube can flag accounts used like this: a spare one is safer.</p>
        <label class="field"><span class="vh">cookies.txt</span><textarea id="cookieText" spellcheck="false" placeholder="# Netscape HTTP Cookie File"></textarea></label>
        <div class="actions"><label class="ghost pickfile" tabindex="0">Open a file<input type="file" id="cookieFile" accept=".txt" hidden></label><button class="ghost" id="saveCookies">Save</button></div></details>
      ${me.youtube_cookies ? `<div class="actions"><button class="ghost danger" id="dropCookies">Disconnect</button></div>` : ""}</section>
    <section class="panel" id="appKeys"><h3>Music apps</h3>
      <p>Symfonium, Tempo, Feishin and other Subsonic apps play your music with these:</p>
      <dl class="facts"><dt>Address</dt><dd><code id="subsonicAt">${esc(homeUrl())}</code></dd><dt>User</dt><dd><code>${esc(me.name)}</code></dd><dt>Password</dt><dd>one made here, for each app</dd></dl>
      <div id="appKeyList">${LINE_WAIT}</div>
      <form id="appKeyForm" class="addline"><input class="input" id="appKeyName" name="name" maxlength="40" placeholder="Which app" aria-label="Which app" required><button class="ghost">Make a password</button></form></section>
    <section class="panel" id="apiKeys"><h3>API keys</h3>
      <p>For scripts and other programs: a key acts as you. <a href="${esc(homeUrl())}/api/docs" target="_blank" rel="noopener">How to use one</a></p>
      <div id="apiKeyList">${LINE_WAIT}</div>
      <form id="apiKeyForm"><label class="field"><span>What it may do</span><select id="apiKeyScope" name="scope"><option value="full">Search, download and request</option><option value="search">Search and read only</option></select></label>
        <div class="addline"><input class="input" id="apiKeyName" name="name" maxlength="40" placeholder="What uses it" aria-label="What uses it" required><button class="ghost">Make a key</button></div></form></section>`;
}
function appsWire(t) {
  drawAppKeys(t);
  drawApiKeys(t);
  $("#apiKeyForm").addEventListener("submit", (e) => {
    e.preventDefault();
    post("/api/me/api-keys", { name: $("#apiKeyName").value, scope: $("#apiKeyScope").value }).then((k) => { $("#apiKeyName").value = ""; drawApiKeys(t, k); }, formSaid(e.target));
  });
  $("#appKeyForm").addEventListener("submit", (e) => {
    e.preventDefault();
    post("/api/me/app-passwords", { name: $("#appKeyName").value }).then((k) => { $("#appKeyName").value = ""; drawAppKeys(t, k); }, formSaid(e.target));
  });
  $("#cookieFile").addEventListener("change", async (e) => { const f = e.target.files[0]; if (f) $("#cookieText").value = await f.text(); });
  const again = async () => { ME = await api("/api/me"); keepScroll = true; route(); };
  $("#saveCookies").addEventListener("click", () => put("/api/me/youtube-cookies", { text: $("#cookieText").value }).then((r) => { toast(`Saved ${plural(r.cookies, "cookie")}`); again(); }, (err) => toast(err.message)));
  $("#dropCookies")?.addEventListener("click", () => sure("Disconnect your YouTube account?", "Its cookies are deleted from this server.", "Disconnect", () => del("/api/me/youtube-cookies").then(again, (err) => toast(err.message))));
}

/* what an admin's sections ask the server for: once each, however many of them are drawn */
let setGot = {};
const setNeed = (path) => (setGot[path] ??= api(path).catch((err) => { delete setGot[path]; throw err; }));

const SECTION_NAMES = {
  watch: ["Watch", "YouTube: feeds, videos, subscriptions"], media: ["Films & shows", "Asking for films and shows"],
  music: ["Music", "Finding and asking for music, and music apps"], library: ["Library", "Playing what's in Jellyfin"],
  games: ["Games", "Playing them, and asking for new ones"],
  downloads: ["Downloads", "Saving videos and songs to the server"],
};
/** what is closed or limited for someone, in a few words */
const limits = (u) => [u.blocked.length && `no ${u.blocked.map((s) => (SECTION_NAMES[s]?.[0] || s).toLowerCase()).join(", ")}`,
  u.libraries && `${u.libraries.length} ${u.libraries.length === 1 ? "library" : "libraries"}`, u.max_rating != null && "an age limit"].filter(Boolean).join(", ");
async function drawPeople(t, box) {
  const [users, status] = await Promise.all([setNeed("/api/users"), setNeed("/api/seerr/status").catch(() => ({}))]);
  if (t !== ticket) return;
  const line = (u) => [u.admin ? "Admin" : "Member", u.household && "at home", !u.admin && limits(u), u.seen ? `seen ${since(u.seen)}` : "never signed in"].filter(Boolean).join(" · ");
  const unlinked = status.connected ? users.filter((u) => !u.seerr_id && !u.jellyfin && !u.admin) : []; // they can't ask for films and shows; an admin asks as the key's owner
  box.innerHTML = `<div><section class="panel flush"><ul class="setrows">${users.map((u) => `<li><a class="setrow prow" data-user="${u.id}" href="#/settings/people/${u.id}">${avatar(u.name)}<span><b>${esc(u.name)}</b><small>${esc(line(u))}</small>${
      unlinked.includes(u) ? `<small class="warn">Can't request yet: no Seerr user</small>` : ""}</span>${ICON.chev}</a></li>`).join("")}</ul></section>
    <div class="actions"><button class="primary small" id="addPerson">${ICON.plus}Add someone</button></div></div>`;
  $("#addPerson").addEventListener("click", () => {
    const d = sheet({ label: "Add someone", id: "personSheet", html: `<form id="addUser"><h2>Add someone</h2>
      <label class="field"><span>Name</span><input id="newName" name="name" required maxlength="40" autocomplete="off"></label>
      <label class="field"><span>Password</span><input id="newPw" name="password" type="password" required minlength="8" autocomplete="new-password"><small>8 characters or more. They can change it.</small></label>
      ${switchLine("newAdmin", "Admin", false, "Can change everything in Settings.")}
      <div class="actions"><button type="button" class="ghost" data-no>Cancel</button><button class="primary small">Add</button></div></form>` });
    $("[data-no]", d).addEventListener("click", () => d.close());
    $("form", d).addEventListener("submit", (e) => {
      e.preventDefault();
      post("/api/users", { name: $("#newName").value, password: $("#newPw").value, admin: $("#newAdmin").checked }).then((r) => { d.close(); toast("Added"); r.id ? go(`#/settings/people/${r.id}`) : route(); }, formSaid(e.target));
    });
  });
}

/* one person: what they may use, who they are elsewhere, their part in the house */
async function showPerson(t, id) {
  const [users, status] = await Promise.all([api("/api/users"), api("/api/seerr/status").catch(() => ({}))]);
  const u = users.find((x) => String(x.id) === id);
  if (t !== ticket) return;
  if (!u) return paint(t, `<section class="home"><h1>People</h1></section>${stateBox({ icon: ICON.user, title: "Nobody by that number", text: "This account is gone.", action: `<a class="primary small" href="#/settings/people">People</a>` })}`);
  const [seerr, libs, ratings] = await Promise.all([status.connected ? api("/api/seerr/users").catch(() => null) : null,
    u.admin ? null : api("/api/access/libraries").then((r) => r.libraries).catch(() => null), u.admin ? null : api("/api/jf/ratings").then((r) => r.ratings).catch(() => null)]);
  if (t !== ticket) return;
  const mine = u.id === ME.id, guess = !u.seerr_id && seerr?.users.find((x) => x.id === seerr.suggested?.[u.id]);
  const tick = (name, value, on, label, note = "") => switchLine(`a-${name}-${value}`, label, on, note, `name="${name}" value="${esc(value)}"`);
  paint(t, `<section class="home"><h1>${esc(u.name)}</h1></section><div class="wrap settings member" data-user="${u.id}" id="personForm">
    <div class="who">${avatar(u.name)}<span><b>${u.admin ? "Admin" : "Member"}</b><small>${esc([u.seen ? `Seen ${since(u.seen)}` : "Never signed in", u.jellyfin && "signs in with Jellyfin"].filter(Boolean).join(" · "))}</small></span></div>
    <div class="settings-grid">
    ${u.admin ? "" : `<form class="panel access"><h3>What ${esc(u.name)} can use</h3>
      ${Object.entries(SECTION_NAMES).map(([k, [label, note]]) => tick("section", k, !u.blocked.includes(k), label, note)).join("")}
      ${libs ? `<h4>Libraries they see</h4>${tick("all", "1", u.libraries === null, "All of them, new ones too")}
        ${libs.map((l) => tick("lib", l.id, u.libraries === null || u.libraries.includes(l.id), l.name)).join("")}` : `<p>Jellyfin didn't give its libraries: what they see there stays as it is.</p>`}
      ${ratings?.length ? `<label class="field"><span>Age limit</span><select name="rating"><option value="">None</option>${ratings.map((r) => `<option value="${r.value}"${u.max_rating === r.value ? " selected" : ""}>Up to ${esc(r.name)}</option>`).join("")}${
        u.max_rating != null && !ratings.some((r) => r.value === u.max_rating) ? `<option value="${u.max_rating}" selected>Up to rating ${u.max_rating}</option>` : ""}</select>
        <small>What is rated above it, or not at all, is hidden everywhere. YouTube has no ratings: switch Watch off for a child.</small></label>` : ""}
      <div class="actions"><button class="primary small" disabled>Save</button></div></form>`}
    <section class="panel"><h3>At home</h3>
      ${switchLine("pHouse", "In the household", u.household, "Can be picked on the house's TVs, and work them from a phone.")}
      ${u.has_pin ? `<div class="pairline"><span>Has a PIN for TVs</span><button class="ghost small" data-clear-pin>Clear it</button></div>` : ""}</section>
    <section class="panel"><h3>Elsewhere</h3>
      ${status.connected ? (seerr ? `<label class="field"><span>Asks for films and shows as</span><select data-seerr><option value="">${u.jellyfin ? "The same Jellyfin account" : u.admin ? "The owner of Seerr's key" : "Nobody: can't request"}</option>${seerr.users.map((x) =>
          `<option value="${x.id}"${u.seerr_id === x.id ? " selected" : ""}>${esc(x.name)}${x.jellyfin && x.jellyfin !== x.name ? ` (${esc(x.jellyfin)})` : ""}</option>`).join("")}</select>
          <small>Their user in Seerr, with its limits.${guess ? ` It has one called ${esc(guess.name)}: pick it if that's them.` : ""}</small></label>` : `<div class="missed"><span>Seerr's users didn't load.</span><button class="ghost small" type="button" onclick="route()">Try again</button></div>`)
        : `<p>Seerr isn't connected, so nobody can request films and shows. <a href="#/settings/links">Connections</a></p>`}
      ${u.jellyfin ? "" : `<form class="field" data-jfform><span>Plays in Jellyfin as</span><div class="addline"><input class="input" data-jf name="jf_user" value="${esc(u.jf_user || "")}" placeholder="The house's user" autocomplete="off" autocapitalize="none" aria-label="Jellyfin user ${esc(u.name)} plays as"><button class="ghost">Save</button></div>
        <small>Their own keeps their places and watched marks apart from everyone else's.</small></form>`}</section>
    ${mine ? "" : `<section class="panel"><h3>Account</h3>
      ${switchLine("pAdmin", "Admin", u.admin, "Can change everything in Settings.")}
      <div class="actions">${u.jellyfin ? "" : `<button class="ghost" data-reset>Set a new password</button>`}<button class="ghost danger" data-delete-user>Delete account</button></div></section>`}
    </div></div>`);
  const redraw = () => { keepScroll = true; route(); };
  const change = (body, said, then = () => {}) => patch(`/api/users/${u.id}`, body).then(() => { toast(said); then(); }, (err) => { toast(err.message); redraw(); }); // what is ticked and not saved yet stays
  $("#pHouse").addEventListener("change", (e) => change({ household: e.target.checked }, e.target.checked ? `${u.name} can be picked on the TVs` : `${u.name} is off the TVs`));
  $("#pAdmin")?.addEventListener("change", (e) => change({ admin: e.target.checked }, e.target.checked ? `${u.name} is an admin` : `${u.name} is a member`, redraw));
  $("[data-seerr]")?.addEventListener("change", (e) => change(e.target.value ? { seerr_id: +e.target.value } : { unlink_seerr: true }, "Saved"));
  $("[data-jfform]")?.addEventListener("submit", (e) => { e.preventDefault(); change({ jf_user: $("[data-jf]").value.trim() }, "Saved"); }); // empty: back to the house's
  $("[data-clear-pin]")?.addEventListener("click", () => sure(`Clear ${u.name}'s PIN?`, "TVs switch to them without asking until they set a new one.", "Clear it", () => change({ clear_pin: true }, "PIN cleared", () => $("[data-clear-pin]")?.parentElement.remove())));
  $("[data-reset]")?.addEventListener("click", () => sure(`A new password for ${u.name}`, "They are signed out everywhere and their API keys stop working. Their private videos open only with their recovery code.", "Set it", (pw) => patch(`/api/users/${u.id}`, { password: pw }).then(() => toast("Password set"), (err) => toast(err.message)),
    { danger: false, field: { label: "New password (8 characters or more)", type: "password", min: 8 } }));
  $("[data-delete-user]")?.addEventListener("click", () => sure(`Delete ${u.name}'s account?`, "Their subscriptions, history and Watch later go with it.", "Delete it", () => del(`/api/users/${u.id}`).then(() => { toast(`${u.name} is deleted`); go("#/settings/people"); }, (err) => toast(err.message))));
  const form = $("form.access"), all = form?.elements.all;
  form?.addEventListener("change", (e) => {
    if (e.target === all) $$("[name=lib]", form).forEach((b) => { b.checked = all.checked; });
    else if (e.target.name === "lib" && all) all.checked = $$("[name=lib]", form).every((b) => b.checked);
    $(".primary", form).disabled = false;
  });
  form?.addEventListener("submit", (e) => {
    e.preventDefault();
    const body = { blocked: [...$$("[name=section]", form).filter((b) => !b.checked).map((b) => b.value), ...u.blocked.filter((s) => !SECTION_NAMES[s])] }; // one this page doesn't know stays closed
    if (libs) body.libraries = all.checked ? null : $$("[name=lib]:checked", form).map((b) => b.value);
    const rating = form.elements.rating;
    if (rating && (rating.value === "" ? null : +rating.value) !== (u.max_rating ?? null)) body.max_rating = rating.value === "" ? null : +rating.value; // only when it changed: left out, it stays as it is
    put(`/api/users/${u.id}/access`, body).then(() => { toast(`Saved what ${u.name} can use`); keepScroll = true; route(); }, (err) => toast(err.message));
  });
}

async function drawLinks(t, box) {
  const [s, status] = await Promise.all([setNeed("/api/settings"), setNeed("/api/seerr/status")]);
  if (t !== ticket) return;
  box.innerHTML = `<section class="panel"><div class="head"><h3>Seerr</h3>${pill(status.connected ? "available" : "failed", status.connected ? "Connected" : "Not connected")}</div>
      <p>${status.connected ? "Requests for films and shows go through it." : esc(status.reason && status.reason !== "not set up" ? status.reason : "Films and shows can't be requested until it is.")}</p>
      <form id="seerrForm">
        <label class="field"><span>Address</span><input id="seerrUrl" name="seerr_url" value="${esc(s.seerr_url)}" placeholder="http://localhost:5055" autocapitalize="none" spellcheck="false"><small>As this server reaches it.</small></label>
        <label class="field"><span>API key</span><input id="seerrKey" name="seerr_key" type="password" autocomplete="off" placeholder="${s.seerr_key_set ? `Saved (${esc(s.seerr_key_hint)})` : "In Seerr: Settings, General"}"></label>
        <div class="actions"><button class="ghost">Save and test</button></div></form></section>
    <section class="panel"><h3>Jellyfin</h3>
      <form id="signinForm">
        <label class="field"><span>Address</span><input id="jfUrl" name="jellyfin_url" value="${esc(s.jellyfin_url)}" placeholder="http://localhost:8096" autocapitalize="none" spellcheck="false"><small>People can then sign in with their Jellyfin account. Jellyfin's admins are admins here.</small></label>
        <label class="field"><span>API key</span><input id="jfKey" name="jellyfin_key" type="password" autocomplete="off" placeholder="${s.jellyfin_key_set ? "Saved" : "In Jellyfin: Dashboard, API Keys"}"></label>
        <label class="field"><span>The house's user</span><input id="jfUser" name="jellyfin_user" value="${esc(s.jellyfin_user)}" autocomplete="off" autocapitalize="none"><small>Whose library people see who have no Jellyfin user of their own.</small></label>
        ${switchLine("openSignup", "Anyone can make an account", s.open_signup, "Everyone who can open this page.")}
        <div class="actions"><button class="ghost">Save</button></div></form></section>`;
  $("#seerrForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const body = { seerr_url: $("#seerrUrl").value.trim() };
    if ($("#seerrKey").value.trim()) body.seerr_key = $("#seerrKey").value.trim();
    put("/api/settings", body).then(() => api("/api/seerr/status")).then((st) => {
      seerrOk = st.connected || null;
      toast(st.connected ? "Seerr is connected" : `Saved, but Seerr didn't answer: ${st.reason}`);
      keepScroll = true; route();
    }).catch(formSaid(e.target));
  });
  $("#signinForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const key = $("#jfKey").value.trim();  // empty keeps the saved key: it is never sent back, so the field starts empty
    put("/api/settings", { jellyfin_url: $("#jfUrl").value.trim(), jellyfin_user: $("#jfUser").value.trim(), open_signup: $("#openSignup").checked, ...(key && { jellyfin_key: key }) }).then(() => {
      if (key) Object.assign($("#jfKey"), { value: "", placeholder: "Saved" });
      toast("Saved");
    }, formSaid(e.target));
  });
}

async function drawMedia(t, box) {
  const [s, yt] = await Promise.all([setNeed("/api/settings"), setNeed("/api/yt/status")]);
  if (t !== ticket) return;
  const days = yt.retention?.days ?? 0, known = [[0, "Never"], [7, "After a week"], [14, "After 2 weeks"], [30, "After 30 days"], [60, "After 60 days"], [90, "After 90 days"], [180, "After 6 months"], [365, "After a year"]];
  box.innerHTML = `<section class="panel" id="musicQuality" hidden><h3>Music downloads</h3>
      <label class="field"><span>Saved as</span><select id="musicQualitySel"></select><small id="musicQualityNote"></small></label></section>
    <section class="panel"><h3>Music requests</h3><p>An album Lidarr can't find in 6 hours comes from YouTube instead.</p>
      ${switchLine("fallbackWanted", "Lidarr's own wanted list too", s.music_fallback_wanted, "Albums added in Lidarr, or by following an artist.")}</section>
    <section class="panel"><h3>Downloaded videos</h3>
      <form id="keepForm"><label class="field"><span>Delete them</span><select id="keepDays">${options((known.some(([d]) => d === days) ? known : [...known, [days, `After ${plural(days, "day")}`]]).map(([d, l]) => [String(d), l]), String(days))}</select><small>One that somebody keeps is never deleted.</small></label>
        ${switchLine("keepWatched", "Only after someone watched it", !!yt.retention?.watched_only, "The days count from then.")}</form></section>`;
  // what new music downloads are saved as (music-fndr's choice); songs already there are never fetched again
  setNeed("/music/api/quality").then((q) => {
    const sel = $("#musicQualitySel");
    if (!sel || t !== ticket) return;
    const note = () => { $("#musicQualityNote").textContent = `${(q.choices.find((c) => c.id === sel.value)?.label.split(": ")[1] || "Set by FORMAT and BITRATE in .env")}. Songs you already have stay as they are.`; };
    sel.innerHTML = (q.quality === "custom" ? `<option value="custom" disabled>As set by FORMAT and BITRATE in .env</option>` : "") + options(q.choices.map((c) => [c.id, c.label.split(":")[0]]), q.quality);
    sel.value = q.quality;
    note();
    $("#musicQuality").hidden = false;
    sel.addEventListener("change", () => put("/music/api/quality", { quality: sel.value }).then(() => { note(); toast("Saved: new downloads use it"); }, (err) => toast(err.message)));
  }, () => {});
  $("#fallbackWanted").addEventListener("change", (e) => put("/api/settings", { music_fallback_wanted: e.target.checked }).catch((err) => { e.target.checked = !e.target.checked; toast(err.message); }));
  const watched = () => { $("#keepWatched").closest(".check").hidden = $("#keepDays").value === "0"; };
  watched();
  $("#keepForm").addEventListener("change", () => { watched(); put("/api/yt/retention", { days: +$("#keepDays").value, watched_only: $("#keepWatched").checked }).then((r) => toast(ruleText(r).split(".")[0] + "."), (err) => toast(err.message)); });
}

async function drawServer(t, box) {
  box.innerHTML = `<div id="services">${PANEL_WAIT}</div><div id="vpn"></div><div id="security"></div><div id="aboutPanel"></div>`;
  drawServices(t);
  drawVpn(t);
  drawSecurity();
  const about = $("#aboutPanel"), again = () => setNeed("/api/yt/status").then((yt) => {
    if (t === ticket) about.innerHTML = `<section class="panel"><h3>About</h3><dl class="facts"><dt>yt-dlp</dt><dd>${esc(yt.yt_dlp || "?")}, updated daily</dd><dt>At once</dt><dd>${plural(yt.parallel || 2, "video download")}</dd><dt>Videos go to</dt><dd><code>${esc(yt.videos || "")}</code></dd></dl></section>`;
  }, (err) => setFailed(about, t, err, "About", again));
  again();
}

/* ---------- the page ---------- */

const SETS = [
  { key: "playing", id: "setPlay", label: "Playing", icon: "play", html: playingHtml, wire: playingWire, now: () => `${QUALITIES.find(([v]) => v === pref("quality"))?.[1] || pref("quality")}, captions ${pref("captions") ? captionChoices().find(([c]) => c === pref("captions"))[1] : "off"}` },
  { key: "account", id: "setAccount", label: "Your account", icon: "user", html: accountHtml, wire: accountWire, now: () => "Password, PIN, signed-in devices" },
  { key: "apps", id: "setApps", label: "Apps and keys", icon: "link", html: appsHtml, wire: appsWire, now: () => "YouTube, music apps, API keys" },
  { key: "device", id: "setDevice", label: "This device", icon: "dl", html: () => `<section class="panel" id="devicePanel"></section>`, wire: () => drawDevice(), now: () => (NATIVE ? "Parlor's app" : DESKTOP ? "The desktop app" : "Install Parlor, saved for offline") },
  { key: "people", id: "setPeople", label: "People", icon: "user", admin: drawPeople, now: () => setNeed("/api/users").then((u) => (u.length === 1 ? "Only you" : u.length < 4 ? u.map((x) => x.name).join(", ") : plural(u.length, "account"))), soon: "Accounts, and what each may use" },
  { key: "links", id: "setLinks", label: "Connections", icon: "link", admin: drawLinks, now: () => setNeed("/api/seerr/status").then((s) => (s.connected ? "Seerr is connected" : "Seerr isn't connected")), soon: "Jellyfin and Seerr" },
  { key: "media", id: "setMedia", label: "Music and videos", icon: "disc", admin: drawMedia, now: () => setNeed("/api/yt/status").then((y) => (y.retention?.days ? `Videos are deleted after ${plural(y.retention.days, "day")}` : "Downloads are kept")), soon: "Quality, and how long downloads stay" },
  { key: "tvs", id: "setTvs", label: "TVs", icon: "screen", admin: (t, box) => { box.innerHTML = `<div id="tvPanel">${PANEL_WAIT}</div>`; return drawTvPanel(); }, now: () => setNeed("/api/tv?everyone=true").then(({ tvs }) => (tvs.length ? `${plural(tvs.length, "TV")} paired` : "None paired")), soon: "Paired TVs, and the sets themselves" },
  { key: "server", id: "setServer", label: "Server", icon: "gear", admin: drawServer, now: () => setNeed("/api/stack").then((s) => { const off = s.on ? s.apps.filter((a) => !a.up) : []; return !s.on ? "Security, VPN, about" : off.length ? `Services: ${off.map((a) => a.label).slice(0, 2).join(", ")}${off.length > 2 ? ` and ${off.length - 2} more` : ""} not answering` : `Services: all ${s.apps.length} answer`; }), soon: "Services, VPN, security" },
];
const setWide = matchMedia("(min-width: 900px)");
setWide.addEventListener("change", () => { if (/^#\/settings(\/|$)/.test(location.hash) && !tvMe) { keepScroll = true; route(); } }); // a window made narrow gets the list, and back

async function showSettings(t, [key = "", id = ""]) {
  const sets = SETS.filter((s) => !s.admin || ME.admin), one = sets.find((s) => s.key === key);
  setGot = {};
  if (document.body.classList.contains("tv")) return showTvSettings(t);
  if (key === "people" && id && ME.admin) return showPerson(t, id);
  if (!setWide.matches && !one) return showSetList(t, sets);
  const group = (s) => `<section class="setgroup" id="${s.id}"><h2>${esc(s.label)}</h2><div class="settings-grid">${s.admin ? PANEL_WAIT : s.html()}</div></section>`;
  const fillIn = (s) => {
    const box = $(`#${s.id} .settings-grid`);
    if (!s.admin) return s.wire(t);
    const draw = () => Promise.resolve(s.admin(t, box)).catch((err) => setFailed(box, t, err, s.label, () => draw())); // it never waits for ever: it says what failed, and asks again
    return draw();
  };
  if (!setWide.matches) {
    paint(t, `<section class="home"><h1>${esc(one.label)}</h1></section><div class="wrap settings one">${group(one)}</div>`);
    return fillIn(one);
  }
  paint(t, `<section class="home"><h1>Settings</h1></section><div class="wrap settings"><nav class="chips secbar" id="setSecs" aria-label="Settings sections"></nav>${sets.map(group).join("")}</div>`);
  drawSetBar();
  const all = sets.map(fillIn);
  if (one && !keepScroll) Promise.race([Promise.allSettled(all), sleep(1500)]).then(() => { if (t === ticket) setLand(byId(one.id)); });
}
/** an address of one section, on the page with all of them: it is brought up under the bar, and kept there while the ones over it fill in, until a hand moves the page */
function setLand(group) {
  const put = () => { group.style.scrollMarginTop = `${parseFloat($("#setSecs").style.top) + $("#setSecs").offsetHeight + 12}px`; group.scrollIntoView({ block: "start" }); };
  const grown = new ResizeObserver(() => (group.isConnected ? put() : stop())), late = setTimeout(() => stop(), 3000), moves = ["wheel", "touchstart", "keydown", "pointerdown"];
  const stop = () => { grown.disconnect(); clearTimeout(late); moves.forEach((k) => removeEventListener(k, stop, true)); };
  moves.forEach((k) => addEventListener(k, stop, { capture: true, passive: true }));
  put();
  grown.observe(group.parentElement);
}

/** a phone's Settings: its sections, each with what it is set to */
function showSetList(t, sets) {
  const row = (s) => { const now = s.admin ? s.soon : s.now(); return `<li><a class="setrow" href="#/settings/${s.key}"><span class="ic">${ICON[s.icon]}</span><span><b>${esc(s.label)}</b><small id="now-${s.key}">${esc(now)}</small></span>${ICON.chev}</a></li>`; };
  const list = (some) => (some.length ? `<section class="panel flush"><ul class="setrows">${some.map(row).join("")}</ul></section>` : "");
  paint(t, `<section class="home"><h1>Settings</h1>${subnav()}</section><div class="wrap settings">${list(sets.filter((s) => !s.admin))}${list(sets.filter((s) => s.admin))}</div>`);
  sets.filter((s) => s.admin).forEach((s) => s.now().then((said) => { const el = byId(`now-${s.key}`); if (t === ticket && el) el.textContent = said; }, () => {})); // what isn't known says what the section is for
}

/** a TV's Settings: what a TV itself needs. A line is one stop; OK steps a list and turns a switch */
function showTvSettings(t) {
  const step = (key, list) => ({ now: () => list().find(([v]) => v === (pref(key) || ""))?.[1] || "Off", next: () => { const l = list(), i = l.findIndex(([v]) => v === (pref(key) || "")); setPref(key, l[(i + 1) % l.length][0]); } });
  const flip = (on, set) => ({ now: () => (on() ? "On" : "Off"), next: () => set(!on()), on });
  const lines = [["Quality", step("quality", () => QUALITIES)], ["Captions", step("captions", () => captionChoices().filter(([v], i) => i < 13 || v === pref("captions")))], ...PLAY_SWITCHES.filter(([, k]) => k !== "cutSponsors").map(([, k, label]) => [label, flip(() => pref(k), (v) => setPref(k, v))])];
  const skips = SB_CHOICES.map(([k, label]) => [label, flip(() => pref("skip").includes(k), (v) => setPref("skip", v ? [...pref("skip"), k] : pref("skip").filter((x) => x !== k)))]);
  const all = [...lines, ...skips];
  const row = ([label, x]) => `<button class="tvset${x.on ? (x.on() ? " on" : " off") : ""}" type="button"><span>${esc(label)}</span><b>${esc(x.now())}</b></button>`;
  paint(t, `<section class="home"><h1>Settings</h1>${subnav()}</section><div class="wrap tvsets"><section><h2>Playing</h2>${lines.map(row).join("")}<p class="dim">Everything else is on your phone: You, then Settings.</p></section>
    <section><h2>Skip automatically</h2>${skips.map(row).join("")}</section></div>`);
  $$(".tvset").forEach((b, i) => b.addEventListener("click", () => {
    const x = all[i][1];
    x.next();
    $("b", b).textContent = x.now();
    if (x.on) { b.classList.toggle("on", x.on()); b.classList.toggle("off", !x.on()); }
  }));
}

/** Settings' bar: a button for each section shown, which brings it up under the bar; the one in view is marked */
let secSpy = null;
function drawSetBar() {
  let held = 0;
  const bar = $("#setSecs"), how = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  if (!bar) return;
  const groups = [...document.querySelectorAll("main .setgroup")].filter((g) => g.offsetParent);
  bar.innerHTML = groups.map((g) => `<button type="button" data-set="${g.id}">${esc(g.querySelector("h2").textContent)}</button>`).join("");
  bar.style.top = `${$(".bar")?.offsetHeight || 0}px`;
  const under = () => parseFloat(bar.style.top) + bar.offsetHeight + 12;  // where a section's top rests once the bar is stuck
  const mark = (id) => bar.querySelectorAll("button").forEach((b) => (b.dataset.set === id ? b.setAttribute("aria-current", "true") : b.removeAttribute("aria-current")));
  const spy = () => {
    if (!document.contains(bar)) return removeEventListener("scroll", spy);
    if (Date.now() < held) return;  // a jump is on its way: its button stays marked
    const at = groups.filter((g) => g.getBoundingClientRect().top <= under() + 60).pop() || groups[0];
    mark(at?.id);
  };
  bar.onclick = (e) => {
    const b = e.target.closest("[data-set]");
    if (!b) return;
    const g = $("#" + b.dataset.set);
    mark(g.id);
    held = Date.now() + 800;
    bar.scrollTo({ left: b.offsetLeft - (bar.clientWidth - b.offsetWidth) / 2, behavior: how });  // the bar's own row, not the page
    g.style.scrollMarginTop = `${under()}px`;
    g.scrollIntoView({ block: "start", behavior: how });
  };
  removeEventListener("scroll", secSpy);  // the one the page's first draw added
  secSpy = spy;
  addEventListener("scroll", spy, { passive: true });
  spy();
}

/* ---------- your private items: a key of your own, sealed by your password ---------- */

async function drawPrivatePanel(code) {
  const box = $("#privatePanel");
  if (!box) return;
  if (ME?.sections && (ME.sections.watch === false || ME.sections.downloads === false)) return box.remove();
  const s = await api("/api/private/state").catch(() => null);
  if (!s) return box.remove();
  const pw = (id, label = "Your password") => `<label class="field"><span>${label}</span><input type="password" id="${id}" autocomplete="current-password" required></label>`;
  box.innerHTML = `<h3>Private items</h3>
    ${code ? `<div class="notice"><strong>Your recovery code, shown this once:</strong> <code class="secret">${esc(code)}</code> <button type="button" class="ghost small" id="copyCode">Copy</button>
        <p>Write it down somewhere safe. If an admin ever resets your password, only this code opens your private items again; without it they're gone, for you and for everyone.</p></div>` : ""}
    ${!s.on ? `<p>A video you make private is encrypted with a key only your password opens: not even an admin can watch it.</p>
        <form id="privOn">${pw("privPw")}<div class="actions"><button class="ghost">Turn on private items</button></div></form>`
      : s.open ? `<p>On. In <a href="#/yt/downloads">Downloaded</a>, press ⋯ on a video, then Make it private.</p>`
      : `<p>Locked for now: Parlor restarted, or your password was reset.</p>
        <form id="privOpen">${pw("privOpenPw")}<div class="actions"><button class="ghost">Open</button></div></form>
        <details><summary>Your password was reset by an admin?</summary>
          <form id="privRecover"><label class="field"><span>Recovery code</span><input id="privCode" autocomplete="off" required></label>${pw("privRecPw")}
            <div class="actions"><button class="ghost">Use the recovery code</button></div></form></details>`}`;
  $("#copyCode")?.addEventListener("click", () => navigator.clipboard.writeText(code).then(() => toast("Copied"), () => toast("Select it and copy")));
  const send = (id, path, body, done) => $(id)?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try { const r = await post(path, body()); done(r); } catch (err) { toast(err.message); }
  });
  send("#privOn", "/api/private/enable", () => ({ password: $("#privPw").value }), (r) => drawPrivatePanel(r.recovery_code));
  send("#privOpen", "/api/private/unlock", () => ({ password: $("#privOpenPw").value }), () => { toast("Opened"); drawPrivatePanel(); });
  send("#privRecover", "/api/private/recover", () => ({ code: $("#privCode").value, password: $("#privRecPw").value }), () => { toast("Opened, and sealed by your password again"); drawPrivatePanel(); });
}

async function drawSecurity() {
  const box = $("#security");
  if (!box) return;
  const s = await api("/api/vault/state").catch((err) => (setFailed(box, ticket, err, "Security", drawSecurity), null));
  if (!s) return;
  box.innerHTML = `<section class="panel"><div class="head"><h3>Security</h3>${pill(s.encrypted ? "available" : "failed", s.encrypted ? "Encrypted" : "Plain")}</div>
      <p>${s.encrypted ? "Accounts, keys, history and settings are encrypted at rest." : "Encryption is off (ENCRYPT=0): everything is stored plain."}</p>
    ${s.encrypted ? `<p>${s.key_apart ? "The key is kept apart from the data, in a folder of its own (<code>./parlor/key</code> in the compose)." : "The key is inside the data folder, so a copy of that folder can be read. Set <code>KEY_DIR</code> to a folder of its own."}
      <strong>Lose the key and the data is lost:</strong> keep a copy somewhere safe.</p>
    <form id="keyForm" class="addline"><input class="input" id="keyPw" type="password" autocomplete="current-password" placeholder="Your password" aria-label="Your password" required>
      <button class="ghost">Download the key</button></form>
    <h4>Lock at boot</h4>
    <p>${s.lock_at_boot ? "On: after every start Parlor waits for the passphrase before it opens anything, downloads included." : "With a passphrase, the key on disk is sealed by it: after a restart Parlor stays locked, downloads included, until someone enters it here."}</p>
    <form id="lockForm">
      <label class="field"><span>Your password</span><input id="lockPw" type="password" autocomplete="current-password" required></label>
      ${s.lock_at_boot ? "" : `<label class="field"><span>Passphrase (12 characters or more)</span><input id="lockPass" type="password" autocomplete="new-password" minlength="12" required></label>`}
      <div class="actions"><button class="ghost">${s.lock_at_boot ? "Turn lock at boot off" : "Lock at boot"}</button></div></form>` : ""}
  </section>`;
  $("#keyForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const r = await post("/api/vault/key", { password: $("#keyPw").value });
      $("#keyPw").value = "";
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([r.key + "\n"], { type: "text/plain" }));
      a.download = r.file;
      a.click();
      URL.revokeObjectURL(a.href);
      toast("Saved as db.key. To restore, put it in ./parlor/key.");
    } catch (err) { toast(err.message); }
  });
  $("#lockForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await put("/api/vault/passphrase", { password: $("#lockPw").value, passphrase: s.lock_at_boot ? "" : $("#lockPass").value });
      toast(s.lock_at_boot ? "Lock at boot is off" : "Locked at boot: keep the passphrase safe, it can't be recovered");
      drawSecurity();
    } catch (err) { toast(err.message); }
  });
}

page("settings", showSettings, "settings");
