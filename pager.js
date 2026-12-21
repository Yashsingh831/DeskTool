// Pagination engine for one contenteditable flow. It measures where each sheet's text area ends and inserts
// non-editable gap elements (class "pg") there, so the flow lands on separate sheets drawn behind it.
// Gaps are layout only: anything that reads the document must use cleanHTML/cleanText (or strip first).
// Sheet k's text area spans [k·pitch, k·pitch + textH] in #page coordinates, unzoomed CSS px.
const Pager = {
  create(page) {
    let textH = 0, pitch = 0, cols = 1, n = 1, k = 0, z = 1;
    const isGap = node => node?.nodeType === 1 && node.classList.contains('pg');
    // CSS zoom on an ancestor: rects come back zoomed, style lengths are unzoomed.
    const zoomOf = () => { let f = 1; for (let e = page; e; e = e.parentElement) f *= parseFloat(getComputedStyle(e).zoom) || 1; return f; };
    const y = v => (v - page.getBoundingClientRect().top) / z; // live page top, never cached
    const top = el => y(el.getBoundingClientRect().top);
    const lim = () => k * pitch + textH, nextTop = () => (k + 1) * pitch;
    const gap = (h, tag) => { const g = document.createElement(tag); g.className = 'pg'; g.contentEditable = 'false'; g.style.height = Math.max(0, h) + 'px'; return g; };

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
    // Layout shifts a little after an insert (margins stop collapsing): correct the gap so `after` starts exactly at the next sheet top.
    function settle(g, after) {
      for (let i = 0; i < 2; i++) {
        let t;
        if (after.nodeType === 1) t = top(after);
        else { const r = document.createRange(); r.setStart(after, 0); r.setEnd(after, Math.min(1, after.length)); const q = r.getClientRects()[0]; if (!q) return; t = y(q.top); }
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

    function strip(from = 0) {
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

    function paginate() {
      if (!pitch) return n;
      const sel = getSelection(), keep = sel.rangeCount && page.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
      strip(); k = 0;
      // shortcut: more than one column is not paginated yet (no gaps); the columns task replaces this.
      if (cols === 1) for (let b = page.firstElementChild, guard = 0; b && guard < 1e5; guard++) {
        if (isGap(b)) { b = b.nextElementSibling; continue; }
        const r = b.getBoundingClientRect(), bt = y(r.top);
        while (bt >= nextTop()) k++;
        if (b.classList.contains('pb')) {
          const g = gap(nextTop() - bt, 'div'); b.after(g);
          if (g.nextElementSibling) settle(g, g.nextElementSibling);
          k++; b = g.nextElementSibling; continue;
        }
        if (y(r.bottom) <= lim()) { b = b.nextElementSibling; continue; }
        if (breakBlock(b)) { k++; continue; }        // look at the same block again on the next sheet
        b = b.nextElementSibling;
      }
      const last = page.lastElementChild;
      n = last ? Math.max(1, Math.floor((y(last.getBoundingClientRect().bottom) - 1) / pitch) + 1) : 1;
      if (keep && !sel.rangeCount) try { sel.addRange(keep); } catch {}
      return n;
    }

    return {
      geometry(g) { ({ textH, pitch, cols } = g); },
      paginate,
      pages: () => n,
      get pitch() { return pitch; },
      get textH() { return textH; },
      strip,
      isGap,
      cleanHTML(root) { const c = root.cloneNode(true); c.querySelectorAll('.pg').forEach(g => g.remove()); c.normalize(); return c.innerHTML; },
      // root: an element, or a Selection (its text as the user sees it, without gap line breaks).
      cleanText(root) { page.classList.add('nogaps'); try { return root.innerText ?? root.toString(); } finally { page.classList.remove('nogaps'); } },
      stripAround,
      sheetOf,
    };
  },
};
