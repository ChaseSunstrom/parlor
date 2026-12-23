/* Watch: YouTube without the ads. Feeds, search, channels, playlists, and what you saved, watched and downloaded.
   The player is ytplay.js; live and Twitch are live.js. */

const ytThumb = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
const videoOf = (v) => ({ id: v.id, title: v.title || "", channel: v.channel || "", channel_id: v.channel_id || "", duration: v.duration ?? null, views: v.views ?? null }); // what the server keeps of one
const cardData = (v) => esc(JSON.stringify(videoOf(v)));
const chanHref = (v) => (v.channel_id ? `#/channel/${esc(v.channel_id)}` : `#/yt/search/${encodeURIComponent(v.channel || "")}`);
let playQueue = null; // {title, items}: what "Up next" plays after this video

/** "today", "tomorrow" or "in 5 days" until a timestamp */
const until = (ts) => { const d = Math.ceil((ts * 1000 - Date.now()) / 864e5); return d <= 0 ? "today" : d === 1 ? "tomorrow" : `in ${d} days`; };
/** 18185 -> "5h 3m" */
const spell = (sec) => { const m = Math.max(1, Math.round(sec / 60)); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`; };
/** the words a picture may carry: a status top left, how long it is bottom right (until card() takes them itself: SHARED.md) */
const onArt = (html, { len = "", tag = "", live = false }) => html.replace('<span class="jart">', (at) =>
  at + (tag ? `<span class="tag${live ? " live" : ""}">${esc(tag)}</span>` : "") + (len ? `<span class="len">${esc(len)}</span>` : ""));

/** a video's card. forget: it is in your history; remove: a file on this server you may delete */
function vcard(v, { forget = false, remove = false } = {}) {
  const live = v.live === "is_live", soon = v.live === "is_upcoming";
  const file = v.size ? [v.keep ? "Kept" : v.expires ? `Deletes ${until(v.expires)}` : v.channel, bytes(v.size)] : null;
  const facts = file || [v.channel, live || soon ? "" : since(v.published || v.watched || v.added)];
  return onArt(card({
    href: `#/watch/${esc(v.id)}`, shape: "wide", cls: "video", art: v.thumb || ytThumb(v.id), title: v.title || "Untitled", sub: facts.filter(Boolean).join(" · "),
    pct: v.position && v.duration ? Math.min(1, v.position / v.duration) : 0,
    more: ["video", { ...videoOf(v), later: !!v.later, saved: !!v.downloaded, live: live || soon, forget, remove, keep: !!v.keep, position: v.position || 0 }],
  }), { live, tag: live ? "LIVE" : soon ? "Upcoming" : v.downloaded && !file ? "Downloaded" : "", len: live || soon ? "" : clock(v.duration || null) });
}
/** a channel in a row of results: its face, its name, Subscribe (home.js puts these side by side) */
const ccard = (c) => `<div class="ccard"><a href="#/channel/${esc(c.id)}">${img(c.avatar)}<span class="t">${esc(c.name)}</span>
  <span class="s">${esc(c.followers != null ? `${compact.format(c.followers)} subscribers` : c.handle || "")}</span></a>
  ${subButton(c.id, c.name, c.avatar, c.subscribed)}</div>`;
/** a face, or the first letter on a colour of its own */
const faceOf = (name, src) => (src ? img(src, "face") : `<span class="face" style="--h:${hueOf(name)}" aria-hidden="true">${esc([...String(name)][0]?.toUpperCase() || "?")}</span>`);
/** a channel as a line of a list */
const crow = (c, note) => `<li class="crow"><a href="#/channel/${esc(c.id)}">${faceOf(c.name, c.avatar)}<span><b>${esc(c.name)}</b><small>${esc(note)}</small></span></a>
  ${subButton(c.id, c.name, c.avatar, c.subscribed)}</li>`;
const lcard = (p) => onArt(card({ href: `#/ytlist/${esc(p.id)}`, shape: "wide", cls: "list", art: p.thumb, title: p.title || "Playlist", sub: p.channel || "" }), { len: p.count ? plural(p.count, "video") : "Playlist" });
const hideShorts = (items) => (pref("hideShorts") ? items.filter((v) => !v.short) : items);
const vgrid = (items, opts) => (items.length ? `<div class="vgrid">${items.map((v) => vcard(v, opts)).join("")}</div>` : "");
document.addEventListener("error", (e) => { // a picture that isn't there: the video's name stands in its place, as on any other card
  const box = e.target.closest?.(".card.video .jart");
  if (box && !box.querySelector(".noart")) box.insertAdjacentHTML("afterbegin", noArt(box.nextElementSibling?.textContent || ""));
}, true);

/** a question before something that can't be taken back: Cancel, and a button that says what goes. field: { label, type, min } asks for a word with it, handed to run */
function sure(title, text, yes, run, { danger = true, field = null } = {}) {
  const d = sheet({ label: title, id: "sureSheet", html: `<form class="sure"><h2>${esc(title)}</h2>${text ? `<p class="dim">${esc(text)}</p>` : ""}
    ${field ? `<label class="field"><span>${esc(field.label)}</span><input name="word" type="${field.type || "text"}" minlength="${field.min || 1}" autocomplete="${field.type === "password" ? "new-password" : "off"}" required></label>` : ""}
    <div class="actions"><button type="button" class="ghost" data-no>Cancel</button><button class="primary small${danger ? " danger" : ""}" data-yes>${esc(yes)}</button></div></form>` });
  $("[data-no]", d).addEventListener("click", () => d.close());
  $("form", d).addEventListener("submit", (e) => { e.preventDefault(); const word = e.target.word?.value; d.close(); run(word); });
  return d;
}

