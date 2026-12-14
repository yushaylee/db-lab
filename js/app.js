/* DB Lab — single-page app (no build step). */
(function () {
  "use strict";
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const app = $("#app");

  /* ---------- storage (every access wrapped; page must work without it) ---------- */
  const KEY = "dbreview.v1";
  let mem = { read: {}, learned: {}, prefs: {} };
  try { const s = localStorage.getItem(KEY); if (s) mem = Object.assign(mem, JSON.parse(s)); } catch (e) {}
  mem.learned = mem.learned || {}; mem.prefs = mem.prefs || {}; delete mem.star; delete mem.sstar; delete mem.q;   // stars were removed (2026-11-25)
  function save() { try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch (e) {} }
  // 2026-11-25: question ids were renumbered (chNN-qNN), so the old 學會 marks are cleared once
  if (mem.prefs.ids !== 2) { mem.learned = {}; mem.prefs.ids = 2; save(); }

  /* ---------- data loading ---------- */
  const loadedCh = {};
  function loadChapter(id) {
    if (window.DB && DB[id]) return Promise.resolve(DB[id]);
    if (loadedCh[id]) return loadedCh[id];
    loadedCh[id] = new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = "data/" + id + ".js?v=" + (window.V || ""); s.onload = () => res(DB[id]); s.onerror = () => rej(new Error("load " + id));
      document.head.appendChild(s);
    });
    return loadedCh[id];
  }
  const readyChapters = () => CHAPTERS.filter(c => c.ready);
  const chMeta = id => CHAPTERS.find(c => c.id === id);
  const chLabel = id => { const c = chMeta(id); return c ? id.replace("ch", "Ch") + " " + c.title : id; };

  /* ---------- glossary tooltips ---------- */
  const G = {};
  const ACR = new Set();   // glossary keys written in capitals (DBMS, SQL, ...) are the only all-caps words that get a tooltip
  Object.keys(window.GLOSSARY || {}).forEach(k => { G[k.toLowerCase()] = GLOSSARY[k]; if (k === k.toUpperCase()) ACR.add(k.toLowerCase()); });
  const terms = Object.keys(G).sort((a, b) => b.length - a.length);
  const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const termRe = terms.length
    ? new RegExp("(?<![A-Za-z0-9_])(" + terms.map(reEsc).join("|") + ")(?:s|es|ed|d|ing)?(?![A-Za-z0-9_])", "gi")
    : null;

  function annotate(html, seen) {
    if (!termRe) return html;
    return html.split(/(<[^>]*>)/).map(seg => {
      if (seg.startsWith("<")) return seg;
      return seg.replace(termRe, (m, t) => {
        const k = t.toLowerCase();
        if (/[A-Z]{2}/.test(m) && m === m.toUpperCase() && !ACR.has(k)) return m;   // table / column names such as DEPENDENT, CUSTOMER
        if (seen.has(k)) return m;
        seen.add(k);
        return '<span class="tip" tabindex="0" data-zh="' + esc(G[k]) + '">' + m + "</span>";
      });
    }).join("");
  }

  /* ---------- tiny markdown ---------- */
  function inline(text, seen) {
    seen = seen || new Set();
    const codes = [];
    let t = esc(text).replace(/`([^`]+)`/g, (m, c) => { codes.push("<code>" + c + "</code>"); return "\u0000" + (codes.length - 1) + "\u0000"; });
    t = t.replace(/\{\{([^|{}]+)\|([^{}]+)\}\}/g, (m, a, b) => { codes.push('<span class="tip" tabindex="0" data-zh="' + b + '">' + a + "</span>"); return "\u0000" + (codes.length - 1) + "\u0000"; });
    t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/==([^=]+)==/g, "<mark>$1</mark>").replace(/&lt;u&gt;(.*?)&lt;\/u&gt;/g, "<u>$1</u>");
    t = annotate(t, seen);
    return t.replace(/\u0000(\d+)\u0000/g, (m, i) => codes[+i]);
  }

  function tableHtml(rows, small) {
    const cells = r => r.replace(/^\||\|\s*$/g, "").split("|").map(c => c.trim());
    const head = cells(rows[0]);
    const body = rows.slice(2).map(cells);
    const size = head.join("").length + body.reduce((n, r) => n + r.join("").length, 0);
    return '<div class="tblwrap"><table' + (small || size <= 110 ? ' class="sm"' : "") + "><thead><tr>" + head.map(c => "<th>" + inline(c) + "</th>").join("") + "</tr></thead><tbody>" +
      body.map(r => "<tr>" + r.map(c => "<td>" + inline(c) + "</td>").join("") + "</tr>").join("") + "</tbody></table></div>";
  }
  // caption + table -> one compact card ("**Table name: X**" / "Primary key: …" / "Foreign key: …", or any bold caption line)
  function cardCaption(buf) {
    const m = buf[0].match(/^\*\*Table name:\s*(.+?)\*\*\s*(.*)$/);
    if (!m) return inline(buf.join(" "));
    const keys = buf.slice(1).map(x => x.replace(/^Primary key:\s*/, "PK: ").replace(/^Foreign key:\s*/, "FK: ")).filter(x => !/^FK:\s*none$/i.test(x));
    return "<b>" + inline(m[1]) + "</b>" + (m[2] ? " " + inline(m[2]) : "") + (keys.length ? '<span class="keys">' + keys.map(x => inline(x)).join("　") + "</span>" : "");
  }

  function md(src) {
    const lines = src.split("\n");
    let i = 0, out = "";
    const isBlank = l => /^\s*$/.test(l);
    // a caption paragraph (starts with **, at most 3 lines) followed by a table -> {html, end}
    const cardAt = k => {
      if (k >= lines.length || !lines[k].startsWith("**")) return null;
      let e = k; const cap = [];
      while (e < lines.length && !isBlank(lines[e]) && !lines[e].startsWith("|")) cap.push(lines[e++]);
      if (cap.length > 3) return null;
      while (e < lines.length && isBlank(lines[e])) e++;
      if (e >= lines.length || !lines[e].startsWith("|")) return null;
      const rows = [];
      while (e < lines.length && lines[e].startsWith("|")) rows.push(lines[e++]);
      return { html: '<div class="tcard"><div class="cap">' + cardCaption(cap) + "</div>" + tableHtml(rows, true) + "</div>", end: e };
    };
    while (i < lines.length) {
      const l = lines[i];
      if (isBlank(l)) { i++; continue; }
      if (l.startsWith(":::") && l.trim().length > 3) {   // ::: container ... :::  -> boxed group
        const inner = []; i++;
        while (i < lines.length && lines[i].trim() !== ":::") inner.push(lines[i++]);
        i++;
        const head = l.slice(3).trim(), body = md(inner.join(String.fromCharCode(10)));
        // "::: fold Summary" -> collapsed block (long data tables stay available but out of the way)
        out += /^fold\s/.test(head) ? '<details class="fold"><summary>' + inline(head.slice(5)) + "</summary>" + body + "</details>" : '<div class="grp">' + body + "</div>"; continue;
      }
      if (l.startsWith("```")) {
        const lang = l.slice(3).trim(), buf = []; i++;
        while (i < lines.length && !lines[i].startsWith("```")) buf.push(lines[i++]);
        i++;
        out += lang === "deps" ? deps(buf) : lang === "ops" ? ops(buf) : lang === "flow" ? flow(buf) : lang === "erd" ? erd(buf) : lang === "erdfull" ? erdfull(buf) : lang === "dep" ? depdiag(buf) : lang === "svg" ? '<div class="svgbox">' + buf.join("\n").replace(/<svg\b([^>]*?)viewBox="[-\d.]+ [-\d.]+ ([\d.]+)/, (m, a, w) => '<svg style="max-width:' + w + 'px"' + a + 'viewBox="0 0 ' + w) + "</div>" : "<pre><code>" + esc(buf.join("\n")) + "</code></pre>";
        continue;
      }
      const im = l.match(/^!\[([^\]]*)\]\(([^)]+)\)\s*$/);
      if (im) { out += '<figure><img src="' + esc(im[2]) + '" alt="' + esc(im[1]) + '" loading="lazy"><figcaption>' + esc(im[1]) + "</figcaption></figure>"; i++; continue; }
      if (l.startsWith("|")) {
        const rows = [];
        while (i < lines.length && lines[i].startsWith("|")) rows.push(lines[i++]);
        out += tableHtml(rows);
        continue;
      }
      // captioned tables -> cards; neighbouring cards share one row (they wrap when there is no room)
      const c0 = cardAt(i);
      if (c0) {
        const cards = [c0.html]; i = c0.end;
        for (;;) { let k = i; while (k < lines.length && isBlank(lines[k])) k++; const c = cardAt(k); if (!c) break; cards.push(c.html); i = c.end; }
        out += '<div class="trow">' + cards.join("") + "</div>";
        continue;
      }
      if (l.startsWith(">")) {
        const buf = [];
        while (i < lines.length && lines[i].startsWith(">")) buf.push(lines[i++].replace(/^>\s?/, ""));
        out += '<div class="note">' + inline(buf.join(" ")) + "</div>"; continue;
      }
      if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
        const items = [];
        while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
          const m = lines[i].match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);
          items.push({ d: Math.floor(m[1].replace(/\t/g, "  ").length / 2), ord: /\d/.test(m[2]), t: m[3] });
          i++;
        }
        out += list(items); continue;
      }
      const buf = [];
      while (i < lines.length && !isBlank(lines[i]) && !/^(```|\||>|!\[|\s*([-*]|\d+\.)\s+)/.test(lines[i])) buf.push(lines[i++]);
      out += /^\*\*Table name:/.test(buf[0]) ? '<p class="tinfo">' + buf.map(x => inline(x)).join("<br>") + "</p>" : "<p>" + inline(buf.join(" ")) + "</p>";
    }
    return out;
  }
  // ```ops block: small tables side by side with the operator between them (lecture style: table  OPERATOR  table  yields  result)
  //   # caption        caption above the next table
  //   | a | b |        a markdown table (header, separator, rows)
  //   @ UNION          operator / arrow text between tables
  function ops(buf) {
    const cells = r => r.replace(/^\||\|\s*$/g, "").split("|").map(c => c.trim());
    let html = '<div class="ops">', cap = "", i = 0;
    while (i < buf.length) {
      const l = buf[i].trim();
      if (!l) { i++; continue; }
      if (l[0] === "#") { cap = l.replace(/^#\s*/, ""); i++; continue; }
      if (l[0] === "@") { html += '<div class="opo">' + inline(l.replace(/^@\s*/, "")) + "</div>"; i++; continue; }
      if (l[0] === "|") {
        const rows = [];
        while (i < buf.length && buf[i].trim()[0] === "|") rows.push(buf[i++].trim());
        const head = cells(rows[0]), body = rows.slice(2).map(cells);
        html += '<div class="opx">' + (cap ? '<div class="cap">' + inline(cap) + "</div>" : "") + '<table class="sm"><thead><tr>' + head.map(c => "<th>" + inline(c) + "</th>").join("") + "</tr></thead><tbody>" +
          body.map(r => "<tr>" + r.map(c => "<td>" + inline(c) + "</td>").join("") + "</tr>").join("") + "</tbody></table></div>";
        cap = ""; continue;
      }
      i++;
    }
    return html + "</div>";
  }
  // ```erd block (self-drawn Crow's Foot diagrams)
  //   relationship row : ENTITY_A (1,1) verb (0,N) ENTITY_B [weak]       ("weak" = dashed line)
  //   legend row       : (0,N) text                                       (just one end symbol and its meaning)
  function erd(buf) {
    const rows = buf.map(l => l.trim()).filter(Boolean);
    const ink = "currentColor", bg = "var(--surface)";
    // draw the two symbols of one end; x0 = entity edge, dir = +1 (line goes right) or -1 (line goes left)
    function end(x0, y, dir, min, max) {
      const many = max === "N" || +max > 1;
      let g = "";
      if (many) g += `<path d="M${x0} ${y - 10} L${x0 + dir * 14} ${y} L${x0} ${y + 10} M${x0} ${y} L${x0 + dir * 14} ${y}" />`;
      else g += `<path d="M${x0 + dir * 10} ${y - 10} V${y + 10}" />`;
      if (min === "0") g += `<circle cx="${x0 + dir * 25}" cy="${y}" r="5.5" fill="${bg}" />`;
      else g += `<path d="M${x0 + dir * (many ? 22 : 18)} ${y - 10} V${y + 10}" />`;
      return g;
    }
    let svgs = "";
    const rel = /^(\S.*?)\s+\((\d),(\d+|N)\)\s+(.+?)\s+\((\d),(\d+|N)\)\s+(\S.*?)(\s+weak)?$/;
    const rels = [], legends = [];
    rows.forEach(r => {
      const m = r.match(rel), lg = r.match(/^\((\d),(\d+|N)\)\s+(.+)$/);
      if (m) rels.push(m); else if (lg) legends.push(lg);
    });
    rels.forEach(m => {
      const [, a, amin, amax, verb, bmin, bmax, b, weak] = m;
      const W = 560, H = 96, y = 58, bw = 120, x1 = 10 + bw, x2 = W - 10 - bw;
      svgs += `<svg class="erd" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(a + " " + verb + " " + b)}" fill="none" stroke="${ink}" stroke-width="1.8" stroke-linecap="round">` +
        `<rect x="10" y="12" width="${bw}" height="70" fill="${bg}" /><rect x="${x2}" y="12" width="${bw}" height="70" fill="${bg}" />` +
        `<rect x="10" y="12" width="${bw}" height="26" fill="var(--surface2)" /><rect x="${x2}" y="12" width="${bw}" height="26" fill="var(--surface2)" />` +
        `<path d="M${x1} ${y} H${x2}"${weak ? ' stroke-dasharray="6 5"' : ""} />` +
        end(x1, y, 1, amin, amax) + end(x2, y, -1, bmin, bmax) +
        `<g stroke="none" fill="${ink}" font-size="11" text-anchor="middle"><text x="${x1 + 30}" y="${y + 22}">(${amin},${amax})</text><text x="${x2 - 30}" y="${y + 22}">(${bmin},${bmax})</text></g>` +
        `<g stroke="none" fill="${ink}" font-size="13.5" text-anchor="middle"><text x="${10 + bw / 2}" y="30" font-weight="700">${esc(a)}</text><text x="${x2 + bw / 2}" y="30" font-weight="700">${esc(b)}</text><text x="${W / 2}" y="${y - 8}" font-size="12.5">${esc(verb)}</text></g></svg>`;
    });
    if (legends.length) {
      svgs += '<div class="erd-legend">' + legends.map(m => {
        const [, min, max, txt] = m;
        return `<div class="lg"><svg viewBox="0 0 130 30" width="130" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 15 H126" />${end(4, 15, 1, min, max)}</svg><span>${inline(txt)}</span></div>`;
      }).join("") + "</div>";
    }
    return '<div class="erd-wrap">' + svgs + "</div>";
  }
  // ```erdfull block: entity boxes (with PK/FK/attributes) joined by Crow's Foot lines, textbook style.
  //   entity NAME x y [width]
  //   PK COL | FK1 COL | PK,FK2 COL | . COL | . COL?   ("?" = optional, drawn in normal weight) ; a line "-" starts a new section
  //   text X Y Some caption   (bold caption at a position)
  //   isa d|o X Y [total|tbar|pbar] [LEFT|RIGHT discriminator] : SUPER > SUB1 "v1", SUB2 "v2"   (total = double line above circle; tbar/pbar = double/single bar under it)
  //   rel A.R[@0.3] (1,1) verb (0,N) B.L[@0.6] [weak] [lab]      sides: T B L R; "weak" = dashed line; "lab" = print (min,max) at both ends. Entity names may carry a #n alias suffix (CLASS#2) to draw the same entity twice
  function erdfull(buf) {
    const ink = "currentColor", bg = "var(--surface)", lineC = "var(--erd-line, #c0392b)";
    const ents = {}, rels = [], isas = [], texts = [];
    let cur = null;
    buf.forEach(raw => {
      const l = raw.trim();
      if (!l) { cur = null; return; }
      let m;
      if ((m = l.match(/^entity\s+(\S+)\s+(-?\d+)\s+(-?\d+)((?:\s+(?:\d+|h=\d+|cluster))*)$/))) {
        const opt = m[4].trim().split(/\s+/).filter(Boolean), wv = opt.find(o => /^\d+$/.test(o)), hv = opt.find(o => /^h=/.test(o));
        cur = ents[m[1]] = { name: m[1], x: +m[2], y: +m[3], w: +(wv || 180), fixedH: hv ? +hv.slice(2) : 0, cluster: opt.includes("cluster"), rows: [] };
      } else if ((m = l.match(/^text\s+(-?\d+)\s+(-?\d+)\s+(.+)$/))) {
        cur = null; texts.push({ x: +m[1], y: +m[2], t: m[3] });
      } else if (/^isa\s/.test(l)) {
        cur = null;
        const r = l.match(/^isa\s+([do])\s+(-?\d+)\s+(-?\d+)(?:\s+(total|tbar|pbar))?(?:\s+(\S+))?\s*:\s*(\S+)\s*>\s*(.+)$/);
        if (r) isas.push({ k: r[1], x: +r[2], y: +r[3], total: r[4] === "total", bar: r[4] === "tbar" ? 2 : r[4] === "pbar" ? 1 : 0, disc: r[5] || "", sup: r[6],
          subs: r[7].split(",").map(s => { const m = s.trim().match(/^(\S+)(?:\s+"(.*)")?$/); return m ? { n: m[1], v: m[2] || "" } : null; }).filter(Boolean) });
      } else if (/^rel\s/.test(l)) {
        const r = l.match(/^rel\s+(\S+?)\.([TBLR])(?:@([\d.]+))?\s+\((\d),(\d+|N)\)\s+(?:(.+?)\s+)?\((\d),(\d+|N)\)\s+(\S+?)\.([TBLR])(?:@([\d.]+))?(\s+weak)?(\s+lab)?$/);
        if (r) rels.push({ a: r[1], sa: r[2], ta: r[3] === undefined ? 0.5 : +r[3], amin: r[4], amax: r[5], verb: r[6] || "", bmin: r[7], bmax: r[8], b: r[9], sb: r[10], tb: r[11] === undefined ? 0.5 : +r[11], weak: !!r[12], lab: !!r[13] });
      } else if (cur) {
        if (l === "-") cur.rows.push({ sep: true });
        else {
          const k = l.match(/^(PK,FK\d?|PK|FK\d?|\.)\s+(\S+?)(\?)?(?:\s+\((.*)\))?$/);
          if (k) cur.rows.push({ key: k[1] === "." ? "" : k[1], name: k[2], opt: !!k[3], note: k[4] || "" });
        }
      }
    });
    const RH = 19, HH = 26;
    Object.values(ents).forEach(e => {
      e.hasKey = e.rows.some(r => r.key);
      e.kw = e.hasKey ? 50 : 0;
      const n = e.rows.filter(r => !r.sep).length, s = e.rows.filter(r => r.sep).length;
      e.h = e.fixedH || Math.max(HH + n * RH + s * 8 + 8, n === 0 ? HH + 44 : 0);
    });
    const anchor = (e, side, t) => {
      if (side === "R") return [e.x + e.w, e.y + HH + (e.h - HH) * t - (e.h - HH) * 0 + 0];
      if (side === "L") return [e.x, e.y + HH + (e.h - HH) * t];
      if (side === "T") return [e.x + e.w * t, e.y];
      return [e.x + e.w * t, e.y + e.h];
    };
    const dirOf = s => ({ R: [1, 0], L: [-1, 0], T: [0, -1], B: [0, 1] }[s]);
    // draw crow's foot symbols at (x,y) pointing away from the entity along dir
    const sym = (x, y, d, min, max) => {
      const many = max === "N" || +max > 1, [dx, dy] = d, px = -dy, py = dx; // perpendicular
      const P = (u, v) => `${(x + dx * u + px * v).toFixed(1)} ${(y + dy * u + py * v).toFixed(1)}`;
      let g = "";
      if (many) g += `<path d="M${P(0, -10)} L${P(14, 0)} L${P(0, 10)} M${P(0, 0)} L${P(14, 0)}"/>`;
      else g += `<path d="M${P(10, -10)} L${P(10, 10)}"/>`;
      if (min === "0") g += `<circle cx="${(x + dx * 25).toFixed(1)}" cy="${(y + dy * 25).toFixed(1)}" r="5.5" fill="${bg}"/>`;
      else { const u = many ? 22 : 18; g += `<path d="M${P(u, -10)} L${P(u, 10)}"/>`; }
      return g;
    };
    const route = (p1, s1, p2, s2) => {
      const [x1, y1] = p1, [x2, y2] = p2, h1 = s1 === "L" || s1 === "R", h2 = s2 === "L" || s2 === "R";
      if (h1 && h2) {
        if (s1 === s2) { const x = s1 === "R" ? Math.max(x1, x2) + 28 : Math.min(x1, x2) - 28; return [[x1, y1], [x, y1], [x, y2], [x2, y2]]; }
        if (Math.abs(y1 - y2) < 1) return [[x1, y1], [x2, y2]];
        const mx = (x1 + x2) / 2; return [[x1, y1], [mx, y1], [mx, y2], [x2, y2]];
      }
      if (!h1 && !h2) {
        if (s1 === s2) { const y = s1 === "B" ? Math.max(y1, y2) + 28 : Math.min(y1, y2) - 28; return [[x1, y1], [x1, y], [x2, y], [x2, y2]]; }
        if (Math.abs(x1 - x2) < 1) return [[x1, y1], [x2, y2]];
        const my = (y1 + y2) / 2; return [[x1, y1], [x1, my], [x2, my], [x2, y2]];
      }
      return h1 ? [[x1, y1], [x2, y1], [x2, y2]] : [[x1, y1], [x1, y2], [x2, y2]];
    };
    let body = "", minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
    const grow = (x, y) => { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); };
    // relationships first (so boxes sit on top of line ends)
    let labels = "";
    rels.forEach(r => {
      const A = ents[r.a], B = ents[r.b]; if (!A || !B) return;
      let p1 = anchor(A, r.sa, r.ta), p2 = anchor(B, r.sb, r.tb);
      if (Object.keys(ents).length <= 4) { // small diagrams: make facing lines straight whenever both boxes allow it
        const hz = s => s === "L" || s === "R", inY = (E, y) => y >= E.y + 6 && y <= E.y + E.h - 6, inX = (E, x) => x >= E.x + 8 && x <= E.x + E.w - 8;
        if (hz(r.sa) && hz(r.sb) && r.sa !== r.sb && Math.abs(p1[1] - p2[1]) >= 1) {
          if (inY(B, p1[1])) p2 = [p2[0], p1[1]]; else if (inY(A, p2[1])) p1 = [p1[0], p2[1]];
        } else if (!hz(r.sa) && !hz(r.sb) && r.sa !== r.sb && Math.abs(p1[0] - p2[0]) >= 1) {
          if (inX(B, p1[0])) p2 = [p1[0], p2[1]]; else if (inX(A, p2[0])) p1 = [p2[0], p1[1]];
        }
      }
      const pts = route(p1, r.sa, p2, r.sb);
      pts.forEach(q => grow(q[0], q[1]));
      body += `<path d="M${pts.map(q => q[0].toFixed(1) + " " + q[1].toFixed(1)).join(" L")}" fill="none" stroke="${lineC}" stroke-width="1.8"${r.weak ? ' stroke-dasharray="7 5"' : ""} stroke-linejoin="round"/>`;
      body += `<g fill="none" stroke="${lineC}" stroke-width="1.8" stroke-linecap="round">${sym(p1[0], p1[1], dirOf(r.sa), r.amin, r.amax)}${sym(p2[0], p2[1], dirOf(r.sb), r.bmin, r.bmax)}</g>`;
      if (r.lab) {
        const endLab = (p, side, mn, mx) => { const d = dirOf(side);
          return d[1] === 0 ? `<text x="${(p[0] + d[0] * 36).toFixed(1)}" y="${(p[1] + 19).toFixed(1)}" text-anchor="middle">(${mn},${mx})</text>`
            : `<text x="${(p[0] + 10).toFixed(1)}" y="${(p[1] + d[1] * 40 + 4).toFixed(1)}" text-anchor="start">(${mn},${mx})</text>`; };
        labels += endLab(p1, r.sa, r.amin, r.amax) + endLab(p2, r.sb, r.bmin, r.bmax);
      }
      // label on the longest segment: above a horizontal piece, beside a vertical piece (never on the line or the symbols)
      let best = 0, bi = 0;
      for (let i = 0; i < pts.length - 1; i++) { const d = Math.abs(pts[i + 1][0] - pts[i][0]) + Math.abs(pts[i + 1][1] - pts[i][1]); if (d > best) { best = d; bi = i; } }
      const [sx, sy] = pts[bi], [ex, ey] = pts[bi + 1], mx = (sx + ex) / 2, my = (sy + ey) / 2, horiz = Math.abs(ey - sy) < 1;
      if (r.verb && !horiz) grow(mx + 12 + r.verb.length * 7, my);
      if (r.verb) labels += horiz
        ? `<text x="${mx.toFixed(1)}" y="${(my - 9).toFixed(1)}" text-anchor="middle">${esc(r.verb)}</text>`
        : `<text x="${(mx + 9).toFixed(1)}" y="${(my + 4).toFixed(1)}" text-anchor="start">${esc(r.verb)}</text>`;
    });
    // supertype/subtype (EER): "isa d|o X Y [total] [LEFT|RIGHT discriminator] : SUPER > SUB1 "v1", SUB2 "v2""
    isas.forEach(s => {
      const S = ents[s.sup], subs = s.subs.map(b => ents[b.n]); if (!S || subs.some(b => !b)) return;
      const R = 14, cx = s.x, cy = s.y, sx = S.x + S.w / 2, sy = S.y + S.h;
      const top = Math.min(...subs.map(b => b.y)), busY = Math.max(cy + R + (s.bar ? 18 : 12), top - 24);
      const up = sx === cx ? `M${sx} ${sy} V${cy - R}` : `M${sx} ${sy} V${((sy + cy - R) / 2).toFixed(1)} H${cx} V${cy - R}`;
      if (s.total) body += `<path d="${up}" fill="none" stroke="${ink}" stroke-width="5.4" stroke-linejoin="round"/><path d="${up}" fill="none" stroke="${bg}" stroke-width="1.8" stroke-linejoin="round"/>`;
      else body += `<path d="${up}" fill="none" stroke="${ink}" stroke-width="1.6" stroke-linejoin="round"/>`;
      const xs = subs.map(b => b.x + b.w / 2).concat(cx);
      body += `<path d="M${cx} ${cy + R} V${busY} M${Math.min(...xs)} ${busY} H${Math.max(...xs)}${subs.map(b => ` M${b.x + b.w / 2} ${busY} V${b.y}`).join("")}" fill="none" stroke="${ink}" stroke-width="1.6"/>`;
      for (let i = 0; i < s.bar; i++) body += `<path d="M${cx - 22} ${cy + R + 3 + i * 4} H${cx + 22}" stroke="${ink}" stroke-width="1.6" fill="none"/>`;
      body += `<circle cx="${cx}" cy="${cy}" r="${R}" fill="${bg}" stroke="${ink}" stroke-width="1.6"/><text x="${cx}" y="${cy + 5}" text-anchor="middle" font-size="15" font-weight="700" fill="${ink}" stroke="none">${s.k}</text>`;
      const [dl, dr] = s.disc.split("|");
      if (dr === undefined) { if (dl) labels += `<text x="${cx + R + 8}" y="${cy + 4}" text-anchor="start">${esc(dl)}</text>`; }
      else { labels += `<text x="${cx - R - 8}" y="${cy + 4}" text-anchor="end">${esc(dl)}</text><text x="${cx + R + 8}" y="${cy + 4}" text-anchor="start">${esc(dr)}</text>`; }
      s.subs.forEach((b, i) => { if (b.v) labels += `<text x="${(subs[i].x + subs[i].w / 2 + 7).toFixed(1)}" y="${(busY + 15).toFixed(1)}" text-anchor="start">${esc(b.v)}</text>`; });
      grow(cx - R - 60, cy - R); grow(cx + R + 90, cy + R);
    });
    texts.forEach(t => { labels += `<text x="${t.x}" y="${t.y}" font-size="14" font-weight="700" fill="${ink}">${esc(t.t)}</text>`; grow(t.x, t.y - 14); grow(t.x + t.t.length * 8, t.y + 4); });
    Object.values(ents).forEach(e => {
      grow(e.x, e.y); grow(e.x + e.w, e.y + e.h);
      let g = `<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" fill="${e.cluster ? "var(--cluster)" : bg}" stroke="${ink}" stroke-width="1.6"/>` +
        `<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${HH}" fill="var(--surface2)" stroke="${ink}" stroke-width="1.6"/>` +
        `<text x="${e.x + e.w / 2}" y="${e.y + 17}" text-anchor="middle" font-size="13.5" font-weight="700" fill="${ink}" stroke="none">${esc(e.name.replace(/#.*$/, ""))}</text>`;
      let y = e.y + HH + 4;
      const keyEnd = e.y + HH;
      e.rows.forEach(r => {
        if (r.sep) { g += `<path d="M${e.x} ${y + 2} H${e.x + e.w}" stroke="${ink}" stroke-width="1.3" fill="none"/>`; y += 8; return; }
        const isPK = /^PK/.test(r.key), w = isPK || !r.opt ? 700 : 400;
        g += `<text x="${e.x + 7}" y="${y + 13}" font-size="11.5" font-weight="700" fill="${ink}" stroke="none">${esc(r.key)}</text>` +
          `<text x="${e.x + e.kw + 8}" y="${y + 13}" font-size="12.5" font-weight="${w}" fill="${ink}" stroke="none"${isPK ? ' text-decoration="underline"' : ""}>${esc(r.name)}${r.note ? ' <tspan font-weight="400" font-size="11">(' + esc(r.note) + ")</tspan>" : ""}</text>`;
        y += RH;
      });
      if (e.hasKey) g += `<path d="M${e.x + e.kw} ${keyEnd} V${e.y + e.h}" stroke="${ink}" stroke-width="1.3" fill="none"/>`;
      body += g;
    });
    const M = 16, W = maxX - minX + 2 * M, H = maxY - minY + 2 * M;
    return `<div class="svgbox"><svg class="erdfull" viewBox="${(minX - M).toFixed(0)} ${(minY - M).toFixed(0)} ${W.toFixed(0)} ${H.toFixed(0)}" style="max-width:${Math.min(W, 920).toFixed(0)}px" font-family="inherit" role="img">${body}<g font-size="12" fill="${lineC}" stroke="none">${labels}</g></svg></div>`;
  }
  // ```dep block: textbook-style dependency diagram (a row of attribute cells with arrows above / below)
  //   cells: PROJ_NUM* PROJ_NAME EMP_NUM* ...      (* = primary-key cell, green)
  //   top A+B > X,Y "label"    arrows above the row (A+B = composite determinant, bracketed)
  //   bot A > X "label"        arrows below the row
  let depTop = 0;   // rowTop of the last depdiag() call (deps() uses it to line up several diagrams)
  function depdiag(buf, minTop = 0) {
    const arrow = "var(--erd-line, #c0392b)";
    let cells = [];
    const tops = [], bots = [];
    buf.forEach(raw => {
      const l = raw.trim(); let m;
      if ((m = l.match(/^cells:\s*(.+)$/))) cells = m[1].trim().split(/\s+/).map(t => ({ n: t.replace(/\*$/, ""), pk: /\*$/.test(t) }));
      else if ((m = l.match(/^(top|bot)\s+(\S+?)\s*>\s*(\S+?)(?:\s+"(.*)")?$/))) (m[1] === "top" ? tops : bots).push({ src: m[2].split("+"), dst: m[3].split(","), label: m[4] || "" });
    });
    const H = 38, GAP = 30; let x = 0;
    cells.forEach(c => { c.w = Math.max(64, Math.round(c.n.length * 8.8 + 24)); c.x = x; c.cx = x + c.w / 2; x += c.w; });
    const at = n => cells.find(c => c.n === n);
    // several arrows touching one cell must not share one line: shift the arrow heads sideways (lecture Fig 6.3 does the same)
    const off = {};
    [["top", tops], ["bot", bots]].forEach(([side, arr]) => {
      const per = {};
      arr.forEach((r, i) => {
        const S = r.src.map(at).filter(Boolean); if (!S.length) return;
        const sx = S.reduce((a, c) => a + c.cx, 0) / S.length;
        r.dst.forEach(n => { (per[n] = per[n] || { dst: [], src: 0 }).dst.push({ i, sx }); });
        r.src.forEach(n => { (per[n] = per[n] || { dst: [], src: 0 }).src++; });
      });
      Object.keys(per).forEach(n => {
        const c = at(n), pc = per[n]; if (!c) return;
        pc.dst.map(d => ({ ...d, dir: Math.sign(d.sx - c.cx) || 1, dist: Math.abs(d.sx - c.cx) })).sort((a, b) => a.dist - b.dist).forEach((d, k) => {
          off[side + d.i + "|" + n] = pc.src ? d.dir * 0.24 * c.w * (1 + 0.6 * k) : -d.dir * 0.26 * c.w * k;
        });
      });
    });
    const dstOf = (side, i, r) => r.dst.map(n => { const c = at(n); return c && { ...c, cx: c.cx + (off[side + i + "|" + n] || 0) }; }).filter(Boolean);
    const comp = tops.some(r => r.src.length > 1), rowTop = Math.max(minTop, (comp ? 58 : 34) + GAP * tops.length), rowBot = rowTop + H;
    depTop = rowTop;
    let g = "", lab = "";
    // composite determinant: the line leaves the bracket in its middle, but when an arrow lands on a cell inside the bracket
    // (C2 between C1 and C3, BookTitle between ISBN and Author_Num) use that arrow's line, otherwise a short extra stub shows
    const midTrunk = (S, D) => { const a = S[0].cx, b = S[S.length - 1].cx, m = (a + b) / 2, inn = D.filter(d => d.cx > a && d.cx < b).sort((p, q) => Math.abs(p.cx - m) - Math.abs(q.cx - m));
      return inn.length ? inn[0].cx : m; };
    const head = (tx, ty, dir) => `<path d="M${tx - 7} ${ty - dir * 12} L${tx + 7} ${ty - dir * 12} L${tx} ${ty} Z" fill="${arrow}" stroke="none"/>`;
    tops.forEach((r, i) => {
      const ybar = rowTop - (r.src.length > 1 ? 54 : 26) - GAP * i, yb = rowTop - 28 - GAP * i, S = r.src.map(at).filter(Boolean), D = dstOf("top", i, r); if (!S.length || !D.length) return;
      let trunk;
      if (S.length > 1) { trunk = midTrunk(S, D); g += `<path d="M${S[0].cx} ${rowTop} V${yb} H${S[S.length - 1].cx} V${rowTop} M${trunk} ${yb} V${ybar}"/>`; }
      else { trunk = S[0].cx; g += `<path d="M${trunk} ${rowTop} V${ybar}"/>`; }
      const xs = D.map(d => d.cx).concat(trunk);
      g += `<path d="M${Math.min(...xs)} ${ybar} H${Math.max(...xs)}${D.map(d => ` M${d.cx} ${ybar} V${rowTop - 11}`).join("")}"/>` + D.map(d => head(d.cx, rowTop, 1)).join("");
      if (r.label) lab += `<text x="${((Math.min(...xs) + Math.max(...xs)) / 2).toFixed(1)}" y="${ybar - 6}" text-anchor="middle">${esc(r.label)}</text>`;
    });
    // arrows below the row: ones that do not overlap sideways share a level (same length, like C1 → C2 and C4 → C5);
    // an overlapping one goes one level lower
    const lanes = [], laneOf = bots.map((r, i) => {
      const xs = r.src.map(at).filter(Boolean).map(c => c.cx).concat(dstOf("bot", i, r).map(d => d.cx)); if (!xs.length) return 0;
      const lo = Math.min(...xs) - 10, hi = Math.max(...xs) + 10;
      let k = 0; while ((lanes[k] || []).some(([a, b]) => lo < b && a < hi)) k++;
      (lanes[k] = lanes[k] || []).push([lo, hi]); return k;
    });
    const nLane = lanes.length, laneY = [rowBot + 20];   // a level with a label under its line needs more room before the next level
    for (let k = 1; k <= nLane; k++) laneY[k] = laneY[k - 1] + (bots.some((r, i) => laneOf[i] === k - 1 && r.label) ? 34 : 20);
    bots.forEach((r, i) => {
      const L = laneOf[i], ybar = laneY[L], yb = ybar - 12, S = r.src.map(at).filter(Boolean), D = dstOf("bot", i, r); if (!S.length || !D.length) return;
      let trunk;
      if (S.length > 1) { trunk = midTrunk(S, D); g += `<path d="M${S[0].cx} ${rowBot} V${yb} H${S[S.length - 1].cx} V${rowBot} M${trunk} ${yb} V${ybar}"/>`; }
      else { trunk = S[0].cx; g += `<path d="M${trunk} ${rowBot} V${ybar}"/>`; }
      const xs = D.map(d => d.cx).concat(trunk);
      g += `<path d="M${Math.min(...xs)} ${ybar} H${Math.max(...xs)}${D.map(d => ` M${d.cx} ${ybar} V${rowBot + 11}`).join("")}"/>` + D.map(d => head(d.cx, rowBot, -1)).join("");
      if (r.label) lab += `<text x="${((Math.min(...xs) + Math.max(...xs)) / 2).toFixed(1)}" y="${ybar + 14}" text-anchor="middle">${esc(r.label)}</text>`;
    });
    const boxes = cells.map(c => `<rect x="${c.x}" y="${rowTop}" width="${c.w}" height="${H}" fill="${c.pk ? "var(--dep-pk)" : "var(--dep-col)"}" stroke="currentColor" stroke-width="1.5"/>` +
      `<text x="${c.cx}" y="${rowTop + 24}" text-anchor="middle" font-size="13" font-weight="700" fill="#fff" stroke="none"${c.pk ? ' text-decoration="underline"' : ""}>${esc(c.n)}</text>`).join("");
    const top0 = 0, bot0 = nLane ? laneY[nLane - 1] + 22 : rowBot + 10, M = 12;
    return `<div class="svgbox"><svg class="erdfull" viewBox="${-M} ${top0 - M} ${x + 2 * M} ${bot0 - top0 + 2 * M}" style="max-width:${Math.min(x + 2 * M, 920)}px" font-family="inherit" role="img">` +
      `<g fill="none" stroke="${arrow}" stroke-width="2.6" stroke-linejoin="round">${g}</g>${boxes}<g font-size="12.5" font-weight="600" fill="currentColor" stroke="none">${lab}</g></svg></div>`;
  }
  // ```deps block: several dependency diagrams side by side; each part starts with a line "--- TITLE" followed by ```dep lines
  function deps(buf) {
    const parts = []; let cur = null;
    buf.forEach(l => { const m = l.match(/^---\s*(.*)$/); if (m) { cur = { t: m[1], lines: [] }; parts.push(cur); } else if (cur) cur.lines.push(l); });
    // give every diagram the same space above its row of cells, so the titles and the cell rows line up
    const top = Math.max(0, ...parts.map(p => (depdiag(p.lines), depTop)));
    return '<div class="depgrid">' + parts.map(p => { const h = depdiag(p.lines, top), w = (h.match(/max-width:(\d+)px/) || [])[1] || 300;
      return '<div class="depcell" style="width:' + w + 'px"><div class="cap">' + inline(p.t) + "</div>" + h + "</div>"; }).join("") + "</div>";
  }
  // ```flow block: one step per line, "Title: detail; detail" (a line without details is a small middle step)
  function flow(buf) {
    return '<div class="flow">' + buf.filter(x => x.trim()).map(ln => {
      const k = ln.indexOf(":"), title = k < 0 ? ln : ln.slice(0, k);
      const items = k < 0 ? [] : ln.slice(k + 1).split(";").map(x => x.trim()).filter(Boolean);
      return '<div class="step' + (items.length ? "" : " mid") + '"><b>' + inline(title.trim()) + "</b>" +
        (items.length ? "<ul>" + items.map(x => "<li>" + inline(x) + "</li>").join("") + "</ul>" : "") + "</div>";
    }).join("") + "</div>";
  }
  function list(items) {
    let html = "", stack = [];
    items.forEach(it => {
      while (stack.length && stack[stack.length - 1].d > it.d) { html += "</li></" + stack.pop().tag + ">"; }
      if (!stack.length || stack[stack.length - 1].d < it.d) {
        const tag = it.ord ? "ol" : "ul"; html += "<" + tag + "><li>"; stack.push({ d: it.d, tag });
      } else html += "</li><li>";
      html += inline(it.t);
    });
    while (stack.length) html += "</li></" + stack.pop().tag + ">";
    return html;
  }

  /* ---------- tooltip behaviour ---------- */
  const tipEl = $("#tooltip");
  let tipOn = true;
  try { tipOn = (mem.prefs.tips !== false); } catch (e) {}
  function applyPrefs() {
    document.body.classList.toggle("notips", !tipOn);
    $("#tipToggle").innerHTML = '<span class="hm">術語提示：' + (tipOn ? "開" : "關") + "</span>" + '<svg class="bulb" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/></svg>';
    $("#tipToggle").title = "術語提示：" + (tipOn ? "開（點一下關閉）" : "關（點一下開啟）");
    $("#tipToggle").classList.toggle("on", tipOn);
  }
  function showTip(el) {
    if (!tipOn || el.closest(".q.qhide")) return;
    tipEl.textContent = el.dataset.zh; tipEl.hidden = false;
    const r = el.getBoundingClientRect(), w = tipEl.offsetWidth, h = tipEl.offsetHeight;
    let x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8);
    let y = r.top - h - 8; if (y < 8) y = r.bottom + 8;
    tipEl.style.left = x + "px"; tipEl.style.top = y + "px";
  }
  const hideTip = () => { tipEl.hidden = true; };
  document.addEventListener("mouseover", e => { const t = e.target.closest(".tip"); if (t) showTip(t); });
  document.addEventListener("mouseout", e => { if (e.target.closest(".tip")) hideTip(); });
  document.addEventListener("focusin", e => { const t = e.target.closest(".tip"); if (t) showTip(t); });
  document.addEventListener("focusout", hideTip);
  document.addEventListener("click", e => {
    const t = e.target.closest(".tip");
    if (t) { if (!tipEl.hidden && tipEl.textContent === t.dataset.zh) hideTip(); else showTip(t); } else hideTip();
  });
  window.addEventListener("scroll", hideTip, { passive: true });
  $("#tipToggle").onclick = () => { tipOn = !tipOn; mem.prefs.tips = tipOn; save(); hideTip(); applyPrefs(); };

  /* ---------- helpers ---------- */
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  function chSelect(id, onChange, withStar) {
    const sel = document.createElement("select");
    sel.innerHTML = readyChapters().map(c => '<option value="' + c.id + '">' + esc(chLabel(c.id)) + "</option>").join("") +
      (withStar ? '<option value="exam">考題重點</option>' + (KEYSEC.size ? '<option value="key">★ 重點章節</option>' : "") : "");
    sel.value = id; sel.onchange = () => onChange(sel.value); return sel;
  }
  const secNo = (chId, i) => +chId.replace("ch", "") + "-" + (i + 1);   // section number shown everywhere: 1-1, 1-2, …
  async function loadAll(ids) { return Promise.all(ids.map(loadChapter)); }
  const dayStat = {};

  /* ---------- views ---------- */
  async function viewHome() {
    const ready = readyChapters();
    await loadAll(ready.map(c => c.id));
    app.innerHTML = `
      <div class="pagebar"><h1>資料庫管理 互動學習站</h1></div>
      <p class="lead">依林志偉老師講義整理，附題庫練習。滑鼠移到<span class="tip" data-zh="這就是翻譯提示">虛線底線</span>的字上就會出現中文（手機點一下）；學習記錄只存在你的瀏覽器裡。</p>
      <div class="grid" id="chgrid"></div>`;
    const grid = $("#chgrid");
    CHAPTERS.forEach(c => {
      const d = window.DB && DB[c.id];
      const n = c.id.replace("ch", "");
      const el = document.createElement("div");
      el.className = "card ch" + (c.ready ? "" : " soon");
      if (!c.ready) {
        el.innerHTML = `<div class="num">Chapter ${n}</div><h2>${esc(c.title)}</h2><div class="zh">${esc(c.zh)}</div><div class="stat">整理中，即將推出</div>`;
      } else {
        const rd = d.sections.filter(s => mem.read[s.id]).length;
        const bar = (a, b) => `<div class="bar"><i style="width:${pct(a, b)}%"></i></div>`;
        el.innerHTML = `<div class="num">Chapter ${n}</div><h2>${esc(c.title)}</h2><div class="zh">${esc(c.zh)}</div>
          <div class="chfoot"><div class="stat"><span>閱讀</span>${bar(rd, d.sections.length)}<span>${rd}/${d.sections.length}</span></div><a class="btn primary" href="#/read/${c.id}">重點閱讀</a></div>`;
      }
      grid.appendChild(el);
    });
    const sc = document.createElement("div");
    sc.className = "card ch examcard";
    sc.innerHTML = `<div class="num">Exam</div><h2>考題重點</h2><div class="zh">收錄題庫中參考的小節，集中複習</div>
      <div class="chfoot"><div class="stat"><span>共 ${EXAM.size} 節</span></div><a class="btn primary" href="#/read/exam">開始閱讀</a></div>`;
    grid.appendChild(sc);
    if (KEYSEC.size) {
      const kc = document.createElement("div");
      kc.className = "card ch examcard keycard";
      kc.innerHTML = `<div class="num">Key</div><h2>★ 重點章節</h2><div class="zh">收錄重點題目參考的小節</div>
        <div class="chfoot"><div class="stat"><span>共 ${KEYSEC.size} 節</span></div><a class="btn primary" href="#/read/key">開始閱讀</a></div>`;
      grid.appendChild(kc);
    }
  }

  // 考題重點 = every lecture section some quiz question refers to (build.py lists them per chapter in index.js)
  // 重點題目／重點章節: questions with q.key (= their number on the newest exam paper) and the sections they refer to.
  // While KEY_PENDING is on they have their own quiz range and reading page; once the user has checked them, set it to
  // false: the questions go back into Midterm／Final and the sections into 考題重點 (the ★ in front of the question stays).
  const KEY_PENDING = true;
  const KEYSEC = new Set(KEY_PENDING ? CHAPTERS.flatMap(c => c.key || []) : []);
  const EXAM = new Set(CHAPTERS.flatMap(c => (c.exam || []).concat(KEY_PENDING ? [] : c.key || [])));
  const HOT = sid => EXAM.has(sid) || KEYSEC.has(sid);   // light-yellow section title

  // small "are you sure" bubble next to a button (below it, or above when there is no room below)
  function confirmPop(btn, text, goLabel, onGo) {
    const old = $(".confirm-pop"); if (old) { old.remove(); return; }
    const pop = document.createElement("div");
    pop.className = "confirm-pop"; pop.setAttribute("role", "dialog");
    pop.innerHTML = `<div>${esc(text)}</div><div class="row"><button class="btn" data-a="no">取消</button><button class="btn primary" data-a="go">${esc(goLabel)}</button></div>`;
    document.body.appendChild(pop);
    const r = btn.getBoundingClientRect();
    pop.style.top = (r.bottom + 8 + pop.offsetHeight < innerHeight ? r.bottom + 8 : r.top - 8 - pop.offsetHeight) + "px";
    const x = r.left + r.width / 2 > innerWidth / 2 ? r.right - pop.offsetWidth : r.left;   // grow away from the nearer page edge
    pop.style.left = Math.max(8, Math.min(x, innerWidth - pop.offsetWidth - 8)) + "px";
    const close = () => { pop.remove(); document.removeEventListener("mousedown", outside, true); document.removeEventListener("keydown", esc_); window.removeEventListener("hashchange", close); };
    const outside = ev => { if (!pop.contains(ev.target) && !btn.contains(ev.target)) close(); };
    const esc_ = ev => { if (ev.key === "Escape") close(); };
    pop.addEventListener("click", ev => { const a = ev.target.closest("[data-a]"); if (!a) return; close(); if (a.dataset.a === "go") onGo(); });
    document.addEventListener("mousedown", outside, true); document.addEventListener("keydown", esc_); window.addEventListener("hashchange", close);
    pop.querySelector('[data-a="go"]').focus();
  }

  async function viewRead(id) {
    const ids = readyChapters().map(c => c.id);
    if (id === "star") id = "exam";   // old link of the former 星號重點 page
    if (id === "key" && !KEYSEC.size) id = "exam";
    const examView = id === "exam" || id === "key", SET = id === "key" ? KEYSEC : EXAM;
    if (!examView && (!id || !ids.includes(id))) id = ids[0];
    // secs = [{s, no}]: one chapter, or (考題重點) every section the quiz refers to, in chapter order
    let secs = [];
    if (examView) (await loadAll(ids)).forEach(d => d.sections.forEach((s, i) => { if (SET.has(s.id)) secs.push({ s, no: secNo(d.id, i) }); }));
    else secs = (await loadChapter(id)).sections.map((s, i) => ({ s, no: secNo(id, i) }));
    app.innerHTML = `<div class="pagebar readbar"><h1>重點閱讀</h1><span id="sel"></span><select id="secsel" class="secsel" aria-label="跳到小節"></select></div><div class="reader"><aside><details class="toc-wrap" open><summary>小節目錄</summary><div class="toc" id="toc"></div></details></aside><div id="secs"></div></div>`;
    $("#sel").appendChild(chSelect(id, v => (location.hash = "#/read/" + v), true));
    const toc = $("#toc"), box = $("#secs");
    let curId = null;
    const markCur = () => {
      $$("a.cur", toc).forEach(x => x.classList.remove("cur"));
      const a = curId && toc.querySelector('[data-id="' + curId + '"]'); if (!a) return;
      a.classList.add("cur"); const ss = $("#secsel"); if (ss) ss.value = curId;
      const aside = toc.closest("aside"), r = a.getBoundingClientRect(), ar = aside.getBoundingClientRect();
      if (aside.scrollHeight > aside.clientHeight && (r.top < ar.top || r.bottom > ar.bottom)) aside.scrollTop += r.top - ar.top - 60;
    };
    const refreshToc = () => {
      toc.innerHTML = secs.map(({ s, no }) => `<a href="#" data-id="${s.id}" class="${mem.read[s.id] ? "done" : ""}"><span class="tick">${mem.read[s.id] ? "✓" : ""}</span><span>${no} ${esc(s.title)}</span></a>`).join("");
      $$("a", toc).forEach(a => (a.onclick = e => { e.preventDefault(); document.getElementById(a.dataset.id).scrollIntoView({ behavior: "instant" }); }));
      const ss = $("#secsel");
      ss.innerHTML = secs.map(({ s, no }) => `<option value="${s.id}">${mem.read[s.id] ? "✓ " : ""}${no} ${esc(s.title)}</option>`).join("");
      ss.onchange = () => { const el = document.getElementById(ss.value); if (el) el.scrollIntoView({ behavior: "instant" }); };
      markCur();
    };
    box.innerHTML = secs.map(({ s, no }) => `<section class="sec${HOT(s.id) ? " exam" : ""}" id="${s.id}"><header><h2><span class="secno">${no}</span> ${inline(s.title)}<small>${esc(s.zh)}</small></h2>
      <div class="sec-acts"><button class="learn donebtn ${mem.read[s.id] ? "on" : ""}" data-id="${s.id}" role="switch" aria-checked="${!!mem.read[s.id]}"><i class="dot"></i><span>已讀</span></button></div></header>
      <div class="body">${md(s.body)}</div></section>`).join("");
    $$(".donebtn", box).forEach(b => (b.onclick = () => {
      const k = b.dataset.id; if (mem.read[k]) delete mem.read[k]; else mem.read[k] = 1; save();
      b.classList.toggle("on", !!mem.read[k]); b.setAttribute("aria-checked", !!mem.read[k]); refreshToc();
    }));
    refreshToc(); setHh();
    if ("IntersectionObserver" in window) {
      const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { curId = e.target.id; markCur(); } }), { rootMargin: "-15% 0px -75% 0px" });
      $$(".sec", box).forEach(s => io.observe(s));
    }
  }

  /* popup that shows one lecture section (used by the quiz explanations) */
  const modal = document.createElement("div");
  modal.className = "modal"; modal.hidden = true;
  modal.innerHTML = '<div class="sheet" role="dialog" aria-modal="true"><div class="sheet-head"><b id="mTitle"></b><div class="mh-r"><button class="learn donebtn" id="mDone" role="switch"><i class="dot"></i><span>已讀</span></button><button class="btn" id="mClose" aria-label="關閉">✕</button></div></div><div class="body" id="mBody"></div><div class="sheet-foot"><a class="btn" id="mGo" href="#">到重點閱讀看整章 →</a></div></div>';
  document.body.appendChild(modal);
  const closeSection = () => { modal.hidden = true; document.body.classList.remove("noscroll"); };
  modal.addEventListener("click", e => { if (e.target === modal) closeSection(); });
  $("#mClose", modal).onclick = closeSection;
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !modal.hidden && !$(".confirm-pop")) closeSection(); });
  async function openSection(ch, secId) {
    const d = await loadChapter(ch);
    const i = d.sections.findIndex(s => s.id === secId), s = d.sections[i];
    if (!s) return;
    $("#mTitle", modal).classList.toggle("exam", HOT(secId));   // same light-yellow title as on the reading page
    $("#mTitle", modal).innerHTML = '<span class="secno">' + secNo(ch, i) + "</span> " + inline(s.title) + '<small>' + esc(s.zh) + "</small>";
    $("#mBody", modal).innerHTML = md(s.body);
    // same 已讀 mark as the reading page (mem.read), so ticking it here also shows there
    const done = $("#mDone", modal), drawDone = () => { done.classList.toggle("on", !!mem.read[secId]); done.setAttribute("aria-checked", !!mem.read[secId]); };
    done.onclick = () => { if (mem.read[secId]) delete mem.read[secId]; else mem.read[secId] = 1; save(); drawDone(); };
    drawDone();
    $("#mGo", modal).onclick = e => { e.preventDefault(); confirmPop(e.currentTarget, "要離開題庫，到重點閱讀看整章嗎？", "前往重點閱讀", () => { closeSection(); location.hash = "#/read/" + ch; setTimeout(() => { const el = document.getElementById(secId); if (el) el.scrollIntoView({ behavior: "instant" }); }, 350); }); };
    modal.hidden = false; document.body.classList.add("noscroll"); $(".sheet", modal).scrollTop = 0;
  }

  /* quiz */
  // the quiz is split by exam range, not by chapter: 期中 = Ch1–5, 期末 = the rest
  // two ranges: ★ 重點題目 (q.key, waiting to be checked: sorted by exam number) and the rest; once KEY_PENDING is off
  // there is only one list with every question
  const RANGES = KEY_PENDING ? { key: { label: "★ 重點題目", key: true }, other: { label: "其他題目" } } : { other: { label: "全部題目" } };
  async function viewQuiz(id) {
    if (!RANGES[id]) id = RANGES[mem.prefs.qrange] ? mem.prefs.qrange : Object.keys(RANGES)[0];   // last range used (old mid／final／chNN links land here too)
    if (mem.prefs.qrange !== id) { mem.prefs.qrange = id; save(); }
    const useIds = readyChapters().map(c => c.id);
    const data = await loadAll(useIds);
    const secTitle = {};
    // every chapter's section names (from index.js), since a question can point into another chapter
    CHAPTERS.forEach(c => (c.secs || []).forEach(([sid, t], i) => (secTitle[sid] = secNo(c.id, i) + " " + t)));
    let all = [];
    data.forEach(d => d.questions.forEach(q => all.push(Object.assign({ ch: d.id }, q))));
    const RANK = { mc: 0, short: 1, fill: 2, design: 3 };
    // lecture order first: by the LATEST lecture section the question refers to (= the last 對應講義 link; ch03-s07 -> [3, 7]): a question
    // comes only after everything it needs has been covered, so going through the list never jumps ahead in the lecture;
    // questions on the same section go 單選 → 簡答 → 填空 → 設計 (easy to hard)
    const secKey = q => (q.secs || [q.sec || q.ch + "-s0"]).map(s => s.match(/\d+/g).map(Number)).sort((x, y) => y[0] - x[0] || y[1] - x[1])[0], bySec = (a, b) => { const x = secKey(a), y = secKey(b); return x[0] - y[0] || x[1] - y[1]; };
    all = all.filter(q => RANGES[id].key ? q.key : !(KEY_PENDING && q.key));   // 重點題目 wait in their own range until checked
    all = all.map((q, i) => [q, i]).sort((a, b) => RANGES[id].key ? a[0].key - b[0].key : bySec(a[0], b[0]) || (RANK[a[0].type] ?? 1) - (RANK[b[0].type] ?? 1) || a[1] - b[1]).map(x => x[0]);
    const f = { src: "all" };
    app.innerHTML = `<div class="pagebar quizbar"><h1>題庫</h1><span id="sel"></span><div class="qfilters" id="filters"></div></div><div class="qwrap" id="qbox"></div>`;
    const rsel = document.createElement("select");
    rsel.setAttribute("aria-label", "考試範圍");
    rsel.innerHTML = Object.entries(RANGES).map(([k, r]) => `<option value="${k}">${r.label}</option>`).join("");
    rsel.value = id; rsel.onchange = () => (location.hash = "#/quiz/" + rsel.value);
    $("#sel").appendChild(rsel);
    let list = [], pos = 0;
    const TYPES = { mc: "單選", short: "簡答", fill: "填空", design: "設計" };
    function drawFilters() {
      // the first option of each dropdown is the category name itself (= no filter), so it is clear what the dropdown is for
      const sel = (k, label, opts) => `<select class="fsel ${f[k] !== "all" ? "on" : ""}" data-k="${k}" aria-label="${label}"><option value="all">${label}</option>` +
        opts.map(([v, l]) => `<option value="${v}" ${f[k] === v ? "selected" : ""}>${l}</option>`).join("") + "</select>";
      $("#filters").innerHTML = sel("src", "全部題目", [["todo", "未學題目"], ["learned", "已學題目"]]);
      $$("#filters .fsel").forEach(b => (b.onchange = () => { f[b.dataset.k] = b.value; apply(true); }));
    }
    function apply(keep) {
      const PICK = { all: () => true, learned: q => !!mem.learned[q.id], todo: q => !mem.learned[q.id] };
      list = all.filter(q => (PICK[f.src] || PICK.all)(q));
      pos = 0; drawFilters(); drawQ();
    }
    function drawQ() {
      keyHandler = null;
      const box = $("#qbox");
      if (!list.length) { box.innerHTML = `<div class="card empty">這個條件下沒有題目。${all.length ? ({ learned: "還沒有已學的題目：會了的題目按左上角的「學會」，之後就能用「已學題目」篩選。", todo: "這個範圍的題目都學會了 🎉" }[f.src] || "換個篩選看看。") : "這個範圍的題庫還在整理中。"}</div>`; return; }
      const q = list[pos];
      const nav = `<div class="progress"><button class="btn" id="prev" ${pos ? "" : "disabled"}>上一題</button><span>第 ${pos + 1} / ${list.length} 題</span><button class="btn primary" id="nextq" ${pos < list.length - 1 ? "" : "disabled"}>下一題</button></div>`;
      let inner = `<div class="meta"><button class="learn ${mem.learned[q.id] ? "on" : ""}" id="learnbtn" role="switch" aria-checked="${!!mem.learned[q.id]}"><i class="dot"></i><span>學會</span></button><span class="tag">${TYPES[q.type] || q.type}</span></div>`;
      let stemHtml = q.type === "fill" ? fillStem(q) : (/\n|!\[/.test(q.q) ? md(q.q) : inline(q.q));
      if (q.key) { const st = '<span class="kstar" title="重點題目">★</span>'; stemHtml = /^<(p|div class="ln")>/.test(stemHtml) ? stemHtml.replace(/^(<[^>]+>)/, "$1" + st) : st + stemHtml; }
      inner += `<div class="stem ${/\n|!\[/.test(q.q) ? "md body" : ""}" id="stem">${stemHtml}</div>` +
        // the question's Chinese: hidden until the question is answered (CSS: .q.qhide .zh-after)
        (typeof q.q_zh === "string" ? `<div class="stem-zh zh-after">${q.q_zh.split("\n").map(esc).join("<br>")}</div>` : "") + `<div id="ans"></div>`;
      box.innerHTML = `<div class="card q qhide">${inner}</div>` + nav;
      // q_zh as [[anchor, zh], ...]: each Chinese line goes right under the paragraph / list item / line that contains anchor
      if (Array.isArray(q.q_zh)) {
        const stem = $("#stem"), blocks = $$("p, li, .ln", stem);
        q.q_zh.forEach(([a, zh]) => (blocks.find(b => b.textContent.includes(a)) || stem).insertAdjacentHTML("beforeend", `<span class="zh-line zh-after">${esc(zh)}</span>`));
      }
      $("#prev").onclick = () => { pos--; drawQ(); }; $("#nextq").onclick = () => { pos++; drawQ(); };
      $("#learnbtn").onclick = () => {
        if (mem.learned[q.id]) delete mem.learned[q.id]; else mem.learned[q.id] = 1;
        save(); const on = !!mem.learned[q.id], b = $("#learnbtn");
        b.classList.toggle("on", on); b.setAttribute("aria-checked", on);
      };
      const ans = $("#ans"), unhide = () => $(".q", box).classList.remove("qhide");
      // 對應講義: every section the answer uses (q.secs), shown in section-number order; each opens its own popup
      const link = () => {
        const key = sid => sid.match(/\d+/g).map(Number);   // ch04-s16 -> [4, 16]: list in lecture order
        const ss = (q.secs || (q.sec ? [q.sec] : [])).filter(sid => secTitle[sid]).sort((a, b) => key(a)[0] - key(b)[0] || key(a)[1] - key(b)[1]);
        return ss.length ? `<div class="src-link">📖 對應講義：${ss.map(sid => `<a href="#" data-ch="${sid.split("-")[0]}" data-sec="${sid}">${esc(secTitle[sid])}</a>`).join("<span class=\"sep\">、</span>")}</div>` : "";
      };
      if (q.type === "mc") {
        const order = q.opts.map((_, i) => i);
        if (!q.opts.some(o => /(^|[^A-Za-z])[A-G] (and|or|&) [A-G]([^A-Za-z]|$)|\b(above|these)\b|以上/i.test(o.replace(/\{\{[^|}]*\|/g, ""))))
          for (let k = order.length - 1; k > 0; k--) { const r = Math.floor(Math.random() * (k + 1)); [order[k], order[r]] = [order[r], order[k]]; }
        const ansPos = order.indexOf(q.ans);   // where the right answer ended up
        ans.innerHTML = `<div class="opts">${order.map((o, i) => `<button class="opt" data-i="${i}"><span class="l">${"ABCDEFG"[i]}</span><span>${q.opts[o].split("\n").map(inline).join("<br>")}${q.opts_zh && q.opts_zh[o] ? `<span class="opt-zh zh-after">${esc(q.opts_zh[o])}</span>` : ""}</span></button>`).join("")}</div><div id="exp"></div>`;
        $$(".opt", ans).forEach(b => (b.onclick = () => {
          if (b.classList.contains("locked")) return;
          unhide();
          const i = +b.dataset.i, ok = i === ansPos;
          $$(".opt", ans).forEach((x, j) => { x.classList.add("locked"); if (j === ansPos) x.classList.add("right"); });
          if (!ok) b.classList.add("wrong");
          $("#exp").innerHTML = `<div class="explain ${ok ? "ok" : "bad"}"><b>${ok ? "答對了" : "答案是 " + "ABCDEFG"[ansPos]}</b>${q.why ? "<br>" + inline(q.why) : ""}</div>` + link();
        }));
      } else if (q.type === "fill") {
        ans.innerHTML = `<div class="row" style="margin-top:12px"><button class="btn primary" id="chk">對答案</button><button class="btn" id="show">看答案</button></div><div id="exp"></div>`;
        const inputs = $$(".fillline input", $("#stem"));
        const norm = s => s.trim().replace(/\s+/g, " ").replace(/;$/, "").toLowerCase();
        $("#chk").onclick = () => {
          unhide();
          let all_ok = true;
          inputs.forEach((inp, i) => { const ok = q.blanks[i].some(a => norm(a) === norm(inp.value)); inp.classList.toggle("right", ok); inp.classList.toggle("wrong", !ok); if (!ok) all_ok = false; });
          $("#exp").innerHTML = `<div class="explain ${all_ok ? "ok" : "bad"}"><b>${all_ok ? "全對" : "有空格不對"}</b>${all_ok ? "" : "<br>參考答案：<code>" + esc(q.blanks.map(b => b[0]).join(" ｜ ")) + "</code>"}${q.why ? "<br>" + inline(q.why) : ""}</div>` + link();
        };
        $("#show").onclick = () => { unhide(); inputs.forEach((inp, i) => (inp.value = q.blanks[i][0])); };
      } else { // short, design
        ans.innerHTML = `<div class="row" style="margin-top:12px"><button class="btn primary" id="reveal">看參考答案</button></div><div id="exp"></div>`;
        const reveal = () => {
          unhide();
          $("#exp").innerHTML = `<div class="explain body">${q.img ? `<figure><img src="${esc(q.img)}" alt="參考答案"></figure>` : ""}${md(q.a || "")}</div>` + link();
        };
        $("#reveal").onclick = reveal;
        keyHandler = e => { if (e.key === " " && !e.target.matches("input,textarea,select,button")) { e.preventDefault(); reveal(); } };
      }
      // the "對應講義" link is added after answering, so listen on the box instead of the link itself
      box.onclick = e => { const im = e.target.closest(".q img"); if (im) { im.classList.toggle("zoom"); return; } const a = e.target.closest(".src-link a"); if (a) { e.preventDefault(); openSection(a.dataset.ch, a.dataset.sec); } };
    }
    function fillStem(q) {
      let k = -1;
      // keep the exam's line breaks and the indent of SQL lines (the stem is not rendered as markdown)
      return q.q.split("\n").map(l => l.trim() ? `<div class="ln">${"&nbsp;".repeat(l.match(/^ */)[0].length) + inline(l.trimStart())}</div>` : '<div class="ln gap"></div>').join("")
        .replace(/___/g, () => { k++; return `<span class="fillline"><input type="text" autocomplete="off" aria-label="blank ${k + 1}"></span>`; });
    }
    apply();
  }

  /* ---------- router ---------- */
  let keyHandler = null;
  document.addEventListener("keydown", e => keyHandler && keyHandler(e));
  async function route() {
    keyHandler = null; hideTip();
    const [, r = "", arg] = location.hash.replace(/^#/, "").split("/");
    $$("#nav a").forEach(a => a.classList.toggle("on", a.dataset.r === (r || "home")));
    app.innerHTML = '<div class="empty">載入中…</div>'; app.className = r === "read" ? "read" : "";
    try {
      if (r === "read") await viewRead(arg);
      else if (r === "cards") { location.replace("#/quiz/" + (arg || "")); return; }
      else if (r === "quiz") await viewQuiz(arg);
      else await viewHome();
    } catch (e) { app.innerHTML = '<div class="msg err">發生錯誤：' + esc(e.message) + "</div>"; console.error(e); }
    window.scrollTo(0, 0);
  }
  const setHh = () => { const t = $(".top"), st = document.documentElement.style; st.setProperty("--hh", (getComputedStyle(t).position === "sticky" ? t.getBoundingClientRect().height : 0) + "px"); const rb = $(".pagebar"); if (rb) st.setProperty("--rbh", rb.getBoundingClientRect().height + "px"); };
  window.addEventListener("resize", setHh); window.addEventListener("load", setHh); setHh();
  window.addEventListener("hashchange", route);
  applyPrefs();
  route();
})();
