/* Games, a page of the Library: each person's Steam library (games.py asks Steam with an admin's key), retro games from the server's GAMES
   folder played right here (each opens on its own page, retro.js), and a gaming PC streamed to this browser or TV
   (the Moonlight Web bridge at /games/stream/, behind Parlor's sign-in). */

page("games", failing(showGames), "games");

const hours = (min) => (min >= 60 ? `${Math.round(min / 60).toLocaleString()} h` : `${min} min`);
/** a game on Steam. It is played on a computer with Steam: its card leads to its page in Steam's store, on a TV to how a PC's games come here */
function steamCard(g) {
  const store = `https://store.steampowered.com/app/${g.appid}/`, tv = onTv();
  const html = card({ href: tv ? "#/games/pc" : store, shape: "wide", art: g.art, title: g.name, cls: "steam", more: tv ? null : ["steam", g.appid],
    sub: g.minutes_2weeks != null ? `${hours(g.minutes_2weeks)} in 2 weeks` : g.minutes ? `${hours(g.minutes)} played` : "Not played yet" });
  return tv ? html : html.replace('class="card-a"', 'class="card-a" target="_blank" rel="noopener"');
}
CARD_MORE.steam = (id) => [
  matchMedia("(hover: hover)").matches && [ICON.play, "Play in Steam on this computer", () => { location.href = `steam://rungameid/${id}`; }],
  [ICON.out, "Its page in Steam's store", () => window.open(`https://store.steampowered.com/app/${id}/`, "_blank", "noopener")],
].filter(Boolean);

/* The desktop app: a game opens in the RetroArch on this computer when it has a core for it (desktop/main.js), with
   the person's save from Parlor; without one the card's own link opens it here, as in a browser. */
