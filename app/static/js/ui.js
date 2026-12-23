/* The parts every page is drawn with, so the same thing is the same everywhere: a card and its ⋯, the row of cards, a
   list's menus, a detail page's action row, a sheet, and the page with nothing, an error or a wait on it. DESIGN.md says
   when to use which; css/parts.css has their looks. */

/** a colour of its own for a name with no picture: the same on every screen */
const hueOf = (name) => [...String(name)].reduce((n, c) => (n * 31 + c.codePointAt(0)) % 360, 7);
const noArt = (name) => `<span class="noart" style="--h:${hueOf(name)}">${esc(name)}</span>`;

/** One card. shape: tall (2:3), wide (16:9), square, round. pct: how far in (0 to 1). played: a tick. more: what else it can
    do, [what, …] a sheet is opened for (CARD_MORE), never a button on the picture. len: a length, bottom right ("12:04").
    tag: one word on what it is to you, top left ("Saved", "Requested"); live: that word is LIVE, or says so in red.
    attrs: more for its link, by name (data-file, target); every value is escaped here. Never .replace() a card's HTML: a name with $' in it is read as an instruction */
function card({ href, shape = "tall", art, title, sub = "", pct = 0, played = false, play = false, more = null, cls = "", len = "", tag = "", live = false, attrs = {} }) {
  return `<article class="card jcard ${shape}${more ? " has-more" : ""}${cls ? ` ${cls}` : ""}"><a class="card-a" href="${href}"${Object.entries(attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join("")}>
    <span class="jart">${art ? `<img src="${esc(artUrl(art))}" alt="" loading="lazy" decoding="async">` : noArt(title)}${played ? `<span class="seen" title="Played">${ICON.ok}</span>` : ""}${
      pct > 0.004 ? `<span class="meter"><i style="width:${(100 * pct).toFixed(1)}%"></i></span>` : ""}${play ? `<span class="jgo">${ICON.play}</span>` : ""}${len ? `<span class="len">${esc(len)}</span>` : ""}${
      tag || live ? `<span class="tag${live ? " live" : ""}">${esc(tag || "LIVE")}</span>` : ""}</span>
    <span class="t">${esc(title)}</span>${sub ? `<span class="s">${esc(sub)}</span>` : ""}</a>${
    more ? `<button class="card-more" data-card-more="${esc(JSON.stringify(more))}" aria-label="More for ${esc(title)}" aria-haspopup="dialog">${ICON.more}</button>` : ""}</article>`;
}
/** what a card's ⋯ offers, by kind: each area adds its own, (id, card) => [[icon, label, do, danger?], …] */
const CARD_MORE = {};
/* the older cards (a video's, a request's, an album's) carry their buttons themselves: under a finger those are not on the picture but behind the
   same ⋯, and a line in its sheet presses the button */
CARD_MORE.own = (_, box) => [...box.querySelectorAll(".vact button, .req, .cover .dl")].map((b) => [b.classList.contains("req") ? ICON.plus : b.innerHTML, b.title || (b.classList.contains("req") ? "Request" : "Download"), () => b.click(), /delete/i.test(b.title)]);
const ownMore = (title) => `<button class="card-more own" data-card-more='["own",""]' aria-label="More for ${esc(title)}" aria-haspopup="dialog">${ICON.more}</button>`;
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-card-more]");
  if (!b) return;
  const [kind, id] = JSON.parse(b.dataset.cardMore), box = b.closest(".card, .vcard, .pcard, .tile");
  sheet({ title: box.querySelector(".t, .name").textContent, image: box.querySelector("img:not(.broke)")?.src, items: CARD_MORE[kind](id, box) });
});

/** a menu, or a question with a form in it. items: [icon, label, do or an address, danger?, note?]. On a phone it comes up from the
    bottom; Back, a tap beside it, a drag down and Esc close it */
