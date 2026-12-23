/* An older engine (an LG set of 2022 to 2024: Chromium 87 and 108; an iPhone before iOS 16.2). A new one leaves at the first line.
   The stylesheets are written for today's engines; here they are read once, before anything is drawn, and said again in words an old one knows:
   color-mix() as rgb() on channels kept beside every colour, :is() written out, aspect-ratio as a padding, translate and scale as transform. */
(function () {
  const can = (p, v) => window.CSS && CSS.supports(p, v), sel = (s) => { try { document.querySelector(s); return true; } catch { return false; } };
  if (can("color", "color-mix(in oklab, red, blue)") && can("translate", "1px 1px")) return;
  const has = { is: sel(":is(a, b)"), has: sel(":has(a)"), ratio: can("aspect-ratio", "1"), move: can("translate", "1px 1px"), dvh: can("height", "1dvh") };
  for (const C of [Array, String]) if (!C.prototype.at) Object.defineProperty(C.prototype, "at", { value(i) { return this[i < 0 ? this.length + i : i]; }, writable: true, configurable: true });

  /** cut at a character that stands outside brackets and quotes */
  function cut(s, at) {
    const out = [];
    let deep = 0, quote = "", from = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; } else if (c === '"' || c === "'") quote = c;
      else if (c === "(" || c === "[") deep++; else if (c === ")" || c === "]") deep--;
      else if (c === at && !deep) { out.push(s.slice(from, i)); from = i + 1; }
    }
    out.push(s.slice(from));
    return out.map((x) => x.trim()).filter(Boolean);
  }
  /** the first name(…) in s: what is before it, in it and after it */
  function call(s, name) {
    const i = s.indexOf(name + "(");
    if (i < 0) return null;
    let deep = 0, j = i + name.length;
    do { if (s[j] === "(") deep++; else if (s[j] === ")") deep--; j++; } while (deep && j < s.length);
    return [s.slice(0, i), s.slice(i + name.length + 1, j - 1), s.slice(j)];
  }

  /* ---------- colours: beside every --x that is one stand --x-r, --x-g, --x-b, so a mix can be worked out where it is used ---------- */
  const NAMED = { white: [255, 255, 255], black: [0, 0, 0], "#fff": [255, 255, 255], "#000": [0, 0, 0] };
  /** a colour as three channels, each a number or an expression; null when it isn't a plain colour */
  function channels(c) {
    c = c.trim();
    if (NAMED[c]) return NAMED[c];
    let m = /^#([0-9a-f]{6})$/i.exec(c);
    if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
    m = /^#([0-9a-f]{3})$/i.exec(c);
    if (m) return [...m[1]].map((x) => parseInt(x + x, 16));
    m = /^rgb\((\d+) (\d+) (\d+)/.exec(c);
    if (m) return m.slice(1);
    m = /^var\((--[\w-]+)(?:,\s*(.+))?\)$/.exec(c);
    if (m) { const spare = m[2] && channels(m[2]); return ["r", "g", "b"].map((k, i) => `var(${m[1]}-${k}, ${spare ? spare[i] : 120})`); }
    if (/^color-mix\(/.test(c)) return mix(call(c, "color-mix")[1]).rgb;
    return null;
  }
  function mix(inside) {
    const [, a, b] = cut(inside, ","), part = (x) => /^(.*?)(?:\s+([\d.]+)%)?$/.exec(x), [, ca, pa] = part(a), [, cb, pb] = part(b);
    const p = pa != null ? +pa / 100 : pb != null ? 1 - pb / 100 : 0.5, A = channels(ca), B = channels(cb);
    if (cb === "transparent") return { rgb: A, text: A ? `rgb(${A.join(" ")} / ${+p.toFixed(3)})` : ca };
    if (ca === "transparent") return { rgb: B, text: B ? `rgb(${B.join(" ")} / ${+(1 - p).toFixed(3)})` : cb };
    if (!A || !B) return { rgb: A || B, text: p >= 0.5 ? ca : cb };
    const rgb = A.map((x, i) => `calc(${x} * ${+p.toFixed(3)} + ${B[i]} * ${+(1 - p).toFixed(3)})`);
    return { rgb, text: `rgb(${rgb.join(" ")})` };
  }
  function colours(v) {
    for (let c; (c = call(v, "color-mix"));) v = c[0] + mix(c[1]).text + c[2];
    for (let c; (c = call(v, "oklch"));) { // only ever a name's own hue (--h) with a fixed light and strength
      const m = /^([\d.]+)\s+([\d.]+)\s+(.+)$/.exec(c[1].trim()), l = m ? Math.pow(+m[1], 1.6) * 105 : 40;
      v = `${c[0]}hsl(calc(${m ? m[3] : "0deg"} - 30deg), ${m ? Math.round(+m[2] * 450) : 30}%, ${Math.round(l)}%)${c[2]}`;
    }
    return v;
  }

  /* ---------- one rule ---------- */
  function selectors(text) {
    let list = cut(text, ",");
    if (!has.has) list = list.filter((s) => !s.includes(":has("));
    if (has.is) return list;
    const open = (s) => {
      const c = call(s, ":is");
      if (c) return [].concat(...cut(c[1], ",").map((x) => open(c[0] + x + c[2])));
      const n = call(s, ":not"); // :not(a, b) is of the same year
      if (!n) return [s];
      const rest = open(n[2]);
      return rest.map((r) => n[0] + cut(n[1], ",").map((x) => `:not(${x})`).join("") + r);
    };
    return [].concat(...list.map(open));
  }
  function declarations(text, sels) {
    const out = [], after = [], move = [];
    for (const d of cut(text, ";")) {
      const i = d.indexOf(":"), name = d.slice(0, i).trim();
      let v = d.slice(i + 1).trim();
      if (i < 0) continue;
      if (name.startsWith("--")) {
        const c = channels(v);
        if (c && !/ \/ /.test(v)) out.push(...["r", "g", "b"].map((k, n) => `${name}-${k}: ${c[n]}`));
      }
      v = colours(v);
      if (!has.dvh) v = v.replace(/([\d.])dvh/g, "$1vh");
      if (!has.move) {
        if (name === "translate" || name === "scale" || name === "rotate") {
          if (v.includes("var(")) continue;
          move.push(v === "none" ? "" : name === "translate" ? `translate(${cut(v, " ").join(", ")})` : `${name}(${cut(v, " ").join(", ")})`);
          continue;
        }
        if (name.startsWith("transition")) v = v.replace(/(^|,\s*|\s)(translate|scale|rotate)(?=[\s,]|$)/g, "$1transform");
      }
      if (name === "aspect-ratio" && !has.ratio && sels) {
        const m = /^([\d.]+)(?:\s*\/\s*([\d.]+))?$/.exec(v), boxes = sels.filter((s) => !/(img|video)$|::/.test(s));
        if (m && boxes.length) {
          after.push(`${boxes.map((s) => `${s}::before`).join(", ")} { content: "" !important; position: static !important; display: block !important; grid-area: 1 / 1; padding-top: ${((100 * (m[2] || 1)) / m[1]).toFixed(3)}%; }`, // it is what gives the height: a picture's own shade there can't take it away
            `${boxes.map((s) => `${s} > img, ${s} > a > img`).join(", ")} { position: absolute !important; top: 0; left: 0; width: 100%; height: 100%; }`);
        } else if (v === "auto" && boxes.length) after.push(`${boxes.map((s) => `${s}::before`).join(", ")} { content: none !important; }`);
        const w = m && /(?:^|;)\s*width:\s*([\d.]+)px/.exec(text); // a small picture of a set width
        if (w) out.push(`height: ${((w[1] * (m[2] || 1)) / m[1]).toFixed(1)}px`);
        continue;
      }
      out.push(`${name}: ${v}`);
    }
    if (move.length && !out.some((d) => d.startsWith("transform:"))) out.push(`transform: ${move.filter(Boolean).join(" ") || "none"}`);
    return [out.join("; "), after.join("\n")];
  }
  function sheet(text) {
    let out = "", i = 0;
    while (i < text.length) {
      const open = text.indexOf("{", i), end = text.indexOf(";", i);
      if (open < 0) break;
      if (end >= 0 && end < open) { i = end + 1; continue; } // @charset and the like
      let deep = 1, j = open + 1, quote = "";
      for (; deep && j < text.length; j++) {
        const c = text[j];
        if (quote) { if (c === "\\") j++; else if (c === quote) quote = ""; } else if (c === '"' || c === "'") quote = c;
        else if (c === "{") deep++; else if (c === "}") deep--;
      }
      const head = text.slice(i, open).trim(), body = text.slice(open + 1, j - 1);
      i = j;
      if (/^@(media|supports)/.test(head)) out += `${head} {\n${sheet(body)}}\n`;
      else if (/^@(-webkit-)?keyframes/.test(head)) out += `${head} { ${body.replace(/([^{}]+)\{([^{}]*)\}/g, (_, at, ds) => `${at.trim()} { ${declarations(ds)[0]} } `)}}\n`;
      else if (head[0] === "@") { if (!/^@container/.test(head)) out += `${head} {${body}}\n`; } else {
        const s = selectors(head);
        if (!s.length) continue;
        const [ds, after] = declarations(body, s);
        out += `${s.join(", ")} { ${ds} }\n${after ? `${after}\n` : ""}`;
      }
    }
    return out;
  }

  for (const link of [...document.querySelectorAll('link[rel="stylesheet"]')]) {
    const ask = new XMLHttpRequest();
    try {
      ask.open("GET", link.href, false); // nothing is drawn before the looks are there, as with the link itself
      ask.send();
    } catch { continue; }
    if (ask.status !== 200 && ask.status !== 0) continue;
    const style = document.createElement("style");
    style.textContent = sheet(ask.responseText.replace(/\/\*[^]*?\*\//g, "")).replace(/url\((["']?)(?!data:|https?:|\/|#|["'])/g, (_, q) => `url(${q}${new URL(".", link.href).href}`);
    link.replaceWith(style);
  }
  if (!has.ratio) { // before Chromium 94 an outline has square corners: the ring is a shadow there
    const style = document.createElement("style"), ring = "outline: none !important; box-shadow: 0 0 0 3px var(--bg), 0 0 0 7px var(--accent) !important;";
    style.textContent = `body.tv .primary:focus, body.tv .ghost:focus, body.tv .act:focus, body.tv .subnav a:focus, body.tv .chips a:focus, body.tv .chips button:focus, body.tv .side-head:focus, body.tv select:focus, body.tv input:focus, body.tv .you-tile:focus, body.tv .tvwho-people button:focus { ${ring} }
      .tvwho-people button[aria-current] .avatar { outline: none; box-shadow: 0 0 0 5px var(--raise), 0 0 0 9px var(--text); }
      ${[".jart", ".poster", ".vthumb", ".cover", ".gart"].map((x) => `body.tv .card-a:focus ${x}, body.tv .has-more:focus-within ${x}`).join(", ")} { ${ring} }`;
    document.head.append(style);
  }
  document.documentElement.dataset.old = Object.keys(has).filter((k) => !has[k]).join(" ") || "mix";
})();
