/* Whole sets through Seerr: a film collection, a studio's films, a network's shows, a keyword's titles; and asking
   for everything that's missing at once. The server counts first, you confirm, and Downloads shows how it goes. */

const SET_KIND = { collection: "Film collection", studio: "Studio", network: "Network", keyword: "Theme" };
const SET_ACTIVE = ["queued", "running"];
const setHref = (kind, id) => `#/set/${esc(kind)}/${esc(id)}`;
const setFilters = {}; // what you narrowed each set to, kept while the app is open
const titlesOf = (n, media) => plural(n, media === "tv" ? "show" : "film");

const setCard = (a) => askTile({ href: setHref(a.kind, a.id), cls: "pcard setcard", art: a.poster, title: a.name, sub: a.have ? `${a.have} in your library` : "" });
/* a studio's or network's logo, light on dark and dark on light */
const setLogo = (a) => (a.logo ? `<picture>${onTv() ? "" : `<source media="(prefers-color-scheme: light)" srcset="${esc(artUrl(a.logo_dark))}">`}<img src="${esc(artUrl(a.logo))}" alt="${esc(a.name)}" loading="lazy"></picture>` : `<span>${esc(a.name)}</span>`);
const logoTile = (a) => `<a class="logotile" href="${setHref(a.kind, a.id)}" title="${esc(a.name)}">${setLogo(a)}</a>`;
const setChips = (list) => list.map((a) => `<a href="${setHref(a.kind, a.id)}">${esc(a.name)}</a>`).join("");

async function showSets(t) {
  const head = askPage("Collections");
  if (!keepScroll) paint(t, `${head}<div class="wrap" aria-busy="true">${askWaits()}</div>`);
  if (!(await seerrReady(t, "Collections"))) return;
  const d = await api("/api/seerr/sets");
  const strip = (items, tile) => (items.length ? `<div class="pstrip${tile === logoTile ? " logos" : ""}">${items.map(tile).join("")}</div>` : "");
  const rows = shelf("Films that belong together", strip(d.franchises, setCard)) + shelf("Studios", strip(d.studios, logoTile)) + shelf("Networks", strip(d.networks, logoTile));
  const find = onTv() ? "" : `<button class="ghost askfind" id="setFindOpen">${ICON.find}<span>Find a studio or a theme</span></button>`; // a theme is typed: not with a remote
  paint(t, `${head}<div class="wrap">${rows ? find + rows : stateBox({ icon: ICON.shelf, title: "No collections yet", text: "They come from the films in your library.", action: find })}</div>`);
  $("#setFindOpen")?.addEventListener("click", findSet);
}
/** a studio or a theme by its name */
function findSet() {
  const d = sheet({ label: "Find a studio or a theme", html: `<form id="setFind" role="search"><h2>Find a studio or a theme</h2>
    <input class="input" id="setQ" type="search" placeholder="Heist, time travel, a studio" aria-label="A studio or a theme" enterkeyhint="search" autocomplete="off" required>
    <nav class="chips wrapped" id="setFound" aria-live="polite"></nav></form>` });
  $("#setQ").focus();
  const box = $("#setFound", d);
  let typed = 0, asked = "";
  const look = async () => {
    const text = $("#setQ", d).value.trim();
    clearTimeout(typed);
    if (!text || text === asked) return;
    asked = text;
    let html;
    try { const r = await api(`/api/seerr/sets/search?q=${encodeURIComponent(text)}`); html = setChips([...r.studios, ...r.keywords]) || `<p class="dim">Nothing is called “${esc(text)}”.</p>`; } catch (err) { asked = ""; html = `<p class="dim">${esc(err.message)}</p>`; }
    if (text === $("#setQ", d).value.trim()) box.innerHTML = html;
  };
  $("#setQ", d).addEventListener("input", () => { clearTimeout(typed); typed = setTimeout(look, 450); });
  $("form", d).addEventListener("submit", (e) => { e.preventDefault(); look(); });
}

/* what a set is narrowed to: a decade, a rating, what's out. Chosen, never typed, so a remote can do it */
const SET_YEARS = () => { const now = Math.floor(new Date().getFullYear() / 10) * 10; return [["", "Any year"], ...Array.from({ length: (now - 1970) / 10 + 1 }, (_, i) => [String(now - 10 * i), `${now - 10 * i}s`]), ["old", "Before 1970"], ["own", "From … to …"]]; };
const setSpan = ({ years: y, from, to }) => (!y ? {} : y === "own" ? { ...(from ? { year_from: +from } : {}), ...(to ? { year_to: +to } : {}) } : y === "old" ? { year_to: 1969 } : { year_from: +y, year_to: +y + 9 });