function sheet({ title = "", image = "", items = [], html = "", id = "uiSheet", label = title }) {
  byId(id)?.remove();
  const d = document.createElement("dialog");
  d.className = "sheet";
  d.id = id;
  d.setAttribute("aria-label", label);
  d.innerHTML = html || `<div class="sheet-head">${image ? `<img src="${esc(image)}" alt="">` : ""}<strong>${esc(title)}</strong></div>
    <div class="sheet-list">${items.map(([icon, text, to, danger, note], i) => (typeof to === "string" ? `<a href="${to}"` : `<button type="button" data-i="${i}"`) + `${danger ? ' class="danger"' : ""}>${icon || ""}<span>${esc(text)}</span>${
      note ? `<small>${esc(note)}</small>` : ""}${typeof to === "string" ? "</a>" : "</button>"}`).join("")}</div>`;
  document.body.append(d);
  d.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-i]");
    if (b) { d.close(); items[+b.dataset.i][2](); }
  });
  d.addEventListener("close", () => d.remove());
  d.showModal();
  if (!html && matchMedia("(hover: none)").matches) d.focus(); // a finger opened it: no button lights up as if chosen
  return d;
}
/** a question before something that can't be taken back: Cancel, and a button that says what goes. field: { label, type, min } asks for a word with it, handed to run */
function sure(title, text, yes, run, { danger = true, field = null } = {}) {
  const d = sheet({ label: title, id: "sureSheet", html: `<form class="sure"><h2>${esc(title)}</h2>${text ? `<p class="dim">${esc(text)}</p>` : ""}
    ${field ? `<label class="field"><span>${esc(field.label)}</span><input name="word" type="${field.type || "text"}" minlength="${field.min || 1}" autocomplete="${field.type === "password" ? "new-password" : "off"}" required></label>` : ""}
    <div class="actions"><button type="button" class="ghost" data-no>Cancel</button><button class="primary small${danger ? " danger" : ""}" data-yes>${esc(yes)}</button></div></form>` });
  $("[data-no]", d).addEventListener("click", () => d.close());
  $("form", d).addEventListener("submit", (e) => { e.preventDefault(); const word = e.target.word?.value; d.close(); run(word); });
  return d;
}
/* every dialog.sheet: a tap beside it closes it, and on a phone a drag down does */
document.addEventListener("click", (e) => { // the dialog itself is what a click on its backdrop hits
  if (!e.target.matches?.("dialog.sheet[open]") || !e.detail) return;
  const r = e.target.getBoundingClientRect();
  if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) e.target.close();
});
document.addEventListener("touchstart", (e) => {
  const d = e.target.closest?.("dialog.sheet[open]");
  if (!d || innerWidth >= 900 || e.target.closest("input, select, textarea")) return;
  const y0 = e.touches[0].clientY, t0 = e.timeStamp;
  let dy = 0;
  if (d.scrollTop > 0 || [...d.querySelectorAll("ul, ol, form")].some((x) => x.contains(e.target) && x.scrollTop > 0)) return; // the list in it is scrolled: a drag scrolls that
  const move = (m) => { dy = Math.max(0, m.touches[0].clientY - y0); d.style.transform = dy > 6 ? `translateY(${dy}px)` : ""; };
  const end = (m) => {
    d.removeEventListener("touchmove", move);
    if (dy > 110 || (dy > 30 && dy / (m.timeStamp - t0) > 0.6)) return d.close();
    if (dy) d.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 180, easing: "ease-out" });
    d.style.transform = "";
  };
  d.addEventListener("touchmove", move, { passive: true });
  d.addEventListener("touchend", end, { once: true });
  d.addEventListener("touchcancel", end, { once: true });
}, { passive: true });

/** one of a detail page's smaller actions. attrs: its data-… and title; on: it is in force (watched, in my list); fill: its mark is filled in then */
const act = (icon, text, { href = "", attrs = "", on = false, fill = false } = {}) =>
  (href ? `<a class="act" href="${href}" ${attrs}>` : `<button class="act${on ? " on" : ""}${on && fill ? " fill" : ""}" ${attrs}>`) + `${icon}<span>${esc(text)}</span>${href ? "</a>" : "</button>"}`;
/** a detail page's one row: the thing to do there, then up to five more, always in this order: from the start, watched, my list, on TV, save */
const actBar = (main, more = []) => `<div class="actions actbar">${main}<div class="acts5">${more.filter(Boolean).join("")}</div></div>`;

/** a page (or a part of one) with nothing to show, or an error: a mark, what it is, one line on why or what to do, one button */
const stateBox = ({ icon = ICON.shelf, title, text = "", action = "", failed = false }) => `<div class="nothing"${failed ? " data-failed" : ""}><span class="ic" aria-hidden="true">${icon}</span><strong>${esc(title)}</strong>${text ? `<span>${text}</span>` : ""}${action}</div>`;
/** what a page that failed says: never a code or a service's own words alone */
const errorBox = (err) => stateBox({ icon: ICON.offline, title: err.offline ? "Can't reach Parlor" : "Couldn't load this", failed: true, text: esc(err.offline ? "Check that this device is online. It tries again by itself." : [err.message, err.do].filter(Boolean).join(" ")),
  action: err.retry === false ? "" : `<button class="primary small" onclick="route()">Try again</button>` });

/** people in a film or a show: a face, or their letters */
const peopleRow = (people) => (people?.length ? `<div class="people">${people.map((p) => {
  const words = p.name.split(/\s+/);
  return `<div class="person"><span class="face" style="--h:${hueOf(p.name)}" aria-hidden="true">${esc((words[0][0] + (words.length > 1 ? words.at(-1)[0] : "")).toUpperCase())}</span><span class="t">${esc(p.name)}</span><span class="s">${esc(p.role || "")}</span></div>`;
}).join("")}</div>` : "");