/* ---------- what a video's ⋯ offers ---------- */

const mayDownload = () => !document.body.classList.contains("no-downloads");
CARD_MORE.video = (x, box) => {
  const b = box.querySelector("[data-card-more]"), keep = (more) => { Object.assign(x, more); b.dataset.cardMore = JSON.stringify(["video", x]); }; // the card knows what was changed
  return [
    [x.later ? ICON.ok : ICON.clock, x.later ? "Remove from Watch later" : "Watch later", () => setLater(x, !x.later, box, keep)],
    !x.live && !x.remove && mayDownload() && [ICON.dl, x.saved ? "Download again" : "Download", () => askDownload(b, x)],
    x.remove && [x.keep ? ICON.pinned : ICON.pin, x.keep ? "Stop keeping it" : "Keep it for good", () => post(`/api/yt/library/${x.id}/keep`, { keep: !x.keep })
      .then((r) => { toast(r.keep ? "Kept: it won't be deleted by itself" : "No longer kept"); keepScroll = true; route(); }, (err) => toast(err.message))],
    x.remove && offWorks && [ICON.offline, "Save on this device", () => offSave([{ yt: x.id, src: `/api/yt/file/${x.id}`, title: x.title, by: x.channel, image: `/api/yt/file/${x.id}/thumb`, runtime: x.duration }], "video")],
    x.remove && !onTv() && [ICON.lock, "Make it private", () => makePrivate(x)],
    x.channel && [ICON.user, `Go to ${x.channel}`, chanHref(x)],
    x.forget && [ICON.x, "Remove from history", () => dropCard(box, () => del(`/api/me/history/${x.id}`), () => post("/api/me/history", { video: videoOf(x), position: x.position }), "Removed from history")],
    x.remove && [ICON.trash, "Delete the file", () => sure("Delete this video?", `“${x.title}” goes from this server, for everyone.`, "Delete it",
      () => dropCard(box, () => del(`/api/yt/library/${x.id}`), null, "Deleted")), true],
  ].filter(Boolean);
};
/** take a card off its page once the server has: the count goes with it, and Undo puts both back */
async function dropCard(box, away, back, said) {
  const holder = box.parentElement, next = box.nextElementSibling, t = ticket;
  const count = (n) => { const el = holder.matches(".vgrid") && $("#listCount"); if (el) el.textContent = el.textContent.replace(/^\d+ videos?/, plural(n, "video")); };
  const focused = box.contains(document.activeElement) || document.activeElement === document.body;
  try { await away(); } catch (err) { return toast(err.message); }
  forgetLast("tvhome");
  box.remove();
  count(holder.children.length);
  toast(said, back && ["Undo", () => back().then(() => {
    if (t !== ticket || !holder.isConnected) return route();
    holder.insertBefore(box, next?.isConnected ? next : null);
    count(holder.children.length);
  }, (err) => toast(err.message))]);
  if (!holder.children.length && t === ticket) { keepScroll = true; route(); } else if (focused && onTv()) (next || holder.lastElementChild)?.querySelector(".card-a")?.focus();
}
async function setLater(x, on, box, keep = () => {}) {
  const add = () => post("/api/me/later", videoOf(x)), drop = () => del(`/api/me/later/${x.id}`);
  if (!on && box?.closest("[data-queue='Watch later']")) return dropCard(box, drop, add, "Removed from Watch later");
  try {
    await (on ? add() : drop());
    keep({ later: on });
    toast(on ? "Saved to Watch later" : "Removed from Watch later", on ? false : ["Undo", () => setLater(x, true, box, keep)]);
  } catch (err) { toast(err.message); }
}
const makePrivate = (x) => sure("Make this video private?", `“${x.title}” is encrypted with your key and leaves the shared video folder. Only you, and people you share it with, can open it.`, "Make it private", () =>
  post(`/api/yt/library/${x.id}/private`).then(() => { toast("Private now: it's at the top"); keepScroll = true; route(); },
    (err) => { toast(err.message); if (/Settings|password/.test(err.message)) go("#/settings/account"); }), { danger: false });