async function showSet(t, [kind, id]) {
  const f = (setFilters[`${kind}/${id}`] ??= { media: "movie", years: "", from: "", to: "", rating: "0", released: true });
  const body = () => ({ media: f.media, rating: +f.rating, released: f.released, ...setSpan(f) });
  const load = (page) => api(`/api/seerr/sets/${encodeURIComponent(kind)}/${encodeURIComponent(id)}?${new URLSearchParams({ ...body(), page })}`);
  let [d] = await Promise.all([load(1), askAllowed()]), pageNo = 1, stop = () => {};
  const action = actBar(d.can_request ? `<button class="primary" id="askAll">${ICON.plus}Request all that's missing</button>` : ASK_WHOM);
  const head = d.logo ? `<section class="home sethead"><h1 class="sr">${esc(d.name)}</h1><div class="kind">${SET_KIND[kind] || ""}</div><div class="setlogo">${setLogo(d)}</div>${action}</section>`
    : hero({ kind: SET_KIND[kind] || "", title: d.name, backdrop: d.backdrop, image: d.poster, poster: true, meta: "", blurb: d.overview, action });
  paint(t, `${head}<div class="wrap">
      <div class="picks"><span class="n" id="setCount" aria-live="polite"></span><button class="ghost setfilter" id="setFilter" aria-haspopup="dialog">${ICON.filter}<span></span></button></div>
      <div class="pgrid" id="setGrid"></div><div class="sentinel" id="setEnd"></div></div>`);
  if (t !== ticket) return;
  const cards = (items) => items.map((x) => pcard(x, false)).join("");
  const draw = () => {
    stop();
    $("#setGrid").innerHTML = cards(d.items);
    $("#setEnd").innerHTML = d.items.length ? "" : stateBox({ icon: ICON.filter, title: "Nothing fits", text: "Widen the years or the rating." });
    $("#setCount").textContent = titlesOf(d.total, d.media);
    const n = [f.years, +f.rating, !f.released].filter(Boolean).length;
    $("#setFilter span").textContent = n ? `Filter · ${n}` : "Filter";
    if ($("#setShow")) $("#setShow").textContent = d.total ? `Show ${titlesOf(d.total, d.media)}` : "Nothing fits";
    stop = pageNo < d.pages ? askMore(t, $("#setGrid"), $("#setEnd"), async () => (pageNo < d.pages ? cards((await load(++pageNo).catch((err) => { pageNo--; throw err; })).items) : "")) : () => {};
  };
  draw();
  $("#setFilter").addEventListener("click", () => {
    const field = (name, label, options) => `<label class="field"><span>${label}</span><select class="input" name="${name}">${options.map(([v, l]) => `<option value="${v}"${String(f[name]) === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>`;
    const year = (name, label) => `<label class="field"><span>${label}</span><input class="input" name="${name}" type="number" inputmode="numeric" min="1870" max="2200" placeholder="year" value="${esc(f[name])}"></label>`;
    const box = sheet({ label: "Filter", html: `<form id="setBar"><h2>Filter</h2>${kind === "keyword" ? field("media", "Show", [["movie", "Films"], ["tv", "Shows"]]) : ""}
      ${field("years", "Years", SET_YEARS())}<div class="setspan" id="setSpan"${f.years === "own" ? "" : " hidden"}>${year("from", "From")}${year("to", "To")}</div>${field("rating", "Rated", [["0", "Any"], ["6", "6 and up"], ["7", "7 and up"], ["8", "8 and up"]])}
      <label class="check"><span>Only what's out</span><input type="checkbox" name="released"${f.released ? " checked" : ""}></label>
      <div class="actions"><button class="primary" id="setShow">Show ${titlesOf(d.total, d.media)}</button></div></form>` });
    let turn = 0;
    $("form", box).addEventListener("change", async (e) => {
      f[e.target.name] = e.target.type === "checkbox" ? e.target.checked : e.target.value;
      $("#setSpan", box).hidden = f.years !== "own";
      if (!e.target.checkValidity()) return e.target.reportValidity();
      const mine = ++turn;
      try { const got = await load(1); if (t === ticket && mine === turn) { d = got; pageNo = 1; draw(); } } catch (err) { toast(err.message); }
    });
    $("form", box).addEventListener("submit", (e) => { e.preventDefault(); box.close(); });
  });
  $("#askAll")?.addEventListener("click", async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try { await askForSet(await post("/api/seerr/sets/plan", { kind, id: +id, ...body() }), d.media); } catch (err) { toast(err.message); }
    b.disabled = false;
  });
}

/* what would be requested, counted by the server; nothing is sent until you confirm */
function askForSet(p, media) {
  const LEFT = { there: "already in your library", partly: "partly there (choose seasons on their pages)", requested: "already requested", blocked: "blocked in Seerr" };
  const left = Object.entries(p.left_out).map(([k, n]) => `${n} ${LEFT[k] || k}`).join(" · ");
  if (!p.count) { toast(left ? `Nothing is missing from ${p.name}: ${left}` : `Nothing in ${p.name} fits`); return; }
  const box = sheet({ id: "setAsk", label: `Request ${titlesOf(p.count, media)}`, html: `<form>
      <h2>Request ${titlesOf(p.count, media)}?</h2>
      <p class="dim">What's missing from ${esc(p.name)}.${left ? ` Left out: ${esc(left)}.` : ""}${p.more ? ` These are the first ${p.count}: come back for the rest, or filter by years.` : ""}</p>
      <ul class="asklist">${p.titles.map((x) => `<li>${x.poster ? img(x.poster) : noPic(x.title)}<span>${esc(x.title)}</span><small>${esc(x.year || "")}</small></li>`).join("")}</ul>
      <div class="actions askdo"><button type="button" class="ghost" data-no>Cancel</button><button class="primary">Request ${titlesOf(p.count, media)}</button></div>
    </form>` });
  $("[data-no]", box).addEventListener("click", () => box.close());
  return new Promise((done) => {
    let yes = false;
    $("form", box).addEventListener("submit", (e) => { e.preventDefault(); yes = true; box.close(); });
    box.addEventListener("close", async () => {
      if (yes) {
        try {
          await post("/api/seerr/sets/request", { plan: p.plan });
          toast(`Requesting ${titlesOf(p.count, media)} from ${p.name}`, true);
          pollSets(true);
        } catch (err) { toast(err.message); }
      }
      done();
    }, { once: true });
  });
}

/* ---------- in Downloads ---------- */

let setJobs = [], setAt = 0;
function setJobState(j) {
  if (SET_ACTIVE.includes(j.status)) return j.done ? `Requested ${j.requested} of ${j.total}${j.skipped ? `, ${j.skipped} already covered` : ""}` : "Waiting to start";
  const not = j.left + j.waiting;
  return [j.status === "stopped" && (j.note || "Stopped"), `${j.requested} requested`, j.skipped && `${j.skipped} already covered`, j.failed && `${j.failed} failed`, not && `${not} not asked for yet`].filter(Boolean).join(" · ");
}
const setRow = (j) => {
  const active = SET_ACTIVE.includes(j.status), notes = j.titles.filter((x) => x.why), again = !active && j.failed + j.left + j.waiting > 0, at = `/api/seerr/sets/jobs/${j.id}`, look = () => pollSets(true);
  return { key: j.id, image: null, icon: ICON.shelf, title: j.name, href: setHref(j.kind, j.set), bad: j.status === "stopped" || j.failed > 0, done: j.status === "done" && !j.failed, state: setJobState(j), pct: active ? j.done / j.total : null,
    end: [active ? "Stop" : "Remove", ICON.x, () => jobDo(del(at), "", look)],
    more: again ? [[j.status === "stopped" ? "Carry on" : "Try again", "", () => jobDo(post(`${at}/retry`), "", look)], ["Remove from the list", "", () => jobDo(del(at), "", look)]] : null,
    extra: notes.length ? { what: `${plural(notes.length, "title")} not requested`, html: notes.map((x) => `<li class="${x.state === "failed" ? "failed" : ""}"><span><a href="#/${esc(x.type)}/${esc(x.id)}">${esc(x.title)}</a></span><span class="st">${esc(x.why)}</span></li>`).join("") } : null };
};
function renderSets() {
  $("#setGroup").hidden = !setJobs.length;
  drawJobs($("#setJobs"), setJobs.map(setRow));
}
// its own clock, like the *arr queue: quick while a set is going or the panel is open, every half minute otherwise
async function pollSets(now) {
  if (ME?.sections?.media === false || document.hidden || onTv()) return;
  const busy = setJobs.some((j) => SET_ACTIVE.includes(j.status));
  if (!now && Date.now() - setAt < (busy ? 1500 : queueOpen() ? 4000 : 30000)) return;
  setAt = Date.now();
  try { setJobs = (await api("/api/seerr/sets/jobs")).jobs; } catch { return; }
  renderSets();
  drawCount();
}
setInterval(() => { if (ME) pollSets(); }, 1500);

page("sets", showSets, "media");
page("set", showSet, "media");
