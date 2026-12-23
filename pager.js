// Pagination engine for one contenteditable flow. It measures where each sheet's text area ends and inserts
// non-editable gap elements (class "pg") there, so the flow lands on separate sheets drawn behind it.
// Gaps are layout only: anything that reads the document must use cleanHTML/cleanText (or strip first).
// Sheet k's text area spans [k·pitch, k·pitch + textH] in #page coordinates, unzoomed CSS px.
// After an edit, paginate({from, untilSheet}) redoes the sheets from the edit through the last one on screen at once and
// the rest in idle slices; done() runs when everything is paginated (pending is true until then).
// With N > 1 columns (#page.cols, every gap a top-level column spanner) colsPass() measures sheets on a copy (see there), through untilSheet now and the rest in idle slices.
const Pager = {
  create(page, done = () => {}) {
    let textH = 0, pitch = 0, cols = 1, colGap = 0, n = 1, k = 0, z = 1, width = 0, box = null, cp = null, held = null, seams = new Set(), cn = 0, colMismatch = 0, less = new WeakMap();
    let cur = null, stale = new Set(), made = null, lifted = null, seen = [], watch = null, guard = 0, job = 0, pending = false, waiters = [], gapCount = -1, lastSyncMs = 0;
    // A gap is ours: a div/span/li/tr (the only tags gap() makes) with class pg, not editable and empty, no image or other element inside (as gap() makes it, and as a clone, relay() or undo puts it back).
    // A user's element with class pg is not one, and scrub() takes the class off it.
    const isGap = node => node?.nodeType === 1 && /^(DIV|SPAN|LI|TR)$/.test(node.tagName) && node.classList.contains('pg') && node.getAttribute('contenteditable') === 'false' && !node.textContent && !node.querySelector(':not(td)'); // td: a table gap's one cell
    const gaps = (root = page) => [...root.querySelectorAll('.pg')].filter(isGap);
    // Edits since the last pass (our own gap writes aside): records come to the callback at each microtask checkpoint.
    const user = rs => rs.some(r => !(r.type === 'attributes' ? isGap(r.target) || r.target === page /* cleanText's nogaps */ : r.type === 'childList' && [...r.addedNodes, ...r.removedNodes].every(isGap)));
    let edited = false;
    const edits = new MutationObserver(rs => { edited ||= user(rs); });
    edits.observe(page, { subtree: true, childList: true, characterData: true, attributes: true });
    // CSS zoom on an ancestor: rects come back zoomed, style lengths are unzoomed.
    const zoomOf = () => { let f = 1; for (let e = page; e; e = e.parentElement) f *= parseFloat(getComputedStyle(e).zoom) || 1; return f; };
    const y = v => (v - page.getBoundingClientRect().top) / z; // live page top, never cached
    const top = el => y(el.getBoundingClientRect().top);
    const lim = () => k * pitch + textH, nextTop = () => (k + 1) * pitch;
    const gap = (h, tag) => { const g = document.createElement(tag); g.className = 'pg'; g.contentEditable = 'false'; g.style.height = Math.max(0, h) + 'px'; made?.push(g); return g; };

    // Visual lines of a block on the current sheet: [{top, bottom}].
    function lines(b) {
      const r = document.createRange(); r.selectNodeContents(b);
      const out = [];
      for (const q of r.getClientRects()) {
        if (q.height === 0) continue;
        const t = y(q.top), bt = y(q.bottom), last = out[out.length - 1];
        if (last && t < last.bottom - 2) { last.bottom = Math.max(last.bottom, bt); continue; }
        out.push({ top: t, bottom: bt });
      }
      return out.filter(l => l.top >= k * pitch - 1); // lines (and earlier gaps) on previous sheets don't count
    }
    // DOM position of the first character (or image) whose box starts at or below lineTop.
    function posAt(b, lineTop) {
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT), r = document.createRange();
      for (let nd = w.nextNode(); nd; nd = w.nextNode()) {
        if (nd.nodeType === 1) { if (nd.tagName === 'IMG' && top(nd) >= lineTop - 1) return [nd.parentNode, [...nd.parentNode.childNodes].indexOf(nd)]; continue; }
        // Text in an inline non-editable element (a mail-merge field, a citation) is one piece: a gap goes before it, never inside.
        const ne = nd.parentElement.closest('[contenteditable="false"]');
        if (ne && ne !== b && b.contains(ne)) { if (top(ne) >= lineTop - 1) return [ne.parentNode, [...ne.parentNode.childNodes].indexOf(ne)]; continue; }
        r.selectNodeContents(nd); if (y(r.getBoundingClientRect().bottom) <= lineTop + 1) continue;
        let lo = 0, hi = nd.length;
        while (lo < hi) { const m = (lo + hi) >> 1; r.setStart(nd, m); r.setEnd(nd, m + 1); const c = r.getClientRects()[0]; (c && y(c.top) >= lineTop - 1) ? hi = m : lo = m + 1; }
        if (lo < nd.length) return [nd, lo];
      }
      return null;
    }
    // Top of what follows a gap (NaN if it has no box); a gap is right when that is exactly a sheet top.
    function startOf(after) {
      if (after.nodeType === 1) return top(after);
      const r = document.createRange(); r.setStart(after, 0); r.setEnd(after, Math.min(1, after.length)); const q = r.getClientRects()[0];
      return q ? y(q.top) : NaN;
    }
    const afterOf = g => (g.tagName === 'SPAN' ? g.nextSibling : g.nextElementSibling);
    const endOf = g => { const a = afterOf(g); return a ? startOf(a) : NaN; };
    const aligned = g => { const t = endOf(g); return Math.abs(t - Math.round(t / pitch) * pitch) < 1; };
    // Layout shifts a little after an insert (margins stop collapsing): correct the gap so `after` starts exactly at the next sheet top.
    function settle(g, after) {
      for (let i = 0; i < 2; i++) {
        const t = startOf(after); if (isNaN(t)) return;
        const d = nextTop() - t; if (Math.abs(d) < 0.5) return;
        g.style.height = Math.max(0, parseFloat(g.style.height) + d) + 'px';
      }
    }
    // Move b (with the list it opens and the headings right before it) to the next sheet; false if it already starts this sheet.
    function push(b) {
      let t = b;
      while (t.parentElement !== page && /^(UL|OL)$/.test(t.parentElement.tagName) && !t.previousElementSibling) t = t.parentElement;
      for (let p = t.previousElementSibling; p && /^H[1-4]$/.test(p.tagName) && !p.classList.contains('title') && top(p) >= k * pitch - 1; p = p.previousElementSibling) t = p;
      const tt = top(t);
      if (tt <= k * pitch + 1) return false; // taller than a text area: let it overflow
      const g = gap(nextTop() - tt, t.tagName === 'LI' ? 'li' : 'div'); t.before(g); settle(g, t); return true;
    }
    // b crosses the end of sheet k: split it or push it whole. True when a gap was inserted.
    function breakBlock(b) {
      if (b.tagName === 'TABLE') {
        const rows = [...b.rows].filter(r => !isGap(r)), i = rows.findIndex(r => y(r.getBoundingClientRect().bottom) > lim());
        if (i <= 0) return push(b);
        const rt = top(rows[i]);
        if (rt <= k * pitch + 1) return false; // shortcut: a row taller than a text area overflows and the rest of that table is not split; split inside rows if that ever matters
        const tr = gap(0, 'tr'), td = tr.insertCell();
        td.colSpan = Math.max(...rows.map(r => [...r.cells].reduce((a, c) => a + c.colSpan, 0)));
        tr.style.height = ''; td.style.height = (nextTop() - rt) + 'px';
        rows[i].before(tr); settle(td, rows[i]); return true;
      }
      if (/^(UL|OL|BLOCKQUOTE|DIV)$/.test(b.tagName) && b.children.length) {
        for (const c of b.children) if (!isGap(c) && y(c.getBoundingClientRect().bottom) > lim()) return breakBlock(c);
      }
      if (b.parentElement?.classList.contains('bib') && push(b)) return true; // a bibliography entry moves to the next sheet whole; one taller than a sheet splits by lines
      const ls = lines(b);
      let i = ls.findIndex(l => l.bottom > lim());
      if (i < 0) return false;                       // only padding/margin crosses
      if (ls.length - i < 2) i = ls.length - 2;      // widow: carry at least 2 lines over
      if (i < 2) return push(b);                     // orphan: leave at least 2 lines behind
      const pos = posAt(b, ls[i].top);
      if (!pos) return false;
      let [node, off] = pos; const g = gap(nextTop() - ls[i].top, 'span');
      if (node.nodeType === 3) { if (off > 0) node = node.splitText(off); node.before(g); } else node.insertBefore(g, node.childNodes[off] || null);
      if (g.nextSibling) settle(g, g.nextSibling);
      return true;
    }

    function strip(from) { cancel(); cur = cp = null; seams.clear(); stale = new Set(); pending = false; waiters.splice(0).forEach(r => r()); unpaginate(from); }
    function unpaginate(from = 0) {
      z = zoomOf();
      const gone = gaps().filter(g => !from || y(g.getBoundingClientRect().bottom) > from * pitch + 1), ps = new Set();
      gone.forEach(g => { ps.add(g.parentNode); g.remove(); });
      ps.forEach(p => p.isConnected && p.normalize());
    }
    // Before an edit: remove every gap in the top-level blocks the range touches and in the real block either side,
    // so Backspace/Delete at a page edge reach real text, and the edit (which may move all of a block's children, or
    // merge the next block in) only ever sees whole text nodes. A text piece a gap split off is merged away by the next
    // strip; if an edit had captured it, undoing that edit would put stale text back.
    function stripAround(range) {
      if (!page.contains(range.commonAncestorContainer) || range.commonAncestorContainer === page && !page.childNodes.length) return;
      const top = (nd, off) => { if (nd === page) nd = page.childNodes[Math.min(off, page.childNodes.length - 1)]; while (nd.parentNode !== page) nd = nd.parentNode; return nd; };
      const out = (nd, dir) => { let s = nd[dir]; while (isGap(s)) s = s[dir]; return s || nd; };
      const last = out(top(range.endContainer, range.endOffset), 'nextElementSibling'), gone = [], ps = new Set();
      for (let b = out(top(range.startContainer, range.startOffset), 'previousElementSibling'); b; b = b.nextElementSibling) {
        if (isGap(b)) gone.push(b); else if (b.nodeType === 1) gone.push(...gaps(b));
        if (b === last) break;
      }
      gone.forEach(g => { ps.add(g.parentNode); g.remove(); });
      ps.forEach(p => p.isConnected && p.normalize());
      return gone.length;
    }
    function sheetOf(node, off = 0) {
      z = zoomOf();
      const r = document.createRange(); r.setStart(node, off); r.collapse(true);
      let q = r.getClientRects()[0];
      if (!q) { r.selectNode(node.nodeType === 1 ? node.childNodes[off] || node : node); q = r.getBoundingClientRect(); }
      return Math.max(0, Math.min(n - 1, Math.floor((y(q.top) + 2) / pitch)));
    }

    // One block of the pass: the cursor (cur on sheet k) moves on. Gaps of the previous layout from the restart point on
    // (stale) come out only as the pass reaches their block, so an edit relays out only the blocks the pass has reached.
    function step() {
      const b = cur;
      if (guard++ > 1e5) return (cur = null);
      if (isGap(b)) { cur = b.nextElementSibling; if (stale.has(b)) b.remove(); return; }
      const old = [...b.querySelectorAll('.pg')].filter(g => stale.has(g));
      if (old.length) { old.forEach(g => g.remove()); b.normalize(); }
      const r = b.getBoundingClientRect(), bt = y(r.top);
      while (bt >= nextTop()) k++;
      if (b.classList.contains('pb')) {
        while (stale.has(b.nextElementSibling)) b.nextElementSibling.remove(); // the new gap must be measured against the block after it
        const g = gap(nextTop() - bt, 'div'); b.after(g);
        if (g.nextElementSibling) settle(g, g.nextElementSibling);
        k++; return (cur = g.nextElementSibling);
      }
      if (y(r.bottom) <= lim()) return (cur = b.nextElementSibling);
      if (breakBlock(b)) return k++;               // look at the same block again on the next sheet
      cur = b.nextElementSibling;
    }
    const count = () => { const last = page.lastElementChild; return last ? Math.max(1, Math.floor((y(last.getBoundingClientRect().bottom) - 1) / pitch) + 1) : 1; };
    // Nothing moved since the last complete pass: same gaps, each still ending exactly at a sheet top, and the text after the last one fits its sheet.
    function unchanged() {
      const gs = gaps(); if (cur || gs.length !== gapCount) return false; // cur: a pass is still under way
      let last = 0;
      for (const g of gs) { if (!aligned(g)) return false; last = Math.round(endOf(g) / pitch); }
      const end = page.lastElementChild;
      return !end || y(end.getBoundingClientRect().bottom) <= last * pitch + textH + 1;
    }
    function cancel() { if (job) cancelIdleCallback(job); job = 0; }
    function finish() {
      // Columns: where the live columns end below a sheet's text area, that sheet is measured again with less (3 tries).
      // An edit not yet paginated (its frame is still to come) would read as a mismatch: its own pass aligns.
      edited ||= user(edits.takeRecords());
      for (let i = 0, bad; cols > 1 && !edited && (bad = align()) && i < 3; i++) { less.set(bad.S, (less.get(bad.S) || 0) + bad.d + 2); colsPass(bad, () => false); }
      less = new WeakMap(); // for this rerun only: a later edit measures afresh
      cancel(); cur = null; stale = new Set(); n = count(); gapCount = gaps().length; pending = false;
      done(n); waiters.splice(0).forEach(r => r());
    }
    function slice(dl) {
      job = 0; z = zoomOf();
      if (cols > 1) {
        if (cp && !cp.S.isConnected) cp = colsStart(cp.s); // the document changed under the pass: go on from the gap before
        const t = performance.now(), budget = Math.min(8, dl.timeRemaining() || 8);
        if (cp) cp = colsPass(cp, () => performance.now() - t > budget);
        if (cp) { n = Math.max(n, cn); job = requestIdleCallback(slice, { timeout: 200 }); } else finish();
        return;
      }
      if (cur && !cur.isConnected) { const ms = lastSyncMs; paginate({ from: k, untilSheet: -1 }); lastSyncMs = ms; return; } // the document changed under the pass: restart there
      const t = performance.now(), budget = Math.min(8, dl.timeRemaining() || 8);
      if (cur) do step(); while (cur && performance.now() - t < budget);
      if (cur) { seam(cur); n = Math.max(n, count()); job = requestIdleCallback(slice, { timeout: 200 }); } else finish();
    }
    // What lies past the pass keeps its old sheets: the first stale gap after block c takes up the shift, so that
    // part of the document shows on whole sheets (no text between them) until the pass reaches it.
    function seam(c) {
      for (const g of gaps()) {
        if (!stale.has(g) || !(c.contains(g) || c.compareDocumentPosition(g) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        const box = g.tagName === 'TR' ? g.cells[0] : g, h = parseFloat(box.style.height) || 0, t = endOf(g);
        if (isNaN(t)) return;
        const to = Math.ceil((t - h - 0.5) / pitch) * pitch; // the nearest sheet top the gap can reach
        if (Math.abs(to - t) >= 0.5) box.style.height = Math.max(0, h + to - t) + 'px';
        return;
      }
    }
    // Restart after the last gap that ends at or before sheet `from` and still ends exactly at a sheet top.
    function restart(from) {
      const gs = gaps();
      let lo = 0, hi = gs.length;
      while (lo < hi) { const m = (lo + hi) >> 1; endOf(gs[m]) <= from * pitch + 1 ? lo = m + 1 : hi = m; }
      let i = lo - 1;
      while (i >= 0 && !aligned(gs[i])) i--;
      stale = new Set(gs.slice(i + 1));
      if (i < 0) { k = 0; cur = page.firstElementChild; }
      else { const g = gs[i], a = afterOf(g); k = Math.round(startOf(a) / pitch); cur = g.parentNode === page ? a : g; while (cur.parentNode !== page) cur = cur.parentNode; }
      guard = 0;
    }

    // lift(): before a native edit whose extent is unknown (undo, redo, Replace All), every gap comes out so the edit sees
    // whole text nodes; the next pass puts back, as they were, the gaps before the block in front of the first change.
    function lift() {
      if (lifted) { held = null; return strip(); } // a second native edit before the next pass: the first snapshot and its records still apply
      const gs = gaps().filter(g => !stale.has(g));
      held = cp && { cp, seams: new Set(seams) }; // a paused column pass: relay() hands it back if the edit is past where it stopped
      const topOf = nd => { while (nd && nd.parentNode !== page) nd = nd.parentNode; return nd; };
      lifted = !gs.length ? null : gs.map(g => ({ g, parent: g.parentNode, prev: g.previousSibling, len: g.previousSibling?.length ?? -1, next: g.nextSibling, at: g.parentNode === page ? g.previousElementSibling : topOf(g) }));
      strip();
      if (lifted) (watch ||= new MutationObserver(rs => seen.push(...rs))).observe(page, { subtree: true, childList: true, characterData: true, attributes: true });
    }
    function relay() {
      const gs = lifted, h = held; lifted = held = null;
      if (!watch) return false;
      seen.push(...watch.takeRecords()); watch.disconnect();
      const rs = seen; seen = [];
      if (!gs?.length) return false;
      // First top-level block the edit touched; unknown (a node no longer in the page) puts nothing back.
      let first = null;
      for (const r of rs) {
        if (r.type === 'attributes' && r.target === page) continue; // cleanText's nogaps, not an edit
        let nd = r.target === page ? r.previousSibling : r.target;
        if (r.target === page && !nd) return false;
        while (nd && nd.parentNode !== page) nd = nd.parentNode;
        if (!nd) return false;
        if (!first || nd.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) first = nd;
      }
      const stop = first && first.previousElementSibling;
      if (first && !stop) return false;
      let last = null;
      for (const { g, parent, prev: was, len, next, at } of gs) {
        if (stop && !(at && at.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
        // A second gap in one text: normalize() merged the text before it into the first piece, which the previous gap now ends.
        const prev = was && was.parentNode !== parent && last?.parent === parent ? last.g.nextSibling : was;
        last = { g, parent };
        if (prev?.nodeType === 3 && prev.parentNode === parent) { if (prev.length < len) break; if (prev.length > len) prev.splitText(len); prev.after(g); }
        else if (next?.parentNode === parent) next.before(g);
        else if (!prev && parent.isConnected) parent.prepend(g);
        else break;
      }
      // The paused column pass goes on if the edit is past where it stopped; a seam put back then still spans the same
      // blocks, and the pass re-measures them. Otherwise no seam came back (seams lie past the pause), and the pass from
      // the edit takes over.
      if (h && h.cp.S.isConnected && (!first || h.cp.S.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING)) { cp = h.cp; seams = new Set([...h.seams].filter(g => g.isConnected)); }
      return true;
    }

    // Columns: a pass goes sheet by sheet from block S (the first block of sheet s). Each sheet is laid out on a copy of
    // its blocks in N columns of one text-area height (a copy of #page, for #page's own rules), which tells where the
    // sheet ends and how tall its balanced columns are. Old gaps in between come out and new ones go in, each as tall as
    // puts the next sheet at its top, until a sheet ends where an old gap already is (what follows is unchanged), the
    // document ends, or stop(s) says to pause: then the old gap after S takes up the shift (as seam() does in one column),
    // and the pass state { S, s } is returned for the idle slices. #page is only written here, not read, but Chrome still
    // lays it out again when sheetOf() or the next frame reads it (18-34 ms in two columns on a 60-sheet document).
    function colsStart(from) {
      const gs = gaps();
      let a = -1; while (a + 1 < gs.length && gs[a + 1].sheet <= from) a++;
      return { S: a < 0 ? page.firstElementChild : gs[a].nextElementSibling, s: a < 0 ? 0 : gs[a].sheet };
    }
    function colsPass({ S, s }, stop) {
      const queue = gaps().filter(g => S && S.compareDocumentPosition(g) & Node.DOCUMENT_POSITION_FOLLOWING), ops = [];
      let rest = null;
      if (!box) { box = page.cloneNode(false); box.removeAttribute('contenteditable'); box.setAttribute('aria-hidden', 'true'); box.className = 'cols'; }
      box.style.cssText = `position:absolute;visibility:hidden;left:0;top:0;contain:layout paint style;width:${width}px;--cols:${cols}`;
      page.after(box); z = zoomOf();
      try {
        for (;;) {
          while (isGap(S)) S = S.nextElementSibling;
          if (S && stop(s)) { rest = { S, s }; ops.push(seamOf(S, s, queue)); break; }
          const r = S && sheetEnd(S), to = r ? s + Math.max(1, Math.ceil((r.h - 0.5) / pitch)) : 0;
          if (!r) { ops.push(() => queue.forEach(g => { seams.delete(g); g.remove(); })); break; }
          let same = null;
          while (queue.length && queue[0].compareDocumentPosition(r.x) & Node.DOCUMENT_POSITION_FOLLOWING) { const g = queue.shift(); if (g === r.x.previousElementSibling) same = g; else ops.push(() => { seams.delete(g); g.remove(); }); }
          const g = same || gap(0, 'div'), h = (to - s) * pitch - r.h, d = same?.sheet == null ? 0 : to - same.sheet;
          ops.push(() => { if (Math.abs(parseFloat(g.style.height) - h) > 0.01) g.style.height = h + 'px'; g.alone = r.alone; g.sheet = to; seams.delete(g); if (!same) r.x.before(g); });
          // An old sheet end: the rest is as it was, d sheets on; not while a seam (a gap a paused pass set) lies past it.
          if (same && ![...seams].some(q => q !== same && q.isConnected && same.compareDocumentPosition(q) & Node.DOCUMENT_POSITION_FOLLOWING)) { if (d) queue.forEach(q => (q.sheet += d)); break; }
          s = to; S = r.x;
        }
      } finally { box.remove(); box.textContent = ''; }
      ops.forEach(f => f());
      const last = [...page.children].findLast(isGap);
      cn = (last?.sheet ?? 0) + 1;
      return rest;
    }
    // A pass pauses at S: the blocks from S to the next old gap are measured as one stretch, and that gap is set so what
    // follows it starts at a sheet top; later gaps keep their heights, d sheets on.
    function seamOf(S, s, queue) {
      const q = queue[0]; if (!q) return () => {};
      box.textContent = ''; box.style.columnFill = ''; box.style.height = '';
      for (let b = S; b && b !== q; b = b.nextElementSibling) if (!isGap(b)) box.append(b.cloneNode(true));
      const h = box.getBoundingClientRect().height / z, to = s + Math.max(1, Math.ceil((h - 0.5) / pitch)), d = q.sheet == null ? 0 : to - q.sheet;
      return () => { q.style.height = Math.max(0, (to - s) * pitch - h) + 'px'; q.sheet = to; seams.add(q); queue.slice(1).forEach(g => (g.sheet += d)); };
    }
    // The sheet that starts with block S: { x: the block the next sheet starts with, h: the height of its balanced columns,
    // alone: it holds one block taller than a sheet }, or null at the end of the document.
    // shortcut: in columns, blocks (paragraphs, lists, tables) never split across sheets, and one taller than a sheet
    // overflows: Chrome lays the first line after a spanner nested in a block out before the spanner. Split blocks if
    // Chrome fixes that.
    function sheetEnd(S) {
      box.textContent = ''; box.style.columnFill = 'auto'; box.style.height = textH - (less.get(S) || 0) + 'px';
      const bx = box.getBoundingClientRect(), right = bx.left + (width + colGap) * z - 1 /* where an (N+1)th column would start */, bottom = bx.bottom + 0.5 * z;
      const fits = c => [...c.getClientRects()].every(q => q.left < right && q.bottom <= bottom);
      const units = [];
      let b = S, x = null, alone = false;
      for (; b; b = b.nextElementSibling) {
        if (isGap(b)) continue;
        const c = b.cloneNode(true); box.append(c);
        if (!fits(c)) {
          let j = units.length;
          while (j > 0 && heading(units[j - 1][0])) j--;
          if (j > 0) { x = j < units.length ? units[j][0] : b; units.slice(j).forEach(u => u[1].remove()); c.remove(); }
          else { units.push([b, c]); alone = true; } // taller than a sheet: alone, and it overflows
          break;
        }
        units.push([b, c]);
        if (b.classList.contains('pb')) break;
      }
      if (!units.length) return null;
      if (!x) { x = units[units.length - 1][0].nextElementSibling; while (isGap(x)) x = x.nextElementSibling; }
      if (!x) return null;
      box.style.columnFill = ''; box.style.height = '';
      let h = box.getBoundingClientRect().height / z;
      // Balanced columns can come out taller than the same blocks filled column by column: end the sheet a block earlier.
      for (let j; h > textH + 0.5 && !alone && (j = units.length - 1) > 0; ) {
        while (j > 0 && heading(units[j - 1][0])) j--;
        if (!j) break;
        x = units[j][0]; units.splice(j).forEach(u => u[1].remove()); h = box.getBoundingClientRect().height / z;
      }
      return { x, alone, h };
    }
    const heading = b => /^H[1-4]$/.test(b.tagName) && !b.classList.contains('title'); // goes with what follows it
    // After a complete pass (off the keystroke): one read of every gap's place, then all heights at once (a gap's height
    // moves everything after it by as much). Returns the first block of the first sheet whose live columns end below its
    // text area, though the copy said they fit (counted in colMismatch), or null.
    function align() {
      const gs = gaps(), at = gs.map(g => { const q = g.getBoundingClientRect(); return [y(q.top), g.nextElementSibling ? y(q.bottom) : NaN]; });
      const end = page.lastElementChild, eb = end && !isGap(end) ? y(end.getBoundingClientRect().bottom) : NaN;
      let shift = 0, sc = 0, bad = null, start = page.firstElementChild;
      const over = (t, g) => { if (!bad && !(g ? g.alone : start === end) && t > sc * pitch + textH + 1) { bad = { S: start, s: sc, d: t - sc * pitch - textH }; colMismatch++; } };
      gs.forEach((g, i) => {
        const [t, e] = at[i]; if (isNaN(e)) return;
        over(t + shift, g);
        const to = Math.max(sc + 1, Math.floor((t + shift - 0.5) / pitch) + 1), h = parseFloat(g.style.height) || 0, nh = Math.max(0, h + to * pitch - (e + shift));
        if (Math.abs(nh - h) > 0.01) g.style.height = nh + 'px';
        shift += nh - h; sc = g.sheet = to; start = g.nextElementSibling;
      });
      over(eb + shift, null);
      return bad;
    }

    // Keeps the gaps before sheet `from`, paginates from there through `untilSheet` now and the rest in idle slices.
    // A new call cancels the slices and restarts no later than where they had got to.
    function paginate({ from = 0, untilSheet = Infinity, full = false } = {}) {
      edits.takeRecords(); edited = false; // edits so far are this pass's
      cancel();
      if (!pitch) return n;
      const t0 = performance.now(), sel = getSelection(), keep = sel.rangeCount && page.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
      z = zoomOf();
      if (full) { from = 0; untilSheet = Infinity; if (watch) watch.disconnect(); lifted = held = null; seen = []; unpaginate(); } // full: a fresh layout
      else if (relay() && keep) from = sheetOf(keep.startContainer, keep.startOffset); // the caller measured the edit without those gaps
      // An edit before where the background pass has got to restarts the pass there. One past it is paginated on its own
      // from the gap before it (the seam keeps that part on whole sheets), and the background pass then goes on.
      const until = Math.max(from, untilSheet);
      let behind = pending && cur && k < from ? { cur, k, stale, guard } : null;
      if (pending && cur && !behind) from = Math.min(from, k);
      cn = 0;
      if (cols > 1) {
        cur = null;
        if (full) { cp = null; seams.clear(); }
        const p = colsStart(from);
        // A pass under way before the edit goes on in the background; one past it is redone from the edit.
        if (cp && !(cp.S.isConnected && cp.S.compareDocumentPosition(p.S) & Node.DOCUMENT_POSITION_FOLLOWING)) cp = null;
        const rest = colsPass(p, s => s > until);
        cp ||= rest;
      }
      else if (!full && unchanged()) cur = null;    // most keystrokes: no gap moves, so nothing in the document is touched
      else {
        if (behind) made = [];
        restart(from);
        if (behind && k <= behind.k) behind = null;  // no sound gap between the pass and the edit: this pass takes over
        while (cur && k <= until) step();
        if (behind) {
          if (cur) seam(cur);
          ({ cur, k, guard } = behind); stale = new Set([...behind.stale, ...made]); // the background pass redoes this part when it gets here
        }
        made = null;
        if (cur) seam(cur);
      }
      if (keep && !sel.rangeCount) try { sel.addRange(keep); } catch {}
      n = cn || (cur ? Math.max(n, count()) : count()); // columns: counted without laying #page out (finish() counts again)
      lastSyncMs = performance.now() - t0;
      if (full) { while (cur) step(); finish(); }
      else { if (!cur) gapCount = gaps().length; pending = true; job = requestIdleCallback(slice, { timeout: 200 }); } // done() and what it does (word count) stay off the keystroke
      return n;
    }

    return {
      geometry(g) { if (g.cols !== cols) { cancel(); cur = cp = null; seams.clear(); } ({ textH, pitch, cols, colGap = 0, width = 0 } = g); page.classList.toggle('cols', cols > 1); },
      get colsPaused() { return !!cp; }, get colsPausedAt() { return cp?.S ?? null; }, // where it stopped (checks) // a column pass stopped at untilSheet, the rest left to idle slices
      get colMismatch() { return colMismatch; }, // sheets whose live columns ran past the text area the copy measured
      paginate,
      pages: () => n,
      idle: () => (pending ? new Promise(r => waiters.push(r)) : Promise.resolve()),
      get pending() { return pending; },
      get lastSyncMs() { return lastSyncMs; },
      get pitch() { return pitch; },
      get textH() { return textH; },
      // Removes gaps (all, or those from sheet `from` on) and stops any pass in progress.
      strip,
      lift,
      isGap,
      // After an open, paste or drop: the user's own class pg comes off, so the element is kept and shown as text.
      scrub(root = page) { for (const e of root.querySelectorAll('.pg')) if (!isGap(e)) { e.classList.remove('pg'); if (!e.classList.length) e.removeAttribute('class'); } },
      cleanHTML(root) { const c = root.cloneNode(true); gaps(c).forEach(g => g.remove()); c.normalize(); return c.innerHTML; },
      // root: an element, or a Selection (its text as the user sees it, without gap line breaks).
      cleanText(root) { page.classList.add('nogaps'); try { return root.innerText ?? root.toString(); } finally { page.classList.remove('nogaps'); } },
      stripAround,
      sheetOf,
    };
  },
};