const QUALITY_CHOICES = [["best", "Best", "up to 4K"], ["1080", "1080p", "Full HD"], ["720", "720p", "HD"], ["480", "480p", "small file"]];
/** which file: by a button of a page (a menu there), or from a card's sheet (the next sheet) */
function askDownload(button, v) {
  const items = [...QUALITY_CHOICES.map(([q, label, note]) => [label, q === pref("quality") ? "your usual" : note, () => queueVideo(v, q, "video")]),
    ["Only the sound, to your music", "with its cover", () => queueVideo(v, "best", "music")]];
  if (button.matches("[data-vdl]")) popover(button, "Download to this server", items);
  else sheet({ title: "Download to this server", items: items.map(([label, note, fn]) => ["", label, fn, false, note]) });
}
async function queueVideo(v, quality, kind) {
  try {
    await post("/api/yt/downloads", { id: v.id, quality, kind, title: v.title || "", channel: v.channel || "", sponsorblock: kind === "video" && pref("cutSponsors") });
    toast(kind === "music" ? `Saving “${v.title || "the audio"}” to your music` : `Downloading “${v.title || "the video"}”`, true);
    poll();
  } catch (e) { toast(`Couldn't add it: ${e.message}`); }
}
/** a video page's own Watch later button (ytplay.js) */
async function toggleLater(v, button) {
  const on = button.classList.contains("on");
  try {
    on ? await del(`/api/me/later/${v.id}`) : await post("/api/me/later", v);
    button.classList.toggle("on", !on);
    button.innerHTML = `${on ? ICON.clock : ICON.ok}<span>${on ? "Watch later" : "Saved for later"}</span>`;
    toast(on ? "Removed from Watch later" : "Saved to Watch later");
  } catch (e) { toast(e.message); }
}
async function toggleSub(button) {
  const { id, name, avatar } = button.dataset;
  const on = button.classList.contains("on");
  try {
    on ? await del(`/api/me/subs/${id}`) : await post("/api/me/subs", { channel_id: id, name, avatar: avatar || null });
    button.classList.toggle("on", !on);
    if (!button.matches(".sub-btn")) button.className = on ? "primary" : "ghost on"; // a channel's own page: the button the page is for
    button.textContent = on ? "Subscribe" : "Subscribed";
    toast(on ? `Unsubscribed from ${name}` : `Subscribed to ${name}`);
  } catch (e) { toast(e.message); }
}
const subData = (id, name, avatar) => `data-sub data-id="${esc(id)}" data-name="${esc(name)}" data-avatar="${esc(avatar || "")}"`;
const subButton = (id, name, avatar, on) => (id ? `<button class="sub-btn${on ? " on" : ""}" ${subData(id, name, avatar)}>${on ? "Subscribed" : "Subscribe"}</button>` : "");

document.addEventListener("click", (e) => {
  const own = e.target.closest("[data-video]"), v = own && JSON.parse(own.dataset.video); // a video's own page
  const dl = e.target.closest("[data-vdl]");
  if (dl && v) { e.preventDefault(); askDownload(dl, v); }
  const later = e.target.closest("[data-later]");
  if (later && v) { e.preventDefault(); toggleLater(v, later); }
  const sub = e.target.closest("[data-sub]");
  if (sub) toggleSub(sub);
  const list = e.target.closest(".card.video .card-a")?.closest("[data-queue]");
  if (list) queueUp(list.dataset.queue, list);
  const tab = e.target.closest("a[data-tab]"); // another part of the same page is no page in the history
  if (tab && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    if (tab.hasAttribute("aria-current")) return;
    history.replaceState(history.state, "", tab.getAttribute("href"));
    keepScroll = tabbed = true;
    route();
  }
});
/** the cards on the page are what plays next, one after another */
function queueUp(title, box) { playQueue = { title, items: $$(".card.video [data-card-more]", box).map((b) => JSON.parse(b.dataset.cardMore)[1]) }; }
let tabbed = false; // a tab was just chosen: the page's head stays, and on a TV the focus

/* ---------- the Watch section's pages ---------- */

/** a page's head: its name (a phone has it in the bar), and for a list how many there are and what can be done with all of them */
function watchHead(active, title, count = "", acts = "") {
  const feeds = ["home", "subs", "rec"].includes(active) || active.startsWith("account");
  const chip = (href, label, on) => `<a href="${href}"${on ? ' aria-current="page"' : ""}>${label}</a>`;
  return `<section class="home">${aurora}<h1>${esc(title)}</h1>${subnav()}${count || acts ? `<div class="picks"><span class="n" id="listCount">${esc(count)}</span>${acts}</div>` : ""}
    ${ME?.youtube_cookies && feeds ? `<div class="chips page-actions">${chip("#/yt/account/subscriptions", "YouTube's own feed", active === "account-subscriptions")}${chip("#/yt/account/later", "YouTube's watch later", active === "account-later")}</div>` : ""}
  </section>`;
}

async function showYt(t, [tab = "home", ...rest]) {
  if (tab === "search") return showYtSearch(t, rest.join("/"));
  const pages = { home: ytHome, subs: ytSubs, rec: ytRec, continue: ytContinue, later: ytLater, history: ytHistory, downloads: ytDownloads, channels: ytChannels, account: ytAccount };
  return (pages[tab] || ytHome)(t, rest);
}

