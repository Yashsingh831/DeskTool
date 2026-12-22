// Diagram layout engine for Show. Works in the browser (window.Diagram) and in Node (require).
// Pure and deterministic: {layout, items, style} plus a box size in reference units (1 unit = 1 pt,
// so a full 16:9 slide is 960 x 540) gives one font size and a list of pieces to draw.
//
// Pieces, all in the element's own reference units with the origin at its top-left:
//   box     roundRect at x,y,w,h, with text.
//   arrow   rightArrow at x,y,w,h, pointing right (process).
//   arc     short clockwise arrow along the cycle ring. points = [start, mid, end] on the ring,
//           x,y,w,h = their bounding box, rot = direction of travel at mid in degrees (0 = right, clockwise).
//   line    elbow connector. points = [from bottom, down, across, to top]; x,y,w,h = bounding box.
//           arrow: true puts an arrowhead at the last point (process row link); otherwise no arrowheads.
//   band    pyramid band. points = its corners clockwise from top-left (3 for the top 'triangle',
//           4 for a 'trapezoid'); x,y,w,h = bounding box, with the bottom edge as wide as w.
//   circle  ellipse with w === h and alpha 0.5, with text (venn). lx, ly = its label's centre, pushed out from the diagram centre.
//   text    plain text with no fill: venn items past the fourth, joined with " · ".
// Text: draw wrapText(p.text, q, textRect(p).w) as lines centred in textRect(p), line height 1.2*q,
// clipped to that rect, where q = p.pt if the piece has its own pt, else the result's pt.
// textRect already takes off the padding.
(function (root) {
  const LAYOUTS = ['list', 'process', 'cycle', 'hierarchy', 'pyramid', 'venn'];
  const STYLES = ['accent', 'colourful', 'outline'];
  const MAX_ITEMS = 30, MAX_TEXT = 200, MAX_LEVEL = 3;
  const CHAR = 0.55, LINE = 1.2, PT_MAX = 28, PT_MIN = 8, PAD = 6;
  const DARK = '#1f1f1f', LIGHT = '#ffffff';
  const pos = v => Math.max(0, v);

  // The first item is level 0, a jump is clamped to previous + 1, and deeper than 3 becomes 3.
  function fixLevels(raw) {
    let prev = -1;
    return raw.map(r => (prev = Math.min(MAX_LEVEL, prev + 1, Math.max(0, r - raw[0]))));
  }

  // One tab or 2 spaces is one level.
  function parseItems(text) {
    const raw = [], texts = [];
    let dropped = 0;
    for (const line of String(text ?? '').split(/\r\n|\r|\n/)) {
      const t = line.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim(); // tab stays: it indents
      if (!t) continue;
      if (texts.length >= MAX_ITEMS) { dropped++; continue; }
      let u = 0;
      for (const ch of line) { if (ch === '\t') u += 2; else if (ch === ' ') u++; else break; }
      raw.push(Math.floor(u / 2));
      texts.push(t.slice(0, MAX_TEXT));
    }
    const lv = fixLevels(raw);
    return { items: texts.map((t, i) => ({ text: t, level: lv[i] })), dropped };
  }

  const itemsToText = items => items.map(i => '  '.repeat(i.level) + i.text).join('\n');

  // The sanitiser for diagrams read from files. Never mutates its input.
  function normDiagram(d) {
    if (!d || typeof d !== 'object' || !LAYOUTS.includes(d.layout) || !STYLES.includes(d.style)) return null;
    const raw = [], texts = [];
    for (const it of Array.isArray(d.items) ? d.items : []) {
      if (texts.length >= MAX_ITEMS) break;
      if (!it || typeof it.text !== 'string') continue;
      const t = it.text.replace(/\s+/g, ' ').replace(/[\u0000-\u001f]/g, '').trim().slice(0, MAX_TEXT);
      if (!t) continue;
      const l = Number(it.level);
      raw.push(Number.isNaN(l) ? 0 : Math.min(MAX_LEVEL, Math.max(0, Math.floor(l))));
      texts.push(t);
    }
    const lv = fixLevels(raw);
    return { layout: d.layout, items: texts.map((t, i) => ({ text: t, level: lv[i] })), style: d.style };
  }

  // Greedy word wrap at an estimated 0.55 em per character. width is the inner width (padding already off).
  // A word longer than a line is broken by characters.
  function wrapText(text, pt, width) {
    const max = Math.max(1, Math.floor((pos(width) + 1e-9) / (CHAR * pt)));
    const lines = [];
    let cur = '';
    for (let w of String(text).split(/\s+/).filter(Boolean)) {
      while (w.length > max) {
        if (cur) { lines.push(cur); cur = ''; }
        lines.push(w.slice(0, max));
        w = w.slice(max);
      }
      if (!w) continue;
      if (!cur) cur = w;
      else if (cur.length + 1 + w.length <= max) cur += ' ' + w;
      else { lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    return lines;
  }

  // Bands use the middle half of their base width:
  // a trapezoid is at least that wide at its top; the top triangle only from mid-height down, so its
  // rect is the lower half. Plain text has no vertical padding.
  function textRect(p) {
    if (p.kind === 'circle') {
      // Up to 0.65 D wide, around the label centre, with every corner inside the circle.
      const R = p.w / 2, cx = p.x + R, cy = p.y + R, lx = p.lx ?? cx, ly = p.ly ?? cy, ax = Math.abs(lx - cx), ay = Math.abs(ly - cy);
      const w = pos(Math.min(1.3 * R, 2 * (0.92 * R - ax))), h = pos(2 * (Math.sqrt(pos(R * R - (ax + w / 2) ** 2)) - ay));
      return { x: lx - w / 2 + PAD, y: ly - h / 2 + PAD, w: pos(w - 2 * PAD), h: pos(h - 2 * PAD) };
    }
    const w = p.w * (p.kind === 'band' ? 0.5 : 1), tri = p.shape === 'triangle', h = tri ? p.h / 2 : p.h;
    const py = p.kind === 'text' ? 0 : PAD;
    return { x: p.x + (p.w - w) / 2 + PAD, y: p.y + (tri ? p.h - h : (p.h - h) / 2) + py, w: pos(w - 2 * PAD), h: pos(h - 2 * py) };
  }

  function fits(text, pt, r) {
    if (r.w < CHAR * pt) return false;
    const lines = wrapText(text, pt, r.w);
    return lines.length * LINE * pt <= r.h + 1e-9 && lines.every(l => l.length * CHAR * pt <= r.w + 1e-9);
  }

  const hex = (c, fb) => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : fb);
  const lum = h => [1, 3, 5].reduce((s, i, k) => {
    const v = parseInt(h.slice(i, i + 2), 16) / 255;
    return s + [0.2126, 0.7152, 0.0722][k] * (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  }, 0);
  const onFill = f => { const L = lum(f) + 0.05; return 1.05 / L >= L / (lum(DARK) + 0.05) ? LIGHT : DARK; };

  const box = (x, y, w, h, text, ci) => ({ kind: 'box', shape: 'roundRect', x, y, w, h, text, ci });
  const bbox = pts => {
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  };

  function list(items, W, H, g) {
    const n = items.length, cols = n > 8 ? 2 : 1, rows = Math.ceil(n / cols);
    const w = pos((W - g * (cols + 1)) / cols), h = pos((H - g * (rows + 1)) / rows);
    return items.map((it, i) => box(g + Math.floor(i / rows) * (w + g), g + (i % rows) * (h + g), w, h, it.text, i));
  }

  // One row of boxes with arrows in half-box gaps; past 6 items, two rows, each read left to right.
  function processL(items, W, H, g) {
    const n = items.length, rows = n > 6 ? 2 : 1, per = Math.ceil(n / rows);
    const u = pos(W - 2 * g) / (per + (per - 1) * 0.5);
    const rowH = pos(H - g * (rows + 1)) / rows, bh = Math.min(rowH, u);
    const out = [];
    items.forEach((it, i) => {
      const k = i % per, x = g + k * 1.5 * u, y = g + Math.floor(i / per) * (rowH + g) + (rowH - bh) / 2;
      if (k > 0) {
        const ah = Math.min(bh * 0.6, u * 0.3);
        out.push({ kind: 'arrow', shape: 'rightArrow', x: x - 0.4 * u, y: y + (bh - ah) / 2, w: 0.3 * u, h: ah });
      } else if (i > 0) {
        // Row link: from the bottom of row 1's last box, down, across, and into row 2's first box.
        const x1 = g + (per - 1) * 1.5 * u + u / 2, y1 = y - (rowH - bh) - g, ym = (y1 + y) / 2, x2 = x + u / 2;
        const points = [[x1, y1], [x1, ym], [x2, ym], [x2, y]];
        out.push({ kind: 'line', ...bbox(points), points, arrow: true });
      }
      out.push(box(x, y, u, bh, it.text, i));
    });
    return out;
  }

  // Box centres on one ring, sized so neighbours keep a gap; the ring fits the shorter side.
  function cycle(items, W, H, g) {
    const n = items.length, cx = W / 2, cy = H / 2, r0 = pos(Math.min(W, H) / 2 - g);
    const s = Math.sin(Math.PI / n);
    const b = n > 1 ? Math.min(r0 * 0.9, (2 * r0 * s) / (1.7 + s)) : r0 * 1.2;
    const R = n > 1 ? r0 - b / 2 : 0, step = (2 * Math.PI) / n;
    const at = (a, r = R) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    const out = [];
    if (n > 1) {
      const d = Math.min(step * 0.42, Math.asin(Math.min(1, (0.62 * b) / (R || 1)))); // arc ends clear the boxes
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + i * step, mid = a + step / 2;
        const points = [at(a + d), at(mid), at(a + step - d)];
        const rot = (((mid * 180) / Math.PI + 90) % 360 + 360) % 360;
        out.push({ kind: 'arc', ...bbox(points), rot, points });
      }
    }
    items.forEach((it, i) => {
      const [x, y] = at(-Math.PI / 2 + i * step);
      out.push(box(x - b / 2, y - 0.3 * b, b, 0.6 * b, it.text, i));
    });
    return out;
  }

  // Tidy top-down tree: leaves evenly spaced, parents centred over their children, rows evenly spaced.
  function hierarchy(items, W, H, g) {
    const n = items.length, parent = [], depth = [], kids = items.map(() => []);
    items.forEach((it, i) => {
      let p = i - 1;
      while (p >= 0 && items[p].level >= it.level) p--;
      parent[i] = p; depth[i] = p < 0 ? 0 : depth[p] + 1;
      if (p >= 0) kids[p].push(i);
    });
    const leaves = kids.filter(k => !k.length).length, slot = pos(W - 2 * g) / leaves;
    const cxs = [];
    let leaf = 0;
    for (let i = 0; i < n; i++) if (!kids[i].length) cxs[i] = g + (leaf++ + 0.5) * slot;
    for (let i = n - 1; i >= 0; i--) if (kids[i].length) cxs[i] = (cxs[kids[i][0]] + cxs[kids[i][kids[i].length - 1]]) / 2;
    const rowStep = pos(H - 2 * g) / (Math.max(...depth) + 1), bh = rowStep * 0.6, bw = slot * 0.88;
    const top = i => g + depth[i] * rowStep;
    // Colour by top-level branch: roots take colour 0, each child of a root and its subtree the next colour.
    const heads = items.map((_, i) => i).filter(i => depth[i] === 1);
    const branch = i => { while (depth[i] > 1) i = parent[i]; return depth[i] ? heads.indexOf(i) + 1 : 0; };
    const out = [];
    for (let i = 0; i < n; i++) {
      const p = parent[i];
      if (p < 0) continue;
      const x1 = cxs[p], y1 = top(p) + bh, ym = y1 + (rowStep - bh) / 2, x2 = cxs[i], y2 = top(i);
      const points = [[x1, y1], [x1, ym], [x2, ym], [x2, y2]];
      out.push({ kind: 'line', ...bbox(points), points });
    }
    items.forEach((it, i) => out.push(box(cxs[i] - bw / 2, top(i), bw, bh, it.text, branch(i))));
    return out;
  }

  // Bands cut from one triangle, the first item at the top. The apex is APEX times as tall as the others, so its
  // narrow text room does not set a tiny pt for every band.
  const APEX = 1.8;
  function pyramid(items, W, H, g) {
    const n = items.length, Ht = pos(H - 2 * g), Bw = pos(W - 2 * g), cx = W / 2, gap = g * 0.5;
    const bh = pos(Ht - gap * (n - 1)) / (n - 1 + APEX), wAt = y => (Ht ? (Bw * (y - g)) / Ht : 0);
    return items.map((it, i) => {
      const yt = g + (i ? APEX * bh + gap + (i - 1) * (bh + gap) : 0), yb = yt + (i ? bh : APEX * bh), wt = wAt(yt), wb = wAt(yb);
      const points = i ? [[cx - wt / 2, yt], [cx + wt / 2, yt], [cx + wb / 2, yb], [cx - wb / 2, yb]] : [[cx, yt], [cx + wb / 2, yb], [cx - wb / 2, yb]];
      return { kind: 'band', shape: i ? 'trapezoid' : 'triangle', x: cx - wb / 2, y: yt, w: wb, h: yb - yt, points, text: it.text, ci: i };
    });
  }

  // Circle centres in units of the diameter, for 1 to 4 circles.
  const ring = (k, rc) => Array.from({ length: k }, (_, i) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / k; return [rc * Math.cos(a), rc * Math.sin(a)]; });
  const VENN = [[[0, 0]], [[-0.3, 0], [0.3, 0]], ring(3, 0.3), ring(4, 0.33)];

  function venn(items, W, H, g) {
    const shown = items.slice(0, 4), extra = items.slice(4);
    const listH = extra.length ? H * 0.25 : 0; // fixed, so more overflow never shrinks the circles
    const o = VENN[shown.length - 1];
    const minX = Math.min(...o.map(p => p[0])) - 0.5, maxX = Math.max(...o.map(p => p[0])) + 0.5;
    const minY = Math.min(...o.map(p => p[1])) - 0.5, maxY = Math.max(...o.map(p => p[1])) + 0.5;
    const Wc = pos(W - 2 * g), Hc = pos(H - listH - 2 * g), D = Math.min(Wc / (maxX - minX), Hc / (maxY - minY));
    const ox = W / 2 - ((minX + maxX) / 2) * D, oy = g + Hc / 2 - ((minY + maxY) / 2) * D;
    // Each label sits 0.2 D further out from the diagram centre than its circle's centre (lx, ly: the label centre).
    const out = shown.map((it, i) => {
      const [u, v] = o[i], r = Math.hypot(u, v), k = r ? 0.2 / r : 0;
      return { kind: 'circle', shape: 'ellipse', x: ox + (u - 0.5) * D, y: oy + (v - 0.5) * D, w: D, h: D, lx: ox + u * D * (1 + k), ly: oy + v * D * (1 + k), alpha: 0.5, text: it.text, ci: i };
    });
    if (extra.length) out.push({ kind: 'text', x: g, y: H - listH, w: Wc, h: pos(listH - g), text: extra.map(it => it.text).join(' · ') });
    return out;
  }

  const LAYOUT = { list, process: processL, cycle, hierarchy, pyramid, venn };

  function layoutDiagram(d, W, H, colors) {
    const dg = normDiagram(d);
    if (!dg) return { pt: PT_MIN, pieces: [] };
    if (!dg.items.length) return { pt: PT_MAX, pieces: [] };
    W = Number.isFinite(+W) ? pos(+W) : 0; H = Number.isFinite(+H) ? pos(+H) : 0;
    const c = colors || {};
    const accent = hex(c.accent, '#b7472a'), text = hex(c.text, '#262626');
    const pal = (Array.isArray(c.palette) ? c.palette : []).map(p => hex(p, null)).filter(Boolean);
    const outline = dg.style === 'outline';
    const pieces = LAYOUT[dg.layout](dg.items, W, H, Math.min(W, H) * 0.04);
    for (const p of pieces) {
      if (p.kind === 'text') Object.assign(p, { fill: null, stroke: null, color: text });
      else if (p.kind === 'line') Object.assign(p, { fill: null, stroke: accent });
      else if (p.kind === 'arrow' || p.kind === 'arc') Object.assign(p, outline ? { fill: null, stroke: accent } : { fill: accent, stroke: null });
      else {
        const fill = outline ? null : dg.style === 'colourful' && pal.length ? pal[p.ci % pal.length] : accent;
        // Venn circles are translucent over the slide, so their labels use the deck text colour.
        Object.assign(p, { fill, stroke: outline ? accent : null, color: outline || p.kind === 'circle' ? text : onFill(fill) });
        delete p.ci;
      }
    }
    // Plain text pieces (venn overflow) get their own pt, so they never shrink the shapes' text.
    const labelled = pieces.filter(p => p.text && p.kind !== 'text');
    let pt = PT_MAX;
    while (pt > PT_MIN && !labelled.every(p => fits(p.text, pt, textRect(p)))) pt--;
    for (const p of pieces) if (p.kind === 'text') {
      p.pt = pt;
      while (p.pt > PT_MIN && !fits(p.text, p.pt, textRect(p))) p.pt--;
    }
    return { pt, pieces };
  }

  const api = { LAYOUTS, STYLES, parseItems, itemsToText, normDiagram, layoutDiagram, wrapText, textRect };
  if (typeof module !== 'undefined') module.exports = api; else root.Diagram = api;
})(this);
