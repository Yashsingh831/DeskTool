// Drives a running Desk Write window (--remote-debugging-port=9223) over CDP.
// DESTRUCTIVE: replaces the open document, wipes undo history, and the app autosaves to localStorage.
// Only run it against a throwaway profile, never the installed Desk:
//   DESK_TEST=1 electron . --open=write --remote-debugging-port=9223 --user-data-dir=<scratch dir>
//   DESK_TEST=1 node tests/write-pages-check.js
// (DESK_TEST=1 on the app gives the print checks their PDF: deskTest.pdf(), Electron's printToPDF; CDP's has none.)
// A covered or minimised window runs no animation frames and the checks stall: keep it visible, or add to electron:
//   --disable-features=CalculateNativeWinOcclusion --disable-renderer-backgrounding --disable-backgrounding-occluded-windows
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
  for (let i = 0; i < n; i++) for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key, code: key.length === 1 ? 'Key' + key.toUpperCase() : key, windowsVirtualKeyCode: KEYS[key] || key.toUpperCase().charCodeAt(0), modifiers: mods, ...(type === 'keyDown' && !mods && (key === 'Enter' || key.length === 1) ? { text: key === 'Enter' ? '\r' : key } : {}) });
};
const typeText = s => cdp('Input.insertText', { text: s });
const CTRL = 2;
const click = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); };
// The text of each page of a PDF (Chromium's): content streams inflated, glyph codes mapped back through the fonts' ToUnicode maps.
const pdfText = buf => {
  const s = buf.toString('latin1'), obj = {}, h = x => parseInt(x, 16);
  for (const m of s.matchAll(/(\d+) 0 obj([\s\S]*?)endobj/g)) obj[m[1]] = m[2];
  const ref = (o, k) => (o.match(new RegExp('/' + k + '\\s*(\\d+) 0 R')) || [])[1];
  const data = n => { const o = obj[n], a = o.indexOf('stream') + 6; return require('zlib').inflateSync(Buffer.from(o.slice(a, o.lastIndexOf('endstream')).replace(/^\r?\n/, ''), 'latin1')).toString('latin1'); };
  const uni = n => {
    const m = {}, c = data(n), u = x => String.fromCharCode(...x.match(/..../g).map(h));
    for (const b of c.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const [, a, d] of b[1].matchAll(/<(\w+)>\s*<(\w+)>/g)) m[h(a)] = u(d);
    for (const b of c.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) for (const [, a, z, d] of b[1].matchAll(/<(\w+)>\s*<(\w+)>\s*<(\w+)>/g)) for (let i = h(a); i <= h(z); i++) m[i] = String.fromCharCode(h(d) + i - h(a));
    return m;
  };
  const pages = n => (/\/Kids/.test(obj[n]) ? [...obj[n].match(/\/Kids\s*\[([^\]]*)\]/)[1].matchAll(/(\d+) 0 R/g)].flatMap(k => pages(k[1])) : [n]);
  return pages(ref(obj[Object.keys(obj).find(k => /\/Type\s*\/Catalog/.test(obj[k]))], 'Pages')).map(p => {
    const fonts = {}; let font = {}, out = '';
    for (const [, f, n] of (obj[p].match(/\/Font\s*<<([^>]*)>>/)?.[1] || '').matchAll(/\/(\w+)\s*(\d+) 0 R/g)) fonts[f] = ref(obj[n], 'ToUnicode') ? uni(ref(obj[n], 'ToUnicode')) : {};
    for (const [, f, x] of data(ref(obj[p], 'Contents')).matchAll(/\/(\w+) [\d.]+ Tf|<([0-9A-Fa-f]+)>/g)) if (f) font = fonts[f] || {}; else out += (x.match(/..../g) || []).map(g => font[h(g)] || '').join('');
    return out;
  });
};
// Ctrl+Z one step at a time until the document equals __before; returns the steps taken, or -1.
const undoTo = async n => { for (let i = 1; i <= n; i++) { await press('z', 1, CTRL); if (await ev(`T.settle().then(() => pager.cleanHTML(page) === __before)`)) return i; } return -1; };