/* For you: something to watch without pasting a link. Rows fill in as they arrive; a topic's loads as it scrolls into view. */
const vstrip = (items, opts) => (items.length ? `<div class="vstrip">${items.map((v) => vcard(v, opts)).join("")}</div>` : "");
/** one row, its own request: a row that failed says so, with the way to ask again */
function vrow(t, id, title, path, make) {
  const box = byId(id), show = (html) => { if (t === ticket && box?.isConnected) box.innerHTML = html; };
  return api(path).then((r) => show(make(r)), (err) => {
    show(`<div class="shelf-head"><h2>${esc(title)}</h2></div><div class="missed"><span>This row didn't load.</span><button class="ghost small again" type="button">Try again</button></div>`);
    if (t === ticket) $(".again", box)?.addEventListener("click", () => { show(shelf(title, skeletons(4, "v", "vstrip"))); vrow(t, id, title, path, make).catch(() => {}); });
    throw err;
  });
}
async function ytHome(t) {
  paint(t, watchHead("home", "For you") + `<div class="wrap foryou">
    <div id="wContinue">${shelf("Continue watching", skeletons(4, "v", "vstrip"))}</div><div id="wBecause0"></div><div id="wSubs"></div><div id="wBecause1"></div><div id="wRec"></div>
    <div id="wTopics"></div></div>`);
  const some = (r) => hideShorts(r.items).slice(0, 16);
  const rows = [
    vrow(t, "wContinue", "Continue watching", "/api/me/history?unfinished=true&limit=16", (r) => shelf("Continue watching", vstrip(r.items, { forget: true }), "#/yt/continue")),
    vrow(t, "wSubs", "New from your subscriptions", "/api/yt/feed?limit=24", (r) => shelf("New from your subscriptions", vstrip(some(r)), "#/yt/subs")),
    vrow(t, "wRec", "Recommended", "/api/yt/recommended", (r) => shelf("Recommended", vstrip(some(r)), "#/yt/rec")),
    api("/api/me/history?limit=60").then((h) => {
      const seeds = [], channels = new Set(); // your latest videos, one per channel
      for (const v of h.items) if (seeds.length < 2 && !channels.has(v.channel_id || v.id)) { channels.add(v.channel_id || v.id); seeds.push(v); }
      seeds.forEach((v, n) => {
        const name = v.title || "a video", title = `Because you watched “${name.length > 50 ? name.slice(0, 48).trim() + "…" : name}”`;
        vrow(t, `wBecause${n}`, title, `/api/yt/related/${v.id}`, (r) => shelf(title, vstrip(some(r)))).catch(() => {});
      });
    }),
    api("/api/me/topics").then(({ topics, suggested }) => { if (t === ticket) drawTopics(t, topics, suggested); }),
  ];
  Promise.allSettled(rows).then((got) => {
    if (t !== ticket) return;
    if (got.every((r) => r.status === "rejected")) stage.querySelector(".foryou").innerHTML = errorBox(got[0].reason); // all of it: one page that says so, not five rows
    else if (!$(".foryou :is(.card, .again, .topic)")) byId("wContinue").innerHTML = stateBox({ icon: ICON.tv, title: "Nothing here yet", text: "Watch a video or follow a channel, and this page fills up." });
    if (onTv() && $(".foryou .nothing .primary")) $(".foryou .nothing .primary").focus(); else tvLand();
  });
}

const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
let topicsNow = { topics: [], suggested: [] };
function drawTopics(t, topics, suggested) {
  const box = $("#wTopics");
  if (!box) return;
  topicsNow = { topics, suggested };
  const head = (q) => `<div class="shelf-head"><h2>${esc(capital(q))}</h2><a class="more" href="#/yt/search/${encodeURIComponent(q)}">See all</a></div>`;
  box.innerHTML = topics.map((q, i) => `<div class="topic" id="wTopic${i}" data-topic="${esc(q)}">${head(q)}${skeletons(4, "v", "vstrip")}</div>`).join("")
    + (onTv() ? "" : `<div class="actions topics-edit"><button class="ghost" data-topics-edit>${topics.length ? "Choose your topics" : `${ICON.plus}Add a topic`}</button></div>`);
  $("[data-topics-edit]", box)?.addEventListener("click", topicEditor);
  const seen = new IntersectionObserver((hits) => hits.forEach((hit) => {
    if (!hit.isIntersecting) return;
    seen.unobserve(hit.target);
    const el = hit.target, q = el.dataset.topic;
    vrow(t, el.id, capital(q), `/api/yt/topic?q=${encodeURIComponent(q)}`, (r) => head(q) + (vstrip(hideShorts(r.items).slice(0, 18)) || `<p class="missed">Nothing new this week.</p>`)).catch(() => {});
  }), { rootMargin: "600px 0px" });
  $$(".topic", box).forEach((el) => seen.observe(el));
}

/** your topics, in a sheet: each is a row of this week's most-watched videos about it */
function topicEditor() {
  let mine = [...topicsNow.topics];
  const has = (x) => mine.some((y) => y.toLowerCase() === x.toLowerCase());
  const d = sheet({ label: "Your topics", id: "topicSheet", html: `<form class="topic-editor"><h2>Your topics</h2><p class="dim">Each one is a row of this week's most-watched videos about it.</p>
    <div class="chips wrapped" data-mine></div><div class="addline" data-add><input class="input" name="topic" maxlength="60" placeholder="Woodworking, chess…" aria-label="A new topic" autocomplete="off" enterkeyhint="done"><button type="button" class="ghost" data-plus>Add</button></div>
    <div class="chips wrapped ideas" data-ideas></div><div class="actions"><button type="button" class="ghost" data-no>Cancel</button><button class="primary small">Save</button></div></form>` });
  const form = $("form", d);
  const draw = () => {
    $("[data-mine]", d).innerHTML = mine.map((x) => `<button type="button" data-less="${esc(x)}" aria-label="Remove ${esc(x)}">${esc(x)}${ICON.x}</button>`).join("") || `<span class="dim">None yet</span>`;
    $("[data-ideas]", d).innerHTML = (mine.length < 20 ? topicsNow.suggested.filter((s) => !has(s)) : []).map((x) => `<button type="button" data-idea="${esc(x)}">${ICON.plus}${esc(x)}</button>`).join("");
    $("[data-add]", d).hidden = mine.length >= 20; // the most there can be
  };
  const add = (x) => { if (x && !has(x) && mine.length < 20) mine.push(x); form.topic.value = ""; draw(); };
  d.addEventListener("click", (e) => {
    const less = e.target.closest("[data-less]"), idea = e.target.closest("[data-idea]");
    if (less) { mine = mine.filter((x) => x !== less.dataset.less); draw(); }
    if (idea) add(idea.dataset.idea);
    if (e.target.closest("[data-plus]")) add(form.topic.value.trim());
    if (e.target.closest("[data-no]")) d.close();
  });
  form.topic.addEventListener("keydown", (e) => { if (e.key === "Enter" && form.topic.value.trim()) { e.preventDefault(); add(form.topic.value.trim()); } });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    add(form.topic.value.trim()); // typed but not added: keep it too
    put("/api/me/topics", { topics: mine }).then((r) => { d.close(); drawTopics(ticket, r.topics, topicsNow.suggested); toast("Topics saved"); }, (err) => toast(err.message));
  });
  draw();
}