if (DESKTOP) {
  document.addEventListener("click", async (e) => {
    const card = e.target.closest?.(".card.retro a[data-file]");
    if (!card || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const name = card.querySelector(".t")?.textContent || "The game";
    if (!(await parlorDesktop.retro().catch(() => null))?.available) return void (location.href = card.href);
    toast(`Opening ${name} in RetroArch…`);
    const r = await parlorDesktop.game({ system: card.dataset.system, file: card.dataset.file }).catch(() => ({}));
    if (!r.ok) return void (location.href = card.href); // no core for it here, or Parlor's saves can't be reached
    if (r.busy) return;
    toast(r.shared ? `${name} is open in RetroArch. Its save comes back to Parlor when you close it.` : `${name} is open in RetroArch. Its saves stay on this computer.`);
  });
  parlorDesktop.onGameClosed(({ saved }) => { if (saved) toast("Your save is on Parlor"); });
}

const retroCard = (sys, g) => card({ href: g.play, shape: "square", art: g.art, title: g.name, cls: "retro", play: true })
  .replace('class="card-a"', `class="card-a" data-system="${esc(sys.id)}" data-file="${esc(g.file)}"`);

/** one line that leads somewhere: a mark, what it is, one line on it */
const gameLine = (id, icon, title, sub, href) => `<li class="card gsec" id="${id}">${href ? `<a href="${href}">` : `<button type="button" data-steam-setup>`}<span class="mark">${icon}</span>
  <span class="what"><span class="t">${esc(title)}</span><span class="s">${esc(sub)}</span></span>${ICON.chev}${href ? "</a>" : "</button>"}</li>`;

async function showGames(t, [part = "", system = ""] = []) {
  const rowed = !closedTo("library") ? subnav() : "", ROW_OF = 20;
  if (!keepScroll) paint(t, `<section class="home"><h1>Games</h1>${part ? "" : rowed}</section><div class="wrap" aria-busy="true"><div class="shelf-head"><div class="skel line short"></div></div>${skeletons(8, "q", part ? "jgrid squares" : "jstrip")}</div>`);
  const [info, steam, retro] = await Promise.all([api("/api/games"), api("/api/games/steam").catch((e) => ({ error: e.message, status: e.status, code: e.code })), api("/api/games/retro")]);
  if (t !== ticket) return;
  if (onTv()) try { sessionStorage.setItem("parlor:tv", "1"); } catch { /* no storage: the game's page has its own way out */ } // retro.js: Back on the remote leaves a game
  const games = retro.systems.filter((s) => s.games.length), linked = steam.linked && !steam.error && !steam.private;
  const head = (title, picks = "") => `<section class="home"><h1>${esc(title)}</h1>${part ? "" : rowed}${picks}</section>`;
  const addGames = ME.admin ? `Put yours in ${retro.folder}, one folder for each system (nes, snes, gba, psx…), with a picture of the same name beside each if you like.` : "Ask an admin to add games to the server.";

  if (part === "retro") {
    const some = system ? games.filter((s) => s.id === system) : games;
    return paint(t, head(system && some[0] ? some[0].name : "Retro games") + (some.length ? `<div class="wrap gsec" id="g-retro">${some.map((s) => (system ? "" : `<div class="shelf-head"><h2>${esc(s.name)}</h2></div>`) + `<div class="jgrid squares">${s.games.map((g) => retroCard(s, g)).join("")}</div>`).join("")}</div>`
      : stateBox({ icon: ICON.pad, title: "No retro games yet", text: esc(addGames) })));
  }
  if (part === "pc") {
    return paint(t, head("From your PC") + `<div class="gsec" id="g-pc">${stateBox({ icon: ICON.screen, title: !info.stream ? "Not set up on this server" : !info.stream_ready && !ME.admin ? "Nearly there" : "Your PC's games, on this screen",
      text: !info.stream ? (ME.admin ? "Sunshine on the PC sends the picture, Parlor shows it here. docs/games.md in Parlor's repository says how to turn it on." : "An admin can turn it on: then a gaming PC's games play here.")
        : !info.stream_ready && !ME.admin ? "An admin opens it once first, to set it up." : "The first time, add your PC by its address, then type the PIN it shows into Sunshine's page on the PC.",
      action: info.stream && (info.stream_ready || ME.admin) ? `<a class="primary" href="/games/stream/">${ICON.play}Open</a>` : "" })}</div>`);
  }
  if (part === "steam") {
    if (!linked) {
      paint(t, head("Steam") + `<div class="wrap gsec" id="g-steam"><div class="gsetup"></div></div>`);
      return steamSetup($(".gsetup", stage), info, steam);
    }
    paint(t, head("Steam", `<div class="picks"><span class="n">${plural(steam.games.length, "game")} · ${esc(steam.profile.name)}</span>${steam.games.length > 12 && !onTv() ? `<input class="filter" id="steamFind" type="search" placeholder="Find a game" aria-label="Find a game" autocomplete="off">` : ""}${
      onTv() ? "" : `<button class="ghost-round" id="steamMore" aria-label="More for Steam" aria-haspopup="dialog">${ICON.more}</button>`}</div>`)
      + `<div class="wrap gsec" id="g-steam">${steam.games.length ? `<div class="jgrid squares steamgrid" id="steamGrid">${steam.games.map(steamCard).join("")}</div>` : stateBox({ icon: ICON.pad, title: "No games on this account" })}</div>`);
    $("#steamMore")?.addEventListener("click", () => sheet({ title: "Steam", items: [unlinkLine()] }));
    $("#steamFind")?.addEventListener("input", (e) => {
      const q = e.target.value.trim().toLowerCase(), hits = steam.games.filter((g) => g.name.toLowerCase().includes(q));
      $("#steamGrid").innerHTML = hits.map(steamCard).join("") || `<p class="fine">No game is called “${esc(e.target.value.trim())}”.</p>`;
    });
    return;
  }

  // what there is to play first; then, a line each, what else there can be
  const recent = linked ? steam.recent : [], played = linked ? [...recent, ...steam.games.filter((g) => !recent.some((r) => r.appid === g.appid))].slice(0, ROW_OF) : [];
  const shelves = (played.length ? `<div class="gsec" id="g-steam">${shelf("Steam", `<div class="jstrip steam">${played.map(steamCard).join("")}</div>`, "#/games/steam")}</div>` : "")
    + (games.length ? `<div class="gsec" id="g-retro">${games.map((s) => shelf(s.name, `<div class="jstrip">${s.games.slice(0, ROW_OF).map((g) => retroCard(s, g)).join("")}</div>`, s.games.length > 6 ? `#/games/retro/${esc(s.id)}` : "")).join("")}</div>` : "");
  const lines = [
    gameLine("g-pc", ICON.screen, "From your PC", !info.stream ? (ME.admin ? "Off: docs/games.md says how to turn it on" : "Not set up on this server") : !info.stream_ready && !ME.admin ? "An admin opens it once first" : "Streamed to whatever you're holding", info.stream_ready ? "/games/stream/" : "#/games/pc"),
    played.length ? "" : gameLine("g-steam", ICON.pad, "Your Steam games", steam.error ? "Steam didn't answer" : steam.private ? "Your games are private on Steam" : linked ? "No games on this account" : "Sign in once to see them here", onTv() || linked ? "#/games/steam" : ""),
  ];
  paint(t, head("Games") + (shelves ? "" : stateBox({ icon: ICON.pad, title: "No games here yet", text: esc(addGames) })) + `<div class="wrap gamespage">${shelves}<ul class="lines gmore">${lines.join("")}</ul></div>`);
  $("[data-steam-setup]", stage)?.addEventListener("click", () => {
    const d = sheet({ label: "Your Steam games", html: `<div class="sheet-in gsetup"></div>` });
    steamSetup($(".gsetup", d), info, steam);
  });
}

const unlinkLine = () => [ICON.x, "Unlink Steam: Parlor forgets your profile and sign-in", () => del("/api/games/steam").then(() => (location.hash === "#/games" ? route() : go("#/games")), (err) => toast(err.message)), true];

/** signing in to Steam, in a sheet or on Steam's own page: with its phone app, no key and each person for themselves; or with a key an admin gave */
function steamSetup(box, info, steam, keyed = false) {
  const said = steam.error || (steam.private && steam.note), hasLink = steam.linked || steam.error;
  box.innerHTML = `<h2>${steam.error ? "Steam didn't answer" : steam.private ? "Private on Steam" : "Your Steam games"}</h2>${said ? `<p class="note-inline">${esc(said)}</p>` : ""}
    ${steam.signed_in ? "" : `<div class="gsign" id="steamQr"><p class="dim">Parlor shows a code, you scan it with Steam's phone app. No password is typed here, and unlinking forgets the sign-in.</p><button class="primary" data-steam-qr>Sign in with Steam's app</button></div>
    <details class="gkey"${keyed ? " open" : ""}><summary>Or with a Steam Web API key</summary>${
      !info.steam_key_set || steam.status === 502 ? (ME.admin ? `<form id="steamKey"><label class="field"><span>Key from steamcommunity.com/dev/apikey</span><input id="steamKeyIn" maxlength="40" autocomplete="off" spellcheck="false" placeholder="32 letters and digits" required></label>
        <div class="actions"><button class="primary small">Save</button></div><p class="dim">It stays on this server; nobody's browser sees it.</p></form>` : `<p class="dim">An admin adds the key first.</p>`)
      : `<form id="steamLink"><label class="field"><span>Your Steam profile (its games must be public)</span><input id="steamProfile" maxlength="200" autocomplete="off" placeholder="steamcommunity.com/id/yourname" required></label>
        <div class="actions"><button class="primary small">Link</button></div></form>`}</details>`}
    ${hasLink ? `<div class="actions"><button class="ghost danger" data-unlink>Unlink Steam</button></div>` : ""}`;
  const seen = () => box.isConnected, show = () => { box.closest("dialog")?.close(); location.hash === "#/games" ? route() : go("#/games"); };
  $("[data-unlink]", box)?.addEventListener("click", () => sheet({ title: "Unlink Steam from Parlor?", items: [unlinkLine()] }));
  $("#steamKey", box)?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await put("/api/games/settings", { steam_key: $("#steamKeyIn").value });
      if (seen()) steamSetup(box, await api("/api/games"), { ...steam, status: 0 }, true); // on to the next box: your profile
      $("#steamProfile")?.focus();
    } catch (err) { toast(err.message); }
  });
  $("#steamLink", box)?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try { await put("/api/games/steam", { profile: $("#steamProfile").value }); show(); } catch (err) { toast(err.message); }
  });
  $("#steamQr", box)?.addEventListener("click", async (e) => {
    const press = e.target.closest("[data-steam-qr]"), qr = $("#steamQr", box);
    if (!press || press.disabled) return;
    press.disabled = true;  // one code at a time: a second press would show another while the first was being scanned
    let q, shown = "";
    try { q = await post("/api/games/steam/qr"); } catch (err) { press.disabled = false; return toast(err.message); }
    while (qr.isConnected) {  // until the phone says yes, the code runs out or the page is left
      if (q.state === "done") return show();
      if (q.state === "gone") { qr.innerHTML = `<p class="note-inline">That code ran out before it was approved.</p><button class="primary" data-steam-qr>Show a new code</button>`; return; }
      if (q.url !== shown) {  // Steam changes the code every half minute or so
        shown = q.url;
        qr.innerHTML = `<div class="gqr" role="img" aria-label="A QR code to scan with Steam's phone app">${q.svg}</div>
          <div><p><b>Scan this with Steam's phone app.</b> In the app: Steam Guard (the shield), then scan the code and approve.</p>
          ${onTv() ? "" : `<p><a class="ghost small" href="${esc(q.url)}" target="_blank" rel="noopener">Reading this on that phone? Open Steam's app</a></p>`}<p class="dim" id="steamQrSay" role="status"></p></div>`;
      }
      $("#steamQrSay").textContent = q.seen ? "Scanned. Approve it in Steam's app." : "Waiting for your phone…";
      await sleep((q.every || 5) * 1000);
      try { q = await api("/api/games/steam/qr"); } catch { if ($("#gateForm")) return; }  // Steam missed a beat: ask again; signed out of Parlor: stop
    }
  });
}