// In-page helpers shared by every check.
const HELPERS = `
window.T = {
  lorem: n => Array.from({ length: n }, (_, i) => 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua' + (i % 3 ? '. ' : ' — <b>bold</b> and <i>italic</i>. ')).join(''),
  img: (w = 500, h = 320) => '<img src="data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '"><rect width="' + w + '" height="' + h + '" fill="#9cc"/></svg>') + '">',
  bigDoc(n, rows = 25) {
    let h = '';
    for (let i = 0; i < n; i++) {
      h += '<h1>Section ' + (i + 1) + '</h1><p>' + T.lorem(6) + '</p><p>' + T.lorem(14) + '</p>';
      if (i % 4 === 1) h += '<table>' + Array.from({ length: rows }, (_, r) => '<tr><td>Row ' + (r + 1) + '</td><td>' + T.lorem(1) + '</td></tr>').join('') + '</table>';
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
  // Same, for what is on screen in #scroll only.
  textInGapsOnScreen(tol = 2) {
    const v = T.box(document.getElementById('scroll').getBoundingClientRect());
    return [...T.textRects(), ...[...page.querySelectorAll('img')].map(i => T.box(i.getBoundingClientRect()))].filter(x => x.b > v.t && x.t < v.b && T.outside(x, tol)).length;
  },
  frames: (n = 2) => new Promise(r => { const f = () => (--n ? requestAnimationFrame(f) : r()); requestAnimationFrame(f); }),
  async settle() {
    await Promise.all([...page.querySelectorAll('img')].map(i => i.complete ? 0 : new Promise(r => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); })));
    await T.frames(2);
    await pager.idle();
  },
  caretAt(node, off) { page.focus(); const r = document.createRange(); r.setStart(node, off); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r); },
  async open(html) { load({ html }); await T.settle(); },
  // One paragraph of unique words, so any lost or duplicated text shows.
  words: n => '<p>' + Array.from({ length: n }, (_, i) => 'word' + i).join(' ') + '</p>',
  txt: () => page.textContent.replace(/\\u00a0/g, ' '),
  // Offset of a DOM position in page.textContent (gaps hold no text).
  at(node, off) { const r = document.createRange(); r.setStart(page, 0); r.setEnd(node, off); return r.toString().length; },
  // First span gap with at least 10 characters of plain text on both sides.
  spanGap: () => [...page.querySelectorAll('span.pg')].find(g => g.previousSibling?.nodeType === 3 && g.previousSibling.length >= 10 && g.nextSibling?.nodeType === 3 && g.nextSibling.length >= 10),
  anchorInGap() { const a = getSelection().anchorNode; return !page.contains(a) || !!(a.nodeType === 1 ? a : a.parentElement).closest('.pg'); },
  // Captures what download() is given while fn runs.
  async capture(fn) { const d = window.download; let got; window.download = (n, c) => (got = c); try { await fn(); } finally { window.download = d; } return got; },
  // Real copy (native, or the app's copy handler) of a range; returns the clipboard's text/html.
  async copyHtml(r) { page.focus(); getSelection().removeAllRanges(); getSelection().addRange(r); await T.frames(1); document.execCommand('copy'); const it = (await navigator.clipboard.read())[0]; return it.types.includes('text/html') ? (await it.getType('text/html')).text() : ''; },
  span(a, ao, b, bo) { const r = document.createRange(); r.setStart(a, ao); r.setEnd(b, bo); return r; },
  async webText() { setWeb(true); await T.settle(); const t = page.innerText; setWeb(false); await T.settle(); return t; },
  // Caret in a text line in the middle of sheet s (else anywhere on it), scrolled to the middle of the window.
  caretOn(s) {
    const P = pager.pitch, H = pager.textH, w = document.createTreeWalker(page, NodeFilter.SHOW_TEXT), r = document.createRange(); let best = null;
    while (w.nextNode()) {
      const n = w.currentNode; if (n.length < 20) continue;
      r.setStart(n, 10); r.setEnd(n, 11); const q = r.getClientRects()[0]; if (!q) continue;
      const t = T.box(q).t; if (t >= s * P + H / 4 && t <= s * P + H * 3 / 4) { best = n; break; } if (!best && t >= s * P && t <= s * P + H) best = n;
    }
    const sc = document.getElementById('scroll'), sb = sc.getBoundingClientRect();
    if (!best) { // one block fills the sheet: the character in the middle of it
      sc.scrollTop += page.getBoundingClientRect().top + (s * P + H / 2) * T.zoom() - (sb.top + sb.height / 2);
      const p = page.getBoundingClientRect(), c = document.caretRangeFromPoint(p.left + p.width / 2, sb.top + sb.height / 2);
      T.caretAt(c.startContainer, c.startOffset); return c.startContainer;
    }
    T.caretAt(best, 10); r.setStart(best, 10); r.setEnd(best, 11);
    sc.scrollTop += r.getClientRects()[0].top - (sb.top + sb.height / 2);
    return best;
  },
  // Where every gap is: [sheet, tag, text offset].
  gapList: () => [...page.querySelectorAll('.pg')].map(g => [Math.floor((T.box(g.getBoundingClientRect()).t + 2) / pager.pitch), g.tagName, T.at(g.parentNode, [...g.parentNode.childNodes].indexOf(g))]),
  // The gaps as they are equal those of a full pass over the document with every gap removed first.
  fullEq() { const a = JSON.stringify(T.gapList()); pager.strip(); pager.paginate({ full: true }); const b = JSON.stringify(T.gapList()); return a === b || a.length + ' vs ' + b.length; },
  sheets: () => [...document.querySelectorAll('#sheets .sheet')],
  // What sheet i shows as its header ('h') or footer ('f'): the copy, or the real one when it sits there; null if none shows.
  hf(i, w) { const s = T.sheets()[i], e = s && [...s.querySelectorAll(w === 'h' ? '.hc, #hdr' : '.fc, #ftr')].find(e => e.checkVisibility()); return e ? e.textContent : null; },
  hfAll: w => T.sheets().map((s, i) => T.hf(i, w)),
  async openCols(html, cols) { load({ html, layout: { cols } }); await T.settle(); },
  // Sheets (but the last, and those ending in a manual break) whose text area is less than half used.
  underfilled() {
    const P = pager.pitch, used = [];
    for (const x of [...T.textRects(), ...[...page.querySelectorAll('img')].map(i => T.box(i.getBoundingClientRect()))]) { const s = Math.floor((x.t + 2) / P); used[s] = Math.max(used[s] || 0, x.b - s * P); }
    const pb = new Set([...page.querySelectorAll('div.pb')].map(b => pager.sheetOf(b)));
    return Array.from({ length: pager.pages() - 1 }, (_, s) => s).filter(s => !pb.has(s) && (used[s] || 0) < pager.textH / 2);
  },
  spanners: () => [...page.querySelectorAll('*')].filter(e => getComputedStyle(e).columnSpan === 'all').length,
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
  await ev('setWeb(false); setZoom(100)'); // start from Print layout at 100%, whatever an earlier run left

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

  // Editing at page edges: real keys, so beforeinput fires; native undo puts the document back exactly.
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  const edge = async (name, setup, keys, want, steps) => {
    try {
      await ev(`(async () => { ${setup}; window.__before = pager.cleanHTML(page); window.__txt = T.txt(); await T.frames(1); })()`);
      await keys();
      await check(name, `T.settle().then(() => (window.__after = pager.cleanHTML(page), ${want}))`, true);
      if (steps) {
        const k = await undoTo(steps); eq(`undo restores (${name}, ${k} step${k === 1 ? '' : 's'})`, k > 0, true);
        await press('y', Math.max(k, 1), CTRL); await check(`redo restores (${name})`, `T.settle().then(() => pager.cleanHTML(page) === __after)`, true);
      }
    } catch (e) { fails++; console.log(`FAIL ${name} — ${e.message.split('\n')[0]}`); }
  };
  const words = `await T.open(T.words(4000)); const g = T.spanGap(), a = g.previousSibling, b = g.nextSibling`;
  await edge('backspace at page edge', `${words}; window.__i = T.at(b, 0); T.caretAt(b, 0)`, () => press('Backspace', 4),
    `T.txt() === __txt.slice(0, __i - 4) + __txt.slice(__i) && T.textInGaps() === 0`, 4);
  await edge('delete at page edge', `${words}; window.__i = T.at(a, a.length); T.caretAt(a, a.length)`, () => press('Delete', 3),
    `T.txt() === __txt.slice(0, __i) + __txt.slice(__i + 3) && T.textInGaps() === 0`, 3);
  await edge('backspace merges across block gap', `await T.open(Array.from({ length: 120 }, (_, i) => '<p>Line ' + i + '</p>').join('')); const g = [...page.querySelectorAll('div.pg')].find(g => g.previousElementSibling?.tagName === 'P' && g.nextElementSibling?.tagName === 'P'); window.__n = page.querySelectorAll('p').length; T.caretAt(g.nextElementSibling.firstChild, 0)`,
    () => press('Backspace'), `page.querySelectorAll('p').length === __n - 1 && T.txt() === __txt`, 1);
  const P = ' New words typed at the very end of a page.', caretAt = n => `T.at(getSelection().anchorNode, getSelection().anchorOffset) === __i + ${n}`;
  await edge('typing keys at page end', `${words}; window.__i = T.at(a, a.length); T.caretAt(a, a.length)`, async () => { for (const c of 'abc') await press(c); },
    `T.txt() === __txt.slice(0, __i) + 'abc' + __txt.slice(__i) && ${caretAt(3)} && T.textInGaps() === 0`, 3);
  await edge('typed text at page end', `${words}; window.__i = T.at(a, a.length); T.caretAt(a, a.length)`, () => typeText(P),
    `T.txt() === __txt.slice(0, __i) + ${JSON.stringify(P)} + __txt.slice(__i) && ${caretAt(P.length)} && T.textInGaps() === 0`, 2);
  await edge('typing and Enter at page end', `${words}; T.caretAt(a, a.length)`, async () => { await typeText(P); await press('Enter', 3); },
    `T.textInGaps() === 0 && T.txt().split(${JSON.stringify(P)}).length === 2 && page.querySelectorAll('p').length === 4`);
  await check('exec(undo)/exec(redo) after typing', `(async () => { let n = 0; for (; n < 10 && pager.cleanHTML(page) !== __before; n++) { exec('undo'); await T.settle(); } const u = pager.cleanHTML(page) === __before; for (let i = 0; i < n; i++) { exec('redo'); await T.settle(); } return [u, pager.cleanHTML(page) === __after]; })()`, [true, true]);
  await check('undo with nothing to undo keeps gaps', `(async () => { await T.open(T.words(4000)); page.dispatchEvent(new InputEvent('beforeinput', { inputType: 'historyUndo' })); await T.settle(); return [page.querySelectorAll('.pg').length > 0, T.textInGaps()]; })()`, [true, 0]);
  await edge('delete selection across edge', `${words}; window.__i = T.at(a, a.length - 10); page.focus(); const r = document.createRange(); r.setStart(a, a.length - 10); r.setEnd(b, 10); getSelection().removeAllRanges(); getSelection().addRange(r)`,
    () => press('Backspace'), `T.txt() === __txt.slice(0, __i) + __txt.slice(__i + 20) && T.textInGaps() === 0`, 2);
  await edge('cut across edge', `${words}; window.__i = T.at(a, a.length - 10); page.focus(); const r = document.createRange(); r.setStart(a, a.length - 10); r.setEnd(b, 10); getSelection().removeAllRanges(); getSelection().addRange(r)`,
    () => ev(`(() => { const dt = new DataTransfer(); page.dispatchEvent(new ClipboardEvent('cut', { clipboardData: dt, bubbles: true, cancelable: true })); window.__dt = [dt.getData('text/plain'), dt.getData('text/html')]; })()`),
    `__dt[0] === __txt.slice(__i, __i + 20) && !/class="[^"]*\\bpg\\b/.test(__dt[1]) && T.txt() === __txt.slice(0, __i) + __txt.slice(__i + 20)`, 2);
  await edge('arrow keys cross gaps', `await T.open(T.words(4000)); const a = page.querySelector('span.pg').previousSibling; T.caretAt(a, a.length - 2)`,
    async () => { await press('ArrowDown'); await ev(`T.settle().then(() => (window.__down = [pager.sheetOf(getSelection().anchorNode, getSelection().anchorOffset), T.anchorInGap()]))`); await press('ArrowUp'); },
    `JSON.stringify([__down, pager.sheetOf(getSelection().anchorNode, getSelection().anchorOffset), T.anchorInGap()]) === JSON.stringify([[1, false], 0, false])`);
  await edge('click in gap', `await T.open(T.words(4000)); T.caretAt(page.firstElementChild.firstChild, 0); const s = document.getElementById('scroll'), z = T.zoom(); s.scrollTop += page.getBoundingClientRect().top + (pager.pitch - 12) * z - s.getBoundingClientRect().top - s.clientHeight / 2; await T.frames(2); const p = page.getBoundingClientRect(); window.__xy = [p.left + p.width / 2, p.top + (pager.pitch - 12) * z]`,
    async () => { const [x, y] = await ev('__xy'); await click(x, y); }, `!T.anchorInGap() && getSelection().anchorNode !== page.firstElementChild.firstChild && pager.sheetOf(getSelection().anchorNode, getSelection().anchorOffset) <= 1`);
  await edge('IME at page end', `${words}; window.__i = T.at(a, a.length); T.caretAt(a, a.length)`, async () => { await cdp('Input.imeSetComposition', { text: '日本', selectionStart: 2, selectionEnd: 2 }); await ev('T.frames(2)'); await typeText('日本語'); },
    `T.txt() === __txt.slice(0, __i) + '日本語' + __txt.slice(__i) && ${caretAt(3)} && T.textInGaps() === 0`);
  await edge('paste at page end', `${words}; T.caretAt(a, a.length); await T.frames(1); exec('insertHTML', T.bigDoc(3))`, async () => {},
    `(() => { if (T.textInGaps() !== 0 || !page.querySelector('table')) return false; page.focus(); const r = document.createRange(); r.selectNodeContents(page); getSelection().removeAllRanges(); getSelection().addRange(r); const dt = new DataTransfer(); page.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true })); const h = dt.getData('text/html'); return h.includes('Section 3') && h.includes('<table') && !/class="[^"]*\\bpg\\b/.test(h) && !dt.getData('text/plain').includes('\\n\\n\\n'); })()`);
  // The user's own class="pg" is not a gap: opened or pasted, its text stays (on the page, for readers, in autosave).
  const kept = `T.settle().then(() => new Promise(r => setTimeout(r, 800))).then(async () => { const a = [T.txt().includes('Keep me'), pager.cleanText(page).includes('Keep me'), pager.cleanHTML(page).includes('Keep me'), JSON.parse(localStorage.getItem(KEY)).html.includes('Keep me'), T.textInGaps()]; repaginate({ full: true }); await T.settle(); return [...a, T.txt().includes('Keep me')]; })`;
  await check('opened class "pg" is kept', `T.open(T.words(2000) + '<p class="pg">Keep me</p>' + T.words(2000)).then(() => ${kept})`, [true, true, true, true, 0, true]);
  await check('opened class "pg" around an image is kept', `(async () => { await T.open(T.words(2000) + '<p class="pg" contenteditable="false">' + T.img() + '</p>' + T.words(2000)); const a = [page.querySelectorAll('img').length, pager.cleanHTML(page).includes('<img')]; repaginate({ full: true }); await T.settle(); return [...a, page.querySelectorAll('img').length, pager.cleanHTML(page).includes('<img'), T.textInGaps()]; })()`, [1, true, 1, true, 0]);
  await check('opened image with class "pg" is kept', `(async () => { await T.open(T.words(2000) + '<p>' + T.img().replace('<img', '<img class="pg" contenteditable="false"') + '</p>' + T.words(2000)); repaginate({ full: true }); await T.settle(); return [page.querySelectorAll('img').length, pager.cleanHTML(page).includes('<img'), T.textInGaps()]; })()`, [1, true, 0]);
  try {
    await ev(`(async () => { await T.open(T.words(2000) + '<p><br></p>' + T.words(2000)); T.caretAt(page.children[[...page.children].findIndex(p => p.tagName === 'P' && !p.textContent)], 0); await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob(['<p>a</p><p class="pg">Keep me</p><p>b</p>'], { type: 'text/html' }), 'text/plain': new Blob(['a Keep me b'], { type: 'text/plain' }) })]); })()`);
    await press('v', 1, CTRL);
    await check('pasted class "pg" is kept', kept, [true, true, true, true, 0, true]);
  } catch (e) { fails++; console.log(`FAIL pasted class "pg" is kept — ${e.message.split('\n')[0]}`); }
  // Formatting a selection across a gap: native undo puts the document back exactly.
  const across = `await T.open(T.words(4000)); const g = T.spanGap(), r = T.span(g.previousSibling, g.previousSibling.length - 10, g.nextSibling, 10); page.focus(); getSelection().removeAllRanges(); getSelection().addRange(r); savedRange = r.cloneRange()`;
  await edge('font size across a span gap', across, () => ev('setFontSize(20)'), `pager.cleanHTML(page) !== __before`, 3); // not textInGaps: a sheet's first line that grows mid-line sticks up by the extra height (the gap aligns its first character)
  await edge('Ctrl+B across a span gap', across, () => press('b', 1, CTRL), `pager.cleanHTML(page) !== __before && T.textInGaps() === 0`, 3);
  // Two size changes, then undo: the first undo steps back to the first size, the rest to the start.
  try {
    await ev(`(async () => { ${across}; window.__before = pager.cleanHTML(page); await T.frames(1); setFontSize(20); await T.settle(); window.__mid = pager.cleanHTML(page); setFontSize(28); await T.settle(); window.__after = pager.cleanHTML(page); })()`);
    let k = 0; while (k < 3 && !(await ev(`T.settle().then(() => pager.cleanHTML(page) === __mid)`))) { await press('z', 1, CTRL); k++; }
    await check('font size twice: undo reaches the first size', `T.settle().then(() => [pager.cleanHTML(page) === __mid, __mid !== __before, __mid !== __after])`, [true, true, true]);
    const j = await undoTo(4); eq('font size twice: undo reaches the start', j > 0, true);
  } catch (e) { fails++; console.log(`FAIL font size twice — ${e.message.split('\n')[0]}`); }

  // Everything that reads the document sees it without gaps.
  await check('readers: doc with every gap kind', `(async () => { await T.open(T.bigDoc(10)); window.__web = await T.webText(); return ['div', 'span', 'tr', 'li'].map(t => !!page.querySelector(t + '.pg')); })()`, [true, true, true, true]);
  await check('readers: autosave', `new Promise(r => setTimeout(r, 800)).then(() => { const h = JSON.parse(localStorage.getItem(KEY)).html; return [h.includes('class="pg"'), h.includes('Section 10')]; })`, [false, true]);
  await check('readers: save html/txt', `(async () => { const h = await T.capture(() => save('html')), t = await T.capture(() => save('txt')); return [/class="pg"/.test(h), h.includes('Section 10'), t === __web]; })()`, [false, true, true]);
  await check('readers: word count', `(async () => { wordCount(); await T.frames(1); const d = document.querySelector('dialog[open]'), m = d.textContent; d.close(); const t = pager.cleanText(page), w = t.trim().split(/\\s+/).length; return [+m.match(/Words: (\\d+)/)[1] === w, +m.match(/with spaces\\): (\\d+)/)[1] === __web.length]; })()`, [true, true]);
  await check('readers: Claude context', `(() => { T.caretAt(page.firstElementChild.firstChild, 0); savedRange = getSelection().getRangeAt(0).cloneRange(); return claudeCtx().text === __web.trim(); })()`, true);
  await check('readers: blocksInSel skips gaps', `(() => { const g = page.querySelector('div.pg'), r = document.createRange(); r.setStartBefore(g.previousElementSibling); r.setEndAfter(g.nextElementSibling); savedRange = r; return blocksInSel().filter(b => pager.isGap(b)).length; })()`, 0);
  await check('readers: replace all across a gap', `(async () => {
    const g = T.spanGap(), find = g.previousSibling.data.match(/\\S+\\s+$/)[0] + g.nextSibling.data.match(/^\\S+/)[0];
    const c = page.cloneNode(true); c.querySelectorAll('.pg').forEach(x => x.remove()); c.normalize();
    const re = new RegExp(find.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&'), 'gi'), w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT); let want = 0;
    while (w.nextNode()) want += (w.currentNode.data.match(re) || []).length;
    const p = findReplace(true); await T.frames(1);
    const d = document.querySelector('dialog[open]'); d.querySelector('[name=f]').value = find; d.querySelector('[name=r]').value = 'ZZQ'; d.querySelector('.primary').click();
    await p; document.querySelector('dialog[open]')?.close(); await T.settle();
    return [want > 0, (page.textContent.match(/ZZQ/g) || []).length === want, T.textInGaps()];
  })()`, [true, true, 0]);
  await check('readers: find next across a gap', `(async () => {
    await T.open(T.bigDoc(10)); const g = T.spanGap(), find = g.previousSibling.data.match(/\\S+\\s+$/)[0] + g.nextSibling.data.match(/^\\S+/)[0];
    T.caretAt(g.previousSibling, Math.max(0, g.previousSibling.length - find.length - 1)); await T.frames(1);
    const p = findReplace(false); await T.frames(1);
    const d = document.querySelector('dialog[open]'); d.querySelector('[name=f]').value = find; d.querySelector('.primary').click();
    await p; await T.frames(1); const nf = !!document.querySelector('dialog[open]'); document.querySelector('dialog[open]')?.close(); await T.settle();
    return [getSelection().toString().replace(/\\s+/g, ' ') === find.replace(/\\s+/g, ' '), nf, T.textInGaps()];
  })()`, [true, false, 0]);
  await check('readers: tableOp rowBelow before a gap row', `(() => {
    const tr = page.querySelector('tr.pg').previousElementSibling, table = tr.closest('table'), n = table.querySelectorAll('tr:not(.pg)').length;
    T.caretAt(tr.cells[0].firstChild, 0); savedRange = getSelection().getRangeAt(0).cloneRange();
    tableOp('rowBelow'); let next = tr.nextElementSibling; while (next && pager.isGap(next)) next = next.nextElementSibling;
    return [table.querySelectorAll('tr:not(.pg)').length === n + 1, !!next && !pager.isGap(next) && next.textContent === ''];
  })()`, [true, true]);
  await check('copy two table cells keeps the table', `(async () => { await T.open(T.bigDoc(10)); const tr = [...page.querySelectorAll('tr:not(.pg)')].find(t => !pager.isGap(t.previousElementSibling) && !pager.isGap(t.nextElementSibling)); const h = await T.copyHtml(T.span(tr.cells[0].firstChild, 0, tr.cells[1].firstChild, 5)); return [h.includes('<table'), h.includes('<td')]; })()`, [true, true]);
  await check('copy across list items keeps the list', `(async () => { const li = [...page.querySelectorAll('li:not(.pg)')].find(l => l.nextElementSibling && !pager.isGap(l.nextElementSibling)); const h = await T.copyHtml(T.span(li.firstChild, 3, li.nextElementSibling.firstChild, 5)); return /<(ul|ol)/.test(h); })()`, true);
  await check('copy across a table gap row', `(async () => { const g = page.querySelector('tr.pg'), a = g.previousElementSibling.cells[0].firstChild, b = g.nextElementSibling.cells[0].firstChild; const h = await T.copyHtml(T.span(a, 0, b, 3)); return [h.includes('<table'), /class="[^"]*\\bpg\\b/.test(h), h.includes(b.data.slice(0, 3))]; })()`, [true, false, true]);
  await check('.docx has no gap paragraphs', `(async () => {
    await loadScript('vendor/jszip.min.js'); await T.open(T.bigDoc(10));
    const paras = async () => { const b = await docxBlob(); const x = await (await JSZip.loadAsync(b)).file('word/document.xml').async('string'); return (x.match(/<w:p[ >]/g) || []).length; };
    const paged = await paras(); setWeb(true); await T.settle(); const web = await paras(); setWeb(false); await T.settle();
    return [page.querySelectorAll('.pg').length > 0, paged === web];
  })()`, [true, true]);

  // Speed: after an edit only the sheets on screen are paginated at once, the rest in the background.
  const ms = v => (typeof v === 'number' ? v.toFixed(2) + ' ms' : String(v));
  // An undo in a document with no gaps must not switch off putting gaps back on later undos (fresh page: no observer yet).
  try {
    await cdp('Page.reload', { ignoreCache: true }); await new Promise(r => setTimeout(r, 3000));
    await ev(HELPERS); await ev('setWeb(false); setZoom(100)');
    await ev(`(async () => {
      await T.open('<p>One short page.</p>'); T.caretAt(page.firstElementChild.firstChild, 3); savedRange = getSelection().getRangeAt(0).cloneRange(); exec('undo'); await T.settle();
      T.caretAt(page.firstElementChild.firstChild, 15); savedRange = getSelection().getRangeAt(0).cloneRange();
      exec('insertHTML', T.bigDoc(100).replace(/<p><img [^>]*><\\/p>/g, '')); await T.settle(); // no images: their load events would run a full pass
      T.caretOn(Math.floor(pager.pages() / 2)); await T.frames(2);
    })()`);
    await typeText('x'); await ev('T.settle()');
    await press('z', 1, CTRL);
    const t = await ev(`T.frames(2).then(() => pager.lastSyncMs)`);
    console.log(`     lastSyncMs Ctrl+Z after an undo in a document with no gaps: ${ms(t)}`);
    eq('undo after an undo with no gaps < 30 ms (gaps put back)', t < 30, true);
  } catch (e) { fails++; console.log(`FAIL undo after an undo with no gaps — ${e.message.split('\n')[0]}`); }
  await ev(`T.open(T.bigDoc(100))`);
  for (const [name, s] of [['sheet 1', '0'], ['middle', 'Math.floor(pager.pages() / 2)'], ['last', 'pager.pages() - 1']]) {
    try {
      await ev(`(async () => { T.caretOn(${s}); await T.frames(2); })()`);
      await typeText('x');
      const t = await ev(`T.frames(2).then(() => pager.lastSyncMs)`); await ev('T.settle()');
      console.log(`     lastSyncMs keystroke on ${name}: ${ms(t)}`);
      eq(`keystroke on ${name} < 16 ms`, t < 16, true);
    } catch (e) { fails++; console.log(`FAIL keystroke on ${name} — ${e.message.split('\n')[0]}`); }
  }
  // A whole keystroke at a sheet edge, middle sheet: keydown to the end of the next frame with its layout (pager part: lastSyncMs).
  for (const [name, find] of [['block before a div gap', `[...page.querySelectorAll('div.pg')].map(g => g.previousElementSibling).find(b => b?.tagName === 'P' && b.lastChild?.nodeType === 3 && T.box(b.getBoundingClientRect()).t > s * pager.pitch)?.lastChild`],
    ['span-split paragraph', `[...page.querySelectorAll('span.pg')].find(g => g.previousSibling?.nodeType === 3 && T.box(g.getBoundingClientRect()).t > s * pager.pitch)?.previousSibling`]]) {
    try {
      await ev(`(async () => {
        const s = Math.floor(pager.pages() / 2), n = ${find}; T.caretAt(n, n.length);
        const sc = document.getElementById('scroll'), sb = sc.getBoundingClientRect(), r = T.span(n, n.length - 1, n, n.length); sc.scrollTop += r.getClientRects()[0].top - (sb.top + sb.height / 2); await T.frames(2);
        window.__ks = null; let t0, t1;
        addEventListener('keydown', () => { t0 = performance.now(); }, { capture: true, once: true });
        page.addEventListener('input', () => { t1 = performance.now(); requestAnimationFrame(v => { page.offsetHeight; __ks = [performance.now() - t0, t1 - t0, v - t1, performance.now() - v]; }); }, { once: true }); // after the app's frame callback
      })()`);
      await press('x');
      const [[t, edit, wait, frame], sync] = await ev(`T.frames(2).then(() => [__ks, pager.lastSyncMs])`); await ev('T.settle()');
      console.log(`     whole keystroke, ${name}, middle sheet: ${ms(t)} = keydown to input ${ms(edit)} + wait for the frame ${ms(wait)} + frame ${ms(frame)} (pager ${ms(sync)})${t < 33 ? '' : ' (over 33 ms: measured, see the final-fixes report)'}`);
      eq(`whole keystroke, ${name}: pager < 16 ms`, sync < 16, true);
    } catch (e) { fails++; console.log(`FAIL whole keystroke, ${name} — ${e.message.split('\n')[0]}`); }
  }
  await check('background result equals full pass',`T.settle().then(() => [T.textInGaps(), T.fullEq()])`, [0, true]);
  try {
    await ev(`(async () => { T.caretOn(0); await T.frames(2); })()`);
    await press('Enter');
    const [t, p] = await ev(`T.frames(2).then(() => [pager.lastSyncMs, pager.pending])`);
    console.log(`     lastSyncMs Enter on sheet 1: ${ms(t)} (background pending after it: ${p})`);
    await check('Enter on sheet 1 shifts all', `T.settle().then(() => [T.textInGaps(), +document.getElementById('stPages').textContent.match(/of (\\d+)/)[1] === pager.pages(), T.fullEq()])`, [0, true, true]);
  } catch (e) { fails++; console.log(`FAIL Enter on sheet 1 shifts all — ${e.message.split('\n')[0]}`); }
  try {
    await ev(`(async () => { T.caretOn(0); await T.frames(2); })()`);
    await press('Enter'); // moves every page end, so the background has the whole document to do
    await ev(`T.frames(1).then(() => { window.__pend = pager.pending; T.caretOn(60); })`);
    await typeText('y');
    const t = await ev(`T.frames(2).then(() => pager.lastSyncMs)`);
    console.log(`     lastSyncMs second edit, during background: ${ms(t)} (background pending at it: ${await ev('__pend')})`);
    eq('edit during background < 16 ms', t < 16, true);
    await check('edit during background', `T.settle().then(() => [T.textInGaps(), T.fullEq()])`, [0, true]);
  } catch (e) { fails++; console.log(`FAIL edit during background — ${e.message.split('\n')[0]}`); }
  // Typing past the background pass, below a page edge inside a paragraph: the screen shows whole sheets at once and does not move.
  try {
    await ev(`(async () => { T.caretOn(0); await T.frames(2); })()`);
    await press('Enter');
    await ev(`T.frames(1).then(() => {
      const g = [...page.querySelectorAll('span.pg')].find(g => T.box(g.getBoundingClientRect()).t > 60 * pager.pitch && g.nextSibling?.nodeType === 3 && g.nextSibling.length > 20);
      T.caretAt(g.nextSibling, 10); const s = document.getElementById('scroll'), sb = s.getBoundingClientRect(), r = T.span(g.nextSibling, 10, g.nextSibling, 11);
      s.scrollTop += r.getClientRects()[0].top - (sb.top + sb.height / 2);
      window.__pend = pager.pending; window.__gaps = T.textInGapsOnScreen(); window.__st = s.scrollTop;
    })`);
    await typeText('x');
    const [t, gaps, still, pend, before] = await ev(`T.frames(1).then(() => [pager.lastSyncMs, T.textInGapsOnScreen(), document.getElementById('scroll').scrollTop === __st, __pend, __gaps])`);
    console.log(`     lastSyncMs typing past the background pass: ${ms(t)} (background pending: ${pend}; text in gaps on screen before typing: ${before})`);
    eq('typing past the background pass: screen right in the next frame', [gaps, still, t < 16], [0, true, true]);
    await check('typing past the background pass: result', `T.settle().then(() => [T.textInGaps(), T.fullEq()])`, [0, true]);
  } catch (e) { fails++; console.log(`FAIL typing past the background pass — ${e.message.split('\n')[0]}`); }
  // Ctrl+Z puts back the gaps before the change, so only the sheets around it are redone (also past a paragraph split many times).
  for (const [name, doc, sheet] of [['middle sheet', '', 'Math.floor(pager.pages() / 2)'], ['sheet after an 11-sheet paragraph', `T.bigDoc(3) + '<p>' + Array.from({ length: 8000 }, (_, i) => i % 9 ? 'lorem' : 'ipsum,').join(' ') + '</p>' + T.bigDoc(40)`, 'pager.pages() - 10']]) {
    try {
      if (doc) await ev(`T.open(${doc})`);
      await ev(`(async () => { T.caretOn(${sheet}); await T.frames(2); window.__before = pager.cleanHTML(page); })()`);
      await typeText('x'); await ev('T.settle()');
      await ev(`window.__st = document.getElementById('scroll').scrollTop`);
      await press('z', 1, CTRL);
      eq(`undo on the ${name}: screen still in the next frame`, await ev(`T.frames(1).then(() => document.getElementById('scroll').scrollTop === __st)`), true);
      const t = await ev(`T.frames(1).then(() => pager.lastSyncMs)`);
      console.log(`     lastSyncMs Ctrl+Z on the ${name}: ${ms(t)}${t < 16 ? '' : ' (over 16 ms: measured; see the task 3 report)'}`);
      eq(`undo on the ${name} < 30 ms (gaps put back)`, t < 30, true);
      await check(`undo on the ${name}: result`, `T.settle().then(() => [pager.cleanHTML(page) === __before, T.textInGaps(), T.fullEq()])`, [true, 0, true]);
    } catch (e) { fails++; console.log(`FAIL undo on the ${name} — ${e.message.split('\n')[0]}`); }
  }
  await ev(`T.open(T.bigDoc(100))`);
  await check('readers wait', `(async () => {
    const force = () => { page.firstElementChild.before(Object.assign(document.createElement('p'), { textContent: 'Pushes every page.' })); pager.paginate({ from: 0, untilSheet: 0 }); return pager.pending; };
    const ct = pager.cleanText, ig = pager.isGap, seen = []; let first = null;
    try {
      pager.cleanText = r => (seen.push(pager.pending), ct(r));
      const p1 = force(); wordCount(); document.querySelector('dialog[open]')?.close();
      const p2 = force(); pager.isGap = g => (first ??= pager.pending, ig(g)); await docxBlob(); pager.isGap = ig;
      const p3 = force(); dispatchEvent(new Event('beforeprint')); const p4 = pager.pending;
      return [p1, seen[0], p2, first, p3, p4, T.textInGaps()];
    } finally { pager.cleanText = ct; pager.isGap = ig; dispatchEvent(new Event('afterprint')); await T.settle(); }
  })()`, [true, false, true, false, true, false, 0]);
  try {
    await ev(`T.open(T.bigDoc(3) + '<p>' + Array.from({ length: 8000 }, (_, i) => i % 9 ? 'lorem' : 'ipsum,').join(' ') + '</p>' + T.bigDoc(3))`);
    const sheets = await ev(`(() => { const p = [...page.children].find(b => b.textContent.length > 30000), a = T.box(p.getBoundingClientRect()); return [Math.floor(a.t / pager.pitch), Math.floor(a.b / pager.pitch)]; })()`);
    await ev(`(async () => { T.caretOn(${Math.floor((sheets[0] + sheets[1]) / 2)}); await T.frames(2); })()`);
    await typeText('x');
    const t = await ev(`T.frames(2).then(() => pager.lastSyncMs)`);
    console.log(`     lastSyncMs keystroke in a ${sheets[1] - sheets[0] + 1}-sheet paragraph: ${ms(t)}${t < 16 ? '' : ' (over 16 ms: measured, not a failure)'}`);
    await check('keystroke in a 10-sheet paragraph: result', `T.settle().then(() => [T.textInGaps(), T.fullEq()])`, [0, true]);
  } catch (e) { fails++; console.log(`FAIL keystroke in a 10-sheet paragraph — ${e.message.split('\n')[0]}`); }
  // How much one Ctrl+Z takes back after typing "hello world" key by key, mid-sheet (Web layout shows the browser's own grouping).
  for (const web of [true, false]) {
    try {
      await ev(`(async () => { await T.open(T.bigDoc(10)); setWeb(${web}); await T.settle(); const calm = b => b && !pager.isGap(b) && !b.querySelector('.pg'), b = [...page.children].find(b => b.tagName === 'P' && b.firstChild?.nodeType === 3 && b.firstChild.length > 20 && calm(b) && calm(b.previousElementSibling) && calm(b.nextElementSibling) && T.box(b.getBoundingClientRect()).t > pager.pitch); T.caretAt(b.firstChild, 10); b.scrollIntoView({ block: 'center' }); await T.frames(2); window.__before = pager.cleanHTML(page); window.__len = T.txt().length; })()`);
      for (const c of 'hello world') { await press(c); await ev('T.settle()'); }
      const typed = await ev('T.txt().length - __len');
      await check(`status-bar words after idle (${web ? 'Web' : 'Print'} layout)`, `T.settle().then(() => { const t = pager.cleanText(page).trim(); return document.getElementById('stWords').textContent === t.split(/\\s+/).length + ' words'; })`, true);
      await press('z', 1, CTRL); const undone = await ev('T.settle().then(() => __len + 11 - T.txt().length)');
      const left = (await ev('pager.cleanHTML(page) === __before')) ? 0 : await undoTo(11);
      console.log(`     undo groups typing (${web ? 'Web' : 'Print'} layout): one Ctrl+Z undid ${undone} of ${typed} typed characters`);
      if (!web) { eq('undo groups typing', undone > 1, true); eq('undo groups typing: undo restores exactly', left !== -1, true); }
      if (web) await ev('setWeb(false)');
    } catch (e) { fails++; console.log(`FAIL undo groups typing — ${e.message.split('\n')[0]}`); }
  }

  // Header, footer, watermark, border and page colour on every sheet; page numbers. The border is checked as present, not as 2px: Chrome snaps it to whole device pixels (1.6px at 125% scaling).
  await check('copies on every sheet', `(async () => {
    await T.open(T.bigDoc(12)); ftr.innerHTML = 'Confidential'; ftr.dispatchEvent(new Event('input'));
    setLayout('watermark', 'DRAFT'); setLayout('pageColor', '#fbf7ec'); setLayout('border', true); await T.settle();
    const sh = T.sheets();
    return [sh.length === pager.pages() && sh.length > 3, T.hfAll('f').every(t => t === 'Confidential'),
      sh.every(s => [...s.querySelectorAll('.wmc')].some(w => w.textContent === 'DRAFT' && w.checkVisibility())),
      sh.every(s => getComputedStyle(s).backgroundColor === 'rgb(251, 247, 236)'), sh.every(s => { const a = getComputedStyle(s, '::after'); return a.borderTopStyle === 'solid' && parseFloat(a.borderTopWidth) >= 1; })];
  })()`, [true, true, true, true, true]);
  await check('insert keeps text', `(async () => {
    insertPageNumber('bottom', 'right', 'pageof'); await T.settle(); const p = ftr.querySelector('.pnum');
    return [ftr.textContent.startsWith('Confidential'), ftr.querySelectorAll('.pnum').length, getComputedStyle(p).textAlign, getComputedStyle(p).display, T.hf(2, 'f') === 'ConfidentialPage 3 of ' + pager.pages()];
  })()`, [true, 1, 'right', 'block', true]);
  await check('one number per document', `(async () => { insertPageNumber('top', 'center', 'n'); await T.settle(); return [ftr.querySelectorAll('.pnum').length, hdr.querySelectorAll('.pnum').length, T.hf(1, 'h'), T.hf(1, 'f')]; })()`, [0, 1, '2', 'Confidential']);
  await check('different first page', `(async () => { setLayout('firstPage', true); await T.settle(); return [T.hf(0, 'h'), T.hf(0, 'f'), T.hf(1, 'h'), T.hf(1, 'f')]; })()`, [null, null, '2', 'Confidential']);
  await check('start at', `(async () => {
    setLayout('firstPage', false); setLayout('startAt', 5); insertPageNumber('top', 'center', 'pageof'); await T.settle(); const n = pager.pages();
    return [T.hf(0, 'h') === 'Page 5 of ' + n, T.hf(1, 'h') === 'Page 6 of ' + n, hdr.querySelectorAll('.pnum').length];
  })()`, [true, true, 1]);
  try {
    const xy = await ev(`(async () => { setLayout('startAt', 1); await T.settle(); const c = T.sheets()[3].querySelector('.hc'); c.scrollIntoView({ block: 'center' }); await T.frames(2); const r = c.getBoundingClientRect(); return [r.left + 5, r.top + r.height / 2]; })()`);
    await click(...xy); await typeText('Draft ');
    await check('edit on any sheet', `T.settle().then(() => [hdr.textContent, hdr.parentNode === T.sheets()[3], T.hfAll('h').every((t, i) => t === 'Draft Page ' + (i + 1) + ' of ' + pager.pages())])`, ['Draft Page 4 of ' + await ev('pager.pages()'), true, true]);
    await press('z', 1, CTRL);
    await check('edit on any sheet: undo', `T.settle().then(() => [hdr.textContent.includes('Draft'), hdr.querySelectorAll('.pnum').length, T.hfAll('h').every((t, i) => t === 'Page ' + (i + 1) + ' of ' + pager.pages())])`, [false, 1, true]);
  } catch (e) { fails++; console.log(`FAIL edit on any sheet — ${e.message.split('\n')[0]}`); }
  await check('numbers follow reflow', `(async () => {
    const n = pager.pages(); [...page.children].slice(-20).forEach(b => b.remove()); page.dispatchEvent(new Event('input')); await T.settle(); const m = pager.pages();
    const shown = [...document.querySelectorAll('#sheets [data-f=pages]')].filter(f => f.checkVisibility());
    return [m < n, T.sheets().length === m, shown.length === m, shown.every(f => f.textContent === String(m))];
  })()`, [true, true, true, true]);
  // Copies are redrawn only for sheets whose number, count or template changed; measured on 100 sections with "Page X of Y".
  try {
    await ev(`(async () => { load({ html: T.bigDoc(100), footer: 'Confidential' }); await T.settle(); insertPageNumber('bottom', 'center', 'pageof'); await T.settle(); T.caretOn(0); await T.frames(2);
      window.__rs = []; const rs = renderSheets; window.__rsOrig = rs; renderSheets = n => { const t = performance.now(); rs(n); __rs.push(performance.now() - t); }; })()`);
    await press('Enter');
    const [t, first] = await ev(`T.frames(2).then(() => [pager.lastSyncMs, __rs[0]])`);
    const all = await ev(`T.settle().then(() => { renderSheets = __rsOrig; return [Math.max(...__rs), __rs.length, pager.pages()]; })`);
    console.log(`     Enter on sheet 1 with "Page X of Y" footers: lastSyncMs ${ms(t)}, renderSheets in that frame ${ms(first)}, slowest renderSheets ${ms(all[0])} (${all[1]} calls, ${all[2]} sheets)`);
    eq('header/footer copies on the keystroke path < 16 ms', t + first < 16, true);
    const ht = await ev(`(async () => { const t = performance.now(); ftr.querySelector('.pnum').before('x'); ftr.dispatchEvent(new Event('input')); const d = performance.now() - t; await T.settle(); return d; })()`);
    console.log(`     typing in the footer, 100 sections (every copy redrawn): ${ms(ht)}`);
  } catch (e) { fails++; console.log(`FAIL copies timing — ${e.message.split('\n')[0]}`); }
  await check('old documents', `(() => { load({ html: '<p>x</p>', layout: { size: 'A4', orient: 'portrait', margin: 'Normal', cols: 1 } }); return [layout.firstPage, layout.startAt]; })()`, [false, 1]);
  await check('remove', `(async () => {
    hdr.innerHTML = '<div class="pnum"><span class="fld" data-f="page" contenteditable="false">1</span></div>'; ftr.innerHTML = 'Keep<div class="pnum" style="text-align:left">Page <span class="fld" data-f="page" contenteditable="false">1</span></div>';
    removePageNumbers(); await T.settle(); return [document.querySelectorAll('.pnum').length, ftr.innerHTML, T.hf(0, 'f')];
  })()`, [0, 'Keep', 'Keep']);
  // Text the user types on the number line is theirs: removing or re-inserting the number keeps it.
  const onNumberLine = async (setup, end) => { await ev(`(async () => { await T.open('<p>x</p>'); hdr.innerHTML = ftr.innerHTML = ''; hdr.dispatchEvent(new Event('input')); ${setup}; await T.settle();
    const p = hdr.querySelector('.pnum'); hdr.focus(); const r = document.createRange(); r.setStart(p, ${end ? 'p.childNodes.length' : '0'}); getSelection().removeAllRanges(); getSelection().addRange(r); })()`); };
  try {
    await onNumberLine(`insertPageNumber('top', 'left', 'n')`); await typeText('Title');
    await check('typed on the number line, then remove', `(async () => { removePageNumbers(); await T.settle(); return [hdr.textContent, hdr.querySelectorAll('.fld, .pnum').length]; })()`, ['Title', 0]);
    await onNumberLine(`insertPageNumber('top', 'center', 'pageof')`); await typeText('Title ');
    await check('typed on the number line, then insert at the bottom', `(async () => { insertPageNumber('bottom', 'right', 'page'); await T.settle(); return [hdr.textContent, hdr.querySelectorAll('.fld, .pnum').length, ftr.querySelectorAll('.pnum').length]; })()`, ['Title ', 0, 1]);
    await onNumberLine(`insertPageNumber('top', 'center', 'pageof')`, true); await press('Enter'); await typeText('Second');
    await check('new line after the number line, then re-insert', `(async () => { insertPageNumber('top', 'right', 'page'); await T.settle(); return [hdr.textContent.includes('Second'), document.querySelectorAll('#hdr .pnum, #ftr .pnum').length, hdr.querySelector('.pnum').textContent]; })()`, [true, 1, 'Page 1']);
  } catch (e) { fails++; console.log(`FAIL typed on the number line — ${e.message.split('\n')[0]}`); }
  await check('Web layout numbers the header as the first page', `(async () => {
    await T.open(T.bigDoc(8)); hdr.innerHTML = ''; insertPageNumber('top', 'center', 'pageof'); await T.settle(); const n = pager.pages();
    const c = T.sheets()[3].querySelector('.hc'); c.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); setWeb(true); await T.settle(); const t = hdr.textContent; setWeb(false); await T.settle();
    return [n > 4, t === 'Page 1 of ' + n];
  })()`, [true, true]);
  await check('one sheet, different first page: no redraw per pass, Header button shows it', `(async () => {
    await T.open('<p>x</p>'); setLayout('firstPage', true); await T.settle(); const s0 = T.sheets()[0]; let muts = 0; const mo = new MutationObserver(m => (muts += m.length)); mo.observe(s0, { childList: true, subtree: true, characterData: true });
    repaginate({ full: true }); await T.settle(); repaginate(); await T.settle(); mo.disconnect();
    const hidden = hdr.checkVisibility(); editHF(hdr); const shown = [document.activeElement === hdr, hdr.checkVisibility()]; hdr.blur(); const after = hdr.checkVisibility(); setLayout('firstPage', false); await T.settle();
    return [pager.pages(), muts, hidden, ...shown, after];
  })()`, [1, 0, false, true, true, false]);

  // Two and three columns: measured at column width, each sheet's gap a column spanner; tables move whole.
  // 5-row tables: in three columns a 25-row one is taller than a sheet, and a 12-row one than a column (checked on its own below).
  for (const c of [2, 3]) {
    await ev(`(async () => { load({ html: T.bigDoc(60, 5) }); window.__pre = page.innerHTML; await T.settle(); window.__one = pager.pages(); })()`);
    await check(`cols ${c}: no text in gaps`, `(async () => { const m = pager.colMismatch; setLayout('cols', ${c}); await T.settle(); return [T.textInGaps(), page.classList.contains('cols'), page.querySelectorAll('.pg').length > 0, T.spanners() === page.querySelectorAll('.pg').length, pager.colMismatch - m]; })()`, [0, true, true, true, 0]);
    await check(`cols ${c}: full pass equals itself`, `T.fullEq()`, true);
    // Columns hold less per sheet than one column (shorter lines, blocks move whole): at most 1.3 times the sheets,
    // 1.35 in three columns, where whole paragraphs at ~169 px column width leave more of a sheet empty.
    await check(`cols ${c}: sheets fill`, `[pager.pages() <= ${c === 3 ? 1.35 : 1.3} * __one, T.underfilled()]`, [true, []]);
    await check(`cols ${c}: tables whole`, `[...page.querySelectorAll('table')].filter(t => { const b = T.box(t.getBoundingClientRect()); return b.b - b.t <= pager.textH && Math.floor((b.t + 2) / pager.pitch) !== Math.floor((b.b - 2) / pager.pitch); }).length`, 0);
    await check(`cols ${c}: readers see no gaps`, `[/class="pg"|column-span/.test(pager.cleanHTML(page)), pager.cleanHTML(page) === __pre]`, [false, true]);
    try {
      await ev(`(async () => { T.caretOn(Math.floor(pager.pages() / 2)); await T.frames(2); })()`);
      await typeText('x');
      const t = await ev(`T.frames(2).then(() => pager.lastSyncMs)`);
      console.log(`     lastSyncMs keystroke on the middle sheet, ${c} columns: ${ms(t)}`);
      eq(`cols ${c}: keystroke on middle sheet < 16 ms`, t < 16, true);
      await check(`cols ${c}: after typing`, `T.settle().then(() => [T.textInGaps(), T.underfilled(), T.fullEq()])`, [0, [], true]);
      await press('z', 1, CTRL); await check(`cols ${c}: undo restores`, `T.settle().then(() => pager.cleanHTML(page) === __pre)`, true);
      // Chrome's own relayout of a one-character edit in this layout (a measurement, not a check; the edit is put back).
      const lay = await ev(`(() => { const p = [...page.querySelectorAll('p')][Math.floor(page.querySelectorAll('p').length / 2)], x = document.createTextNode('y'), t = performance.now(); p.append(x); page.lastElementChild.getBoundingClientRect(); const d = performance.now() - t; x.remove(); return d; })()`);
      console.log(`     Chrome relayout of a one-character edit, ${c} columns: ${ms(lay)}`);
    } catch (e) { fails++; console.log(`FAIL cols ${c} keystroke — ${e.message.split('\n')[0]}`); }
    await check(`cols ${c}: back to one column`, `(async () => { setLayout('cols', 1); await T.settle(); return [T.textInGaps(), T.spanners(), page.classList.contains('cols'), pager.pages() === __one]; })()`, [0, 0, false, true]);
    // Enter on sheet 1, on same-size paragraphs: every sheet end moves (on bigDoc whole blocks soon end a sheet where an
    // old one ended, and the pass is done on the keystroke). The sheets on screen at once, the rest in the background.
    await ev(`T.openCols(Array.from({ length: 600 }, () => '<p>' + T.lorem(1).trim() + '</p>').join(''), ${c})`);
    try {
      await ev(`(async () => { await T.settle(); window.__before = pager.cleanHTML(page); T.caretOn(0); await T.frames(2); })()`);
      // Enter until sheet 1 overflows (an empty line can fit in a sheet's slack): the pass stops past the screen.
      let t, p, e = 0, slow = 0; const all = [];
      do { await press('Enter'); e++; [t, p] = await ev(`T.frames(1).then(() => [pager.lastSyncMs, pager.colsPaused])`); slow = Math.max(slow, t); all.push(ms(t)); } while (!p && e < 20);
      console.log(`     lastSyncMs Enter on sheet 1, ${c} columns: ${ms(t)}, slowest of ${e} Enter ${ms(slow)} [${all.join(', ')}] (column pass paused after it: ${p})`);
      eq(`cols ${c}: Enter on sheet 1 < 16 ms, column pass paused`, [slow < 16, p], [true, true]);
      // Typing past where the background pass has got to: whole sheets on screen in the next frame.
      await ev(`(() => { window.__pend = pager.colsPaused; T.caretOn(pager.pages() - 4); window.__gaps = T.textInGapsOnScreen(); })()`);
      await typeText('x');
      const [t2, gaps, pend, still, before] = await ev(`T.frames(1).then(() => [pager.lastSyncMs, T.textInGapsOnScreen(), __pend, pager.colsPaused, __gaps])`);
      console.log(`     lastSyncMs typing past the background pass, ${c} columns: ${ms(t2)} (column pass paused before typing: ${pend}, after: ${still}; text in gaps on screen before typing: ${before})`);
      eq(`cols ${c}: typing past the background pass: screen right in the next frame`, [gaps, t2 < 16, pend, still], [0, true, true, true]);
      await check(`cols ${c}: Enter on sheet 1 shifts all`, `T.settle().then(() => [T.textInGaps(), T.fullEq()])`, [0, true]);
      const k = await undoTo(e + 6); eq(`cols ${c}: undo after Enter restores (${k} steps)`, k > 0, true);
    } catch (e) { fails++; console.log(`FAIL cols ${c} Enter on sheet 1 — ${e.message.split('\n')[0]}`); }
    // Ctrl+Z while the column pass is paused: none of the gaps the undo puts back (relay) may be a stretched seam. The
    // second puts a 5-row table and an 8-item list two blocks before sheet 1's end: Enter pushes them into the seam's
    // stretch (the blocks between where the pass stops and the next old gap).
    const stretch = `(() => { const o = []; for (let b = pager.colsPausedAt; b && !b.classList.contains('pg'); b = b.nextElementSibling) o.push(b.tagName); return o.join(); })()`;
    for (const v of ['plain', 'table and list']) try {
      const ps = `Array.from({ length: 600 }, () => '<p>' + T.lorem(1).trim() + '</p>').join('')`;
      await ev(`T.openCols(${ps}, ${c})`);
      if (v !== 'plain') await ev(`(async () => { const k = [...page.children].indexOf(page.querySelector('.pg')) - 2; await T.openCols(Array.from({ length: 600 }, (_, i) => (i === k ? '<table>' + ('<tr><td>Cell</td><td>' + T.lorem(1) + '</td></tr>').repeat(5) + '</table><ul>' + '<li>Item text</li>'.repeat(8) + '</ul>' : '') + '<p>' + T.lorem(1).trim() + '</p>').join(''), ${c}); })()`);
      if (v !== 'plain') await check(`cols ${c}, ${v}: the table has 5 rows`, `[...page.querySelector('table').rows].filter(r => !pager.isGap(r)).length`, 5);
      await ev(`(async () => { await T.settle(); window.__m = pager.colMismatch; window.__before = pager.cleanHTML(page); T.caretOn(0); await T.frames(2); })()`);
      let p = false, e = 0, st = '';
      do { await press('Enter'); e++; [p, st] = await ev(`T.frames(1).then(() => [pager.colsPaused, ${stretch}])`); } while (!(p && (v === 'plain' || /TABLE/.test(st) && /UL/.test(st))) && e < 30);
      console.log(`     paused after ${e} Enter, ${c} columns, ${v}: the seam's stretch holds ${st.split(',').length} blocks (${[...new Set(st.split(','))].join(', ')})`);
      if (v !== 'plain') eq(`cols ${c}, ${v}: the seam's stretch holds the table and the list`, [/TABLE/.test(st), /UL/.test(st)], [true, true]);
      // A key past the paused pass and its undo: the undo puts back the gaps before it.
      await ev(`T.caretOn(pager.pages() - 4)`); await typeText('x'); p &&= await ev('pager.colsPaused');
      await ev(`T.frames(2).then(() => { window.__st = document.getElementById('scroll').scrollTop; })`);
      await press('z', 1, CTRL);
      const [t, gaps, still] = await ev(`T.frames(1).then(() => [pager.lastSyncMs, T.textInGapsOnScreen(), document.getElementById('scroll').scrollTop === __st])`);
      console.log(`     lastSyncMs Ctrl+Z past the paused column pass, ${c} columns, ${v}: ${ms(t)}`);
      eq(`cols ${c}, ${v}: undo while paused < 30 ms, screen right in the next frame`, [t < 30, gaps, still], [true, 0, true]);
      await check(`cols ${c}, ${v}: undo while the column pass is paused`, `T.settle().then(() => { const n = pager.pages(), m = pager.colMismatch - __m, g = T.textInGaps(), f = T.fullEq(); return [${p}, m, g, f, n === pager.pages()]; })`, [true, 0, 0, true, true]);
      const k = await undoTo(e + 2); eq(`cols ${c}, ${v}: undo restores (${k} steps)`, k > 0, true);
    } catch (e) { fails++; console.log(`FAIL cols ${c} ${v} undo while paused — ${e.message.split('\n')[0]}`); }
  }
  // Taller than a sheet in columns: starts at a sheet's text top and overflows; nothing else lands in a gap.
  const outsideBut = sel => `(() => { const skip = page.querySelector('${sel}'), w = document.createTreeWalker(page, NodeFilter.SHOW_TEXT), r = document.createRange(); let bad = 0; while (w.nextNode()) { if (skip.contains(w.currentNode)) continue; r.selectNodeContents(w.currentNode); for (const q of r.getClientRects()) if (q.height > 0 && T.outside(T.box(q))) bad++; } return bad; })()`;
  const atTop = sel => `(() => { const t = T.box(page.querySelector('${sel}').getBoundingClientRect()).t; return Math.abs(t - Math.round(t / pager.pitch) * pager.pitch) <= 2; })()`;
  await check('oversize table in columns', `(async () => { await T.openCols('<p>' + T.lorem(8) + '</p><table>' + Array.from({ length: 40 }, (_, r) => '<tr><td>Row ' + r + '</td><td>' + T.lorem(1) + '</td></tr>').join('') + '</table><p>' + T.lorem(8) + '</p>', 2); return [pager.pages() > 1, ${atTop('table')}, ${outsideBut('table')}]; })()`, [true, true, 0]);
  await check('one huge paragraph in columns', `(async () => { await T.openCols('<p>' + T.lorem(8) + '</p><p id="huge">' + Array.from({ length: 12000 }, (_, i) => i % 9 ? 'lorem' : 'ipsum,').join(' ') + '</p><p>' + T.lorem(8) + '</p>', 2); return [pager.pages() > 1, ${atTop('#huge')}, ${outsideBut('#huge')}]; })()`, [true, true, 0]);
  await ev(`T.openCols(T.bigDoc(60, 5), 2)`);
  for (const z of [50, 150, 100]) await check(`cols 2: zoom ${z}% no text in gaps`, `(async () => { setZoom(${z}); await T.settle(); return T.textInGaps(); })()`, 0);
  await check('cols 2: "Page X of Y" on every sheet', `(async () => { insertPageNumber('bottom', 'center', 'pageof'); await T.settle(); const n = pager.pages(); return [n > 1, T.hfAll('f').every((t, i) => t === 'Page ' + (i + 1) + ' of ' + n)]; })()`, [true, true]);
  // In columns paragraphs move whole, so the page edges are between paragraphs.
  const cols2 = `await T.openCols(Array.from({ length: 200 }, (_, i) => '<p>Line ' + i + ' ' + T.lorem(1).trim() + '</p>').join(''), 2); const g = [...page.querySelectorAll('div.pg')].find(g => g.previousElementSibling?.tagName === 'P' && g.nextElementSibling?.tagName === 'P'), a = g.previousElementSibling.lastChild, b = g.nextElementSibling.firstChild; window.__n = page.querySelectorAll('p').length`;
  await edge('cols 2: backspace at page edge', `${cols2}; window.__i = T.at(b, 0); T.caretAt(b, 0)`, () => press('Backspace', 4),
    `page.querySelectorAll('p').length === __n - 1 && T.txt() === __txt.slice(0, __i - 3) + __txt.slice(__i) && T.textInGaps() === 0`, 4);
  await edge('cols 2: typing keys at page end', `${cols2}; window.__i = T.at(a, a.length); T.caretAt(a, a.length)`, async () => { for (const c of 'abc') await press(c); },
    `T.txt() === __txt.slice(0, __i) + 'abc' + __txt.slice(__i) && ${caretAt(3)} && T.textInGaps() === 0`, 3);
  await ev(`setLayout('cols', 1)`);

  // Print and PDF: while printing the sheets sit edge to edge (pitch = paper height, in whole px), so printed page k is sheet k with
  // its own footer and number. The PDF comes from Electron's printToPDF (the app's DESK_TEST-only bridge), which fires
  // beforeprint and afterprint itself.
  // One column at 150% zoom: printing paginates at 100%, where lines break as on paper.
  // In two columns bigDoc's 25-row tables are taller than a sheet and overflow (text in gaps by design), so "restored"
  // there means the same gaps as before printing.
  for (const c of [1, 2]) try {
    const paperH = await ev(`(async () => { setZoom(${c === 1 ? 150 : 100}); await T.openCols(T.bigDoc(30), ${c}); insertPageNumber('bottom', 'right', 'pageof'); await T.settle();
      window.__gl = JSON.stringify(T.gapList()); window.__pr = null; addEventListener('beforeprint', () => { __pr = [pager.pitch, pager.pages()]; }, { once: true }); return pageDims()[1] * CM; })()`);
    const pdf = Buffer.from(await ev('deskTest.pdf()'), 'base64'), text = pdfText(pdf).map(t => t.replace(/\s/g, ''));
    const [pr, n, pitch, gaps, same] = await ev(`T.settle().then(() => [__pr, pager.pages(), pager.pitch, ${c} === 1 ? T.textInGaps() : 0, JSON.stringify(T.gapList()) === __gl && T.zoom() === ${c === 1 ? 1.5 : 1}])`);
    eq(`cols ${c}: PDF pages match sheets (${n})`, [(pdf.toString('latin1').match(/\/Type\s*\/Page(?!s)/g) || []).length, pr?.[1], n > 10], [n, n, true]);
    eq(`cols ${c}: sheets edge to edge while printing`, pr?.[0] >= paperH && pr?.[0] < paperH + 1, true); // rounded up to whole px (see the 150-sheet check)
    eq(`cols ${c}: numbers in PDF`, [text[1]?.includes('Page2of' + n), text.every((t, i) => t.includes(`Page${i + 1}of${n}`))], [true, true]);
    eq(`cols ${c}: screen restored`, [Math.abs(pitch - paperH - 24) < 0.01, gaps, same], [true, 0, true]);
  } catch (e) { fails++; console.log(`FAIL cols ${c} print — ${e.message.split('\n')[0]}`); }
  try { // Web layout prints the Print layout's pages, then is Web layout again (no gaps).
    const n = await ev(`(async () => { await T.open(T.bigDoc(10)); const n = pager.pages(); setWeb(true); await T.settle(); return n; })()`);
    const pdf = Buffer.from(await ev('deskTest.pdf()'), 'base64');
    eq('Web layout: PDF pages match sheets', [(pdf.toString('latin1').match(/\/Type\s*\/Page(?!s)/g) || []).length, ...await ev(`T.settle().then(() => [document.body.classList.contains('web'), page.querySelectorAll('.pg').length])`)], [n, true, 0]);
    await ev(`setWeb(false); T.settle()`);
  } catch (e) { fails++; console.log(`FAIL Web layout print — ${e.message.split('\n')[0]}`); }
  // Chromium prints pages a whole number of px tall (A4: 1123 for a 1122.52 sheet): over 150 sheets nothing drifts onto the page before.
  // A3 portrait (1587.40) and A5 landscape (559.37) tell rounding up from rounding to nearest.
  for (const [size, orient] of [['A4', 'portrait'], ['A3', 'portrait'], ['A5', 'landscape']]) try {
    const n = await ev(`(async () => { load({ html: Array.from({ length: 150 }, (_, i) => '<p>Para ' + i + '</p>').join('<div class="pb" contenteditable="false"></div>'), layout: { size: '${size}', orient: '${orient}' } }); insertPageNumber('top', 'center', 'pageof'); await T.settle(); return pager.pages(); })()`);
    const text = pdfText(Buffer.from(await ev('deskTest.pdf()'), 'base64')).map(t => t.replace(/\s/g, ''));
    const bad = text.findIndex((t, i) => !(t.includes(`Page${i + 1}of${n}`) && t.includes(`Para${i}`) && !t.includes(`Page${i}of`)));
    eq(`${size} ${orient}, ${n} sheets: PDF page k is sheet k`, [text.length, bad], [150, -1]);
  } catch (e) { fails++; console.log(`FAIL 150 sheets print ${size} ${orient} — ${e.message.split('\n')[0]}`); }
  await check('.docx fields', `(async () => {
    load({ html: T.bigDoc(3), footer: 'Confidential' }); await T.settle(); insertPageNumber('bottom', 'right', 'pageof'); setLayout('firstPage', true); setLayout('startAt', 5); await T.settle();
    await loadScript('vendor/jszip.min.js'); const z = await JSZip.loadAsync(await docxBlob());
    const feet = await Promise.all(Object.keys(z.files).filter(f => /^word\\/footer\\d*\\.xml$/.test(f)).map(f => z.file(f).async('string')));
    const doc = await z.file('word/document.xml').async('string'), sp = doc.slice(doc.lastIndexOf('<w:sectPr'));
    const f = feet.find(x => x.includes('Confidential')) || '', paras = f.match(/<w:p[ >][\\s\\S]*?<\\/w:p>/g) || [];
    return [/<w:instrText[^>]*>\\s*PAGE\\s*</.test(f), /<w:instrText[^>]*>\\s*NUMPAGES\\s*</.test(f), sp.includes('<w:titlePg/>'), sp.includes('<w:pgNumType w:start="5"/>'), paras.length, paras.some(p => p.includes('Confidential') && !p.includes('PAGE'))];
  })()`, [true, true, true, true, 2, true]);

  console.log(fails ? `\n${fails} FAILED` : '\nall write pages checks OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.message); process.exit(1); });