/** new cards in place of the old, where the page is; on a TV the card with the focus keeps it */
function swapGrid(box, html) {
  const at = box.contains(document.activeElement) && document.activeElement.getAttribute("href");
  box.innerHTML = html;
  if (at) box.querySelector(`[href="${CSS.escape(at)}"]`)?.focus({ preventScroll: true });
}
let feedAgain = 20000; // how long until channels that were still being read are asked for once more
async function ytSubs(t) {
  paint(t, watchHead("subs", "Subscriptions") + `<div class="wrap">${skeletons(12)}</div>`);
  const r = await api("/api/yt/feed");
  const none = r.channels ? stateBox({ icon: ICON.tv, title: "Nothing new", text: "Your channels haven't posted lately." })
    : stateBox({ icon: ICON.tv, title: "You don't follow any channels yet", text: onTv() ? "Follow some on your phone, and their new videos come here." : "Find one and press Subscribe, or bring over the ones you have.", action: onTv() ? "" : `<a class="primary small" href="#/yt/channels">Bring over subscriptions</a>` });
  paint(t, watchHead("subs", "Subscriptions") + `<div class="wrap" id="feed">${vgrid(hideShorts(r.items)) || none}</div>`);
  if (t !== ticket) return;
  if (r.failed?.length) toast(`Couldn't read ${r.failed.slice(0, 2).join(" and ")}${r.failed.length > 2 ? ` and ${r.failed.length - 2} more` : ""} just now`);
  if (r.late?.length) setTimeout(async () => { // channels still being read when it answered: once more, a little later
    const now = t === ticket && await api("/api/yt/feed").catch(() => null), box = byId("feed");
    if (!now || !now.items.length || t !== ticket || !box) return;
    const items = hideShorts(now.items), had = new Set($$(".card-a", box).map((a) => a.getAttribute("href"))), fresh = items.filter((v) => !had.has(`#/watch/${v.id}`)).length;
    if (!fresh) return;
    if (scrollY < 200 || onTv()) swapGrid(box, vgrid(items)); else toast(`${plural(fresh, "new video")} came in`, ["Show", () => { swapGrid(box, vgrid(items)); scrollTo({ top: 0, behavior: "smooth" }); }]);
  }, feedAgain);
}

async function ytRec(t) {
  paint(t, watchHead("rec", "Recommended") + `<div class="wrap">${skeletons(12)}</div>`);
  const r = await api("/api/yt/recommended");
  paint(t, watchHead("rec", "Recommended") + `<div class="wrap">${vgrid(hideShorts(r.items)) ||
    stateBox({ icon: ICON.tv, title: "Nothing to recommend yet", text: "Watch a few videos or follow some channels, and this fills up." })}</div>`);
}

async function ytContinue(t) {
  if (!keepScroll) paint(t, watchHead("continue", "Continue watching") + `<div class="wrap">${skeletons(6)}</div>`);
  const r = await api("/api/me/history?unfinished=true&limit=60");
  paint(t, watchHead("continue", "Continue watching", r.items.length ? plural(r.items.length, "video") : "") + `<div class="wrap">${vgrid(r.items, { forget: true }) || stateBox({ icon: ICON.play, title: "Nothing half-watched", text: "A video you stop partway through waits here." })}</div>`);
}

async function ytLater(t) {
  if (!keepScroll) paint(t, watchHead("later", "Watch later") + `<div class="wrap">${skeletons(6)}</div>`);
  const r = await api("/api/me/later"), first = r.items[0];
  paint(t, watchHead("later", "Watch later", first ? plural(r.items.length, "video") : "", r.items.length > 1 ? `<a class="ghost small" href="#/watch/${esc(first.id)}" data-play-all>${ICON.play}Play all</a>` : "") +
    `<div class="wrap" data-queue="Watch later">${vgrid(r.items) || stateBox({ icon: ICON.clock, title: "Nothing saved for later", text: onTv() ? "Hold OK on a video, then Watch later." : "Press ⋯ on a video, then Watch later." })}</div>`);
  if (t === ticket) $("[data-play-all]")?.addEventListener("click", () => queueUp("Watch later", $("[data-queue]")));
}

