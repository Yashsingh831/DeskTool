// Drives a running Desk Write window (--remote-debugging-port=9223) over CDP.
// DESTRUCTIVE: replaces the open document, wipes undo history, and the app autosaves to localStorage.
// Only run it against a throwaway profile, never the installed Desk:
//   electron . --open=write --remote-debugging-port=9223 --user-data-dir=<scratch dir>
//   DESK_TEST=1 node tests/write-pages-check.js
if (process.env.DESK_TEST !== '1') { console.error('Refusing to run: set DESK_TEST=1 and point CDP_PORT at a dev app started with a scratch --user-data-dir (see header).'); process.exit(2); }
const PORT = process.env.CDP_PORT || 9223;
let fails = 0, ws, nid = 0; const pend = new Map();
const cdp = async (method, params = {}) => {
  const id = ++nid;
  const p = new Promise(r => pend.set(id, r));
  ws.send(JSON.stringify({ id, method, params }));
  const m = await p;
  if (m.error) throw new Error(m.error.message);
  return m.result;
};
const ev = async expr => {
  const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`); };
const check = async (name, expr, want) => { try { eq(name, await ev(expr), want); } catch (e) { fails++; console.log(`FAIL ${name} — ${e.message.split('\n')[0]}`); } };
// Real keyboard input, so beforeinput/input fire like a user's typing.
const KEYS = { Backspace: 8, Tab: 9, Enter: 13, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35 };
const press = async (key, n = 1, mods = 0) => {
  for (let i = 0; i < n; i++) for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key, code: key.length === 1 ? 'Key' + key.toUpperCase() : key, windowsVirtualKeyCode: KEYS[key] || key.toUpperCase().charCodeAt(0), modifiers: mods });
};
const typeText = s => cdp('Input.insertText', { text: s });

// In-page helpers shared by every check.
const HELPERS = `
window.T = {
  lorem: n => Array.from({ length: n }, (_, i) => 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua' + (i % 3 ? '. ' : ' — <b>bold</b> and <i>italic</i>. ')).join(''),
  img: (w = 500, h = 320) => '<img src="data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '"><rect width="' + w + '" height="' + h + '" fill="#9cc"/></svg>') + '">',
  bigDoc(n) {
    let h = '';
    for (let i = 0; i < n; i++) {
      h += '<h1>Section ' + (i + 1) + '</h1><p>' + T.lorem(6) + '</p><p>' + T.lorem(14) + '</p>';
      if (i % 4 === 1) h += '<table>' + Array.from({ length: 25 }, (_, r) => '<tr><td>Row ' + (r + 1) + '</td><td>' + T.lorem(1) + '</td></tr>').join('') + '</table>';
      if (i % 5 === 2) h += '<p>' + T.img() + '</p>';
      if (i % 7 === 3) h += '<ul>' + Array.from({ length: 8 }, () => '<li>' + T.lorem(1) + '</li>').join('') + '</ul>';
      if (i % 9 === 8) h += '<div class="pb" contenteditable="false"></div>';
    }
    return h;
  },
  zoom() { let z = 1; for (let e = page; e; e = e.parentElement) z *= parseFloat(getComputedStyle(e).zoom) || 1; return z; },
  // Rect in unzoomed px relative to #page's live top.
  box(r) { const z = T.zoom(), t = page.getBoundingClientRect().top; return { t: (r.top - t) / z, b: (r.bottom - t) / z }; },
  outside({ t, b }, tol = 2) { const P = pager.pitch, k = Math.floor((t + tol) / P); return t < k * P - tol || b > k * P + pager.textH + tol; },
  textRects() {
    const out = [], w = document.createTreeWalker(page, NodeFilter.SHOW_TEXT), r = document.createRange();
    while (w.nextNode()) { r.selectNodeContents(w.currentNode); for (const q of r.getClientRects()) if (q.height > 0) out.push(T.box(q)); }
    return out;
  },
  textInGaps(tol = 2) {
    return [...T.textRects(), ...[...page.querySelectorAll('img')].map(i => T.box(i.getBoundingClientRect()))].filter(x => T.outside(x, tol)).length;
  },
  frames: (n = 2) => new Promise(r => { const f = () => (--n ? requestAnimationFrame(f) : r()); requestAnimationFrame(f); }),
  async settle() {
    await Promise.all([...page.querySelectorAll('img')].map(i => i.complete ? 0 : new Promise(r => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); })));
    await T.frames(2);
    if (pager.idle) await pager.idle();
  },
  caretAt(node, off) { page.focus(); const r = document.createRange(); r.setStart(node, off); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r); },
  async open(html) { load({ html }); await T.settle(); },
};
0`;

(async () => {
  const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const tab = tabs.find(t => t.type === 'page' && t.url.endsWith('write.html'));
  if (!tab) throw new Error('no write.html window found');
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  ws.onmessage = e => { const m = JSON.parse(e.data); pend.get(m.id)?.(m); };
  await ev(HELPERS);

  // A long mixed document: nothing in the gaps, one sheet box per page, readers see no gaps.
  await check('60 sections', `(async () => { load({ html: T.bigDoc(60) }); window.__pre = page.innerHTML; await T.settle(); return [T.textInGaps(), pager.pages() >= 40, document.querySelectorAll('#sheets .sheet').length === pager.pages()]; })()`, [0, true, true]);
  await check('no gaps saved by cleanHTML', `[pager.cleanHTML(page).includes('class="pg"'), page.querySelectorAll('.pg').length > 0, pager.cleanHTML(page) === __pre]`, [false, true, true]);
  await check('orphans/widows', `(() => {
    const bad = [];
    for (const g of page.querySelectorAll('span.pg')) {
      const blk = g.parentElement.closest('p,li,h1,h2,h3,h4,blockquote,pre,div'), gaps = [...blk.querySelectorAll('span.pg')], i = gaps.indexOf(g);
      const gb = T.box(g.getBoundingClientRect()), lo = i ? T.box(gaps[i - 1].getBoundingClientRect()).b : -1e9, hi = gaps[i + 1] ? T.box(gaps[i + 1].getBoundingClientRect()).t : 1e9;
      const tops = []; const w = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT), r = document.createRange();
      while (w.nextNode()) { r.selectNodeContents(w.currentNode); for (const q of r.getClientRects()) if (q.height > 0) { const t = T.box(q).t; if (!tops.some(x => Math.abs(x - t) < 3)) tops.push(t); } }
      const before = tops.filter(t => t >= lo - 1 && t < gb.t).length, after = tops.filter(t => t >= gb.b - 1 && t < hi).length;
      if (before < 2 || after < 2) bad.push([before, after]);
    }
    return [page.querySelectorAll('span.pg').length > 0, bad];
  })()`, [true, []]);
  await check('heading keeps with next', `[...page.querySelectorAll('h1')].filter(h => { const s = pager.sheetOf(h); return s < pager.pages() - 1 && s !== pager.sheetOf(h.nextElementSibling); }).length`, 0);
  await check('table rows whole', `[[...page.querySelectorAll('tr:not(.pg)')].filter(tr => T.outside(T.box(tr.getBoundingClientRect()))).length, page.querySelectorAll('tr.pg').length > 0, [...page.querySelectorAll('tr.pg td')].every(td => td.colSpan === 2)]`, [0, true, true]);
  await check('image whole', `[...page.querySelectorAll('img')].filter(i => T.outside(T.box(i.getBoundingClientRect()))).length`, 0);
  await check('manual break', `[...page.querySelectorAll('div.pb')].map(pb => { let n = pb.nextElementSibling; while (n && pager.isGap(n)) n = n.nextElementSibling; const t = T.box(n.getBoundingClientRect()).t; return Math.abs(t - Math.round(t / pager.pitch) * pager.pitch) <= 2; }).filter(ok => !ok).length`, 0);
  await check('scroll stays put', `(async () => { const s = document.getElementById('scroll'); s.scrollTop = Math.round(s.scrollHeight / 2); const before = s.scrollTop; repaginate({ full: true }); await T.settle(); return s.scrollTop === before; })()`, true);
  await check('status bar', `(async () => {
    const w = document.createTreeWalker(page, NodeFilter.SHOW_TEXT); let n;
    const r = document.createRange();
    while ((n = w.nextNode())) { r.selectNodeContents(n); const t = T.box(r.getBoundingClientRect()).t; if (t > 2 * pager.pitch + 100 && t < 2 * pager.pitch + 600) break; }
    T.caretAt(n, 0); await T.frames(2);
    return [document.getElementById('stPages').textContent, 'Page 3 of ' + pager.pages()];
  })().then(([a, b]) => a === b || a + ' != ' + b)`, true);
  await check('layout change', `(async () => {
    const p = pager.pages(); setLayout('orient', 'landscape'); await T.settle();
    const r = [T.textInGaps(), pager.pages() !== p, document.querySelectorAll('#sheets .sheet').length === pager.pages()];
    setLayout('orient', 'portrait'); await T.settle(); r.push(T.textInGaps(), pager.pages() === p); return r;
  })()`, [0, true, true, 0, true]);

  await check('striped table split', `(async () => {
    load({ html: '<p>' + T.lorem(30) + '</p><table class="striped">' + Array.from({ length: 60 }, (_, r) => '<tr><td>Row ' + (r + 1) + '</td><td>x</td></tr>').join('') + '</table>' });
    const bg = () => [...page.querySelectorAll('tr:not(.pg) td:first-child')].map(td => getComputedStyle(td).backgroundColor), before = bg();
    await T.settle();
    const gaps = [...page.querySelectorAll('tr.pg td')];
    return [gaps.length > 0, gaps.every(td => getComputedStyle(td).backgroundColor === 'rgba(0, 0, 0, 0)'), JSON.stringify(bg()) === JSON.stringify(before)];
  })()`, [true, true, true]);
  await check('oversize image', `(async () => { await T.open('<p>' + T.lorem(30) + '</p><p>' + T.img(500, 2000) + '</p><p>' + T.lorem(5) + '</p>'); const t = T.box(page.querySelector('img').getBoundingClientRect()).t; return [t > 0, Math.abs(t - Math.round(t / pager.pitch) * pager.pitch) <= 2]; })()`, [true, true]);
  await check('empty doc', `(async () => { await T.open('<p><br></p>'); return [pager.pages(), document.getElementById('stPages').textContent]; })()`, [1, 'Page 1 of 1']);
  await check('one huge paragraph', `(async () => { await T.open('<p>' + Array.from({ length: 12000 }, (_, i) => i % 9 ? 'lorem' : 'ipsum,').join(' ') + '</p>'); return [pager.pages() >= 5, T.textInGaps(), page.querySelectorAll('span.pg').length === pager.pages() - 1]; })()`, [true, 0, true]);
  await check('images loaded late', `(async () => {
    load({ html: T.bigDoc(20).replace(/<img src=/g, '<img data-late=') }); await T.frames(2);
    page.querySelectorAll('img[data-late]').forEach(i => (i.src = i.dataset.late)); await T.settle();
    return T.textInGaps();
  })()`, 0);

  // Zoom: measurements are converted to unzoomed px.
  await check('zoom doc', `T.open(T.bigDoc(30)).then(() => pager.pages() > 1)`, true);
  for (const z of [50, 150, 100]) await check(`zoom ${z}% no text in gaps`, `(async () => { setZoom(${z}); await T.settle(); return T.textInGaps(); })()`, 0);

  console.log(fails ? `\n${fails} FAILED` : '\nall write pages checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
