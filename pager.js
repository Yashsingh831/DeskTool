// Pagination engine for one contenteditable flow. It measures where each sheet's text area ends and inserts
// non-editable gap elements (class "pg") there, so the flow lands on separate sheets drawn behind it.
// Gaps are layout only: anything that reads the document must use cleanHTML/cleanText (or strip first).
// Sheet k's text area spans [k·pitch, k·pitch + textH] in #page coordinates, unzoomed CSS px.
// After an edit, paginate({from, untilSheet}) redoes the sheets from the edit through the last one on screen at once and
// the rest in idle slices; done() runs when everything is paginated (pending is true until then).
// With N > 1 columns every pass runs measured(): #page laid out as one column at column width with N text-area heights
// per sheet; then the columns go back on, each gap is a column spanner, and each gap's height is corrected so the next
// sheet starts at its top. A sheet whose balanced columns come out taller than the text area is measured again with less.
const Pager = {
  create(page, done = () => {}) {
    let textH = 0, pitch = 0, cols = 1, colGap = 0, n = 1, k = 0, z = 1, real = null, cut = new Map(), tries = new Map(), redo = -1;
    let cur = null, stale = new Set(), made = null, lifted = null, seen = [], watch = null, guard = 0, job = 0, pending = false, waiters = [], gapCount = -1, lastSyncMs = 0;
    const isGap = node => node?.nodeType === 1 && node.classList.contains('pg');
    // CSS zoom on an ancestor: rects come back zoomed, style lengths are unzoomed.
    const zoomOf = () => { let f = 1; for (let e = page; e; e = e.parentElement) f *= parseFloat(getComputedStyle(e).zoom) || 1; return f; };
    const y = v => (v - page.getBoundingClientRect().top) / z; // live page top, never cached
    const top = el => y(el.getBoundingClientRect().top);
    const lim = () => k * pitch + textH - (cut.get(k) || 0), nextTop = () => (k + 1) * pitch;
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
    const aligned = g => { const t = cols > 1 && !real ? y(g.getBoundingClientRect().bottom) : endOf(g); return Math.abs(t - Math.round(t / pitch) * pitch) < 1; };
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
        if (cols > 1) return push(b); // a table-row spanner is not honoured inside columns: the table moves whole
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
      const ls = lines(b);
      let i = ls.findIndex(l => l.bottom > lim());
      if (i < 0) return false;                       // only padding/margin crosses
      if (cols > 1) return push(b);                  // Chrome lays the first line after a gap inside a paragraph out before the spanner: in columns paragraphs move whole
      if (ls.length - i < 2) i = ls.length - 2;      // widow: carry at least 2 lines over
      if (i < 2) return push(b);                     // orphan: leave at least 2 lines behind
      const pos = posAt(b, ls[i].top);
      if (!pos) return false;
      let [node, off] = pos; const g = gap(nextTop() - ls[i].top, 'span');
      if (node.nodeType === 3) { if (off > 0) node = node.splitText(off); node.before(g); } else node.insertBefore(g, node.childNodes[off] || null);
      if (g.nextSibling) settle(g, g.nextSibling);
      return true;
    }

    function strip(from) { cancel(); cur = null; stale = new Set(); pending = false; waiters.splice(0).forEach(r => r()); unpaginate(from); }
    function unpaginate(from = 0) {
      z = zoomOf();
      const gone = [...page.querySelectorAll('.pg')].filter(g => !from || y(g.getBoundingClientRect().bottom) > from * pitch + 1), ps = new Set();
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
        if (isGap(b)) gone.push(b); else if (b.nodeType === 1) gone.push(...b.querySelectorAll('.pg'));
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
      if (cols > 1 && r.height / z > textH && b.nextElementSibling) { // taller than a sheet: in columns it must be alone, so what follows starts a fresh sheet
        while (stale.has(b.nextElementSibling)) b.nextElementSibling.remove();
        const bb = y(b.getBoundingClientRect().bottom); while (bb > nextTop()) k++;
        const g = gap(nextTop() - bb, 'div'); b.after(g);
        if (g.nextElementSibling) settle(g, g.nextElementSibling);
        k++; return (cur = g.nextElementSibling);
      }
      cur = b.nextElementSibling;
    }
    const count = () => { const last = page.lastElementChild; return last ? Math.max(1, Math.floor((y(last.getBoundingClientRect().bottom) - 1) / pitch) + 1) : 1; };
    // Nothing moved since the last complete pass: same gaps, each still ending exactly at a sheet top, and the text after the last one fits its sheet.
    function unchanged() {
      const gs = page.querySelectorAll('.pg'); if (cur || gs.length !== gapCount) return false; // cur: a pass is still under way
      let last = 0;
      for (const g of gs) { if (!aligned(g)) return false; last = Math.round(endOf(g) / pitch); }
      const end = page.lastElementChild;
      return !end || y(end.getBoundingClientRect().bottom) <= last * pitch + textH + 1;
    }
    function cancel() { if (job) cancelIdleCallback(job); job = 0; }
    function finish() {
      cancel(); cur = null; stale = new Set(); n = count(); gapCount = page.querySelectorAll('.pg').length; pending = false;
      done(n); waiters.splice(0).forEach(r => r());
    }
    function slice(dl) {
      job = 0; z = zoomOf();
      if (cur && !cur.isConnected) { const ms = lastSyncMs; paginate({ from: k, untilSheet: -1 }); lastSyncMs = ms; return; } // the document changed under the pass: restart there
      const t = performance.now(), budget = Math.min(8, dl.timeRemaining() || 8);
      if (cur) measured(() => { do step(); while (cur && performance.now() - t < budget); if (cur) seam(cur); });
      if (redo >= 0) { const ms = lastSyncMs; paginate({ from: redo, untilSheet: -1 }); lastSyncMs = ms; return; } // a sheet's columns overflowed: measure it again with less
      if (cur) { n = Math.max(n, count()); job = requestIdleCallback(slice, { timeout: 200 }); } else finish();
    }
    // What lies past the pass keeps its old sheets: the first stale gap after block c takes up the shift, so that
    // part of the document shows on whole sheets (no text between them) until the pass reaches it.
    function seam(c) {
      for (const g of page.querySelectorAll('.pg')) {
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
      const gs = [...page.querySelectorAll('.pg')];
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
      if (lifted) return strip(); // a second native edit before the next pass: the first snapshot and its records still apply
      const gs = [...page.querySelectorAll('.pg')].filter(g => !stale.has(g));
      const topOf = nd => { while (nd && nd.parentNode !== page) nd = nd.parentNode; return nd; };
      lifted = !gs.length ? null : gs.map(g => ({ g, parent: g.parentNode, prev: g.previousSibling, len: g.previousSibling?.length ?? -1, next: g.nextSibling, at: g.parentNode === page ? g.previousElementSibling : topOf(g) }));
      strip();
      if (lifted) (watch ||= new MutationObserver(rs => seen.push(...rs))).observe(page, { subtree: true, childList: true, characterData: true, attributes: true });
    }
    function relay() {
      const gs = lifted; lifted = null;
      if (!watch) return false;
      seen.push(...watch.takeRecords()); watch.disconnect();
      const rs = seen; seen = [];
      if (!gs?.length) return false;
      // First top-level block the edit touched; unknown (a node no longer in the page) puts nothing back.
      let first = null;
      for (const r of rs) {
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
      return true;
    }

    const boxOf = g => (g.tagName === 'TR' ? g.cells[0] : g);
    // Runs fn in the measuring layout (see top), then puts the columns back and sets every gap's height for them.
    // Sets redo to the first sheet whose columns overflow its text area (-1: none).
    function measured(fn) {
      if (cols === 1) return fn();
      z = zoomOf();
      const w = page.getBoundingClientRect().width / z, gs0 = page.querySelectorAll('.pg');
      page.classList.remove('cols'); page.style.width = (w - (cols - 1) * colGap) / cols + 'px';
      for (const g of gs0) if (g.mh != null) boxOf(g).style.height = g.mh + 'px';
      real = { textH, pitch }; textH = cols * textH; pitch = real.pitch + textH - real.textH;
      try { fn(); } finally {
        const gs = [...page.querySelectorAll('.pg')];
        for (const g of gs) { g.mh = parseFloat(boxOf(g).style.height) || 0; g.ms = Math.round(endOf(g) / pitch); }
        ({ textH, pitch } = real); real = null;
        page.style.width = ''; page.classList.add('cols');
        redo = -1;
        // One read of every gap's place, then all heights at once: a gap's height moves everything after it by as much.
        // Each gap ends at the top of the sheet after the one its columns end on (content taller than a sheet: past it).
        for (let pass = 0; pass < 2; pass++) {
          const at = gs.map(g => { const q = g.getBoundingClientRect(); return [y(q.top), afterOf(g) ? y(q.bottom) : NaN]; }); // a spanner ends at the sheet top: a top margin after it shows in the first column only
          let shift = 0, sc = 0, sm = 0; // the sheet the current columns start on; the same in the measuring layout
          const over = (t, s) => { if (!pass && t > sc * pitch + textH + 0.5 && s - sm <= 1) flag(sm, t - sc * pitch - textH); }; // s - sm > 1: taller than a sheet even when measured
          gs.forEach((g, i) => {
            const [t, e] = at[i]; if (isNaN(e) || isNaN(g.ms)) return;
            over(t + shift, g.ms);
            const to = Math.max(sc + 1, Math.floor((t + shift - 0.5) / pitch) + 1), h = parseFloat(boxOf(g).style.height) || 0, nh = Math.max(0, h + to * pitch - (e + shift));
            boxOf(g).style.height = nh + 'px'; shift += nh - h; sc = to; sm = g.ms;
          });
          const end = page.lastElementChild;
          if (end) over(y(end.getBoundingClientRect().bottom) + shift, sm + 1);
        }
      }
    }
    // Sheet s overflowed by d px: measure it again with less flow (capped, so pagination always ends).
    function flag(s, d) {
      const c = cut.get(s) || 0, max = (cols - 1) * textH, t = tries.get(s) || 0;
      if (c >= max || t >= 3) return false;
      cut.set(s, Math.min(max, c + cols * d + 4)); tries.set(s, t + 1);
      if (redo < 0 || s < redo) redo = s;
      return true;
    }

    // Keeps the gaps before sheet `from`, paginates from there through `untilSheet` now and the rest in idle slices.
    // A new call cancels the slices and restarts no later than where they had got to.
    function paginate({ from = 0, untilSheet = Infinity, full = false } = {}) {
      cancel(); tries.clear();
      if (!pitch) return n;
      const t0 = performance.now(), sel = getSelection(), keep = sel.rangeCount && page.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
      z = zoomOf();
      if (full) { from = 0; untilSheet = Infinity; if (watch) watch.disconnect(); lifted = null; seen = []; cut.clear(); unpaginate(); } // full: a fresh layout
      else if (relay() && keep) from = sheetOf(keep.startContainer, keep.startOffset); // the caller measured the edit without those gaps
      // An edit before where the background pass has got to restarts the pass there. One past it is paginated on its own
      // from the gap before it (the seam keeps that part on whole sheets), and the background pass then goes on.
      let until = Math.max(from, untilSheet);
      let behind = pending && cur && k < from ? { cur, k, stale, guard } : null;
      if (pending && cur && !behind) from = Math.min(from, k);
      if (!full && unchanged()) cur = null;    // most keystrokes: no gap moves, so nothing in the document is touched
      else for (let i = 0; ; i++) {
        if (!i) for (const s of cut.keys()) if (s >= from) cut.delete(s); // sheets from the edit on hold other text now
        measured(() => {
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
        });
        if (redo < 0) break;
        from = redo; until = Math.max(until, from); behind = null; // a sheet's columns overflowed: measure it again with less
      }
      if (keep && !sel.rangeCount) try { sel.addRange(keep); } catch {}
      n = cur ? Math.max(n, count()) : count();
      lastSyncMs = performance.now() - t0;
      if (full) finish(); // untilSheet is Infinity: the pass is done
      else { if (!cur) gapCount = page.querySelectorAll('.pg').length; pending = true; job = requestIdleCallback(slice, { timeout: 200 }); } // done() and what it does (word count) stay off the keystroke
      return n;
    }

    return {
      geometry(g) { ({ textH, pitch, cols, colGap = 0 } = g); page.classList.toggle('cols', cols > 1); cut.clear(); redo = -1; },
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
      cleanHTML(root) { const c = root.cloneNode(true); c.querySelectorAll('.pg').forEach(g => g.remove()); c.normalize(); return c.innerHTML; },
      // root: an element, or a Selection (its text as the user sees it, without gap line breaks).
      cleanText(root) { page.classList.add('nogaps'); try { return root.innerText ?? root.toString(); } finally { page.classList.remove('nogaps'); } },
      stripAround,
      sheetOf,
    };
  },
};