async function ytHistory(t) {
  if (!keepScroll) paint(t, watchHead("history", "History") + `<div class="wrap">${skeletons(6)}</div>`);
  const r = await api("/api/me/history?limit=300");
  paint(t, watchHead("history", "History", r.items.length ? plural(r.items.length, "video") : "", r.items.length ? `<button class="ghost small" data-clear-history>Clear history</button>` : "") +
    `<div class="wrap">${vgrid(r.items, { forget: true }) || stateBox({ icon: ICON.clock, title: "No history", text: "Videos you watch show up here. Only you see them." })}</div>`);
  if (t === ticket) $("[data-clear-history]")?.addEventListener("click", () => sure("Clear your whole history?", "Where you were in each video goes too.", "Clear it all", () =>
    del("/api/me/history").then(() => { forgetLast("tvhome"); route(); }, (err) => toast(err.message))));
}

const ruleText = (rule) => (!rule.days ? "Downloads are kept until someone deletes them."
  : rule.watched_only ? `Each video is deleted ${plural(rule.days, "day")} after someone finishes watching it. The ones you keep stay.`
  : `Each video is deleted ${plural(rule.days, "day")} after it's downloaded. The ones you keep stay.`);
async function ytDownloads(t) {
  if (!keepScroll) paint(t, watchHead("downloads", "Downloaded") + `<div class="wrap">${skeletons(6)}</div>`);
  const r = await api("/api/yt/library");
  paint(t, watchHead("downloads", "Downloaded", r.items.length ? [plural(r.items.length, "video"), bytes(r.used), r.disk && `${bytes(r.disk.free)} free`].filter(Boolean).join(" · ") : "") +
    `<div class="wrap" id="privateShelf"></div>
    <div class="wrap" data-queue="Downloaded">${r.items.length ? `<div class="vgrid">${r.items.map((v) => vcard(v, { remove: v.mine || ME?.admin })).join("")}</div>`
      : stateBox({ icon: ICON.dl, title: "No downloads yet", text: onTv() ? "Hold OK on a video, then Download." : "Press ⋯ on a video, then Download. It comes with its chapters and subtitles." })}</div>`);
  drawPrivate(t);
}

/* ---------- private items: encrypted with your key, for you and whoever you share them with ---------- */

const privateCard = (x) => onArt(card({ href: `#/private/${esc(x.id)}`, shape: "wide", cls: "private", title: x.title || "Untitled",
  sub: [x.mine ? (x.shared_with.length ? `Shared with ${x.shared_with.join(", ")}` : "Only you") : "Shared with you", bytes(x.size)].join(" · ") }), { tag: "Private", len: clock(x.duration || null) });

async function drawPrivate(t) {
  const box = $("#privateShelf");
  let r;
  try { r = await api("/api/private"); } catch (err) {
    if (t === ticket && box && /password/.test(err.message) && !onTv()) box.innerHTML = privateUnlock("Your private videos are locked.");
    return;
  }
  if (t !== ticket || !box || !r.items.length) return;
  box.innerHTML = `<div class="vgrid">${r.items.map(privateCard).join("")}</div>`;
}

const privateUnlock = (why) => `<form class="private-unlock" data-private-unlock><p>${ICON.lock}${esc(why)}</p>
  <div class="addline"><input class="input" type="password" autocomplete="current-password" placeholder="Your password" aria-label="Your password" required><button class="primary small">Open</button></div></form>`;

document.addEventListener("submit", async (e) => {
  const form = e.target.closest("[data-private-unlock]");
  if (!form) return;
  e.preventDefault();
  try {
    await post("/api/private/unlock", { password: form.querySelector("input").value });
    keepScroll = true; route();
  } catch (err) { toast(err.message); if (/recovery/.test(err.message)) go("#/settings/account"); }
});

async function showPrivate(t, [id]) {
  let r;
  try { r = await api("/api/private"); } catch (err) {
    if (!/password/.test(err.message)) throw err;
    return paint(t, `<section class="home"><h1>Private</h1></section><div class="wrap">${privateUnlock(err.message)}</div>`);
  }
  const x = r.items.find((i) => i.id === id);
  if (!x) return paint(t, `<section class="home"><h1>Private</h1></section>${stateBox({ icon: ICON.lock, title: "It isn't here", text: "It's gone, or no longer shared with you.", action: `<a class="primary small" href="#/yt/downloads">Downloaded</a>` })}`);
  paint(t, `<div class="wrap private-page">
      <video controls playsinline preload="metadata" src="/api/private/${esc(x.id)}/file"></video>
      <h1>${esc(x.title)}</h1><p class="dim">${esc([x.channel, bytes(x.size), "encrypted"].filter(Boolean).join(" · "))}</p>
      ${x.mine ? `<section class="panel"><h3>Who can open it</h3>
        <ul class="shares">${x.shared_with.map((n) => `<li>${esc(n)}<button class="icon-btn" data-unshare="${esc(n)}" aria-label="Take ${esc(n)} off it">${ICON.x}</button></li>`).join("") || `<li class="none">Only you</li>`}</ul>
        <form class="addline" id="shareForm"><input class="input" id="shareName" placeholder="Their name in Parlor" aria-label="Their name in Parlor" autocomplete="off" required><button class="primary small">Share</button></form>
        <p>They need private items turned on, in their Settings.</p>
        <div class="actions"><button class="ghost" id="unprivate">Back to the shared library</button></div></section>` : ""}
    </div>`);
  if (t !== ticket) return;
  $("#shareForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    post(`/api/private/${x.id}/share`, { name: $("#shareName").value }).then(() => { toast("Shared"); route(); }, (err) => toast(err.message));
  });
  $$("[data-unshare]").forEach((b) => b.addEventListener("click", () => {
    b.disabled = true;
    toast("Encrypting it again with a new key…");
    del(`/api/private/${x.id}/share/${encodeURIComponent(b.dataset.unshare)}`).then(() => { toast("Taken off"); route(); }, (err) => { b.disabled = false; toast(err.message); });
  }));
  $("#unprivate")?.addEventListener("click", () => sure("Put it back in the shared library?", "It is decrypted, and everyone here can open it.", "Put it back", () =>
    post(`/api/private/${x.id}/unprivate`).then(() => { toast("Back in the library"); go("#/yt/downloads"); }, (err) => toast(err.message)), { danger: false }));
}
page("private", showPrivate, "watch");

/* ---------- the channels you follow ---------- */

const lineSkel = (n) => `<ul class="crows" aria-hidden="true">${`<li class="crow"><div class="skel face"></div><div><div class="skel line"></div><div class="skel line short"></div></div></li>`.repeat(n)}</ul>`;
async function ytChannels(t) {
  paint(t, watchHead("channels", "Channels") + `<div class="wrap">${lineSkel(6)}</div>`);
  const subs = await api("/api/me/subs");
  paint(t, watchHead("channels", "Channels", subs.length ? plural(subs.length, "channel") : "", subs.length && !onTv() ? `<button class="ghost-round" id="subsMore" aria-label="Import or export" aria-haspopup="dialog">${ICON.more}</button>` : "") + `<div class="wrap">
    ${subs.length ? `<ul class="crows">${subs.map((s) => crow({ id: s.channel_id, name: s.name || s.channel_id, avatar: s.avatar, subscribed: true }, `Since ${new Date(s.added * 1000).toLocaleDateString(undefined, { month: "long", year: "numeric" })}`)).join("")}</ul>`
      : stateBox({ icon: ICON.tv, title: "You don't follow any channels yet", text: onTv() ? "Follow some on your phone, and they show here." : "Find one and press Subscribe, or bring over the ones you have.", action: onTv() ? "" : `<button class="primary small" id="subsImport">Bring over subscriptions</button>` })}</div>`);
  if (t !== ticket) return;
  $("#subsImport")?.addEventListener("click", importSubs);
  $("#subsMore")?.addEventListener("click", () => sheet({ title: "Your channels", items: [
    [ICON.plus, "Bring over subscriptions", importSubs],
    [ICON.out, "Save them as a file", () => { const a = Object.assign(document.createElement("a"), { href: "/api/me/subs/export", download: "" }); document.body.append(a); a.click(); a.remove(); }, false, "OPML"]] }));
}
function importSubs() {
  const d = sheet({ label: "Bring over subscriptions", id: "subsSheet", html: `<form><h2>Bring over subscriptions</h2>
    <p class="dim">Open the file another app gave you (Google Takeout, NewPipe, FreeTube, Invidious), or paste links to channels, one a line.</p>
    <label class="field"><span class="vh">Subscriptions to import</span><textarea id="subsText" spellcheck="false" placeholder="https://www.youtube.com/@channel"></textarea></label>
    <div class="actions"><label class="ghost pickfile" tabindex="0">Open a file<input type="file" id="subsFile" accept=".csv,.json,.opml,.xml,.txt" hidden></label><button class="primary small" data-import-subs>Import</button></div></form>` });
  $("#subsFile", d).addEventListener("change", async (e) => { const f = e.target.files[0]; if (f) $("#subsText", d).value = await f.text(); });
  $("form", d).addEventListener("submit", (e) => {
    e.preventDefault();
    const b = $("[data-import-subs]", d), text = $("#subsText", d).value;
    if (!text.trim()) return toast("Paste some links or open a file first");
    Object.assign(b, { disabled: true, textContent: "Importing…" });
    post("/api/me/subs/import", { text }).then((r) => {
      d.close();
      toast(`Found ${plural(r.found, "channel")}` + (r.unresolved.length ? `; couldn't find ${r.unresolved.slice(0, 3).join(", ")}` : ""));
      route();
    }, (err) => { toast(err.message); Object.assign(b, { disabled: false, textContent: "Import" }); });
  });
}
document.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.matches?.("label.pickfile")) { e.preventDefault(); e.target.querySelector("input").click(); } });

async function ytAccount(t, [kind = "subscriptions"]) {
  const title = { subscriptions: "YouTube's own feed", later: "YouTube's watch later", recommended: "YouTube recommends", history: "Your YouTube history" }[kind] || "YouTube";
  paint(t, watchHead(`account-${kind}`, title) + `<div class="wrap">${skeletons(12)}</div>`);
  const r = await api(`/api/yt/account/${encodeURIComponent(kind)}`);
  paint(t, watchHead(`account-${kind}`, title) + `<div class="wrap" data-queue="${esc(title)}">${vgrid(hideShorts(r.items)) || stateBox({ icon: ICON.tv, title: "Nothing in it", text: "Your YouTube account has nothing here." })}</div>`);
}

async function showYtSearch(t, q) {
  input.value = q;
  const head = `<section class="home"><h1 class="vh">${esc(q)}</h1></section>`;
  paint(t, `${head}<div class="wrap">${skeletons(12)}</div>`);
  const r = await api(`/api/yt/search?q=${encodeURIComponent(q)}`);
  if (t !== ticket) return; // gone elsewhere meanwhile: a link doesn't open over that
  if (r.link) return openYtLink(r.link);
  const kinds = (k) => r.items.filter((i) => i.type === k);
  const vids = hideShorts(kinds("video")), chans = kinds("channel"), lists = kinds("playlist");
  const html = (chans.length ? `<ul class="crows">${chans.slice(0, 3).map((c) => crow(c, [c.followers != null && `${compact.format(c.followers)} subscribers`, c.handle].filter(Boolean).join(" · "))).join("")}</ul>` : "") +
    vgrid(vids) + shelf("Playlists", lists.length ? `<div class="vgrid">${lists.map(lcard).join("")}</div>` : "");
  paint(t, head + (html ? `<div class="wrap found">${html}</div>` : stateBox({ icon: ICON.find, title: `Nothing for “${q}”`, text: "Try other words, or paste a YouTube link." })));
}
function openYtLink(link) {
  const to = { video: `#/watch/${link.id}${link.t ? `/${link.t}` : ""}`, playlist: `#/ytlist/${link.id}`, channel: `#/channel/${link.id}` }[link.type];
  history.replaceState(history.state, "", to);
  route();
}

/* ---------- channel and playlist ---------- */

async function showChannel(t, [id, tab = "videos"]) {
  const kept = tabbed && $("#chanItems"); // another tab of the same channel: its head stays
  tabbed = false;
  if (kept) {
    $$("a[data-tab]").forEach((a) => (a.getAttribute("href") === location.hash ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
    kept.innerHTML = skeletons(6);
  }
  const c = await api(`/api/yt/channel/${encodeURIComponent(id)}?tab=${encodeURIComponent(tab)}`);
  if (t !== ticket) return;
  const tabs = [["videos", "Videos"], ["streams", "Live"], ["shorts", "Shorts"], ["playlists", "Playlists"]];
  const items = c.items.filter((i) => i.type === (tab === "playlists" ? "playlist" : "video"));
  const body = (tab === "playlists" ? (items.length ? `<div class="vgrid">${items.map(lcard).join("")}</div>` : "") : vgrid(items))
    || stateBox({ icon: ICON.tv, title: `No ${tab === "streams" ? "broadcasts" : tab} here` });
  if (kept) return void (kept.innerHTML = body);
  paint(t, hero({ kind: "Channel", title: c.name, image: c.avatar, round: true, tintColor: "#5a2a35", blurb: c.description,
    meta: `${c.handle ? `<span>${esc(c.handle)}</span>` : ""}${c.followers != null ? `<span>${compact.format(c.followers)} subscribers</span>` : ""}`,
    action: `<button class="${c.subscribed ? "ghost on" : "primary"}" ${subData(c.id, c.name, c.avatar)}>${c.subscribed ? "Subscribed" : "Subscribe"}</button>` })
    + `<div class="wrap"><nav class="chips tabs" aria-label="${esc(c.name)}">${tabs.map(([k, label]) => `<a data-tab href="#/channel/${esc(id)}/${k}"${k === tab ? ' aria-current="page"' : ""}>${label}</a>`).join("")}</nav>
      <div id="chanItems" data-queue="${esc(c.name)}">${body}</div></div>`);
}

async function showYtList(t, [id]) {
  const p = await api(`/api/yt/playlist/${encodeURIComponent(id)}`);
  const total = p.items.reduce((n, v) => n + (v.duration || 0), 0), first = p.items[0];
  paint(t, hero({
    kind: "Playlist", title: p.title || "Playlist", image: first && ytThumb(first.id), tintColor: "#4a2630",
    meta: `${p.channel ? `<a href="${chanHref(p)}">${esc(p.channel)}</a>` : ""}<span>${plural(p.items.length, "video")}</span>${total ? `<span>${spell(total)}</span>` : ""}`,
    blurb: p.description,
    action: first ? actBar(`<a class="primary" href="#/watch/${esc(first.id)}" data-play-all>${ICON.play}<span>Play all</span></a>`, [act(ICON.dl, "Download all", { attrs: "data-dl-all data-pop" })]) : "",
  }) + `<div class="wrap" data-queue="${esc(p.title)}">${vgrid(p.items) || stateBox({ icon: ICON.tv, title: "This playlist is empty" })}</div>`);
  if (t !== ticket) return;
  $("[data-play-all]")?.addEventListener("click", () => { playQueue = { title: p.title, items: p.items }; });
  $("[data-dl-all]")?.addEventListener("click", (e) => popover(e.currentTarget, `Download ${plural(p.items.length, "video")}`, [ // data-pop: the same press doesn't close it again (core.js)
    ...QUALITY_CHOICES.map(([q, label, note]) => [label, q === pref("quality") ? "your usual" : note, () => downloadAll(p.items, q, "video")]),
    ["Only the sound, to your music", "", () => downloadAll(p.items, "best", "music")],
  ]));
}
async function downloadAll(items, quality, kind) {
  let n = 0, why = "";
  for (const v of items) {
    try { await post("/api/yt/downloads", { id: v.id, quality, kind, title: v.title, channel: v.channel || "", sponsorblock: kind === "video" && pref("cutSponsors") }); n++; } catch (err) { why = err.message; }
  }
  toast(n ? `Downloading ${plural(n, "video")}${n < items.length ? `; ${items.length - n} couldn't be added` : ""}` : `Couldn't add them: ${why}`, n > 0);
  poll();
}

page("yt", showYt, "watch");
page("channel", showChannel, "watch");
page("ytlist", showYtList, "watch");
